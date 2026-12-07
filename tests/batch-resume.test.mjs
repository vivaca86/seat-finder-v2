import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../batch-entry.js", import.meta.url), "utf8");
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const zoneControls = app.slice(app.indexOf("function keepInputFocusOnPress("), app.indexOf("keepInputFocusOnPress(ui.searchZoneToggle")) +
  app.slice(app.indexOf("function renderEditorZoneToggle("), app.indexOf("function updateRegisterNumber("));
const noop = () => {};

function fixture() {
  const data = new Map(), nodes = new Map(), warnings = new Set();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key) };
  const state = { floor: "8", seats: [], mode: "register" }, auth = { canEdit: true, status: "ready" };
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: "", addEventListener(type, fn) { this[type] = fn; },
      setAttribute(name, value) { this[name] = value; },
      dispatchEvent(event) { this[event.type](event); },
      get selectedIndex() { return this.options.findIndex(o => o.value === this.value); },
      set selectedIndex(index) { this.value = this.options[index].value; },
      replaceChildren(...options) { this.options = options; },
      showModal() { this.open = true; }, close() { this.open = false; }, reset: noop, focus: noop });
    return nodes.get(id);
  };
  const server = { seats: [], revision: 225 };
  const api = runInNewContext(zoneControls + source + `
    bindBatchEntry();
    ({start: () => startBatchEntry({preventDefault(){}}), pick: registerBatchSpot,
      read: readBatchDraft, resume: resumeBatchDraft, undo: rewindBatchRegistration, render: renderBatchEntry})
  `, {
    document: { getElementById: get }, state, seatSync: auth, ui: { canvas: get("canvas"), editorMore: get("editor-more") },
    window: { sessionStorage: storage, addEventListener: (_, fn) => warnings.add(fn),
      removeEventListener: (_, fn) => warnings.delete(fn) },
    crypto: { randomUUID }, floors: new Map([["8", { zones: ["8N", "8S"] }]]), Event,
    Option: class { constructor(text, value) { this.value = value; } },
    setActiveFloor: f => { state.floor = f; }, changeMode: mode => { state.mode = mode; },
    codeText: s => s.normalize("NFKC").trim().toUpperCase(), codeKey: s => s.replace(/[\s-]/g, "").toUpperCase(),
    seatPrefix: /^([1-9]\d*)[ -]*([NS])/,
    checkedCode(value, zone) {
      const codeZone = value.match(/^8[NS]/)?.[0] ?? zone;
      const code = /^8[NS]/.test(value) ? value : codeZone + value;
      return code.length <= 48 ? { code, zone: codeZone } : { error: "좌석 번호가 너무 깁니다." };
    },
    storeSeatNumber(layout, draft, code, zone, id) {
      if (layout.seats.some(s => s.code === code)) return { error: "이미 등록된 좌석 번호입니다." };
      if (layout.seats.some(s => s.spotId === draft.spotId)) return { error: "이 좌석 점은 이미 등록되어 있습니다." };
      layout.seats.push({ id, code, zone, spotId: draft.spotId });
    },
    updateSeatData: async fn => {
      const failure = server.failNext;
      delete server.failNext;
      if (failure === "before-commit") return { error: "공유 저장에 연결되면 다시 저장하세요.", retryable: true };
      const result = fn(server);
      if (result?.error) return result;
      if (!result?.alreadyRegistered) server.revision++;
      if (failure === "after-commit") throw Error("응답 연결이 끊어졌습니다.");
      return { ...result, record: { revision: server.revision } };
    },
    renderRegister: noop, renderRegistered: noop, renderPins: noop, showMessage: noop, rememberRegisteredNumber: noop,
    markRecentRegistration: id => { state.recentSeatId = id; },
    setBusy: b => { state.busy = b; },
    hasActiveEditorTool: () => Boolean(state.draft || state.batch || state.spotEdit || state.layoutEdit || state.photoEdit)
  });
  const start = () => { get("batch-list").value = "11\n12\n13"; api.start(); };
  const reload = () => { state.mode = "find"; state.floor = "6"; state.batch = null; state.seats = [...server.seats]; };
  return { api, data, get, storage, warnings, state, auth, server, start, reload };
}

test("starting a new batch requires a valid list in the online seat registration workspace", () => {
  const f = fixture(), button = f.get("batch-open"), dialog = f.get("batch-dialog");
  const menu = f.get("editor-more");
  menu.open = true;
  f.api.render();
  assert.equal(button.hidden || button.disabled, false);
  button.click();
  assert.equal(dialog.open, true);
  for (const text of ["", "8N15,8N15"]) {
    f.get("batch-list").value = text;
    f.api.start();
    assert.equal(dialog.open, true);
    assert.equal(f.api.read(), null);
  }
  f.get("batch-close").click();
  assert.equal(menu.open, true);
  button.click();
  f.get("batch-list").value = "8N15,8S22";
  f.auth.status = "offline";
  f.api.start();
  assert.equal(f.api.read(), null);
  f.auth.status = "ready";
  f.api.start();
  assert.deepEqual(Array.from(f.state.batch.list), ["8N15", "8S22"]);
  assert.equal(f.state.batch.mode, undefined);
  assert.equal(dialog.open || menu.open, false);
  assert.equal(f.server.revision, 225);
});

test("hidden and disabled list entries cannot start a batch after an editor state change", () => {
  for (const [key, value, hidden] of [
    ["mode", "find", true], ["canEdit", false, true], ["draft", {}, true], ["layoutEdit", {}, true],
    ["photoEdit", {}, true], ["spotEdit", {}, true], ["busy", true, false], ["status", "offline", false]
  ]) {
    const f = fixture(), button = f.get("batch-open");
    const target = key in f.auth ? f.auth : f.state;
    target[key] = value;
    f.api.render();
    assert.equal(button.hidden, hidden);
    assert.equal(button.disabled, true);
    button.click();
    assert.ok(!f.get("batch-dialog").open);
    f.start();
    assert.equal(f.api.read(), null);
  }
});

test("batch resumes the same floor, zone and next number after login; skip, undo and finish update the checkpoint", async () => {
  const f = fixture();
  f.start();
  f.get("batch-zone").value = "8S";
  f.get("batch-zone").change();
  await f.api.pick({ id: "chair1", zone: "8N" });
  assert.equal(f.state.recentSeatId, f.server.seats[0].id);
  f.get("batch-skip").click();
  f.reload();
  f.auth.canEdit = false;
  f.api.resume(f.api.read());
  assert.equal(f.state.batch, null);
  f.auth.canEdit = true;
  f.api.resume(f.api.read());
  assert.equal(f.state.floor, "8");
  assert.equal(f.state.batch.list[f.state.batch.index], "13");
  assert.equal(f.get("batch-zone").value, "8S");
  assert.equal(f.state.batch.saved, 1);
  await f.api.pick({ id: "chair2", zone: "8N" });
  assert.deepEqual(f.server.seats.map(s => s.code), ["8S11", "8S13"]);
  assert.equal(f.api.read(), null);
  f.api.undo(f.server.revision);
  assert.equal(f.api.read().index, 2);
  f.get("batch-stop").click();
  assert.equal(f.api.read(), null);
});

function resumeLegacySequence(f, value = "009", zone = "8S") {
  f.storage.setItem("seat-finder-v2:batch-draft:1", JSON.stringify({
    mode: "sequence", floor: "8", zone, nextCode: value, index: 0, saved: 0, pendingId: null, last: null
  }));
  f.reload();
  f.api.resume(f.api.read());
  assert.equal(f.state.batch.mode, "sequence");
}

function editNext(f, suffix) {
  const number = f.get("batch-number");
  number.value = suffix;
  number.input();
}

const chair = id => ({ id, zone: "8N", x: 10, y: 20 });

test("the one-tap zone control preserves edited digits in a resumed numeric batch; lists keep their diagram zone choice", () => {
  const f = fixture(), button = f.get("batch-zone-toggle");
  f.start();
  f.api.render();
  assert.equal(button.hidden, true);
  assert.equal(f.get("batch-zone").options.length, 3);
  f.get("batch-stop").click();
  resumeLegacySequence(f, "015", "8N");
  editNext(f, "00072");
  f.api.render();
  assert.equal(button.hidden, false);
  assert.equal(button.textContent, "8N");
  button.click();
  assert.deepEqual([f.api.read().zone, f.api.read().nextCode, button.textContent], ["8S", "00072", "8S"]);
  assert.equal(f.server.revision, 225);
});

test("consecutive registration uses the fixed zone and preserves padding when a suggested number is edited", async () => {
  const f = fixture();
  resumeLegacySequence(f);
  await f.api.pick(chair("first"));
  assert.equal(f.state.batch.nextCode, "010");
  editNext(f, "027");
  assert.equal(f.api.read().nextCode, "027");
  await f.api.pick(chair("second"));
  assert.deepEqual(f.server.seats.map(s => [s.code, s.zone, s.spotId]), [
    ["8S009", "8S", "first"], ["8S027", "8S", "second"]
  ]);
  assert.equal(f.state.batch.nextCode, "028");
  assert.equal(f.state.batch.saved, 2);
  assert.equal(f.state.batch.index, 2);

  f.reload();
  f.api.resume(f.api.read());
  assert.equal(f.state.floor, "8");
  assert.equal(f.state.batch.nextCode, "028");
  assert.equal(f.state.batch.zone, "8S");
  assert.equal(f.state.batch.saved, 2);
  f.get("batch-stop").click();
  assert.equal(f.api.read(), null);
});

test("a duplicate number or occupied chair leaves the consecutive proposal unchanged and preserves the occupant", async () => {
  const f = fixture();
  resumeLegacySequence(f);
  const occupied = { id: "existing", spotId: "already-occupied", code: "8S009", zone: "8S" };
  f.server.seats.push(occupied);
  await f.api.pick(chair("free-chair"));
  assert.equal(f.state.batch.nextCode, "009");
  assert.deepEqual([f.state.batch.index, f.state.batch.saved, f.server.revision], [0, 0, 225]);
  editNext(f, "015");
  await f.api.pick(chair("already-occupied"));
  assert.equal(f.state.batch.nextCode, "015");
  assert.deepEqual([f.state.batch.index, f.state.batch.saved, f.server.revision], [0, 0, 225]);
  assert.deepEqual(f.server.seats, [occupied]);
  await f.api.pick(chair("free-chair"));
  assert.equal(f.state.batch.nextCode, "016");
  assert.deepEqual(f.server.seats.map(s => [s.spotId, s.code]), [["already-occupied", "8S009"], ["free-chair", "8S015"]]);
});

test("consecutive numbers handle digit strings beyond integer precision and stop proposing at the seat code limit", async () => {
  const f = fixture();
  resumeLegacySequence(f, "0009007199254740992");
  await f.api.pick(chair("large"));
  assert.equal(f.state.batch.nextCode, "0009007199254740993");
  editNext(f, "12B");
  await f.api.pick(chair("invalid"));
  assert.deepEqual([f.server.seats.length, f.state.batch.nextCode, f.state.batch.saved], [1, "12B", 1]);
  editNext(f, "9".repeat(46)); // A two-character zone plus this suffix reaches the 48-character limit.
  await f.api.pick(chair("last-valid"));
  assert.equal(f.server.seats[1].code, "8S" + "9".repeat(46));
  assert.equal(f.state.batch.nextCode, "");
  await f.api.pick(chair("needs-number"));
  assert.equal(f.state.batch.saved, 2);
  editNext(f, "001");
  await f.api.pick(chair("needs-number"));
  assert.equal(f.state.batch.nextCode, "002");
});

test("undo of the registered revision restores its exact suffix and zone after the operator changed the next proposal", async () => {
  const f = fixture();
  resumeLegacySequence(f, "027");
  await f.api.pick(chair("first"));
  const savedRevision = f.server.revision;
  editNext(f, "054");
  f.get("batch-zone").value = "8N";
  f.get("batch-zone").change();
  f.api.undo(savedRevision - 1);
  assert.deepEqual([f.state.batch.nextCode, f.state.batch.zone, f.state.batch.saved], ["054", "8N", 1]);
  // Simulate the floor undo committing before it notifies the batch controller.
  f.server.seats = [];
  f.api.undo(savedRevision);
  const draft = f.api.read();
  assert.deepEqual([draft.nextCode, draft.zone, draft.index, draft.saved], ["027", "8S", 0, 0]);
  await f.api.pick(chair("replacement"));
  assert.deepEqual(f.server.seats.map(s => [s.code, s.spotId]), [["8S027", "replacement"]]);
});

test("pending consecutive registration resumes from the committed seat on login or retry, without writing a second seat", async () => {
  for (const visibleOnResume of [true, false]) {
    const f = fixture();
    resumeLegacySequence(f, "010", "8N");
    const checkpoint = f.api.read();
    const id = randomUUID();
    checkpoint.pendingId = id;
    // The saved seat establishes which number actually committed.
    const committed = { id, code: "8S029", zone: "8S", spotId: "first" };
    f.server.seats.push(committed);
    f.reload();
    if (!visibleOnResume) f.state.seats = [];
    f.auth.canEdit = false;
    f.api.resume(checkpoint);
    assert.equal(f.state.batch, null);
    f.auth.canEdit = true;
    f.api.resume(checkpoint);
    if (!visibleOnResume) await f.api.pick(chair("different-chair"));
    const next = f.api.read();
    assert.deepEqual([next.nextCode, next.zone, next.index, next.saved, next.pendingId], ["030", "8S", 1, 1, null]);
    assert.deepEqual(f.server.seats, [committed]);
    assert.equal(f.server.revision, 225);
  }
});

test("editing the proposal after an interrupted save keeps its pending identity and retries the actual outcome once", async () => {
  for (const failure of ["before-commit", "after-commit"]) {
    const f = fixture();
    resumeLegacySequence(f, "009");
    f.server.failNext = failure;
    await f.api.pick(chair("original"));
    const pendingId = f.api.read().pendingId;
    assert.ok(pendingId);
    assert.deepEqual([f.state.batch.nextCode, f.state.batch.saved], ["009", 0]);
    editNext(f, "027");
    f.reload();
    f.state.seats = []; // Initial watch hasn't delivered the latest floor yet.
    f.api.resume(f.api.read());
    assert.deepEqual([f.state.batch.nextCode, f.state.batch.pendingId], ["027", pendingId]);
    await f.api.pick(chair("retry"));
    const committedPreviously = failure === "after-commit";
    assert.deepEqual(f.server.seats, [{
      id: pendingId, zone: "8S", code: committedPreviously ? "8S009" : "8S027",
      spotId: committedPreviously ? "original" : "retry"
    }]);
    assert.deepEqual([f.state.batch.nextCode, f.state.batch.saved, f.state.batch.pendingId, f.server.revision],
      [committedPreviously ? "010" : "028", 1, null, 226]);
  }
});

test("a reload before the transaction acknowledgement neither double-counts nor reassigns an already committed seat", async () => {
  for (const visibleOnResume of [true, false]) {
    const f = fixture();
    f.start();
    const checkpoint = f.api.read();
    const id = randomUUID();
    checkpoint.pendingId = id;
    f.server.seats.push({ id, code: "8N11", spotId: "original" });
    f.reload();
    if (!visibleOnResume) f.state.seats = [];
    f.api.resume(checkpoint);
    if (!visibleOnResume) await f.api.pick({ id: "other", zone: "8N" });
    assert.equal(f.state.batch.index, 1);
    assert.equal(f.state.batch.saved, 1);
    assert.equal(f.api.read().pendingId, null);
    assert.deepEqual(f.server.seats, [{ id, code: "8N11", spotId: "original" }]);
  }
});

test("batch refuses a malformed checkpoint and warns before leaving when tab storage fails", () => {
  const f = fixture();
  f.start();
  const [key] = f.data.keys();
  f.storage.setItem(key, JSON.stringify({ ...f.api.read(), pendingId: { unexpected: true } }));
  assert.equal(f.api.read(), null);
  f.storage.setItem = () => { throw Error("Storage unavailable"); };
  f.get("batch-skip").click();
  assert.equal(f.warnings.size, 1);
  f.get("batch-stop").click();
  assert.equal(f.warnings.size, 0);
});
