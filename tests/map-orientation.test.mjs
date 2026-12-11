import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const sources = ["workstations.js", "floor-objects.js", "floor-layouts.js", "floor-plan.js",
  "assets/floor-chairs.js", "assets/floor-worktops.js", "map-view.js"].map(file =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const { plans, MapView, floorViewMatrix, projectMapPoint, unprojectMapPoint, elevatorViewTurns } = runInNewContext(sources.join("\n") + `
  ({ plans: [floorPlan, ...Object.entries(additionalSeatCoordinates).map(([f, chairs]) => additionalFloor(f, chairs)[1].plan)],
    MapView, floorViewMatrix, projectMapPoint, unprojectMapPoint, elevatorViewTurns })`);
const near = (a, b) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-8,
  `${JSON.stringify(a)} differs from ${JSON.stringify(b)}`);

test("review locations stay on the same chair and desk through floor orientation, zoom and pan", () => {
  for (const plan of plans) {
    const view = Object.create(MapView.prototype);
    const points = [{ x: 308, y: 302 }, { x: 310, y: 327 }].map(p => plan.fromBoard(p));
    const markers = points.map(point => ({ point, node: { style: {}, classList: { toggle() {} } } }));
    Object.assign(view, { plan, canvas: { clientWidth: 390, clientHeight: 500 }, markers: new Map(),
      reviewMarkers: new Map(markers.map((marker, index) => [index, marker])),
      minZoom: 1, maxZoom: 12, zoomChange() {}, requestDraw() {} });
    view.fit();
    for (const adjust of [() => {}, () => view.zoomAt(2, { x: 195, y: 250 }), () => view.pan(-30, 22)]) {
      adjust();
      view.positionMarkers(view.screenProjection(), view.width, view.height);
      for (const marker of markers) {
        assert.equal(marker.node.hidden, false);
        near(view.toFloor({ x: parseFloat(marker.node.style.left), y: parseFloat(marker.node.style.top) }), marker.point);
      }
    }
  }
});

test("selecting a nearby seat only pans as needed without changing the floor or zoom", () => {
  const view = Object.create(MapView.prototype);
  Object.assign(view, { plan: plans[0], canvas: { clientWidth: 390, clientHeight: 500 },
    minZoom: 1, maxZoom: 12, zoomChange() {}, requestDraw() {} });
  view.fit();
  const center = { ...view.center };
  const target = view.plan.fromBoard({ x: 500, y: 470 });
  view.revealSeat(target);
  near(view.center, center);
  view.moveTo(center, 6);
  view.revealSeat(view.toFloor({ x: 140, y: 300 }));
  near(view.center, center);
  view.revealSeat(target);
  const p = view.toScreen(target);
  assert.ok(p.x >= 44 - 1e-8 && p.x <= 346 + 1e-8 && p.y >= 54 - 1e-8 && p.y <= 446 + 1e-8);
  assert.equal(view.zoom, 6);
});

test("all eight architectural plans place the main elevator hall at the bottom without changing floor coordinates", () => {
  assert.equal(plans.length, 8);
  for (const plan of plans) {
    const hall = plan.objects.find(p => p.label === "엘리베이터 홀");
    assert.ok(hall.x > 500);
    assert.equal(plan.viewTurns, 1);
    const board = floorViewMatrix(plan.viewTurns, 1, 1, { x: 310, y: 310 }, { x: 310, y: 310 });
    const p = projectMapPoint(board, hall);
    assert.ok(p.y > 500 && Math.abs(p.x - 310) < 20);
    near(unprojectMapPoint(board, p), hall);
  }
  assert.equal(elevatorViewTurns([]), 1);
  assert.equal(elevatorViewTurns([{ kind: "elevator", x: 310, y: 570 }]), 0);
});

test("quarter-turn transforms invert accurately for asymmetric floor coordinates", () => {
  const seat = { x: 2841, y: 1330 };
  for (const turns of [0, 1, 2, 3]) {
    const m = floorViewMatrix(turns, .68, .83, { x: 1740, y: 1340 }, { x: 195, y: 312 });
    near(unprojectMapPoint(m, projectMapPoint(m, seat)), seat);
  }
});

test("a rotated floor fits in view, pans in screen direction and holds its pinch anchor", () => {
  const v = Object.create(MapView.prototype);
  Object.assign(v, { plan: plans[0], canvas: { clientWidth: 390, clientHeight: 604 },
    minZoom: 1, maxZoom: 12, zoomChange() {}, requestDraw() {} });
  v.fit();
  for (const x of [0, 620]) for (const y of [0, 620]) {
    const p = v.toScreen(v.plan.fromBoard({ x, y }));
    assert.ok(p.x >= 0 && p.x <= v.width && p.y >= 0 && p.y <= v.height);
  }
  v.moveTo(v.center, 3);
  const centerPoint = v.toScreen(v.center), stationary = { ...v.center };
  v.pan(24, -15);
  near(v.toScreen(stationary), { x: centerPoint.x + 24, y: centerPoint.y - 15 });
  const anchor = { x: 114, y: 185 };
  const seatAtAnchor = v.toFloor(anchor);
  v.zoomAt(1.4, anchor);
  near(v.toScreen(seatAtAnchor), anchor);
});

test("public seat searches show full floor edges, pin picks retain the camera, and editing keeps its close view", () => {
  const view = Object.create(MapView.prototype);
  Object.assign(view, { minZoom: 1, maxZoom: 12, zoomChange() {}, requestDraw() {} });
  const state = {};
  const search = { value: "", removeAttribute() {} };
  const source = readFileSync(new URL("../seat-inspector.js", import.meta.url), "utf8");
  const locate = runInNewContext(source + "\nlocateSeat", {
    document: { getElementById() {} }, state, mapView: view, ui: { search },
    pendingSeatSearch: null, showMessage() {}, renderFind() {}, renderPins() {}
  });
  for (const [width, height] of [[320, 470], [390, 600], [1050, 788]]) {
    view.canvas = { clientWidth: width, clientHeight: height };
    for (const plan of plans) {
      view.plan = plan;
      const seat = { id: "edge", code: "EDGE", ...plan.fromBoard({ x: 11, y: 610 }) };
      view.focusSeatDetail(seat);
      assert.ok(view.zoom > 1);
      const before = { center: { ...view.center }, zoom: view.zoom };
      locate(seat, { showWholeFloor: false });
      near(view.center, before.center);
      assert.equal(view.zoom, before.zoom);
      locate(seat);
      assert.equal(state.selectedId, seat.id);
      assert.equal(search.value, seat.code);
      assert.equal(view.zoom, 1);
      for (const x of [0, 620]) for (const y of [0, 620]) {
        const p = view.toScreen(plan.fromBoard({ x, y }));
        assert.ok(p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height);
      }
      view.zoomTarget = () => seat;
      const anchor = view.toScreen(seat);
      for (let step = 0; step < 3; step++) {
        view.zoomByStep(1.4);
        const p = view.toScreen(seat);
        near(p, anchor);
        assert.ok(p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height);
      }
      view.pan(18, -13);
      const manualCenter = { ...view.center };
      view.zoomByStep(1.4);
      near(view.center, manualCenter);
    }
  }
});
