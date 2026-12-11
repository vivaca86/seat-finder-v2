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
    touchSeatAt: () => null, pick: () => calls.push("pick"), requestDraw() {},
    zoomToAt: () => calls.push("pinch"), pan: () => calls.push("pan"),
    beginPartDrag: () => ({ move: () => calls.push("move"), finish: () => calls.push("save"), cancel: () => calls.push("discard") }),
    beginRotationDrag: () => ({ move: () => calls.push("rotate"), cancel: () => calls.push("restore angle") })
  });
  view.bindControls();
  function send(type, target, x, id = 1, pointerType = "touch", y = 120) {
    const event = { target, pointerId: id, pointerType, isPrimary: id === 1, button: 0, clientX: x, clientY: y, preventDefault() {} };
    if (type === "pointerdown") {
      document.emit(type, event);
      if (target === canvas || target === grip || view.reviewLayer?.contains(target)) stage.emit(type, event);
    } else canvas.emit(type, event);
  }
  return { view, canvas, stage, grip, rect, window, document, frames, send, calls };
}

test("review markers select only the nearest review item on tap and preserve pan, pinch and keyboard activation", () => {
  const { view, canvas, document, send, calls } = gestureMap();
  const children = new Set();
  view.reviewLayer = { append: node => children.add(node), contains: node => children.has(node), hidden: true };
  view.reviewMarkers = new Map();
  view.markers = new Map();
  document.createElement = () => Object.assign(surface(), {
    dataset: {}, attributes: {}, style: {}, classList: { toggle() {} },
    setAttribute(key, value) { this.attributes[key] = value; },
    remove() { children.delete(this); }
  });
  const a = { id: "a", x: 40, y: 30, label: "8N40 확인", selected: true };
  const b = { id: "b", x: 46, y: 30, label: "미등록 의자 확인" };
  const pick = id => calls.push(id);
  view.setReviewMarkers([a, b], pick);
  const marker = view.reviewMarkers.get("b").node;
  view.positionMarkers({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, 390, 500);
  assert.equal(view.reviewLayer.hidden, false);
  assert.equal(marker.attributes["aria-label"], b.label);
  assert.equal(view.reviewMarkers.get("a").node.attributes["aria-pressed"], "true");
  for (const pointerType of ["touch", "mouse"]) {
    send("pointerdown", marker, 40, 1, pointerType);
    send("pointerup", canvas, 40, 1, pointerType);
    marker.emit("click", { detail: 1 });
    assert.deepEqual(calls.splice(0), ["a"]);
    send("pointerdown", marker, 46, 1, pointerType);
    send("pointermove", canvas, 75, 1, pointerType);
    send("pointerup", canvas, 75, 1, pointerType);
    assert.deepEqual(calls.splice(0), ["pan"]);
  }
  send("pointerdown", marker, 46);
  send("pointerdown", canvas, 130, 2);
  send("pointermove", canvas, 150, 2);
  send("pointerup", canvas, 150, 2);
  send("pointerup", canvas, 46);
  assert.deepEqual(calls.splice(0), ["pinch"]);
  marker.emit("click", { detail: 0 });
  assert.deepEqual(calls.splice(0), ["b"]);
  send("pointerdown", marker, 46);
  view.setReviewMarkers([a, { ...b, x: 90 }], pick);
  send("pointerup", canvas, 46);
  assert.deepEqual(calls, []);
  send("pointerdown", marker, 46);
  view.setReviewMarkers([], null);
  send("pointerup", canvas, 46);
  assert.equal(view.reviewLayer.hidden, true);
  assert.equal(children.size, 0);
  assert.deepEqual(calls, []);
  send("pointerdown", canvas, 46);
  send("pointerup", canvas, 46);
  assert.deepEqual(calls, ["pick"]);
});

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

test("parallel fingers do not pan or scale; changing their span zooms around the first midpoint", () => {
  const { view, canvas, send, frames, calls } = gestureMap();
  Object.assign(view, { zoom: 3,
    toFloor(p) { return { x: p.x + 400, y: p.y + 500 }; },
    zoomToAt(zoom, anchor, target) { this.zoom = zoom; calls.push([zoom, anchor.x, anchor.y, target.x, target.y]); }
  });
  send("pointerdown", canvas, 70, 1, "touch", 200);
  send("pointerdown", canvas, 130, 2, "touch", 200);
  send("pointermove", canvas, 90, 1, "touch", 220);
  send("pointermove", canvas, 150, 2, "touch", 220);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.deepEqual(calls.splice(0), [[3, 100, 110, 500, 610]]);
  send("pointermove", canvas, 180, 2, "touch", 220);
  send("pointerup", canvas, 180, 2, "touch", 220);
  frames.shift()();
  assert.deepEqual(calls.splice(0), [[4.5, 100, 110, 500, 610]]);
  send("pointermove", canvas, 250);
  send("pointerup", canvas, 250);
  assert.deepEqual(calls, []);
  view.beginPartDrag = () => null;
  send("pointerdown", canvas, 80);
  send("pointermove", canvas, 105);
  send("pointerup", canvas, 105);
  assert.deepEqual(calls, ["pan"]);
});

test("a canceled pinch, third contact or mixed pointer never converts to a tap or pending camera edit", () => {
  for (const interruption of ["pointercancel", "lostpointercapture", "third", "pen"]) {
    const { canvas, send, frames, calls } = gestureMap();
    send("pointerdown", canvas, 45);
    send("pointerdown", canvas, 130, 2, interruption === "pen" ? "pen" : "touch");
    send("pointermove", canvas, 190, 2);
    if (interruption === "third") {
      send("pointerdown", canvas, 250, 3);
      send("pointerup", canvas, 250, 3);
    }
    if (interruption !== "pen" && interruption !== "third") send(interruption, canvas, 190, 2);
    send("pointerup", canvas, 190, 2);
    send("pointermove", canvas, 95);
    send("pointerup", canvas, 95);
    for (const frame of frames) frame();
    assert.deepEqual(calls, [], interruption);
  }
});

test("wheel over a seat zooms around the cursor; horizontal wheels and wheel during touch do not move the map", () => {
  const { view, canvas, stage, send, calls } = gestureMap();
  const marker = {};
  view.markerLayer.contains = target => target === marker;
  view.zoomToAt = (value, anchor, target) => calls.push([value, anchor.x, anchor.y, target.x, target.y]);
  const wheel = (target, deltaY) => stage.emit("wheel", { target, clientX: 62, clientY: 178, deltaY, deltaMode: 1, preventDefault() {} });
  wheel(marker, -2);
  assert.deepEqual(calls.splice(0), [[Math.exp(32 * .0016), 62, 88, 62, 88]]);
  wheel({}, 2);
  wheel(canvas, 0);
  send("pointerdown", canvas, 62);
  wheel(canvas, 2);
  send("pointercancel", canvas, 62);
  assert.deepEqual(calls, []);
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
