import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const app = read("app.js");

function fixture() {
  const spots = [
    { id: "free", x: 10, y: 10 }, { id: "claimed", x: 40, y: 10 }, { id: "legacy", x: 80, y: 10 }
  ];
  const seats = [
    { id: "one", code: "8N1", spotId: "claimed", x: 40, y: 10 },
    { id: "two", code: "8N2", x: 81, y: 10 },
    { id: "area", code: "8N3", areaId: "hall" }
  ];
  const state = { floor: "8", mode: "find", selectedId: null, seats };
  const seatSync = { status: "ready", records: new Map() };
  const map = { setLandmarkArea() {}, setPhotoReference() {},
    setSeatLayout(points, targets, show, touch) { this.targets = targets; this.show = show; this.touch = touch; },
    setMarkers(points, active, draft, select, recentId, showLabels) {
      this.markers = points; this.active = active; this.showLabels = showLabels; this.recent = recentId;
    }
  };
  const unregisteredKey = {};
  const context = { state, seatSync, ui: { landmarkLegend: {}, unregisteredKey }, mapView: map, floorPlan: { seatZone: () => "8N" },
    allSeatSpots: () => spots, legacyArea: id => id,
    photoPreviewLayout: () => null, visibleLayoutPlacement: () => null, renderLayoutDrawing() {} };
  runInNewContext(read("seat-spots.js") + app.slice(app.indexOf("function claimedSpotId("), app.indexOf("function sameSeatRecord("))
    + app.slice(app.indexOf("function renderPins("), app.indexOf("function changeMode(")), context);
  return { map, state, seatSync, unregisteredKey, render: context.renderPins };
}

test("viewer waits for registration data before marking chairs as unregistered", () => {
  const { map, state, seatSync, unregisteredKey, render } = fixture();
  for (const status of ["starting", "unavailable", "offline"]) {
    seatSync.status = status;
    render();
    assert.equal(map.show, false);
    assert.equal(unregisteredKey.hidden, true);
  }
  seatSync.records.set(state.floor, {});
  render();
  assert.equal(map.show, true);
  assert.equal(unregisteredKey.hidden, false);
});

test("the unregistered key follows the circles shown to visitors", () => {
  const { state, unregisteredKey, render } = fixture();
  state.selectedId = "one";
  render();
  assert.equal(unregisteredKey.hidden, true);
  state.selectedId = null;
  state.seats.push({ id: "last", code: "8N4", spotId: "free", x: 10, y: 10 });
  render();
  assert.equal(unregisteredKey.hidden, true);
  state.seats.pop();
  state.mode = "register";
  render();
  assert.equal(unregisteredKey.hidden, true);
});

test("viewer shows only unclaimed chair targets, including on floors with coordinate-only registrations", () => {
  const { map, state, render } = fixture();
  render();
  assert.deepEqual(Array.from(map.targets, spot => spot.id), ["free"]);
  assert.equal(map.show, true);
  assert.deepEqual(Array.from(map.markers, seat => seat.id), ["one", "two"]);
  assert.equal(map.active, null);
  for (const id of ["one", "two", "area"]) {
    state.selectedId = id;
    render();
    assert.equal(map.show, false);
    assert.equal(map.active, id);
    assert.equal(map.touch, true);
    assert.equal(map.showLabels, true);
    assert.equal(map.markers.length, 2);
  }
  state.selectedId = null;
  render();
  assert.equal(map.show, true);
  assert.deepEqual(Array.from(map.targets, spot => spot.id), ["free"]);
});

test("editing retains chair targets without map labels during selection or after saving", () => {
  const { map, state, render } = fixture();
  state.mode = "register";
  state.selectedId = state.recentSeatId = "one";
  render();
  assert.equal(map.show, true);
  assert.equal(map.showLabels, false);
  assert.equal(map.recent, "one");
  state.draft = state.seats[0];
  render();
  assert.equal(map.show, true);
  assert.equal(map.showLabels, false);
  assert.deepEqual(Array.from(map.targets, spot => spot.id), ["free", "claimed"]);
  assert.equal(map.recent, null);
});

test("a draft or removal marker replaces the open chair circle at its position", () => {
  const MapView = runInNewContext(read("map-view.js") + "\nMapView");
  const painted = [];
  const view = Object.assign(Object.create(MapView.prototype), {
    plan: { horizontalScale: 1, frame: { height: 100 } }, showSeatTargets: true,
    seatTargets: [{ id: "first", x: 1, y: 2 }, { id: "next", x: 3, y: 4 }],
    ctx: { save() {}, restore() {}, beginPath() {}, fill() {}, stroke() {}, ellipse(x, y) { painted.push([x, y]); } }
  });
  Object.defineProperties(view, { scale: { value: 2 }, seatTargetRadius: { value: 8 } });
  view.activeSpotId = "first";
  view.drawSeatTargets();
  assert.deepEqual(painted.splice(0), [[3, 4]]);
  view.activeSpotId = null;
  view.activePoint = { id: "next", removal: true };
  view.drawSeatTargets();
  assert.deepEqual(painted.splice(0), [[1, 2]]);
  view.showSeatTargets = false;
  view.drawSeatTargets();
  assert.deepEqual(painted, []);
});

test("the overview highlights the selected furniture without adding a position dot", () => {
  const highlights = [];
  const MapView = runInNewContext(read("map-view.js") + "\nMapView", {
    boardSize: 1000, paintPart() {},
    paintFloorPart(ctx, object, selected) { if (selected) highlights.push(object.id); },
    paintWorkstationChair(ctx, chair, desk, selected) { if (selected) highlights.push(chair.id); }
  });
  const ctx = { resetTransform() {}, drawImage() {}, setTransform() {}, beginPath() {}, rect() {},
    arc() { assert.fail("viewer must not draw a circular position marker"); } };
  const desk = { id: "desk", kind: "desk", shape: "joined-workstation", spotId: "chair" };
  const chair = { id: "chair", x: 25, y: 40 }, solo = { id: "solo", x: 70, y: 60 };
  const parts = [desk];
  const plan = { seatPart: seat => seat, viewTurns: 0, frame: { width: 1000, height: 1000 }, horizontalScale: 1 };
  const view = Object.assign(Object.create(MapView.prototype), {
    miniMap: { clientWidth: 90, clientHeight: 60, getContext: () => ctx }, plan, parts,
    miniBase: { parts, plan, image: { width: 90, height: 60 } },
    visibleBoard: () => ({ left: 0, top: 0, right: 1000, bottom: 1000 }), seatPoints: [chair, solo]
  });
  for (const [seat, expected] of [[chair, ["desk", "chair"]], [solo, ["solo"]], [null, []]]) {
    view.activePoint = seat;
    view.activeSpotId = seat?.id;
    view.drawMiniMap(1);
    assert.deepEqual(highlights.splice(0), expected);
  }
});
