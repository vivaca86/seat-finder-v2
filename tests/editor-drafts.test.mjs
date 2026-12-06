import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
const app = source("app.js"), photo = source("photo-review.js");

function numberDraftFixture() {
  const values = new Map(), messages = [], warnings = new Set();
  const sessionStorage = { setItem: (key, value) => values.set(key, value),
    getItem: key => values.get(key) ?? null, removeItem: key => values.delete(key) };
  const original = { id: "one", code: "8N49", zone: "8N", spotId: "p1", x: 3, y: 4 };
  const points = [{ id: "p1", x: 3, y: 4 }, { id: "p2", x: 7, y: 6 }];
  const state = { floor: "8", mode: "register", seats: [original], draft: { ...original, original } };
  const ui = { register: { value: "490" } }, seatSync = { canEdit: true };
  const api = runInNewContext(source("seat-number-draft.js") +
    "\n({ readSeatNumberDraft, rememberSeatNumberDraft, resumeSeatNumberDraft, clearSeatNumberDraft })", {
      window: { sessionStorage, addEventListener: (_, f) => warnings.add(f), removeEventListener: (_, f) => warnings.delete(f) },
      state, ui, seatSync, floors: new Map([["8", { zones: ["8N", "8S"] }]]), validSeat: s => typeof s.id === "string",
      canLeaveSeatDraft: () => state.draft?.original && !state.draft.pickedSpot && ui.register.value === "49",
      sameSeatRecord: (a, b) => !!a && Object.keys(b).every(k => a[k] === b[k]),
      sameSeatCoordinates: (a, b) => a.x === b.x && a.y === b.y, claimedSpotId: s => s.spotId,
      setActiveFloor: floor => { state.floor = floor; }, changeMode: mode => { state.mode = mode; },
      allSeatSpots: () => points, selectDraft: (draft, value) => { state.draft = draft; ui.register.value = value; },
      mapView: { focus() {} }, showMessage: (_, msg) => messages.push(msg)
    });
  const reload = () => { state.draft = null; state.floor = "6"; state.mode = "find"; ui.register.value = ""; };
  return { api, state, ui, seatSync, original, points, values, sessionStorage, messages, warnings, reload };
}

test("a number survives a reload in this tab, requires editor access, and remains uncommitted until saved", () => {
  const f = numberDraftFixture();
  f.api.rememberSeatNumberDraft();
  f.reload();
  const draft = f.api.readSeatNumberDraft();
  f.seatSync.canEdit = false;
  f.api.resumeSeatNumberDraft(draft);
  assert.equal(f.state.draft, null);
  f.seatSync.canEdit = true;
  f.api.resumeSeatNumberDraft(draft);
  assert.equal(f.state.floor, "8");
  assert.equal(f.state.mode, "register");
  assert.equal(f.state.draft.spotId, "p1");
  assert.equal(f.ui.register.value, "490");
  assert.equal(f.state.seats[0].code, "8N49");
  f.api.clearSeatNumberDraft();
  assert.equal(f.api.readSeatNumberDraft(), null);
});

test("draft recovery checks the original number and the destination chair after remote changes", () => {
  for (const change of ["renamed", "taken", "moved", "new"]) {
    const f = numberDraftFixture();
    f.state.draft = { original: change === "new" ? undefined : f.original, id: change === "new" ? null : f.original.id,
      zone: "8N", pickedSpot: true, spotId: "p2", x: 7, y: 6 };
    f.api.rememberSeatNumberDraft();
    f.reload();
    if (change === "renamed") f.original.code = "8N51";
    if (change === "taken") f.state.seats.push({ id: "another", spotId: "p2" });
    if (change === "moved") f.points[1].x = 20;
    f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
    if (change === "new") {
      assert.equal(f.state.draft.id, null);
      assert.equal(f.state.draft.spotId, "p2");
      assert.equal(f.ui.register.value, "490");
    } else {
      assert.equal(f.state.draft, null);
      assert.match(f.messages.at(-1), /변경.*490/);
    }
  }
});

test("unavailable session storage falls back to an exit warning only while a number is dirty", () => {
  const f = numberDraftFixture();
  f.sessionStorage.setItem = () => { throw Error("storage disabled"); };
  f.api.rememberSeatNumberDraft();
  assert.equal(f.warnings.size, 1);
  f.ui.register.value = "49";
  f.api.rememberSeatNumberDraft();
  assert.equal(f.warnings.size, 0);
});

test("selecting a pin preserves a changed number and a newly picked chair until saved or cancelled", () => {
  const original = { id: "a", zone: "6N", code: "6N13" }, next = { id: "b", zone: "6N", code: "6N14" };
  const state = { draft: { ...original, original } }, ui = { register: { value: "130" } };
  const focus = [], messages = [];
  const edit = runInNewContext(
    between(app, "function canLeaveSeatDraft(", "function renderEditorNavigation(") +
    between(app, "function editSeat(", "function closeDraft(") + "\neditSeat", {
      state, ui, showMessage: (_, msg) => messages.push(msg), seatSync: { canEdit: true }, legacyArea: () => null,
      mapView: { focus: seat => focus.push(seat.id) }, selectDraft(draft, value) { state.draft = draft; ui.register.value = value; }
    });
  edit(original);
  edit(next);
  assert.equal(ui.register.value, "130");
  assert.equal(state.draft.id, "a");
  assert.equal(messages.length, 1);
  ui.register.value = "13";
  state.draft.pickedSpot = true;
  edit(next);
  assert.deepEqual(focus, []);
  state.draft.pickedSpot = false;
  edit(next);
  assert.deepEqual(focus, ["b"]);
  assert.equal(ui.register.value, "14");
});

test("only the most recently chosen file on the current floor can supply an applicable photo proposal", async () => {
  const state = { floor: "6", photoEdit: {} }, messages = [];
  const actions = runInNewContext(
    between(photo, "async function readPhotoProposal(", "function bindPhotoReview(") + "\n({readPhotoProposal,applyPhotoProposal})", {
      state, photoUI: { apply: { disabled: false } }, seatSync: { records: new Map([["6", { revision: 39 }]]) },
      showPhotoReview: (message, kind) => messages.push({ message, kind }), validateSeatData: data => data,
      retainedSeatError: () => "", updateSeatData: () => assert.fail("Invalid proposal must never be applied")
    });
  const content = (floor, id) => JSON.stringify({ site: "seat-finder-v2", floor, baseRevision: 39, layout: { objects: [{ id }] } });
  const choose = text => actions.readPhotoProposal({ target: { files: [{ size: 400, text }] } });
  await choose(async () => content("6", "a"));
  assert.equal(state.photoEdit.proposal.layout.objects[0].id, "a");
  let resolveOld;
  const slow = choose(() => new Promise(resolve => { resolveOld = resolve; }));
  assert.equal(state.photoEdit.showDraft, false);
  assert.equal(state.photoEdit.proposal, null);
  await choose(async () => content("8", "b"));
  await actions.applyPhotoProposal();
  assert.equal(messages.at(-1).kind, "error");
  resolveOld(content("6", "slow"));
  await slow;
  assert.equal(state.photoEdit.proposal, null);
  let rejectOld;
  const failing = choose(() => new Promise((_, reject) => { rejectOld = reject; }));
  await choose(async () => content("6", "new"));
  rejectOld(Error("file read failed"));
  await failing;
  assert.equal(state.photoEdit.proposal.layout.objects[0].id, "new");
  assert.notEqual(messages.at(-1).kind, "error");
});
