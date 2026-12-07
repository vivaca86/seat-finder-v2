import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../floor-navigation.js", import.meta.url), "utf8");
const rectangle = (kind, x, y, width, height, label) => ({ kind, x, y, width, height, label });
function bounds(part) {
  return { left: part.x - part.width / 2, right: part.x + part.width / 2,
    top: part.y - part.height / 2, bottom: part.y + part.height / 2 };
}
const { route, stroke, clearRouteLine } = runInNewContext(source + "\n({route:findFloorRoute,stroke:buildRouteStroke,clearRouteLine})", {
  boardSize: 200, boardInset: 2,
  floorObstacleGeometry(part) {
    const b = bounds(part);
    const outline = [{ x: b.left, y: b.top }, { x: b.right, y: b.top }, { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }];
    const sides = outline.map((p, i) => {
      const q = outline[(i + 1) % outline.length];
      return { p, q, dx: q.x - p.x, dy: q.y - p.y,
        left: Math.min(p.x, q.x), right: Math.max(p.x, q.x), top: Math.min(p.y, q.y), bottom: Math.max(p.y, q.y) };
    });
    return { bounds: b, outline, sides };
  },
  deskGeometry: () => ({ matrix: { a: 12, b: 0, c: 0, d: 12 } })
});
function example() {
  const hall = rectangle("room", 31, 99, 32, 14, "엘리베이터 홀");
  const walls = [rectangle("wall", 100, 10, 180, 2), rectangle("wall", 100, 190, 180, 2),
    rectangle("wall", 10, 100, 2, 180), rectangle("wall", 190, 100, 2, 180)];
  const objects = [...walls, hall], plan = { objects, toBoard: ({ x, y }) => ({ x: x / 3, y: y / 2 }) };
  const seat = { id: "destination", spotId: "chair", x: 159 * 3, y: 99 * 2 };
  const spots = [{ id: "chair", x: seat.x, y: seat.y }];
  return { plan, objects, hall, seat, spots };
}

function samples(path) {
  return path.slice(1).flatMap((end, i) => {
    const start = path[i], n = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) * 3);
    return Array.from({ length: n }, (_, k) => ({ x: start.x + (end.x - start.x) * k / n, y: start.y + (end.y - start.y) * k / n }));
  });
}

test("walk from the actual hall center around the void and furniture, allowing space for the destination chair", () => {
  const { plan, objects, hall, seat, spots } = example();
  const obstacles = [rectangle("opening", 90, 100, 44, 74), rectangle("cabinet", 124, 52, 30, 13),
    rectangle("elevator", 32, 81, 20, 14), rectangle("room", 40, 139, 30, 30)];
  const edited = [...objects, ...obstacles];
  spots.push({ id: "intermediate", x: 146 * 3, y: 95 * 2 });
  const path = route(plan, edited, spots, seat), finish = path.at(-1);
  assert.equal(path[0].x, hall.x);
  assert.equal(path[0].y, hall.y);
  assert.ok(path.length >= 3);
  assert.ok(Math.hypot(finish.x - 159, finish.y - 99) > 4 && Math.hypot(finish.x - 159, finish.y - 99) < 10);
  for (const p of samples(path)) {
    assert.ok(p.x > 10 && p.x < 190 && p.y > 10 && p.y < 190);
    for (const shape of obstacles) {
      const b = bounds(shape);
      assert.ok(p.x < b.left - 0.9 || p.x > b.right + 0.9 || p.y < b.top - 0.9 || p.y > b.bottom + 0.9);
    }
    assert.ok(Math.hypot(p.x - 146, p.y - 95) > 3.5);
  }
  assert.deepEqual(route(plan, edited, spots.slice(), seat), path);
});

test("closed walls, narrow gaps, missing hall and stale chair links never produce a shortcut", () => {
  const { plan, objects, seat, spots } = example();
  assert.ok(route(plan, objects, spots, seat));
  const sealed = [...objects, rectangle("wall", 100, 100, 2, 180)];
  assert.equal(route(plan, sealed, spots, seat), null);
  const narrowGap = [...objects, rectangle("cabinet", 100, 55, 5, 88), rectangle("wall", 100, 145, 2, 88)];
  assert.equal(route(plan, narrowGap, spots, seat), null);
  assert.equal(route(plan, objects.slice(0, -1), spots, seat), null);
  assert.equal(route(plan, objects, spots, { ...seat, spotId: "deleted" }), null);
  assert.equal(route(plan, objects, spots, { ...seat, x: NaN }), null);
  assert.equal(route(plan, [...objects, rectangle("pillar", 159, 99, 7, 7)], spots, seat), null);
  assert.ok(route(plan, objects, spots, { x: seat.x, y: seat.y }));
});

test("a tucked chair may be reached from its aisle, and an intervening wall prevents a false arrival", () => {
  const { plan, objects, seat, spots } = example();
  const desk = { ...rectangle("desk", 159, 90, 26, 14), shape: "joined-workstation", spotId: "chair" };
  const path = route(plan, [...objects, desk], spots, seat);
  assert.ok(path.at(-1).y > 99);
  // The only reachable aisle is on the other side of a wall, three units away.
  const isolated = [...objects, rectangle("wall", 156, 100, 1, 180)];
  assert.equal(route(plan, isolated, spots, seat), null);
});

test("legacy area routes finish inside the selected region, and require reachable floor area there", () => {
  const { plan, objects } = example();
  plan.landmarkAreas = [{ id: "west", bounds: { x: 360, y: 80, width: 90, height: 44 } }];
  const target = { areaId: "west" };
  const path = route(plan, objects, [], target);
  assert.ok(path.at(-1).x >= 120 && path.at(-1).x <= 150 && path.at(-1).y >= 40 && path.at(-1).y <= 62);
  assert.equal(route(plan, [...objects, rectangle("room", 135, 51, 36, 26)], [], target), null);
  assert.equal(route(plan, objects, [], { areaId: "unknown" }), null);
});

test("a long aisle gets a single centered straight segment with tangent corners and identical route endpoints", () => {
  const { plan, objects } = example();
  const path = [{ x: 31, y: 99 }, { x: 88, y: 91 }, { x: 84, y: 128 }, { x: 88, y: 159 }, { x: 148, y: 159 }];
  const original = structuredClone(path);
  const commands = stroke(plan, objects, [], path);
  assert.deepEqual(path, original);
  assert.equal(commands.map(c => c.op).join(""), "MLQLQL");
  assert.deepEqual([commands[0].x, commands[0].y, commands.at(-1).x, commands.at(-1).y], [31,99,148,159]);
  const corners = commands.filter(c => c.op === "Q");
  assert.equal(corners[0].cy, 99);
  assert.equal(corners[1].cy, 159);
  assert.equal(corners[0].cx, corners[1].cx);
});

test("the rounded stroke stays clear around a tight inside corner and is discarded if a new cabinet closes the lane", () => {
  const { plan, objects } = example(), obstacle = rectangle("cabinet", 71, 70, 68, 52);
  const parts = [...objects, obstacle];
  const path = [{ x: 31, y: 100 }, { x: 108, y: 100 }, { x: 108, y: 38 }];
  const commands = stroke(plan, parts, [], path), points = [];
  assert.ok(commands.length >= 3);
  for (const command of commands) {
    if (command.op === "Q") {
      const a = points.at(-1);
      for (let i = 1; i < 100; i++) {
        const t = i / 100, u = 1 - t;
        points.push({ x: u*u*a.x + 2*u*t*command.cx + t*t*command.x, y: u*u*a.y + 2*u*t*command.cy + t*t*command.y });
      }
    }
    points.push(command);
  }
  const b = bounds(obstacle);
  for (const p of samples(points)) {
    const dx = Math.max(0, b.left - p.x, p.x - b.right), dy = Math.max(0, b.top - p.y, p.y - b.bottom);
    assert.ok(Math.hypot(dx, dy) >= 1, "the curve crosses the cabinet's walking margin");
  }
  assert.equal(stroke(plan, [...parts, rectangle("cabinet", 60, 99, 8, 8)], [], path).length, 0);
});

test("off-board and non-finite line endpoints cannot address an adjacent grid row", () => {
  const grid = new Uint8Array(101 * 101);
  const a = { x: 6, y: 100 };
  for (const b of [{ x: -2, y: 100 }, { x: 204, y: 100 }, { x: 20, y: -4 }, { x: NaN, y: 10 }, null]) {
    assert.equal(clearRouteLine(grid, a, b), false);
  }
});
