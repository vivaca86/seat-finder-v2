import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const sources = ["workstations.js", "desk-placement.js", "floor-objects.js", "layout-editor.js"].map(file =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8"));
const { fit, geom, overlaps, neighbor, rearFootprintAt, workstationFromMatrix, mirrorWorktop } = runInNewContext(sources.join("\n") +
  "\n({ fit: rearWorktopPlacement, geom: deskGeometry, overlaps: deskOutlinesOverlap, neighbor: joinedNeighbor, rearFootprintAt, workstationFromMatrix, mirrorWorktop })",
{ DOMMatrix: Matrix, document: { getElementById: () => null } });
const desk = Object.freeze({ id: "a", kind: "desk", shape: "joined-workstation",
  spotId: "chair-a", x: 134, y: 213, width: 21.54, height: 13.27, rotation: 117, worktopShear: -.184 });
const base = { parts: [desk], spots: [geom(desk).chair] };
const strip = "worktop-end", corner = "rounded-worktop-return";
function samePoint(a, b) { assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-8); }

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
