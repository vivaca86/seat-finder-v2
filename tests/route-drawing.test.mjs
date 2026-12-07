import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

class RecordingPath {
  commands = [];
  moveTo(...p) { this.commands.push(["M", ...p]); }
  lineTo(...p) { this.commands.push(["L", ...p]); }
  quadraticCurveTo(...p) { this.commands.push(["Q", ...p]); }
  closePath() { this.commands.push(["Z"]); }
}

const source = readFileSync(new URL("../map-view.js", import.meta.url), "utf8");
const { MapView, walkingArrowPath } = runInNewContext(source + "\n({ MapView, walkingArrowPath })",
  { Path2D: RecordingPath });

test("the route keeps the verified curves, its arrival point and the same cached shape when panned", () => {
  const view = Object.assign(Object.create(MapView.prototype), {
    plan: { fromBoard: p => ({ x: 2 * p.x, y: 3 * p.y }) },
    walkingRoute: [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 25 }],
    walkingStroke: [{ op: "M", x: 5, y: 5 }, { op: "L", x: 12, y: 5 },
      { op: "Q", cx: 15, cy: 5, x: 15, y: 8 }, { op: "L", x: 15, y: 25 }]
  });
  Object.defineProperties(view, { scale: { value: 2, writable: true }, boardScale: { value: 1.4 } });
  const oriented = { a: 0, b: 2, c: -1, d: 0, e: 140, f: 90 };
  const graphic = view.walkingRouteGraphic(oriented);
  assert.deepEqual(graphic.line.commands, [["M", 0, 0], ["L", 0, 28], ["Q", 0, 40, -9, 40], ["L", -60, 40]]);
  assert.equal(view.walkingRouteGraphic({ ...oriented, e: 250, f: 410 }), graphic);
  view.scale = 4;
  assert.notEqual(view.walkingRouteGraphic({ ...oriented, b: 4, c: -2 }), graphic);
  for (const missing of [[], null]) {
    view.walkingStroke = missing;
    assert.deepEqual(view.walkingRouteGraphic(oriented).line.commands,
      [["M", 0, 0], ["L", 0, 40], ["L", -60, 40]]);
  }
});

test("direction marks stay inside the line and point along straight stretches away from corners", () => {
  const width = 5;
  const straight = walkingArrowPath([{ x: 0, y: 0, length: 0 }, { x: 230, y: 0, length: 230 }], width).commands;
  assert.equal(straight.filter(([op]) => op === "M").length, 2);
  for (let i = 0; i < straight.length; i += 5) {
    const arrow = straight.slice(i, i + 5);
    assert.deepEqual(arrow.map(p => p[0]), ["M", "L", "L", "L", "Z"]);
    assert.ok(arrow.slice(1, 4).every(([, x, y]) => x < arrow[0][1] && Math.abs(y) < (width - .9) / 2));
  }
  const bent = walkingArrowPath([{ x: 0, y: 0, length: 0 }, { x: 50, y: 0, length: 50 },
    { x: 50, y: -50, length: 100 }], width).commands;
  assert.equal(bent.filter(([op]) => op === "M").length, 1);
  assert.ok(bent.filter(p => p.length > 1).every(([, x, y]) => Math.hypot(x - 50, y) > 7));
  assert.equal(walkingArrowPath([{ x: 0, y: 0, length: 0 }, { x: 8, y: 0, length: 8 }], width).commands.length, 0);
});
