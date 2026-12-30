import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../activity-log.js", import.meta.url), "utf8");
const settle = () => new Promise(resolve => setImmediate(resolve));

class Node extends EventTarget {
  hidden = false;
  open = false;
  children = [];
  dataset = {};
  textContent = "";
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event("close")); }
  click() { this.dispatchEvent(new Event("click")); }
}

function fixture() {
  const ids = ["open", "dialog", "list", "status", "refresh", "more", "close", "delivery"];
  const ui = Object.fromEntries(ids.map(id => [id, new Node()]));
  const document = Object.assign(new EventTarget(), {
    hidden: false, getElementById: id => ui[id.slice("activity-".length)], createElement: () => new Node()
  });
  const timers = new Map();
  let time = 0, handle = 0, uuid = 0;
  const writes = [], reads = [];
  const store = {
    writeActivityEvents: async events => { writes.push(Array.from(events)); },
    listActivityPage: async cursor => { reads.push(cursor); return { entries: [], cursor: null }; }
  };
  const context = {
    state: { mode: "find" }, seatSync: { store, canEdit: false },
    window: new EventTarget(), document, crypto: { randomUUID: () => "event-" + ++uuid },
    navigator: { onLine: true },
    setTimeout(fn, ms) { timers.set(++handle, { fn, at: time + ms }); return handle; },
    clearTimeout(id) { timers.delete(id); }
  };
  runInNewContext(script, context);
  const tick = async ms => {
    const end = time + ms;
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      const [id, { at, fn }] = next;
      timers.delete(id); time = at;
      fn();
      await settle();
    }
    time = end;
  };
  const enter = () => { context.state.mode = "register"; context.seatSync.canEdit = true; };
  return { ...context, ui, tick, writes, reads, store, timers, enter };
}

test("recording stays off the input path and queues only allowed action fields", async () => {
  const f = fixture();
  const { record } = f.seatActivity;
  record("search", "8N12");
  record("search_miss", "7S99");
  record("edit_open");
  record("auth_failure");
  for (const entry of [["auth_success"], ["auth_failure", "secret"], ["search", "free text"],
    ["search", "8n4"], ["search_miss", "1234"], ["unknown"]]) record(...entry);
  await settle();
  assert.equal(f.timers.size, 1);
  assert.equal(f.writes.length + f.reads.length, 0);
  await f.tick(1000);
  assert.deepEqual(f.writes[0].map(e => e.kind), ["search", "search_miss", "auth_failure"]);
  assert.deepEqual(f.writes[0].map(e => e.seat), ["8N12", "7S99", undefined]);
  assert.deepEqual(Object.keys(f.writes[0][2]).sort(), ["at", "id", "kind"]);
  assert.equal(new Set(f.writes[0].map(e => e.id)).size, 3);
  assert.equal(f.timers.size, 0);
});

test("queue is bounded offline, flushes in batches, and retains IDs on retry", async () => {
  const f = fixture();
  f.navigator.onLine = false;
  for (let i = 1; i <= 140; i++) f.seatActivity.record("search", "9S" + i);
  assert.equal(f.timers.size, 0);
  f.navigator.onLine = true;
  const attempts = [];
  const send = f.store.writeActivityEvents;
  f.store.writeActivityEvents = async events => {
    attempts.push(events[0].id);
    if (attempts.length === 1) throw Error("temporarily offline");
    await send(events);
  };
  f.window.dispatchEvent(new Event("online"));
  await f.tick(10000);
  assert.deepEqual(f.writes.map(batch => batch.length), [20, 20, 20, 20]);
  assert.equal(f.writes[0][0].seat, "9S61");
  assert.match(f.ui.delivery.textContent, /60건/);
  assert.equal(attempts[0], attempts[1]);
  assert.equal(f.timers.size, 0);
});

test("background flush is not duplicated, unavailable logging eventually stops retrying", async () => {
  const f = fixture();
  let calls = 0;
  f.store.writeActivityEvents = async () => { calls++; throw Error(); };
  f.seatActivity.record("auth_failure");
  f.document.hidden = true;
  f.document.dispatchEvent(new Event("visibilitychange"));
  f.window.dispatchEvent(new Event("pagehide"));
  await settle();
  await f.tick(60000);
  assert.equal(calls, 3);
  assert.equal(f.ui.delivery.hidden, false);
  assert.match(f.ui.delivery.textContent, /1건/);
  assert.equal(f.timers.size, 0);
  assert.equal(f.reads.length, 0);
});

test("editors see Seoul timestamps, search or edit targets, and results on each activity page", async () => {
  const f = fixture();
  f.ui.open.click();
  assert.equal(f.ui.dialog.open, false);
  assert.equal(f.reads.length, 0);
  f.enter();
  const at = Date.parse("2026-12-08T15:04:05Z");
  f.store.listActivityPage = async cursor => {
    f.reads.push(cursor);
    return cursor
      ? { entries: [{ kind: "auth_failure", at }, { kind: "search_miss", seat: "7S99", at }], cursor: null }
      : { entries: [{ kind: "search", seat: "8N12", at }, { kind: "edit_open", at }, { kind: "auth_success", at }], cursor: "older" };
  };
  const rows = () => f.ui.list.children.map(row => row.children.map(node => (node.textContent ?? node).trim()).join(" "));
  const date = "2026-12-09 00:04:05";
  f.ui.open.click();
  await settle();
  assert.deepEqual(rows(), [
    date + " - 8N12 - 성공",
    date + " - 편집 접근 - 성공"
  ]);
  assert.equal(f.ui.more.hidden, false);
  f.ui.more.click();
  await settle();
  assert.equal(f.ui.more.hidden, true);
  assert.deepEqual(rows(), [
    date + " - 편집 접근 - 실패",
    date + " - 7S99 - 실패"
  ]);
  f.ui.refresh.click();
  await settle();
  assert.deepEqual(f.reads, [null, "older", null]);
  f.ui.close.click();
  assert.equal(f.ui.dialog.open, false);
  assert.equal(f.ui.list.children.length, 0);
});

test("closing or losing the grant discards a late response, and errors leave an explicit retry", async () => {
  const f = fixture();
  f.enter();
  let release;
  f.store.listActivityPage = () => new Promise(resolve => { release = resolve; });
  f.ui.open.click();
  f.seatActivity.close();
  f.store.listActivityPage = async () => { throw Error("temporarily unavailable"); };
  f.ui.open.click();
  release({ entries: [{ at: Date.now(), kind: "search", seat: "9S1" }], cursor: "stale" });
  await settle();
  assert.equal(f.ui.list.children.length, 0);
  assert.match(f.ui.status.textContent, /다시 시도/);
  assert.equal(f.ui.refresh.disabled, false);
  f.store.listActivityPage = () => new Promise(resolve => { release = resolve; });
  f.ui.refresh.click();
  f.seatSync.canEdit = false;
  release({ entries: [{ at: Date.now(), kind: "edit_open" }], cursor: null });
  await settle();
  assert.equal(f.ui.dialog.open, false);
  assert.equal(f.ui.list.children.length, 0);
  assert.equal(f.ui.status.textContent, "");
});

test("a log read permission error clears previously visible records without changing the editor session", async () => {
  const f = fixture();
  f.enter();
  f.state.draft = { code: "8N12" };
  f.store.listActivityPage = async () => ({ entries: [{ at: Date.now(), kind: "auth_success" }], cursor: "more" });
  f.ui.open.click();
  await settle();
  assert.equal(f.ui.list.children.length, 1);
  f.store.listActivityPage = async () => { throw Object.assign(Error(), { code: "permission-denied" }); };
  f.ui.refresh.click();
  await settle();
  assert.equal(f.ui.list.children.length, 0);
  assert.equal(f.ui.more.hidden, true);
  assert.match(f.ui.status.textContent, /조회할 권한/);
  assert.equal(f.ui.dialog.open, true);
  assert.equal(f.seatSync.canEdit, true);
  assert.equal(f.state.mode, "register");
  assert.equal(f.state.draft.code, "8N12");
});
