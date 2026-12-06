import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const sources = ["seat-spots.js", "map-view.js"].map(file =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
);
const MapView = runInNewContext(sources.join("\n") + "\nMapView", { floorPlan: { seatZone: () => "8N" } });

function mapWithSeats(spots, registered = []) {
  const view = Object.create(MapView.prototype);
  const selections = [];
  Object.defineProperty(view, "scale", { value: 1 });
  Object.assign(view, {
    plan: { horizontalScale: 0.5 }, pickTouchSeats: true, showSeatTargets: true,
    seatTargets: spots, markers: new Map(registered.map(point =>
      [point.id, { point, node: { offsetWidth: 28, hidden: false } }]
    )),
    pick(point) { selections.push(point.id); },
    selectMarker(id) { selections.push(id); },
    ambiguousTouch() { selections.push("ambiguous"); }
  });
  const start = floorPoint => ({ floorPoint, hit: view.touchSeatAt(floorPoint) });
  return { view, start, selections };
}

test("a frame projects every pin without measuring the DOM per pin and keeps one visible keyboard target", () => {
  const view = Object.create(MapView.prototype);
  const marker = (id, x, y, extra) => ({ point: { id, x, y, ...extra },
    node: { style: {}, classList: { toggle() {} }, tabIndex: -1 } });
  const a = marker("a", 4, 10), b = marker("b", 12, 10, { active: true }), c = marker("c", 11, 17);
  const draft = marker("draft", 11, 10, { draft: true }), far = marker("far", 90, 10);
  view.markers = new Map([a, b, c, draft, far].map(m => [m.point.id, m]));
  const projection = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  view.positionMarkers(projection, 40, 40);
  assert.deepEqual([...view.markers.values()].filter(m => m.node.tabIndex === 0), [b]);
  assert.equal(view.adjacentMarker(b, "ArrowLeft"), a);
  assert.equal(view.adjacentMarker(b, "ArrowDown"), c);
  assert.equal(view.adjacentMarker(b, "ArrowRight"), null);
  view.setKeyboardMarker(a);
  view.positionMarkers(projection, 40, 40);
  assert.equal(view.keyboardMarker, a);
  view.positionMarkers({ ...projection, e: -10 }, 40, 40);
  assert.equal(view.keyboardMarker, b);
  assert.equal(a.node.tabIndex, -1);
  view.positionMarkers({ ...projection, f: 100 }, 40, 40);
  assert.equal(view.keyboardMarker, null);
});

test("a touch selects the closest free or registered chair center under overlapping buttons", () => {
  const a = { id: "8N1", x: 0, y: 0 }, b = { id: "8N2", x: 12, y: 0 };
  const free = { id: "free", x: 6, y: 2 };
  const { view, start, selections } = mapWithSeats([free], [a, b]);
  for (const point of [a, free, b]) view.pickTouchTap(start(point), point);
  assert.deepEqual(selections, ["8N1", "free", "8N2"]);
});

test("a short movement crossing two free seats does not register either seat", () => {
  const a = { id: "a", x: 0, y: 0 }, b = { id: "b", x: 0, y: 6.5 };
  const { view, start, selections } = mapWithSeats([a, b]);
  view.pickTouchTap(start(a), b);
  assert.deepEqual(selections, ["ambiguous"]);
  view.pickTouchTap(start(a), { x: 1, y: 2 });
  assert.deepEqual(selections, ["ambiguous", "a"]);
});

test("an explicit seat moved between touch down and release cannot be picked at its old position", () => {
  const seat = { id: "registered", x: 1, y: 0 };
  const { view, start, selections } = mapWithSeats([], [seat]);
  const down = start(seat);
  view.markers.get(seat.id).point = { ...seat, x: 2 };
  view.pickTouchTap(down, seat);
  assert.deepEqual(selections, []);
});
