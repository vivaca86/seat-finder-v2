import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const src = readFileSync(new URL("../seat-sync.js", import.meta.url), "utf8");
const receive = src.slice(src.indexOf("function receiveSeatSync"), src.indexOf("function setSeatEditor"));
const connection = src.slice(src.indexOf("const seatStoreUrl"), src.indexOf("function startSeatSync"));
function fixture(load, online = true) {
  const state = { records: new Map(), store: null }, network = { onLine: online }, timers = new Map();
  const api = runInNewContext(receive + connection + "\nloadSeatStore = load; ({ connectSeatStore });", {
    load, seatSync: state, navigator: network, renderUpdatedSeatData() {}, renderSeatSync() {},
    setTimeout(fn, ms) { const key = {}; timers.set(key, { fn, ms }); return key; },
    clearTimeout(key) { timers.delete(key); }
  });
  return { ...api, network, state, timers };
}

test("an online signal can retry immediately without duplicating imports, timers or subscriptions", async () => {
  let finish, attempts = 0, watched = 0;
  const store = { watchLayouts(fn) { watched++; fn({ status: "ready", records: new Map([["8", { revision: 3 }]]) }); return () => {}; } };
  const f = fixture(() => {
    if (++attempts === 1) throw Error("download failed");
    return new Promise(resolve => { finish = resolve; });
  });
  await f.connectSeatStore();
  assert.equal(f.state.status, "unavailable");
  assert.deepEqual([...f.timers.values()].map(t => t.ms), [1000]);
  const retry = f.connectSeatStore();
  await f.connectSeatStore();
  finish(store);
  await retry;
  await f.connectSeatStore();
  assert.equal(attempts, 2);
  assert.equal(watched, 1);
  assert.equal(f.state.status, "ready");
  assert.equal(f.timers.size, 0);
});

test("offline startup postpones imports and a terminal listener loss preserves data until the new server snapshot", async () => {
  let started = 0, stopped = 0, notify;
  const f = fixture(() => ({ watchLayouts(fn) { started++; notify = fn; return () => { stopped++; }; } }), false);
  await f.connectSeatStore();
  assert.equal(f.state.status, "offline");
  assert.equal(f.timers.size, 0);
  f.network.onLine = true;
  await f.connectSeatStore();
  const first = notify;
  first({ status: "ready", records: new Map([["6", { revision: 42 }], ["8", { revision: 14 }]]) });
  const received = f.state.lastReceivedAt;
  first({ status: "unavailable", records: new Map() });
  assert.equal(f.state.records.size, 2);
  assert.equal(stopped, 1);
  assert.equal(f.state.lastReceivedAt, received);
  await [...f.timers.values()][0].fn();
  assert.equal(started, 2);
  first({ status: "ready", records: new Map() });
  notify({ status: "starting", records: new Map() });
  assert.equal(f.state.records.get("6").revision, 42);
  notify({ status: "ready", records: new Map([["6", { revision: 41 }]]) });
  assert.equal(f.state.records.get("6").revision, 42);
  assert.equal(f.state.records.has("8"), false);
  assert.equal(f.timers.size, 0);
});
