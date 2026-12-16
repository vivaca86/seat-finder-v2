import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { reviewFixture } from "./review-fixture.mjs";

const source = ["review-catalog.js", "seat-review.js"]
  .map(file => readFileSync(new URL("../" + file, import.meta.url), "utf8")).join("\n");

class Control {
  listeners = new Map();
  children = [];
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  click() { if (!this.disabled) return this.listeners.get("click")?.(); }
  change(value) { this.value = value; return this.listeners.get("change")(); }
  replaceChildren(...items) { this.children = items; }
  append(item) { this.children.push(item); }
  focus() { this.focused = true; }
}

function fixture() {
  const controls = {};
  const getControl = name => controls[name] ??= new Control();
  getControl("panel").hidden = true;
  const document = {
    getElementById: id => getControl(id.replace("seat-review-", "")),
    createElement: () => new Control()
  };
  const plan = { objects: [], fromBoard: ({ x, y }) => ({ x: 2 * x, y: 2 * y }) };
  const floors = new Map(["2", "5", "6", "8", "9"].map(n => [n, { spots: [], plan }]));
  const state = { mode: "register", floor: "6", seats: [], objects: [], customSpots: [], removedSpotIds: [] };
  const watchers = [], writes = [];
  const store = {
    watchSeatReview(receive, fail) {
      const subscription = { receive, fail, stopped: false };
      watchers.push(subscription);
      return () => { subscription.stopped = true; };
    },
    acknowledgeSeatReview(id) {
      return new Promise((resolve, reject) => writes.push({ id, resolve, reject }));
    }
  };
  const mapView = {
    markers: [], isFloorOverview: true, plan,
    setReviewMarkers(markers, onPick, interactive) {
      this.markers = Array.from(markers);
      this.pick = onPick;
      this.interactive = interactive;
    },
    focusSeatDetail(location) { this.focus = location; }
  };
  const sync = () => app.seatReview.sync();
  const app = { document, state, mapView, floors, navigator: { onLine: true }, window: new EventTarget(), setTimeout, clearTimeout,
    ui: { editorMore: { querySelector: () => getControl("summary") } },
    Option: class { constructor(text, value) { Object.assign(this, { text, value }); } },
    seatSync: { canEdit: true, status: "ready", store }, smallScreen: { matches: true },
    setActiveFloor(number) { state.floor = number; return true; },
    renderRegister() {}, renderRegistered() {}, renderPins: sync,
    editSeat(seat) { state.draft = { ...seat }; sync(); },
    switchEditorWorkspace(on) { state.layoutEdit = on ? {} : null; },
    chooseLayoutRefs(refs) { state.layoutEdit.selected = refs; }
  };
  runInNewContext(source, app);
  app.loadPrivateReview({ payload: JSON.stringify(reviewFixture) });
  const open = () => controls.open.click();
  const ready = () => { open(); watchers.at(-1).receive([]); };
  const markerIds = () => mapView.markers.map(marker => marker.id);
  return { controls, state, watchers, writes, mapView, app, open, ready, sync, markerIds };
}

test("review is absent in the finder and before a permitted editor opens it", () => {
  const f = fixture();
  f.state.mode = "find";
  f.sync(); f.open();
  f.state.mode = "register";
  f.app.seatSync.canEdit = false;
  f.open();
  assert.equal(f.watchers.length, 0);
  assert.deepEqual(f.markerIds(), []);
  assert.equal(f.controls.panel.hidden, true);
  f.app.seatSync.canEdit = true;
  f.ready();
  assert.equal(f.markerIds().length, 5);
  f.state.mode = "find";
  f.sync();
  assert.ok(f.watchers[0].stopped);
  assert.equal(f.controls.panel.hidden, true);
  assert.deepEqual(f.markerIds(), []);
  f.watchers[0].receive([]);
  assert.deepEqual(f.markerIds(), []);
});

test("open, select and edit are read-only for review, and a draft keeps nearby markers visible", () => {
  const f = fixture();
  const seat = { id: "registration", code: "6S904", spotId: "spot-3", x: 19, y: 32 };
  f.state.seats.push(seat);
  f.open();
  assert.deepEqual(f.markerIds(), []);
  f.watchers[0].receive([]);
  f.mapView.pick("f6-s904");
  assert.equal(f.controls.detail.hidden, false);
  assert.match(f.controls.reason.textContent, /가상 의자 위치 확인/);
  const ids = f.markerIds();
  f.controls.edit.click();
  assert.deepEqual(f.state.draft, seat);
  assert.deepEqual(f.markerIds(), ids);
  assert.equal(f.mapView.interactive, false);
  assert.equal(f.controls.ack.disabled, true);
  f.controls.ack.click();
  assert.equal(f.writes.length, 0);
  f.state.draft = null;
  f.sync();
  assert.equal(f.controls.ack.disabled, false);
  assert.equal(f.markerIds().length, 5);
});

test("one explicit acknowledgement hides only that target after persistence and a failed save can retry", async () => {
  const f = fixture();
  f.ready();
  f.mapView.pick("f6-s904");
  const failedSave = f.controls.ack.click();
  f.controls.ack.click();
  assert.deepEqual(f.writes.map(write => write.id), ["f6-s904"]);
  assert.ok(f.markerIds().includes("f6-s904"));
  f.writes[0].reject(new Error("offline"));
  await failedSave;
  assert.ok(f.markerIds().includes("f6-s904"));
  assert.match(f.controls.message.textContent, /저장하지 못/);
  assert.equal(f.controls.ack.disabled, false);
  const retry = f.controls.ack.click();
  f.writes[1].resolve();
  await retry;
  assert.deepEqual(f.markerIds(), ["f6-n901", "f6-n902", "f6-n903", "f6-s905"]);
  assert.equal(f.controls.target.value, "");
  f.controls.close.click();
  f.open();
  f.watchers[1].receive(["f6-s904"]);
  assert.equal(f.markerIds().length, 4);
  assert.ok(!f.markerIds().includes("f6-s904"));
});

test("cross-floor choices focus the exact orphan desk and a remote acknowledgement clears the selection", () => {
  const f = fixture();
  f.ready();
  const desk = { id: "spare-desk", kind: "desk", x: 2, y: 9 };
  f.state.objects.push(desk);
  f.controls.target.change("f8-desk");
  assert.equal(f.state.floor, "8");
  assert.equal(f.controls.target.value, "f8-desk");
  assert.equal(f.mapView.focus.desk, desk);
  assert.equal(f.mapView.markers.length, 1);
  assert.equal(f.mapView.markers[0].selected, true);
  f.controls.edit.click();
  assert.deepEqual(Array.from(f.state.layoutEdit.selected, ref => ref.id), [desk.id]);
  f.watchers[0].receive(["f8-desk"]);
  assert.equal(f.controls.detail.hidden, true);
  assert.deepEqual(f.markerIds(), []);
  assert.equal(f.writes.length, 0);
});

test("stale callbacks and stale save completion cannot modify a reopened session", async () => {
  const f = fixture();
  f.ready();
  f.mapView.pick("f6-s904");
  const oldWrite = f.controls.ack.click();
  f.controls.close.click();
  f.ready();
  assert.ok(f.watchers[0].stopped);
  f.mapView.pick("f6-s905");
  f.watchers[0].receive(["f6-s905"]);
  f.watchers[0].fail(new Error("stale failure"));
  f.writes[0].resolve();
  await oldWrite;
  assert.deepEqual(f.markerIds(), ["f6-n901", "f6-n902", "f6-n903", "f6-s904", "f6-s905"]);
  assert.equal(f.controls.target.value, "f6-s905");
  assert.equal(f.controls.message.hidden, true);
  f.watchers[1].receive(["f6-s904", "f6-s905"]);
  assert.equal(f.controls.detail.hidden, true);
  assert.equal(f.markerIds().length, 3);
});

test("failed initial read offers reconnection and avoids displaying unverified remaining targets", () => {
  const f = fixture();
  f.open();
  f.watchers[0].fail(new Error("offline"));
  assert.equal(f.controls.retry.hidden, false);
  assert.deepEqual(f.markerIds(), []);
  f.controls.retry.click();
  assert.ok(f.watchers[0].stopped);
  f.watchers[1].receive(["f6-s904"]);
  assert.equal(f.controls.retry.hidden, true);
  assert.equal(f.markerIds().length, 4);
  assert.ok(!f.markerIds().includes("f6-s904"));
  assert.equal(f.writes.length, 0);
});


test("revoking access clears old review choices, reasons and markers", () => {
  const f = fixture();
  f.ready();
  f.mapView.pick("f6-s904");
  assert.ok(f.controls.target.children.length);
  assert.ok(f.controls.reason.textContent);
  f.app.loadPrivateReview(null);
  assert.equal(f.controls.target.children.length, 0);
  assert.equal(f.controls.reason.textContent, "");
  assert.equal(f.controls.panel.hidden, true);
  assert.deepEqual(f.markerIds(), []);
  assert.ok(f.watchers[0].stopped);
  f.open();
  assert.match(f.controls.message.textContent, /검수 목록/);
  assert.equal(f.watchers.length, 1);
});
