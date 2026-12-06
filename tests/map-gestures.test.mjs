import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../map-view.js", import.meta.url), "utf8");

function surface() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) { listeners.set(type, fn); },
    emit(type, event) { listeners.get(type)?.({ type, ...event }); }
  };
}

function gestureMap() {
  const document = surface(), window = Object.assign(surface(), { innerWidth: 390, innerHeight: 844 });
  const frames = [];
  const MapView = runInNewContext(source + "\nMapView", { document, window, requestAnimationFrame: cb => frames.push(cb) });
  const view = Object.create(MapView.prototype), stage = surface(), grip = {};
  const rect = { left: 0, top: 90, width: 390, height: 500 };
  const canvas = Object.assign(surface(), {
    parentElement: stage, clientWidth: 390, clientHeight: 500, getBoundingClientRect: () => ({ ...rect }),
    setPointerCapture() {}, classList: { remove() {}, toggle() {} }
  });
  const calls = [];
  Object.defineProperty(view, "scale", { value: 1 });
  Object.assign(view, {
    canvas, rotationHandle: grip, markerLayer: Object.assign(surface(), { contains: () => false }),
    pointers: new Map(), plan: {}, center: { x: 0, y: 0 }, zoom: 1, toFloor: p => p,
    touchSeatAt: () => null, numberAt: () => null, pick: () => calls.push("pick"), requestDraw() {},
    zoomAt: () => calls.push("pinch"), pan: () => calls.push("pan"),
    beginPartDrag: () => ({ move: () => calls.push("move"), finish: () => calls.push("save"), cancel: () => calls.push("discard") }),
    beginRotationDrag: () => ({ move: () => calls.push("rotate"), cancel: () => calls.push("restore angle") })
  });
  view.bindControls();
  function send(type, target, x, id = 1, pointerType = "touch") {
    const event = { target, pointerId: id, pointerType, isPrimary: id === 1, button: 0, clientX: x, clientY: 120, preventDefault() {} };
    if (type === "pointerdown") {
      document.emit(type, event);
      if (target === canvas || target === grip) stage.emit(type, event);
    } else canvas.emit(type, event);
  }
  return { view, canvas, grip, rect, window, document, frames, send, calls };
}

test("worktop hover uses the latest mouse position and camera, clears over controls, and ignores pen, touch and dragging", () => {
  const { view, canvas, send, document, frames, rect } = gestureMap();
  const queries = [];
  Object.assign(view, { hoverPart() {}, seatTargetAt: () => null,
    worktopHover(point) { queries.push([point.x, point.y]); return null; } });
  document.elementFromPoint = () => canvas;
  const move = (x, type) => send("pointermove", canvas, x, 1, type);
  move(25, "mouse");
  assert.equal(frames.length, 0); // Ordinary viewer and editor tools have no mouse preview.
  view.availableEdges = [];
  move(25, "pen");
  move(25, "touch");
  assert.equal(frames.length, 0);
  move(25, "mouse");
  move(45, "mouse");
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(queries, [[45, 30]]);
  rect.left = 10;
  view.toFloor = p => ({ x: p.x / 2, y: p.y / 2 });
  view.drawWorktopHover();
  assert.deepEqual(queries.at(-1), [17.5, 15]);
  document.elementFromPoint = () => ({});
  view.drawWorktopHover();
  assert.equal(view.worktopPointer, null);
  document.elementFromPoint = () => canvas;
  for (const cancellation of ["pointerleave", "pointercancel", "pointerdown"]) {
    move(45, "mouse");
    send(cancellation, canvas, 45, 1, "mouse");
    frames.shift()();
    assert.equal(view.worktopPointer, null);
  }
  move(80, "mouse");
  assert.equal(frames.length, 0);
});

test("an orientation, canvas layout or camera change between the last move and release cancels the desk write", () => {
  for (const change of [m => { m.window.innerWidth = 844; }, m => { m.rect.top += 20; }, m => { m.view.center.x += 5; }]) {
    const m = gestureMap(), { send, canvas, calls } = m;
    send("pointerdown", canvas, 40);
    send("pointermove", canvas, 70);
    change(m);
    send("pointerup", canvas, 70);
    assert.deepEqual(calls, ["move", "discard"]);
    send("pointerdown", canvas, 40);
    send("pointermove", canvas, 70);
    send("pointerup", canvas, 70);
    assert.deepEqual(calls.slice(2), ["move", "save"]);
  }
});

test("a grip and map finger in either order pinch without leaving a desk or angle edit", () => {
  for (const gripFirst of [true, false]) {
    const { canvas, grip, send, calls } = gestureMap();
    send("pointerdown", gripFirst ? grip : canvas, 40);
    send("pointermove", canvas, 70);
    send("pointerdown", gripFirst ? canvas : grip, 110, 2);
    send("pointermove", canvas, 130, 2);
    send("pointerup", canvas, 130, 2);
    send("pointerup", canvas, 70);
    assert.deepEqual(calls, [...(gripFirst ? ["rotate", "restore angle"] : ["move", "discard"]), "pinch"]);
  }
});

test("a single grip tolerates its feedback wrapping, but cancels on viewport resize, lost capture or an off-map second finger", () => {
  for (const cancel of ["resize", "lostpointercapture", "outside", "none"]) {
    const { canvas, grip, rect, window, send, calls } = gestureMap();
    send("pointerdown", grip, 40);
    send("pointermove", canvas, 65);
    rect.top += 7;
    if (cancel === "resize") {
      window.innerHeight = 390;
      window.emit("resize");
    }
    if (cancel === "outside") send("pointerdown", {}, 240, 2);
    if (cancel === "lostpointercapture") send(cancel, canvas, 70);
    send("pointerup", canvas, 70);
    assert.deepEqual(calls, ["rotate", cancel === "none" ? "rotate" : "restore angle"]);
  }
});

test("a captured mouse drag commits once and a canceled touch never commits on late release", () => {
  const { canvas, send, calls } = gestureMap();
  send("pointerdown", canvas, 40, 1, "mouse");
  send("pointermove", canvas, 55, 1, "mouse");
  send("pointerup", canvas, 55, 1, "mouse");
  send("lostpointercapture", canvas, 55, 1, "mouse");
  send("pointerdown", canvas, 40);
  send("pointermove", canvas, 70);
  send("pointercancel", canvas, 70);
  send("pointerup", canvas, 70);
  assert.deepEqual(calls, ["move", "save", "move", "discard"]);
});

test("only a blank tap in ordinary registration dismisses the open number draft", () => {
  const { view, canvas, send, calls } = gestureMap();
  const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const state = { mode: "register" }, seatSync = { canEdit: true };
  view.beginPartDrag = () => null;
  view.seatTargetAt = () => null;
  view.pick = runInNewContext(app.slice(app.indexOf("function pickSeatLocation("), app.indexOf("function editSeat(")) +
    "\npickSeatLocation", { state, seatSync, mapView: view, closeDraft: () => { state.draft = null; },
    pickLayoutLocation() {}, pickPhotoPoint() {}, previewSpot() {}, deskSeatAt: () => null });
  function tap(pointer) {
    send("pointerdown", canvas, 50, 1, pointer);
    send("pointerup", canvas, 50, 1, pointer);
  }
  for (const [draft, pointer] of [[{ id: "registered" }, "mouse"], [{ pickedSpot: true }, "touch"],
    [{ needsSelection: true }, "touch"]]) {
    state.draft = draft;
    tap(pointer);
    assert.equal(state.draft, null);
  }
  const draft = state.draft = { id: "registered" };
  for (const [key, value] of Object.entries({ busy: true, confirming: true, batch: {}, layoutEdit: {},
    photoEdit: {}, spotEdit: { mode: "remove" } })) {
    state[key] = value;
    tap("touch");
    assert.equal(state.draft, draft);
    delete state[key];
  }
  for (const pointer of ["mouse", "touch"]) {
    send("pointerdown", canvas, 50, 1, pointer);
    send("pointermove", canvas, 90, 1, pointer);
    send("pointerup", canvas, 90, 1, pointer);
    assert.equal(state.draft, draft);
  }
  send("pointerdown", canvas, 50);
  send("pointerdown", canvas, 90, 2);
  send("pointermove", canvas, 115, 2);
  send("pointerup", canvas, 115, 2);
  send("pointerup", canvas, 50);
  assert.equal(state.draft, draft);
  assert.deepEqual(calls, ["pan", "pan", "pinch"]);
});
