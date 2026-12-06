import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const between = (text, start, end) => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
const app = source("app.js"), photo = source("photo-review.js");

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
