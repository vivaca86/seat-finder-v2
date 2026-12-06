import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../batch-entry.js", import.meta.url), "utf8");
const noop = () => {};

function fixture() {
  const data = new Map(), nodes = new Map(), warnings = new Set();
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key) };
  const state = { floor: "8", seats: [], mode: "register" }, auth = { canEdit: true, status: "ready" };
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, { value: "", addEventListener(type, fn) { this[type] = fn; },
      close: noop, replaceChildren: noop, focus: noop });
    return nodes.get(id);
  };
  const server = { seats: [], revision: 225 };
  const api = runInNewContext(source + `
    bindBatchEntry();
    ({start: () => startBatchEntry({preventDefault(){}}), pick: registerBatchSpot,
      read: readBatchDraft, resume: resumeBatchDraft, undo: rewindBatchRegistration})
  `, {
    document: { getElementById: get }, state, seatSync: auth, ui: { canvas: get("canvas") },
    window: { sessionStorage: storage, addEventListener: (_, fn) => warnings.add(fn),
      removeEventListener: (_, fn) => warnings.delete(fn) },
    crypto: { randomUUID }, floors: new Map([["8", { zones: ["8N", "8S"] }]]), Option: class {},
    setActiveFloor: f => { state.floor = f; }, changeMode: mode => { state.mode = mode; },
    codeText: s => s.trim(), codeKey: s => s, seatPrefix: /^8[NS]/, checkedCode: (value, zone) => ({ code: zone + value, zone }),
    storeSeatNumber(layout, draft, code, zone, id) {
      if (layout.seats.some(s => s.code === code)) return { error: "이미 등록된 좌석 번호입니다." };
      layout.seats.push({ id, code, zone, spotId: draft.spotId });
    },
    updateSeatData: async fn => {
      const result = fn(server);
      if (result?.error) return result;
      if (!result?.alreadyRegistered) server.revision++;
      return { ...result, record: { revision: server.revision } };
    },
    renderRegister: noop, renderRegistered: noop, renderPins: noop, showMessage: noop,
    setBusy: b => { state.busy = b; }, hasActiveEditorTool: () => Boolean(state.batch)
  });
  const start = () => { get("batch-list").value = "11\n12\n13"; api.start(); };
  const reload = () => { state.mode = "find"; state.floor = "6"; state.batch = null; state.seats = [...server.seats]; };
  return { api, data, get, storage, warnings, state, auth, server, start, reload };
}

test("batch resumes the same floor, zone and next number after login; skip, undo and finish update the checkpoint", async () => {
  const f = fixture();
  f.start();
  f.get("batch-zone").value = "8S";
  f.get("batch-zone").change();
  await f.api.pick({ id: "chair1", zone: "8N" });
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
