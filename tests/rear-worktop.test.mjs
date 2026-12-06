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
const { fit, geom, overlaps, neighbor, rearFootprintAt } = runInNewContext(sources.join("\n") +
  "\n({ fit: rearWorktopPlacement, geom: deskGeometry, overlaps: deskOutlinesOverlap, neighbor: joinedNeighbor, rearFootprintAt })",
{ DOMMatrix: Matrix, document: { getElementById: () => null } });
const desk = Object.freeze({ id: "a", kind: "desk", shape: "joined-workstation",
  spotId: "chair-a", x: 134, y: 213, width: 21.54, height: 13.27, rotation: 117, worktopShear: -.184 });
const base = { parts: [desk], spots: [geom(desk).chair] };
const strip = "worktop-end", corner = "rounded-worktop-return";
function samePoint(a, b) { assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-8); }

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
