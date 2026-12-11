import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../review-catalog.js", import.meta.url), "utf8");
const floors = new Map();
const { seatReviewCatalog: issues, resolveSeatReview: resolve } =
  runInNewContext(source + "\n({ seatReviewCatalog, resolveSeatReview })", { floors });
const plan = { objects: [], fromBoard: ({ x, y }) => ({ x: x * 2, y: y * 2 }) };
const empty = { customSpots: [], seats: [], objects: [], removedSpotIds: [] };
const issue = issues.find(item => item.id === "f6-s10");
const orphan = issues.find(item => item.id === "f5-desk");

test("the audit has one immutable item per reported location", () => {
  const expected = [
    ...Array.from({ length: 12 }, (_, i) => `f2-n${63 + i}`),
    ...Array.from({ length: 5 }, (_, i) => `f2-n${90 + i}`),
    "f2-s24", "f2-s25", "f2-s26", "f5-desk", "f6-n15", "f6-n16",
    "f6-n62", "f6-s10", "f6-s11", "f8-n98", "f9-s50", "f9-s78"
  ];
  assert.deepEqual(Array.from(issues, item => item.id).sort(), expected.sort());
  assert.ok(Object.isFrozen(issues));
  for (const item of issues) {
    assert.ok(Object.isFrozen(item));
    assert.ok(item.reason && Number.isFinite(item.x) && Number.isFinite(item.y));
  }
});

test("a renamed chair follows its position when the old code is reused elsewhere", () => {
  const spot = { id: issue.spotId, x: 300, y: 400 };
  const current = { ...spot, id: "replacement-registration", spotId: spot.id, code: "6S110" };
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
  const elsewhere = { id: issue.seatId, code: issue.code, x: 10, y: 20 };
  const found = resolve(issue, { ...empty, seats: [elsewhere], removedSpotIds: [issue.spotId] }, plan);
  assert.equal(found.seat, null);
  assert.equal(found.spot, null);
  assert.equal(found.desk, null);
  assert.deepEqual([found.x, found.y], [issue.x, issue.y]);
});

test("a legacy unlinked registration still belongs to its audited chair at that location", () => {
  const seat = { id: issue.seatId, code: "6S12", x: issue.x, y: issue.y };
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
  const current = { id: "new-registration", code: "5S101", spotId: desk.spotId, x: 110, y: 165 };
  const near = { id: "other-desk", kind: "desk", x: 73, y: 429 };
  const found = resolve(orphan, { ...empty, seats: [current], objects: [near, desk] }, plan);
  assert.equal(found.seat, current);
  assert.equal(found.desk, desk);
  assert.equal(found.label, "5S101");
  assert.deepEqual([found.x, found.y], [104, 160]);
  const deleted = resolve(orphan, { ...empty, objects: [near] }, plan);
  assert.equal(deleted.desk, null);
  assert.deepEqual([deleted.x, deleted.y], [orphan.x, orphan.y]);
});
