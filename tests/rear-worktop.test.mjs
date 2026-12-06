import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { runInNewContext } from "node:vm";

// Node has no DOMMatrix. These six affine coefficients follow the Canvas API.
class Matrix {
  constructor([a, b, c, d, e, f] = [1, 0, 0, 1, 0, 0]) {
    Object.assign(this, { a, b, c, d, e, f });
  }
  transformPoint({ x, y }) {
    return { x: this.a * x + this.c * y + this.e, y: this.b * x + this.d * y + this.f };
  }
  multiply(m) {
    const origin = this.transformPoint({ x: m.e, y: m.f });
    return new Matrix([this.a * m.a + this.c * m.b, this.b * m.a + this.d * m.b,
      this.a * m.c + this.c * m.d, this.b * m.c + this.d * m.d, origin.x, origin.y]);
  }
  translate(x, y) { return this.multiply(new Matrix([1, 0, 0, 1, x, y])); }
  scale(x, y) { return this.multiply(new Matrix([x, 0, 0, y, 0, 0])); }
  rotate(deg) {
    const theta = deg * Math.PI / 180, c = Math.cos(theta), s = Math.sin(theta);
    return this.multiply(new Matrix([c, s, -s, c, 0, 0]));
  }
}

const sources = ["workstations.js", "desk-placement.js", "floor-objects.js", "desk-groups.js", "layout-editor.js"].map(file =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const identity = ({ x, y }) => ({ x, y });
const plan = { toBoard: identity, fromBoard: identity, floorZone: () => "8N",
  seatPart: spot => ({ kind: "seat", ...identity(spot), width: 6, height: 5, rotation: 0 }) };
const { fit, geom, overlaps, neighbor, rearFootprintAt, workstationFromMatrix, mirrorWorktop,
  layoutPlacement, propertyPlacement, deskGroupRotationPlacement, rotateDeskGroup, deskGroupCenter,
  updateLayoutObjects, selectedLayoutItems, storeLayoutPlacement, newSpotPlacementError } = runInNewContext(sources.join("\n") +
  "\n({ fit: rearWorktopPlacement, geom: deskGeometry, overlaps: deskOutlinesOverlap, neighbor: joinedNeighbor, rearFootprintAt," +
  "workstationFromMatrix, mirrorWorktop, layoutPlacement, propertyPlacement, deskGroupRotationPlacement, rotateDeskGroup, deskGroupCenter," +
  "updateLayoutObjects, selectedLayoutItems, storeLayoutPlacement, newSpotPlacementError })",
{ DOMMatrix: Matrix, document: { getElementById: () => null }, mapView: { plan }, crypto: { randomUUID },
  allSeatSpots: layout => layout.customSpots, claimedSpotId: seat => seat.spotId,
  spotAlreadyMarked: (point, seats, spots) => [...seats, ...spots].some(p => Math.hypot(p.x - point.x, p.y - point.y) < .01) });
const desk = Object.freeze({ id: "a", kind: "desk", shape: "joined-workstation",
  spotId: "chair-a", x: 134, y: 213, width: 21.54, height: 13.27, rotation: 117, worktopShear: -.184 });
const base = { parts: [desk], spots: [geom(desk).chair] };
const strip = "worktop-end", corner = "rounded-worktop-return";
function samePoint(a, b) { assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-8); }

const mapViewSource = readFileSync(new URL("../map-view.js", import.meta.url), "utf8");

function rearPointerFixture(shape, parts) {
  const state = { objects: parts, seats: [], customSpots: [], removedSpotIds: [], groups: [],
    layoutEdit: { selected: [], adding: "cabinet", action: "add", rearShape: shape, point: null, rearTarget: null } };
  const apply = { disabled: true, focus() {} }, calls = [];
  const mapView = { plan, boardScale: 3, toScreen: identity, width: 620, height: 620 };
  const fixture = { state, apply, calls, server: structuredClone(state) };
  const api = runInNewContext([...sources, mapViewSource].join("\n") + `
    mapView.guideAt = MapView.prototype.guideAt;
    presentLayoutChange = () => { layoutUI.apply.disabled = !state.layoutEdit.rearTarget; };
    saveLayoutChange = action => calls.push(updateLayoutObjects(fixture.server, state.layoutEdit, action));
    ({ hover: hoverLayoutWorktop, pick: pickLayoutLocation })
  `, {
    DOMMatrix: Matrix, crypto: { randomUUID }, document: { getElementById: () => apply },
    state, mapView, fixture, calls, seatSync: { canEdit: true }, allSeatSpots: layout => layout.customSpots
  });
  return { ...fixture, api };
}

test("the mouse installs the displayed rear or end top on click; hovering never changes a pinned selection", () => {
  const mate = neighbor({ ...desk, id: "b" }, desk, 0, 1);
  for (const [shape, wing] of [[strip, 0], [corner, 0], ["desk-end-single", 2], ["desk-end-double", 2]]) {
    const parts = shape === "desk-end-double" ? [desk, mate] : [desk];
    const f = rearPointerFixture(shape, parts);
    const previous = { id: desk.id, wing: 1 };
    f.state.layoutEdit.rearTarget = previous;
    const [a, b] = geom(desk).joints[wing], point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const hovering = f.api.hover(point);
    assert.equal(hovering.valid, true);
    assert.equal(f.state.layoutEdit.rearTarget, previous);
    assert.equal(f.state.layoutEdit.point, null);
    assert.equal(f.calls.length, 0);
    const free = { x: 250, y: 300 };
    const cursor = f.api.hover(free);
    assert.equal(cursor.valid, false);
    samePoint(cursor.object, free);
    assert.equal(cursor.object.shape, hovering.object.shape);
    assert.equal(cursor.object.endSpan, hovering.object.endSpan);
    f.api.pick(free, "mouse");
    assert.equal(f.calls.length, 0);
    f.api.pick(point, "mouse");
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].error, undefined);
    const { id, ...saved } = f.server.objects.at(-1);
    assert.ok(id);
    assert.deepEqual(saved, { ...hovering.object });
    assert.equal(f.server.seats.length, 0);
  }
});

test("touch and keyboard pin the top for confirmation; a conflicting surface is rejected by the save geometry", () => {
  const f = rearPointerFixture(strip, [desk]);
  const [a, b] = geom(desk).joints[0], point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  for (const pointer of ["touch", "keyboard"]) {
    f.api.pick(point, pointer);
    assert.equal(f.calls.length, 0);
    assert.equal(f.apply.disabled, false);
    assert.equal(f.state.layoutEdit.rearTarget.id, desk.id);
  }
  const panel = f.api.hover(point);
  f.server.objects.push({ ...panel.object, id: "other-editor" });
  f.api.pick(point, "mouse");
  assert.ok(f.calls[0].error);
  assert.equal(f.server.objects.length, 2);
  f.state.objects = f.server.objects;
  assert.equal(f.api.hover(point).valid, false);
  f.api.pick(point, "mouse");
  assert.equal(f.calls.length, 1);
  f.state.busy = true;
  assert.equal(f.api.hover(point), null);
  f.state.busy = false;
  f.state.layoutEdit.action = null;
  assert.equal(f.api.hover(point), null);
});

test("a one-seat end covers the short face and projects outwards along the partition", () => {
  for (const wing of [2, 3]) {
    const result = fit(desk, wing, "desk-end-single", base);
    const part = result.object, outline = geom(part).outline, [a, b] = geom(desk).joints[wing];
    assert.equal(part.shape, strip);
    assert.equal(part.endSpan, 1);
    assert.equal(geom(part).chair, null);
    samePoint(outline[0], b); samePoint(outline[1], a);
    const tip = wing === 2 ? a : b, hub = geom(desk).joints[0][1];
    samePoint(outline[2], { x: a.x + .35 * (tip.x - hub.x), y: a.y + .35 * (tip.y - hub.y) });
    assert.equal(overlaps(geom(desk), geom(part)), false);
    assert.ok(fit(desk, wing, "desk-end-single", { ...base, parts: [desk, { ...part, id: "cap" }] }).error);
  }
});

test("a two-seat end bridges both opposing faces with a single cabinet from either seat", () => {
  const other = neighbor({ ...desk, id: "b" }, desk, 0, 1);
  const scene = { parts: [desk, other], spots: [geom(desk).chair, geom(other).chair] };
  const left = fit(desk, 2, "desk-end-double", scene), right = fit(other, 3, "desk-end-double", scene);
  assert.deepEqual(left.object, right.object);
  assert.deepEqual(Array.from(left.mateIds).sort(), ["a", "b"]);
  assert.equal(left.seams.length, 2);
  assert.equal(left.object.endSpan, 2);
  assert.ok(Math.abs(left.object.endDivider - .5) < 1e-8);
  const shape = geom(left.object);
  samePoint(shape.outline[0], geom(desk).joints[2][1]);
  samePoint(shape.outline[1], geom(other).joints[3][0]);
  for (const target of [desk, other]) assert.equal(overlaps(geom(target), shape), false);
  const cap = { ...fit(other, 3, "desk-end-single", scene).object, id: "one-end" };
  assert.ok(fit(desk, 2, "desk-end-double", { ...scene, parts: [...scene.parts, cap] }).error);
  assert.ok(fit(desk, 2, "desk-end-double", base).error);
  assert.ok(fit(desk, 2, "desk-end-double", { ...scene, parts: [...scene.parts, { ...other, id: "duplicate" }] }).error);
  assert.ok(fit(desk, 2, "desk-end-double", { ...scene, parts: [desk, { ...other, x: other.x + .2 }] }).error);
});

test("unequal compatible ends divide at the actual desk joint and reflect the divider on mirror", () => {
  const neighborDesk = neighbor({ ...desk, id: "b" }, desk, 0, 1);
  const g = geom(neighborDesk), hub = g.joints[0][1], [front, tip] = g.joints[3];
  const vx = tip.x - hub.x, vy = tip.y - hub.y, wx = front.x - tip.x, wy = front.y - tip.y;
  const k = .25 / (vx * wy - vy * wx);
  // Stretch this short edge by 25% while keeping its shared rear partition fixed.
  const linear = new Matrix([1 - k * wx * vy, -k * wy * vy, k * wx * vx, 1 + k * wy * vx, 0, 0]);
  const transform = new Matrix().translate(hub.x, hub.y).multiply(linear).translate(-hub.x, -hub.y);
  const other = workstationFromMatrix(neighborDesk, transform.multiply(g.matrix));
  const scene = { ...base, parts: [desk, other] };
  const { object } = fit(desk, 2, "desk-end-double", scene);
  const divider = geom(object).matrix.transformPoint({ x: object.endDivider - .5, y: -.5 });
  samePoint(divider, tip);
  assert.ok(Math.abs(object.endDivider - .5) > .01);
  assert.equal(mirrorWorktop(object).endDivider, 1 - object.endDivider);
});

test("tapping inside a proposed rear top selects its nearer wing and empty space selects nothing", () => {
  const options = shape => [0, 1].map(wing => {
    const result = fit(desk, wing, shape, base);
    return { targetId: desk.id, wing, seam: result.seam, footprint: geom(result.object) };
  });
  const m = geom(desk).matrix;
  const point = m.transformPoint({ x: .55, y: -.06 });
  for (const shape of [strip, corner]) {
    const choices = options(shape);
    assert.equal(rearFootprintAt(point, choices).wing, 1);
    assert.equal(rearFootprintAt(geom(desk).chair, choices), null);
  }
});

test("each straight rear strip shares exactly the tapped wing in the desk's affine frame", () => {
  for (let wing = 0; wing < 2; wing++) {
    const result = fit(desk, wing, strip, base);
    const part = result.object, shape = geom(part), [start, end] = geom(desk).joints[wing];
    assert.equal(part.kind, "cabinet");
    assert.equal(part.shape, strip);
    assert.equal(part.spotId, undefined);
    assert.equal(shape.chair, null);
    assert.equal(result.seams.length, 1);
    samePoint(shape.outline[0], end);
    samePoint(shape.outline[1], start);
    assert.equal(overlaps(shape, geom(desk)), false);
  }
});

test("the rounded return wraps both rear wings and is identical whichever line was tapped", () => {
  const left = fit(desk, 0, corner, base), right = fit(desk, 1, corner, base);
  assert.deepEqual(left.object, right.object);
  assert.equal(left.seams.length, 2);
  const rounded = geom(left.object);
  [0, 1, 2].forEach(i => samePoint(rounded.outline[i], geom(desk).outline[i]));
  assert.equal(overlaps(rounded, geom(desk)), false);
  assert.ok(fit(desk, 1, strip, { ...base, parts: [desk, { ...left.object, id: "return" }] }).error);
});

test("a back-to-back desk blocks its own seam and the wrap, leaving the other wing usable", () => {
  const other = neighbor({ ...desk, id: "b" }, desk, 1, 0);
  const scene = { parts: [desk, other], spots: [geom(desk).chair, geom(other).chair] };
  assert.ok(fit(desk, 0, strip, scene).error);
  assert.ok(fit(desk, 0, corner, scene).error);
  assert.ok(fit(desk, 1, corner, scene).error);
  assert.ok(fit(desk, 1, strip, scene).object);
  const [a, b] = geom(other).joints[1], [c, d] = geom(desk).joints[0];
  samePoint(a, d);
  samePoint(b, c);
});

test("straight strips continue along adjacent backs without overlapping or leaving a gap", () => {
  const other = neighbor({ ...desk, id: "b" }, desk, 3, 2);
  const scene = { parts: [desk, other], spots: [geom(desk).chair, geom(other).chair] };
  const first = fit(desk, 1, strip, scene).object;
  const second = fit(other, 0, strip, { ...scene, parts: [...scene.parts, { ...first, id: "strip-a" }] }).object;
  const a = geom(first), b = geom(second);
  samePoint(a.outline[0], b.outline[1]);
  samePoint(a.outline[3], b.outline[2]);
  assert.equal(overlaps(a, b), false);
});

test("duplicate strips, room fills, solid furniture and chair clearance are distinguished", () => {
  const first = fit(desk, 0, strip, base).object;
  const atStrip = { kind: "wall", id: "wall", x: first.x, y: first.y, width: 3, height: 3, rotation: 0 };
  assert.ok(fit(desk, 0, strip, { ...base, parts: [desk, { ...first, id: "added" }] }).error);
  assert.ok(fit(desk, 0, strip, { ...base, parts: [desk, atStrip] }).error);
  assert.ok(fit(desk, 0, strip, { ...base, parts: [desk, { ...atStrip, kind: "room" }] }).object);
  assert.ok(fit(desk, 0, strip, { parts: [desk], spots: [atStrip] }).error);
  const [a, b] = geom(first).outline.slice(2), dx = b.x - a.x, dy = b.y - a.y;
  const chair = { x: (a.x + b.x) / 2 + dy / Math.hypot(dx, dy), y: (a.y + b.y) / 2 - dx / Math.hypot(dx, dy) };
  assert.ok(fit(desk, 0, strip, { parts: [desk], spots: [chair] }).error);
  assert.ok(fit(desk, 2, strip, base).error);
});

test("the empty corner of an oval table's bounding box is free", () => {
  const first = fit(desk, 0, strip, base).object, b = geom(first).bounds;
  const table = { id: "table", kind: "table", shape: "oval",
    x: b.right + 39, y: b.bottom + 39, width: 80, height: 80, rotation: 0 };
  assert.ok(fit(desk, 0, strip, { ...base, parts: [desk, table] }).object);
  assert.ok(fit(desk, 0, strip, { ...base, parts: [desk, { ...table, x: first.x, y: first.y }] }).error);
});

test("moving a registered chair by its pin carries the desk and keeps the number at the chair", () => {
  const spot = { ...geom(desk).chair, id: desk.spotId, zone: "8N" };
  const layout = { objects: [desk], customSpots: [spot], seats: [{ ...spot, id: "reg", spotId: spot.id, code: "8N49" }] };
  const selected = selectedLayoutItems(layout, [{ kind: "seat", id: spot.id }]);
  const destination = { x: 180, y: 240 };
  const move = { action: "move", snapDistance: 15 };
  const result = layoutPlacement(move, destination, selected, layout);
  assert.equal(result.error, "");
  assert.equal(result.items.length, 2);
  storeLayoutPlacement(layout, result.items);
  samePoint(geom(layout.objects[0]).chair, destination);
  samePoint(layout.seats[0], destination);
  samePoint(layout.customSpots[0], destination);
  assert.equal(layout.objects[0].spotId, spot.id);
  assert.equal(layout.seats[0].code, "8N49");
  assert.equal(layout.seats[0].spotId, spot.id);
  // Even a chair that an older editor displaced is reattached at the explicitly chosen point.
  layout.customSpots[0].x += 12;
  layout.seats[0].x += 12;
  const again = layoutPlacement(move, destination, selectedLayoutItems(layout, [{ kind: "seat", id: spot.id }]), layout);
  samePoint(geom(again.items.find(item => item.object.kind === "desk").object).chair, destination);
});

test("a chair cannot be moved onto another workstation, or apart from its unselected desk in a group move", () => {
  const other = { ...desk, id: "other", spotId: "chair-b", x: desk.x + 60 };
  const spot = { ...geom(desk).chair, id: desk.spotId };
  const cabinet = { kind: "cabinet", id: "cabinet", x: 400, y: 380, width: 10, height: 5, rotation: 0 };
  const layout = { objects: [desk, other, cabinet], customSpots: [spot], seats: [] };
  const selected = selectedLayoutItems(layout, [{ kind: "seat", id: spot.id }]);
  const point = geom(other).matrix.transformPoint({ x: 0, y: .25 });
  assert.ok(layoutPlacement({ action: "move", snapDistance: 15 }, point, selected, layout).error);
  const partial = selectedLayoutItems(layout, [selected[0].ref, { kind: "cabinet", id: cabinet.id }]);
  assert.match(layoutPlacement({ action: "move", snapDistance: 0 }, { x: 150, y: 120 }, partial, layout).error, /책상도 함께/);
});

test("confirming a chair at its existing location is a no-op and a real chair move preserves its bank", () => {
  const spot = { ...geom(desk).chair, id: desk.spotId, zone: "8N" };
  const mate = { ...desk, id: "b", x: desk.x + 45, spotId: "chair-b" };
  const floor = { objects: [desk, mate], seats: [{ ...spot, id: "reg", code: "8N83", spotId: spot.id }],
    customSpots: [spot, { ...geom(mate).chair, id: mate.spotId, zone: "8N" }], removedSpotIds: [],
    groups: [{ id: "bank", parts: ["a", "b"], spots: [spot.id, mate.spotId] }] };
  const before = structuredClone(floor);
  const edit = { action: "move", selected: [{ kind: "seat", id: spot.id }], moveTolerance: .25,
    point: { x: spot.x + .1, y: spot.y - .05 } };
  assert.equal(updateLayoutObjects(floor, edit, "move").unchanged, true);
  assert.deepEqual(structuredClone(floor), before);
  edit.point = { x: spot.x + 4, y: spot.y - 5 };
  assert.equal(updateLayoutObjects(floor, edit, "move").error, undefined);
  samePoint(geom(floor.objects[0]).chair, edit.point);
  samePoint(floor.customSpots[0], edit.point);
  samePoint(floor.seats[0], edit.point);
  assert.equal(floor.seats[0].code, "8N83");
  assert.deepEqual(structuredClone(floor.groups), before.groups);
  const deskMove = { action: "move", selected: [{ kind: "desk", id: desk.id }], snapDistance: 0,
    point: { x: desk.x + 80, y: desk.y - 40 } };
  assert.equal(updateLayoutObjects(floor, deskMove, "move").error, undefined);
  samePoint(floor.objects[0], deskMove.point);
  samePoint(geom(floor.objects[0]).chair, floor.seats[0]);
  assert.deepEqual(structuredClone(floor.groups), before.groups);
});

test("table adds and moves reject overlapping desks and chairs while allowing rooms and shared edges", () => {
  const room = { id: "room", kind: "room", x: 100, y: 100, width: 140, height: 100, rotation: 0 };
  const fixed = { id: "desk", kind: "desk", x: 80, y: 100, width: 20, height: 12, rotation: 0 };
  const floor = { objects: [room, fixed], customSpots: [{ id: "chair", x: 145, y: 100, zone: "8N" }],
    seats: [], removedSpotIds: [], groups: [] };
  const add = { action: "add", adding: "table", selected: [], point: { x: fixed.x, y: fixed.y } };
  assert.match(updateLayoutObjects(floor, add, "add").error, /겹칩니다/);
  add.point = { x: 108, y: 100 }; // The 36-wide table touches the desk's right edge inside the room.
  const added = updateLayoutObjects(floor, add, "add");
  assert.equal(added.error, undefined);
  const before = structuredClone(floor);
  const move = { action: "move", selected: added.selected };
  for (const point of [fixed, floor.customSpots[0]]) {
    move.point = point;
    assert.match(layoutPlacement(move, point, selectedLayoutItems(floor, move.selected), floor).error, /겹칩니다/);
    assert.match(updateLayoutObjects(floor, move, "move").error, /겹칩니다/);
    assert.deepEqual(structuredClone(floor), before);
  }
  move.point = { x: 108, y: 115 };
  assert.equal(updateLayoutObjects(floor, move, "move").error, undefined);
  samePoint(floor.objects.at(-1), move.point);
});

test("desk and standalone seat placement respect fixed facilities but allow room interiors and round furniture corners", () => {
  const fixed = { kind: "elevator", id: "lift", x: 260, y: 260, width: 28, height: 30, rotation: 35 };
  const floor = { seats: [], customSpots: [], objects: [] };
  const add = { action: "add", adding: "desk", snapDistance: 10, newSpotId: "new-chair" };
  for (const kind of ["elevator", "stairs", "opening", "wall", "pillar", "table", "sofa"]) {
    floor.objects = [{ ...fixed, kind }];
    assert.ok(layoutPlacement(add, fixed, [], floor).error, kind);
    assert.ok(newSpotPlacementError(fixed, floor), kind);
  }
  floor.objects = [{ ...fixed, kind: "room" }];
  assert.equal(layoutPlacement(add, fixed, [], floor).error, "");
  assert.equal(newSpotPlacementError(fixed, floor), "");
  floor.objects = [{ ...fixed, kind: "table", width: 40, height: 40, shape: "oval", rotation: 0 }];
  assert.equal(newSpotPlacementError({ x: 279, y: 279 }, floor), "");
  assert.ok(newSpotPlacementError({ x: 280.5, y: 260 }, floor));
});

test("resizing the short-end cabinet uses the same footprint in the preview and save", () => {
  const cabinet = { ...fit(desk, 2, "desk-end-single", base).object, id: "end" };
  const floor = { objects: [desk, cabinet], seats: [], customSpots: [] };
  const edit = { selected: [{ id: cabinet.id, kind: cabinet.kind }], properties: {} };
  const selected = selectedLayoutItems(floor, edit.selected);
  const enlarge = { height: cabinet.height + 8 };
  const before = structuredClone(floor);
  const { error } = propertyPlacement(floor, selected, enlarge, edit);
  assert.match(error, /겹칩니다/);
  assert.equal(updateLayoutObjects(floor, edit, "resize", enlarge).error, error);
  assert.deepEqual(floor, before);
  const shrink = { height: cabinet.height * .8 };
  assert.equal(propertyPlacement(floor, selected, shrink, edit).error, "");
  assert.equal(updateLayoutObjects(floor, edit, "resize", shrink).error, undefined);
  assert.equal(floor.objects[1].height, shrink.height);
});

test("waiting for the first edge is neutral feedback, but cannot commit a placement", () => {
  const floor = { objects: [desk], customSpots: [], seats: [] };
  const edit = { selected: [{ id: desk.id, kind: desk.kind }], properties: {}, edgeFit: { choice: 0 } };
  const selection = selectedLayoutItems(floor, edit.selected);
  const pending = propertyPlacement(floor, selection, {}, edit);
  assert.equal(pending.awaitingEdge, true);
  assert.equal(updateLayoutObjects(floor, edit, "resize", {}).error, pending.error);
  edit.edgeFit = { choice: 0, targetId: undefined, point: null }; // An actual tap in empty space.
  const missed = propertyPlacement(floor, selection, {}, edit);
  assert.equal(missed.awaitingEdge, false);
  assert.ok(missed.error);
});

test("a mobile 30° step joins a compatible edge, carries only its chair and saves the displayed pose", () => {
  const target = { ...desk, id: "fixed", spotId: "fixed-chair" };
  const aligned = neighbor(desk, target, 1, 0);
  const moving = { ...aligned, x: aligned.x + 2, rotation: aligned.rotation - 42 };
  const fixedSpot = { ...geom(target).chair, id: target.spotId }, movingSpot = { ...geom(moving).chair, id: moving.spotId };
  const unaffected = { id: "unrelated", x: 300, y: 250 };
  const floor = { objects: [target, moving], groups: [], seats: [fixedSpot, movingSpot, unaffected].map((spot, i) =>
    ({ id: `reg-${i}`, code: `8N${i + 1}`, spotId: spot.id, ...identity(spot) })), customSpots: [fixedSpot, movingSpot, unaffected] };
  const selected = [{ kind: "desk", id: moving.id }], items = selectedLayoutItems(floor, selected);
  const changes = { rotation: moving.rotation + 30 };
  const step = { selected, snapDistance: 8, properties: { rotationStep: "snap" } };
  const preview = propertyPlacement(floor, items, changes, step);
  assert.equal(preview.mateId, target.id);
  assert.equal(preview.mirrored, false);
  const finalDesk = preview.items[0].object, finalChair = preview.items[1].object;
  samePoint(finalDesk, aligned);
  samePoint(finalChair, geom(finalDesk).chair);
  assert.ok(Math.abs(finalDesk.rotation - aligned.rotation) < 1e-7);
  assert.equal(finalDesk.worktopShear, moving.worktopShear);
  const exact = propertyPlacement(floor, items, changes, { ...step, properties: { rotationStep: "exact" } });
  assert.equal(exact.seam, undefined);
  assert.equal(exact.items[0].object.rotation, changes.rotation);
  samePoint(exact.items[0].object, moving);
  assert.equal(updateLayoutObjects(floor, step, "resize", changes).error, undefined);
  samePoint(floor.objects[1], finalDesk);
  samePoint(floor.seats[1], finalChair);
  samePoint(floor.seats[0], fixedSpot);
  samePoint(floor.seats[2], unaffected);
});

test("a mobile rotation preserves the fractional 30° step when free and rejects an obstructed position", () => {
  const original = { ...desk, rotation: 11.1234567 };
  const floor = { objects: [original], customSpots: [{ id: desk.spotId, ...geom(original).chair }], seats: [] };
  const ref = { kind: desk.kind, id: desk.id }, changes = { rotation: original.rotation + 30 };
  const edit = { selected: [ref], properties: { rotationStep: "snap" }, snapDistance: 8 };
  const selected = selectedLayoutItems(floor, edit.selected);
  const placed = propertyPlacement(floor, selected, changes, edit);
  assert.equal(placed.error, "");
  assert.equal(placed.items[0].object.rotation, changes.rotation);
  samePoint(placed.items[0].object, desk);
  const inside = geom(placed.items[0].object).matrix.transformPoint({ x: 0, y: .25 });
  floor.objects.push({ kind: "cabinet", id: "blocking", ...inside, width: 5, height: 5, rotation: 0 });
  assert.ok(propertyPlacement(floor, selected, changes, edit).error);
  const unchanged = JSON.stringify(floor);
  assert.ok(updateLayoutObjects(floor, edit, "resize", changes).error);
  assert.equal(JSON.stringify(floor), unchanged);
});

test("a rotated bank joins an external edge rigidly without reassigning members or moving an external chair", () => {
  const target = { ...desk, id: "fixed", spotId: "fixed-chair" };
  const aligned = neighbor(desk, target, 1, 0);
  const dx = aligned.x - target.x, dy = aligned.y - target.y, len = Math.hypot(dx, dy);
  for (const extraTurn of [0, 12]) {
    const distance = extraTurn ? 180 : 40;
    const first = { ...aligned, x: aligned.x + 2 * dx / len, y: aligned.y + 2 * dy / len };
    const second = { ...first, id: "b", spotId: "chair-b", x: first.x + distance * dx / len, y: first.y + distance * dy / len };
    const approximate = rotateDeskGroup([first, second].map(object => ({ object })), { ...first, rotation: extraTurn });
    const original = rotateDeskGroup(approximate, deskGroupCenter(approximate, -30)).map(i => i.object);
    const group = { id: "bank", parts: [desk.id, second.id], spots: [] };
    const objects = [target, ...original];
    const floor = { objects, groups: [structuredClone(group)], customSpots: objects.map(d => ({ id: d.spotId, ...geom(d).chair })),
      seats: objects.map((d, i) => ({ id: `reg-${i}`, spotId: d.spotId, ...geom(d).chair, code: `8N${i + 1}` })) };
    const selected = original.map(d => ({ id: d.id, kind: "desk" })), refs = selectedLayoutItems(floor, selected);
    const draft = { groupId: group.id, rotationStep: "snap", rotation: 30 };
    const fullTurn = deskGroupRotationPlacement(floor, refs, { ...draft, rotation: 0 }, 8);
    assert.equal(fullTurn.seam, undefined);
    samePoint(fullTurn.items[0].object, original[0]);
    const placed = deskGroupRotationPlacement(floor, refs, draft, 8);
    assert.equal(placed.error, "");
    assert.equal(Boolean(placed.seam), extraTurn === 0);
    samePoint(placed.items[0].object, extraTurn ? approximate[0].object : aligned);
    assert.ok(Math.abs(Math.hypot(placed.items[0].object.x - placed.items[1].object.x,
      placed.items[0].object.y - placed.items[1].object.y) - distance) < 1e-8);
    const before = JSON.stringify(floor.seats[0]);
    assert.equal(updateLayoutObjects(floor, { selected, snapDistance: 8 }, "rotate-group", draft).error, undefined);
    assert.equal(JSON.stringify(floor.seats[0]), before);
    assert.deepEqual(floor.groups, [group]);
    for (let i = 1; i <= 2; i++) {
      samePoint(floor.objects[i], placed.items[i - 1].object);
      samePoint(floor.seats[i], geom(floor.objects[i]).chair);
    }
  }
});

test("ordinary and curved desks keep a stationary registered chair out of a rotation or conversion preview", () => {
  for (const shape of ["", "curved-workstation"]) {
    const spot = { ...geom(desk).chair, id: desk.spotId };
    const floor = { objects: [desk], customSpots: [spot], seats: [{ id: "registered", code: "8N49", spotId: spot.id, ...identity(spot) }] };
    const edit = { selected: [{ id: desk.id, kind: desk.kind }], properties: {} };
    for (const changes of [{ shape, width: 7, height: 3 }, { rotation: 147 }]) {
      const selection = selectedLayoutItems(floor, edit.selected);
      const placed = propertyPlacement(floor, selection, changes, edit);
      assert.equal(placed.error, "");
      assert.deepEqual(Array.from(placed.items, item => item.object.kind), ["desk"]);
      const before = JSON.stringify([floor.customSpots, floor.seats]);
      assert.equal(updateLayoutObjects(floor, edit, "resize", changes).error, undefined);
      assert.equal(JSON.stringify([floor.customSpots, floor.seats]), before);
    }
  }
});

test("the concave face of a curved desk remains available to a stationary seat when resizing", () => {
  const curved = { ...desk, shape: "curved-workstation", width: 28, height: 16, rotation: 0, deskEnds: [0, 0] };
  const spot = { id: desk.spotId, x: curved.x + 1, y: curved.y + 7 };
  const floor = { objects: [curved], customSpots: [spot], seats: [] };
  const edit = { selected: [{ id: desk.id, kind: desk.kind }], properties: {} };
  const selection = selectedLayoutItems(floor, edit.selected);
  assert.equal(propertyPlacement(floor, selection, { width: 29 }, edit).error, "");
  assert.match(propertyPlacement(floor, selection, { height: 35 }, edit).error, /겹칩니다/);
});

test("editing a room containing desks is allowed and an older registration stays selected after moving", () => {
  const room = { id: "room", kind: "room", width: 80, height: 60, x: desk.x, y: desk.y, rotation: 0 };
  const legacy = { id: "legacy", code: "8N91", x: 100, y: 100, zone: "8N" };
  const floor = { objects: [desk, room], groups: [], customSpots: [], removedSpotIds: [], seats: [legacy] };
  const roomEdit = { selected: [{ kind: "room", id: "room" }], properties: {} };
  assert.equal(updateLayoutObjects(floor, roomEdit, "resize", { height: 70, label: "회의실" }).error, undefined);
  assert.equal(floor.objects[1].label, "회의실");
  const ref = { id: legacy.id, kind: "seat", legacySeatId: legacy.id };
  const move = { selected: [ref], action: "move", point: { x: 91, y: 80 }, snapDistance: 0 };
  const { selected } = updateLayoutObjects(floor, move, "move");
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, floor.seats[0].spotId);
  assert.equal(selected[0].legacySeatId, undefined);
  assert.equal(selectedLayoutItems(floor, selected)[0].seats.seats[0].code, legacy.code);
});
