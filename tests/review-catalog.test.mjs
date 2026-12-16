import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { reviewFixture } from "./review-fixture.mjs";

const source = readFileSync(new URL("../review-catalog.js", import.meta.url), "utf8");
const floors = new Map();
function load() {
  return runInNewContext(source + "\n({ current: () => seatReviewCatalog, resolve: resolveSeatReview, loadPrivateReview })", { floors });
}
const fixture = load();
fixture.loadPrivateReview({ payload: JSON.stringify(reviewFixture) });
const issues = fixture.current();
const resolve = fixture.resolve;
const plan = { objects: [], fromBoard: ({ x, y }) => ({ x: x * 2, y: y * 2 }) };
const empty = { customSpots: [], seats: [], objects: [], removedSpotIds: [] };
const issue = issues[0];
const orphan = issues.at(-1);

test("the public page starts empty and revoking the editor grant clears the audit", () => {
  const api = load();
  assert.equal(api.current().length, 0);
  assert.equal(api.loadPrivateReview({ payload: JSON.stringify(reviewFixture) }), true);
  assert.deepEqual(JSON.parse(JSON.stringify(api.current())), reviewFixture);
  assert.ok(Object.isFrozen(api.current()));
  for (const item of api.current()) assert.ok(Object.isFrozen(item));
  api.loadPrivateReview(null);
  assert.equal(api.current().length, 0);
});

test("a malformed or duplicate private catalog never leaves stale issues", () => {
  const api = load();
  for (const payload of ["{", "{}", [{ ...issue, x: null }], [{ ...issue, floor: "9" }], [issue, issue]]) {
    assert.equal(api.loadPrivateReview(reviewFixture), true);
    assert.equal(api.loadPrivateReview({ payload }), false);
    assert.equal(api.current().length, 0);
  }
});

test("a renamed chair follows its position when the old code is reused elsewhere", () => {
  const spot = { id: issue.spotId, x: 300, y: 400 };
  const current = { ...spot, id: "replacement-registration", spotId: spot.id, code: "6S910" };
  const transferred = { id: issue.seatId, code: issue.code, spotId: "another-chair", x: 9, y: 9 };
  const layout = { ...empty, customSpots: [spot], seats: [transferred, current] };
  const before = structuredClone(layout);
  const found = resolve(issue, layout, plan);
  assert.equal(found.seat, current);
  assert.equal(found.spot, spot);
  assert.equal(found.label, current.code);
  assert.deepEqual([found.x, found.y], [spot.x, spot.y]);
  assert.deepEqual(layout, before);
});

test("deletion keeps the audited coordinates and never opens a moved registration", () => {
  const elsewhere = { id: issue.seatId, code: issue.code, x: issue.x + 10, y: issue.y + 10 };
  const found = resolve(issue, { ...empty, seats: [elsewhere], removedSpotIds: [issue.spotId] }, plan);
  assert.equal(found.seat, null);
  assert.equal(found.spot, null);
  assert.equal(found.desk, null);
  assert.deepEqual([found.x, found.y], [issue.x, issue.y]);
});

test("a legacy unlinked registration still belongs to its audited chair at that location", () => {
  const seat = { id: issue.seatId, code: "6S912", x: issue.x, y: issue.y };
  assert.equal(resolve(issue, { ...empty, seats: [seat] }, plan).seat, seat);
});

test("base chair position is used after a custom override disappears, unless the chair was removed", () => {
  const spot = { id: issue.spotId, x: 100, y: 140 };
  floors.set(issue.floor, { spots: [spot] });
  try {
    assert.equal(resolve(issue, empty, plan).spot, spot);
    const hidden = resolve(issue, { ...empty, removedSpotIds: [spot.id] }, plan);
    assert.equal(hidden.spot, null);
    assert.equal(hidden.x, issue.x);
  } finally {
    floors.delete(issue.floor);
  }
});

test("the formerly unnumbered desk follows its object ID, including after a number is added", () => {
  const desk = { id: orphan.deskId, kind: "desk", spotId: "new-chair", x: 52, y: 80 };
  const current = { id: "new-registration", code: "8S913", spotId: desk.spotId, x: 110, y: 165 };
  const near = { id: "other-desk", kind: "desk", x: 73, y: 429 };
  const found = resolve(orphan, { ...empty, seats: [current], objects: [near, desk] }, plan);
  assert.equal(found.seat, current);
  assert.equal(found.desk, desk);
  assert.equal(found.label, "8S913");
  assert.deepEqual([found.x, found.y], [104, 160]);
  const deleted = resolve(orphan, { ...empty, objects: [near] }, plan);
  assert.equal(deleted.desk, null);
  assert.deepEqual([deleted.x, deleted.y], [orphan.x, orphan.y]);
});
