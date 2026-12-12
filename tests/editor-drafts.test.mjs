import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  const points = [{ id: "p1", zone: "8N", x: 3, y: 4 }, { id: "p2", zone: "8N", x: 7, y: 6 }];
  const plan = { toBoard: point => point, guideParts: parts => parts };
  const state = { floor: "8", mode: "register", seats: [original], draft: { ...original, original } };
  const fields = new Map(), controls = new Map(), seatSync = { canEdit: true }, recent = [];
  const ui = new Proxy({}, { get(_, name) {
    if (!controls.has(name)) controls.set(name, { value: "", maxLength: 48, focus() {}, setAttribute() {}, removeAttribute() {},
      addEventListener: (event, fn) => fields.set(name + "-" + event, fn) });
    return controls.get(name);
  } });
  ui.register.value = "490";
  const server = { seats: structuredClone(state.seats) };
  const db = { write: async fn => fn(server) ?? {} };
  const api = runInNewContext(between(app, "function codeText(", "function legacyArea(") + source("seat-number-draft.js") +
    between(app, "function canLeaveSeatDraft(", "function renderEditorNavigation(") +
    between(app, "function selectDraft(", "function removableSpot(") +
    between(app, "function setDraftZone(", "function bindEditorZoneToggle(") +
    between(app, "function storeSeatNumber(", "ui.showDelete.addEventListener") +
    "\n({ readSeatNumberDraft, pausedSeatNumberDraft, rememberSeatNumberDraft, resumeSeatNumberDraft, clearSeatNumberDraft, pickSeatLocation, closeDraft, editSeat, storeSeatNumber, startSeatLocationChange, setDraftZone })", {
      document: { activeElement: ui.register },
      window: { sessionStorage, addEventListener: (_, f) => warnings.add(f), removeEventListener: (_, f) => warnings.delete(f) },
      state, ui, seatSync, floors: new Map([["8", { zones: ["8N", "8S"], plan }]]), validSeat: s => typeof s.id === "string",
      clearRegisterMessage() {}, renderRegister() {}, renderRegistered() {}, renderPins() {}, focusRegister() {},
      renderFloorPicker() {}, renderLayoutEditor() {}, renderBatchEntry() {}, renderPhotoReview() {}, renderSeatSync() {}, renderEditorNavigation() {},
      crypto: { randomUUID }, markRecentRegistration: id => recent.push(id), updateSeatData: fn => db.write(fn),
      sameSeatRecord: (a, b) => !!a && Object.keys(b).every(k => a[k] === b[k]),
      sameSeatCoordinates: (a, b) => a.x === b.x && a.y === b.y, claimedSpotId: s => s.spotId,
      setActiveFloor: floor => { state.floor = floor; }, changeMode: mode => { state.mode = mode; },
      allSeatSpots: () => points, seatPrefix: /^([1-9]\d*)[ -]*([NS])/, legacyArea: () => null,
      mapView: { plan, focus() {}, seatTargetAt: point => point.chair ?? (point.desk ? null : point) },
      activeFloorParts: () => [], layoutPartAt: (_, point) => point.desk, showMessage: (_, msg) => messages.push(msg)
    });
  const reload = () => { state.draft = null; state.floor = "6"; state.mode = "find"; ui.register.value = ""; };
  const save = () => fields.get("registerForm-submit")({ preventDefault() {} });
  return { api, state, ui, seatSync, original, points, values, sessionStorage, messages, warnings, reload, server, db, recent, save };
}

test("each free chair starts its own number and zone, while a repeat tap keeps the manual correction", () => {
  const f = numberDraftFixture();
  f.state.draft = null;
  f.state.seats.push({ id: "south", zone: "8S", code: "8S-001" });
  const before = structuredClone(f.state.seats);
  const north = { id: "north-free", zone: "8N", x: 8, y: 12 };
  const south = { id: "south-free", zone: "8S", x: 32, y: 12 };
  f.api.pickSeatLocation(north, "touch");
  assert.equal(f.ui.register.value, "50");
  f.api.pickSeatLocation(south, "touch");
  assert.equal(f.ui.register.value, "-002");
  assert.equal(f.api.readSeatNumberDraft(), null);
  f.ui.register.value = "51";
  f.api.pickSeatLocation(south, "touch");
  assert.equal(f.ui.register.value, "51");
  f.api.pickSeatLocation(north, "touch");
  assert.equal(f.ui.register.value, "50");
  assert.equal(f.state.draft.zone, "8N");
  assert.deepEqual(f.state.seats, before);
});

test("registration uses the numeric keypad for proposals and numbers, and preserves editable legacy suffixes", () => {
  const f = numberDraftFixture();
  f.state.draft = null;
  const existing = { ...f.original, code: "8N-00A" };
  f.api.editSeat(existing, "touch");
  assert.deepEqual([f.ui.register.value, f.ui.register.inputMode, f.state.draft.zone], ["-00A", "text", "8N"]);
  f.api.pickSeatLocation({ id: "south-free", zone: "8S", x: 32, y: 12 }, "touch");
  assert.deepEqual([f.ui.register.value, f.ui.register.inputMode, f.state.draft.zone], ["1", "numeric", "8S"]);
  f.api.editSeat({ ...f.original, code: "8N007" }, "touch");
  assert.deepEqual([f.ui.register.value, f.ui.register.inputMode, f.state.draft.zone], ["007", "numeric", "8N"]);
  assert.deepEqual(f.server.seats, [f.original]);
});

test("changing registration zone selects the replacement suggestion and leaves a hand-edited number and caret alone", () => {
  const f = numberDraftFixture(), input = f.ui.register;
  f.state.seats.push({ zone: "8S", code: "8S-001" });
  f.state.draft = { zone: "8N", spotId: "p2", autoSuggestedSuffix: "50" };
  Object.assign(input, { value: "50", selectionStart: 0, selectionEnd: 2, selectionDirection: "backward",
    setSelectionRange(start, end, dir) { this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = dir; } });
  f.api.setDraftZone("8S");
  assert.deepEqual([input.value, input.selectionStart, input.selectionEnd, input.selectionDirection], ["-002", 0, 4, "backward"]);
  assert.equal(f.ui.registerZoneToggle.textContent, "8S");
  Object.assign(input, { value: "00470", selectionStart: 2, selectionEnd: 4 });
  f.api.setDraftZone("8N");
  assert.deepEqual([input.value, input.selectionStart, input.selectionEnd, input.selectionDirection], ["00470", 2, 4, "backward"]);
  assert.equal(f.ui.registerPrefix.value, "8N");
  assert.deepEqual(f.server.seats, [f.original]);
});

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

test("opening or closing a clean chair keeps a skipped checkpoint; saving or cancelling the resumed edit clears it", () => {
  for (const save of [false, true]) {
    const f = numberDraftFixture();
    f.api.rememberSeatNumberDraft();
    const checkpoint = f.api.readSeatNumberDraft();
    f.reload();
    f.state.mode = "register";
    f.state.floor = "8";
    f.api.editSeat(f.original);
    assert.equal(f.api.readSeatNumberDraft().value, checkpoint.value);
    f.api.clearSeatNumberDraft(); // Cancel a clean registered chair.
    f.api.pickSeatLocation(f.points[1], "touch");
    f.api.clearSeatNumberDraft(); // Cancel a clean suggested number.
    assert.equal(f.api.readSeatNumberDraft().savedAt, checkpoint.savedAt);
    f.reload();
    f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
    if (save) assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8N490", "8N", f.original.id), undefined);
    f.api.clearSeatNumberDraft();
    assert.equal(f.api.readSeatNumberDraft(), null);
    assert.equal(f.state.seats[0].code, save ? "8N490" : "8N49");
  }
});

test("legacy clean selection snapshots do not offer to resume or change stored data", () => {
  const f = numberDraftFixture();
  for (const saved of [
    { floor: "8", original: f.original, zone: "8N", value: "49" },
    { floor: "8", ...f.points[1], pickedSpot: true, spotId: "p2", value: "50", autoSuggestedSuffix: "50" }
  ]) {
    const text = JSON.stringify(saved), key = "seat-finder-v2:number-draft:1";
    f.sessionStorage.setItem(key, text);
    assert.equal(f.api.readSeatNumberDraft(), null);
    assert.equal(f.sessionStorage.getItem(key), text);
  }
});

test("tapping the aisle deselects immediately; both chairs' typed entries can be restored without a reload", () => {
  const f = numberDraftFixture();
  f.api.rememberSeatNumberDraft(); // A manually edited registration, 8N49 -> 8N490.
  f.api.pickSeatLocation({ desk: { kind: "room" } }, "touch");
  assert.equal(f.state.draft, null);
  assert.equal(f.api.pausedSeatNumberDraft().value, "490");
  f.api.pickSeatLocation(f.points[1], "touch");
  f.ui.register.value = "087";
  f.api.rememberSeatNumberDraft();
  f.api.resumeSeatNumberDraft(f.api.pausedSeatNumberDraft(), true);
  assert.equal(f.ui.register.value, "490");
  assert.equal(f.state.draft.id, f.original.id);
  assert.equal(f.api.pausedSeatNumberDraft().value, "087");
  f.api.closeDraft(); // Explicit cancel affects this entry only.
  f.api.resumeSeatNumberDraft(f.api.pausedSeatNumberDraft(), true);
  assert.equal(f.ui.register.value, "087");
  assert.equal(f.state.draft.spotId, "p2");
  f.api.closeDraft();
  assert.equal(f.api.readSeatNumberDraft(), null);
  assert.deepEqual(f.server.seats, [f.original]);
});

test("standalone creates and renames lock the value while saving and recover the same commit on retry or reload", async () => {
  for (const create of [true, false]) for (const reload of [true, false]) {
    const f = numberDraftFixture();
    if (create) f.api.pickSeatLocation(f.points[1], "touch");
    f.ui.register.value = "077";
    let finish;
    f.db.write = fn => new Promise((_, reject) => {
      finish = () => { assert.equal(fn(f.server), undefined); reject(Error("acknowledgement lost")); };
    });
    const saving = f.save();
    assert.equal(f.ui.save.textContent, "저장 중…");
    assert.equal(f.ui.register.readOnly, true);
    assert.equal(f.ui.save.disabled, true);
    assert.match(f.messages.at(-1), /8N077 저장 중/);
    const pending = f.api.readSeatNumberDraft().pendingSave;
    finish();
    await saving;
    assert.equal(f.ui.save.textContent, create ? "저장" : "변경 저장");
    assert.equal(f.ui.register.readOnly, false);
    const rows = structuredClone(f.server.seats);
    assert.equal(rows.find(row => row.id === pending.id).code, "8N077");
    if (reload) {
      f.reload();
      f.state.seats = structuredClone(rows);
      f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
    } else {
      f.db.write = async fn => fn(f.server) ?? {};
      await f.save();
    }
    assert.equal(f.state.draft, null);
    assert.equal(f.api.readSeatNumberDraft(), null);
    assert.deepEqual(structuredClone(f.server.seats), rows);
    assert.deepEqual(f.recent, create ? [pending.id] : []);
  }
});

test("a changed number after an unknown save result updates the same row and a third-party change requires reselection", async () => {
  for (const intervened of [false, true]) {
    const f = numberDraftFixture();
    f.api.pickSeatLocation(f.points[1], "touch");
    f.ui.register.value = "077";
    f.db.write = async fn => { fn(f.server); throw Error("acknowledgement lost"); };
    await f.save();
    const saved = f.server.seats.at(-1);
    if (intervened) saved.code = "8N999";
    f.ui.register.value = "088";
    f.api.rememberSeatNumberDraft();
    f.db.write = async fn => fn(f.server) ?? {};
    await f.save();
    assert.equal(f.server.seats.length, 2);
    assert.equal(f.server.seats.find(row => row.id === saved.id).code, intervened ? "8N999" : "8N088");
    assert.equal(Boolean(f.state.draft?.needsSelection), intervened);
    if (intervened) assert.equal(f.api.readSeatNumberDraft().value, "088");
  }
});

test("resuming a selected chair recognizes its unchanged suggestion and never treats a manual value as automatic", () => {
  for (const changedTarget of [false, true]) {
    for (const value of ["-009", "087", "B-087"]) {
      const f = numberDraftFixture();
      const typed = value !== "-009";
      f.state.draft = { ...f.points[1], id: null, spotId: "p2", pickedSpot: true, zone: "8S",
        keepZone: true, autoSuggestedSuffix: "-009" };
      f.ui.register.value = value;
      f.api.rememberSeatNumberDraft();
      if (changedTarget) f.points[1].y += 4;
      f.reload();
      const saved = f.api.readSeatNumberDraft();
      assert.equal(saved.autoSuggestedSuffix, typed ? undefined : "-009");
      f.api.resumeSeatNumberDraft(saved);
      assert.equal(Boolean(f.state.draft.needsSelection), changedTarget);
      assert.equal(f.state.draft.autoSuggestedSuffix, typed ? undefined : "-009");
      assert.equal(f.ui.register.value, value);
      assert.equal(f.ui.register.inputMode, value === "B-087" ? "text" : "numeric");
    }
  }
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
      assert.equal(f.state.draft.needsSelection, true);
      assert.equal(f.state.draft.spotId, undefined);
      assert.equal(f.ui.register.value, "490");
      assert.match(f.messages.at(-1), /다시 선택/);
      assert.ok(f.api.storeSeatNumber(f.state, f.state.draft, "8N490", "8N", "new-id").error);
    }
  }
});

test("a claimed target retains its input and chosen zone across reloads and a different free chair", () => {
  for (const original of [true, false]) {
    const f = numberDraftFixture();
    f.state.draft = { original: original ? { ...f.original } : undefined, id: original ? f.original.id : null,
      zone: "8S", pickedSpot: true, spotId: "p2", x: 7, y: 6 };
    f.api.rememberSeatNumberDraft();
    f.state.seats.push({ id: "peer", code: "8N50", spotId: "p2", x: 7, y: 6 });
    for (let n = 0; n < 2; n++) {
      f.reload();
      f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
      assert.equal(f.state.draft.needsSelection, true);
      assert.equal(f.api.readSeatNumberDraft().zone, "8S");
      assert.equal(f.ui.register.value, "490");
    }
    const next = { id: "new-chair", zone: "8N", x: 9, y: 8 };
    f.points.push(next);
    f.api.pickSeatLocation(next, "touch");
    assert.equal(f.state.draft.spotId, next.id);
    assert.equal(f.ui.register.value, "490");
    assert.equal(f.api.readSeatNumberDraft().zone, "8S");
    assert.equal(f.state.draft.id, original ? f.original.id : null);
    const id = f.state.draft.id ?? "new-id";
    assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8S490", "8S", id), undefined);
    assert.equal(f.state.seats.find(s => s.id === id).spotId, next.id);
    assert.equal(f.state.seats.find(s => s.id === "peer").code, "8N50");
  }
});

test("recovery of a changed registration requires selecting its latest number before editing the same ID", () => {
  const f = numberDraftFixture();
  f.api.rememberSeatNumberDraft();
  f.original.code = "8N51";
  f.reload();
  f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
  f.api.pickSeatLocation(f.points[1], "touch");
  assert.equal(f.state.draft.needsSelection, true);
  assert.equal(f.state.draft.original.code, "8N49");
  f.api.editSeat(f.original);
  assert.equal(f.state.draft.id, "one");
  assert.equal(f.state.draft.original.code, "8N51");
  assert.equal(f.ui.register.value, "490");
  f.original.code = "8N52";
  assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8N490", "8N", "one").reselect, true);
  assert.equal(f.original.code, "8N52");
});

test("a deleted registration can be recreated on an explicitly chosen chair only while its old ID is missing", () => {
  const f = numberDraftFixture();
  f.api.rememberSeatNumberDraft();
  f.state.seats = [];
  f.reload();
  f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
  assert.match(f.messages.at(-1), /삭제.*새 번호/);
  f.api.pickSeatLocation(f.points[1], "touch");
  assert.equal(f.state.draft.id, null);
  assert.equal(f.state.draft.createFromDeleted, true);
  assert.equal(f.ui.register.value, "490");
  f.reload();
  f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
  f.state.seats.push(f.original);
  assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8N490", "8N", "new-id").reselect, true);
  assert.equal(f.state.seats.length, 1);
  f.reload();
  f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
  f.api.pickSeatLocation(f.points[1], "touch");
  assert.equal(f.state.draft.needsSelection, true);
  f.api.editSeat(f.original);
  assert.equal(f.state.draft.id, "one");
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

test("switching from a modified registration to a different pin or free chair never carries the first registration", () => {
  const f = numberDraftFixture(), before = { ...f.original };
  const peer = { id: "peer", spotId: "p3", code: "8S70", zone: "8S", x: 24, y: 8 };
  f.state.seats.push(peer);
  f.api.editSeat(f.original);
  f.api.pickSeatLocation(f.points[0], "touch");
  assert.equal(f.ui.register.value, "490");
  for (const source of ["list", "map"]) {
    f.api.editSeat(peer, source);
    assert.equal(f.ui.register.value, "70");
    assert.equal(f.state.draft.id, peer.id);
    f.ui.register.value = "700";
    f.api.editSeat(f.original, source);
    assert.equal(f.ui.register.value, "49");
    assert.equal(f.state.draft.id, f.original.id);
  }
  f.api.pickSeatLocation(f.points[1], "touch");
  assert.equal(f.state.draft.id, null);
  assert.equal(f.state.draft.original, undefined);
  assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8N1", "8N", "new"), undefined);
  assert.deepEqual(f.state.seats[0], before);
  assert.equal(f.state.seats.find(s => s.id === "new").spotId, "p2");
});

test("registered and free desk surfaces select their chair, with direct chair hits taking priority", () => {
  const f = numberDraftFixture(), occupiedDesk = { kind: "desk", spotId: "p1" };
  f.api.pickSeatLocation({ desk: { kind: "desk", spotId: "p2" } }, "touch");
  assert.equal(f.state.draft.spotId, "p2");
  f.api.pickSeatLocation({ desk: occupiedDesk }, "mouse");
  assert.equal(f.state.draft.id, f.original.id);
  f.api.pickSeatLocation({ desk: occupiedDesk, chair: f.points[1] }, "touch");
  assert.equal(f.state.draft.spotId, "p2");
  assert.equal(f.state.draft.original, undefined);
});

test("moving a registered number requires an explicit choice, persists across reloads and saves only its own record", () => {
  const f = numberDraftFixture();
  const before = { ...f.original };
  const unconfirmed = { ...f.state.draft, ...f.points[1], id: f.original.id, spotId: "p2", pickedSpot: true };
  assert.ok(f.api.storeSeatNumber(f.state, unconfirmed, "8N490", "8N", f.original.id).error);
  f.api.startSeatLocationChange();
  assert.equal(f.state.draft.needsSelection, true);
  for (const waiting of [true, false]) {
    if (!waiting) f.api.pickSeatLocation(f.points[1], "touch");
    f.reload();
    f.api.resumeSeatNumberDraft(f.api.readSeatNumberDraft());
    assert.equal(f.state.draft.requestLocationChange, true);
    assert.equal(Boolean(f.state.draft.needsSelection), waiting);
    assert.equal(f.ui.register.value, "490");
    assert.deepEqual(f.state.seats[0], before);
  }
  assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8N490", "8N", f.original.id), undefined);
  assert.equal(f.state.seats.length, 1);
  assert.equal(f.state.seats[0].spotId, "p2");
});

test("a legacy area registration accepts its first real chair without creating a second registration", () => {
  const f = numberDraftFixture();
  f.state.seats = [{ id: "legacy", zone: "8N", code: "8N70", areaId: "area" }];
  f.api.editSeat(f.state.seats[0]);
  f.api.pickSeatLocation(f.points[1], "mouse");
  assert.equal(f.ui.register.value, "70");
  assert.equal(f.state.draft.id, "legacy");
  assert.equal(f.api.storeSeatNumber(f.state, f.state.draft, "8N70", "8N", "legacy"), undefined);
  assert.equal(f.state.seats.length, 1);
  assert.equal(f.state.seats[0].spotId, "p2");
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
