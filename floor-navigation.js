// Routes and furniture use board coordinates. Registrations and seat points use
// the floor's reference coordinates and are converted at the boundary.
const routeStep = 2;
const routeWidth = Math.floor(boardSize / routeStep) + 1;
const routeCells = routeWidth * routeWidth;
const routeScenes = new WeakMap();
const routeIndex = (x, y) => Math.round(y / routeStep) * routeWidth + Math.round(x / routeStep);
const routePoint = id => ({ x: (id % routeWidth) * routeStep, y: Math.floor(id / routeWidth) * routeStep });
const onRouteBoard = p => Number.isFinite(p?.x) && Number.isFinite(p.y) &&
  p.x >= 0 && p.x <= boardSize && p.y >= 0 && p.y <= boardSize;
// Every traversed cell, including its corners, stays clear of the outline.
const routeMargin = routeStep * Math.SQRT1_2 + 1;

function blockRouteShape(grid, outline) {
  const rowHit = new Map();
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const top = Math.max(0, Math.ceil((Math.min(a.y, b.y) - routeMargin) / routeStep));
    const bottom = Math.min(routeWidth - 1, Math.floor((Math.max(a.y, b.y) + routeMargin) / routeStep));
    for (let row = top; row <= bottom; row++) {
      const y = row * routeStep;
      if ((a.y > y) !== (b.y > y)) {
        if (!rowHit.has(row)) rowHit.set(row, []);
        rowHit.get(row).push(a.x + (y - a.y) * dx / dy);
      }
      // Only inspect the part of a long slanted edge in this row's band.
      const atY = yy => a.x + Math.max(0, Math.min(1, (yy - a.y) / dy)) * dx;
      const x1 = dy ? atY(y - routeMargin) : a.x, x2 = dy ? atY(y + routeMargin) : b.x;
      const left = Math.max(0, Math.ceil((Math.min(x1, x2) - routeMargin) / routeStep));
      const right = Math.min(routeWidth - 1, Math.floor((Math.max(x1, x2) + routeMargin) / routeStep));
      for (let col = left; col <= right; col++) {
        const ex = col * routeStep - a.x, ey = y - a.y;
        const u = Math.max(0, Math.min(1, (ex * dx + ey * dy) / length2));
        if ((ex - dx * u) ** 2 + (ey - dy * u) ** 2 <= routeMargin ** 2) grid[row * routeWidth + col] = 1;
      }
    }
  }
  for (const [row, xs] of rowHit) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 2) {
      const left = Math.max(0, Math.ceil(xs[i - 1] / routeStep));
      const right = Math.min(routeWidth - 1, Math.floor(xs[i] / routeStep));
      if (left <= right) grid.fill(1, row * routeWidth + left, row * routeWidth + right + 1);
    }
  }
}

// Visit all grid cells intersected by the segment. At an exact corner both
// touching cells must be free, the same rule used for a diagonal walking step.
function clearRouteLine(grid, a, b) {
  if (!onRouteBoard(a) || !onRouteBoard(b)) return false;
  let x = Math.round(a.x / routeStep), y = Math.round(a.y / routeStep);
  const endX = Math.round(b.x / routeStep), endY = Math.round(b.y / routeStep);
  const dx = b.x - a.x, dy = b.y - a.y, sx = Math.sign(dx), sy = Math.sign(dy);
  const tx = dx ? routeStep / Math.abs(dx) : Infinity, ty = dy ? routeStep / Math.abs(dy) : Infinity;
  let nextX = dx ? ((x + sx * .5) * routeStep - a.x) / dx : Infinity;
  let nextY = dy ? ((y + sy * .5) * routeStep - a.y) / dy : Infinity;
  while (!grid[y * routeWidth + x]) {
    if (x === endX && y === endY) return true;
    if (x !== endX && y !== endY && Math.abs(nextX - nextY) < 1e-9) {
      if (grid[y * routeWidth + x + sx] || grid[(y + sy) * routeWidth + x]) return false;
      x += sx; y += sy; nextX += tx; nextY += ty;
    } else if (y === endY || (x !== endX && nextX < nextY)) {
      x += sx; nextX += tx;
    } else { y += sy; nextY += ty; }
  }
  return false;
}

function routeTree(grid, start) {
  const parent = new Int32Array(routeCells).fill(-1);
  const costs = new Int32Array(routeCells).fill(2147483647);
  // Integer distances 10/14 give a bounded priority queue for all seats on
  // this floor; later selections reuse the hall's shortest-path tree.
  const buckets = Array.from({ length: 15 }, () => []);
  parent[start] = start; costs[start] = 0; buckets[0].push(start);
  const directions = [-1, 1, -routeWidth, routeWidth, -routeWidth - 1, -routeWidth + 1, routeWidth - 1, routeWidth + 1];
  let pending = 1, cost = 0;
  while (pending) {
    const bucket = buckets[cost % 15];
    if (!bucket.length) { cost++; continue; }
    const node = bucket.pop();
    pending--;
    if (costs[node] !== cost) continue;
    for (let i = 0; i < directions.length; i++) {
      const offset = directions[i], next = node + offset;
      if (grid[next]) continue;
      const diagonal = i >= 4;
      if (diagonal) {
        const horizontal = i % 2 ? 1 : -1;
        if (grid[node + horizontal] || grid[next - horizontal]) continue;
      }
      const nextCost = cost + (diagonal ? 14 : 10);
      if (nextCost >= costs[next]) continue;
      costs[next] = nextCost; parent[next] = node;
      buckets[nextCost % 15].push(next); pending++;
    }
  }
  return parent;
}

function floorRouteScene(plan, parts, spots) {
  const cached = routeScenes.get(parts);
  if (cached && cached.plan === plan && spots.length === cached.spots.length && spots.every((p, i) => p === cached.spots[i])) return cached;
  const hall = parts.find(p => p.kind === "room" && p.label === "엘리베이터 홀");
  if (!hall) return null;
  const walls = plan.objects.filter(p => p.kind === "wall");
  if (!walls.length) return null;
  const limits = walls.map(p => floorObstacleGeometry(p).bounds);
  // The surveyed portion of 2F ends short of the bottom of its square sheet.
  const left = Math.max(boardInset, Math.min(...limits.map(b => b.left)) + routeMargin);
  const right = Math.min(boardSize - boardInset, Math.max(...limits.map(b => b.right)) - routeMargin);
  const top = Math.max(boardInset, Math.min(...limits.map(b => b.top)) + routeMargin);
  const bottom = Math.min(boardSize - boardInset, Math.max(...limits.map(b => b.bottom)) - routeMargin);
  const grid = new Uint8Array(routeCells).fill(1);
  for (let row = Math.ceil(top / routeStep); row <= Math.floor(bottom / routeStep); row++) {
    grid.fill(0, row * routeWidth + Math.ceil(left / routeStep), row * routeWidth + Math.floor(right / routeStep) + 1);
  }
  const workstations = new Map(), shapes = [];
  for (const p of parts) {
    if (p === hall) continue;
    const shape = floorObstacleGeometry(p);
    shapes.push(shape);
    blockRouteShape(grid, shape.outline);
    if (p.kind === "desk" && p.shape === "joined-workstation" && p.spotId) workstations.set(p.spotId, p);
  }
  const chairs = new Map();
  for (const spot of spots) {
    const point = plan.toBoard(spot), workstation = workstations.get(spot.id);
    const m = workstation && deskGeometry(workstation).matrix;
    const radius = m ? Math.max(2.5, .22 * Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d))) : 3.5;
    chairs.set(spot.id, { ...point, radius, facing: m && { x: m.c, y: m.d } });
    const reach = radius + routeMargin;
    for (let row = Math.max(0, Math.ceil((point.y - reach) / routeStep)); row <= Math.min(routeWidth - 1, Math.floor((point.y + reach) / routeStep)); row++) {
      const half = Math.sqrt(Math.max(0, reach ** 2 - (row * routeStep - point.y) ** 2));
      grid.fill(1, row * routeWidth + Math.max(0, Math.ceil((point.x - half) / routeStep)),
        row * routeWidth + Math.min(routeWidth, Math.floor((point.x + half) / routeStep) + 1));
    }
  }
  const start = routeIndex(hall.x, hall.y);
  if (grid[start] !== 0 || !clearRouteLine(grid, hall, routePoint(start))) return null;
  const scene = { plan, spots: spots.slice(), hall, start, chairs, shapes, grid, parent: routeTree(grid, start) };
  routeScenes.set(parts, scene);
  return scene;
}

// A chair tucked under the lip of a desk can lie inside its walking-clearance
// buffer. Test the unobstructed reach from the aisle to the actual chair;
// the route itself still ends in a cell with full walking clearance.
function visibleChair(goal, point, shapes, chairs) {
  const dx = point.x - goal.x, dy = point.y - goal.y, length2 = dx * dx + dy * dy;
  for (const c of chairs) {
    const x = c.x - goal.x, y = c.y - goal.y;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (length2 || 1)));
    if (Math.hypot(x - t * dx, y - t * dy) < c.radius) return false;
  }
  const left = Math.min(goal.x, point.x), right = Math.max(goal.x, point.x);
  const top = Math.min(goal.y, point.y), bottom = Math.max(goal.y, point.y);
  for (const geometry of shapes) {
    for (const s of geometry.sides) {
      if (s.right < left || s.left > right || s.bottom < top || s.top > bottom) continue;
      const a = dx * (s.p.y - goal.y) - dy * (s.p.x - goal.x);
      const b = dx * (s.q.y - goal.y) - dy * (s.q.x - goal.x);
      const c = s.dx * (goal.y - s.p.y) - s.dy * (goal.x - s.p.x);
      const d = s.dx * (point.y - s.p.y) - s.dy * (point.x - s.p.x);
      if (a * b <= 0 && c * d <= 0) return false;
    }
  }
  return true;
}

function routeArrival(scene, goal, area) {
  const { parent } = scene;
  const reach = goal.radius + 7;
  const bounds = area ?? { left: goal.x - reach, right: goal.x + reach, top: goal.y - reach, bottom: goal.y + reach };
  const nearShapes = area ? [] : scene.shapes.filter(({ bounds: b }) =>
    b.left <= bounds.right && b.right >= bounds.left && b.top <= bounds.bottom && b.bottom >= bounds.top);
  const nearChairs = area ? [] : [...scene.chairs.values()].filter(c =>
    c !== goal && Math.hypot(c.x - goal.x, c.y - goal.y) <= reach + c.radius);
  let best = -1, bestScore = Infinity;
  for (let y = Math.max(0, Math.ceil(bounds.top / routeStep)); y <= Math.min(routeWidth - 1, Math.floor(bounds.bottom / routeStep)); y++) {
    for (let x = Math.max(0, Math.ceil(bounds.left / routeStep)); x <= Math.min(routeWidth - 1, Math.floor(bounds.right / routeStep)); x++) {
      const id = y * routeWidth + x;
      if (parent[id] < 0) continue;
      const p = routePoint(id), dx = p.x - goal.x, dy = p.y - goal.y, d = Math.hypot(dx, dy);
      if (!area && (d > reach || !visibleChair(goal, p, nearShapes, nearChairs))) continue;
      const facing = goal.facing;
      const alignment = facing ? (dx * facing.x + dy * facing.y) / (d * Math.hypot(facing.x, facing.y) || 1) : 0;
      const score = d - 3 * alignment;
      if (score < bestScore) { best = id; bestScore = score; }
    }
  }
  return best;
}

function findFloorRoute(plan, parts, spots, destination) {
  if (!plan?.toBoard || !Array.isArray(plan.objects) || !Array.isArray(parts) || !Array.isArray(spots) || !destination) return null;
  const scene = floorRouteScene(plan, parts, spots);
  if (!scene) return null;
  let goal, area;
  if (destination.areaId) {
    const b = plan.landmarkAreas?.find(a => a.id === destination.areaId)?.bounds;
    if (!b) return null;
    const a = plan.toBoard(b), end = plan.toBoard({ x: b.x + b.width, y: b.y + b.height });
    area = { left: a.x, top: a.y, right: end.x, bottom: end.y };
    goal = { x: (a.x + end.x) / 2, y: (a.y + end.y) / 2 };
  } else {
    if (!Number.isFinite(destination.x) || !Number.isFinite(destination.y)) return null;
    const position = plan.toBoard(destination);
    goal = scene.chairs.get(destination.spotId);
    if (!goal) {
      if (destination.spotId) return null;
      goal = [...scene.chairs.values()].find(c => Math.hypot(c.x - position.x, c.y - position.y) < .5) ?? { ...position, radius: 0 };
    }
    if (goal.x < 0 || goal.y < 0 || goal.x > boardSize || goal.y > boardSize) return null;
  }
  const last = routeArrival(scene, goal, area);
  if (last < 0) return null;
  const reverse = [];
  for (let id = last; id !== scene.start; id = scene.parent[id]) reverse.push(routePoint(id));
  reverse.push(routePoint(scene.start));
  const path = [{ x: scene.hall.x, y: scene.hall.y }];
  for (let i = reverse.length - 1; i >= 0;) {
    while (i > 0 && clearRouteLine(scene.grid, path.at(-1), reverse[i - 1])) i--;
    const next = reverse[i--], previous = path.at(-1);
    if (previous.x !== next.x || previous.y !== next.y) path.push(next);
  }
  return path.length >= 2 ? path : null;
}

// Approximate clearance from the already expanded obstacle mask. A straight
// lane in a broad aisle can be centered; narrow aisles always remain usable.
function aisleClearance(grid) {
  const distances = Uint8Array.from(grid, cell => cell ? 0 : 18);
  for (const sign of [1, -1]) {
    const end = sign === 1 ? routeCells - routeWidth : routeWidth - 1;
    for (let i = sign === 1 ? routeWidth : routeCells - routeWidth - 1; i !== end; i += sign) {
      if (!distances[i]) continue;
      const above = i - sign * routeWidth;
      distances[i] = Math.min(distances[i], distances[i - sign] + 3, distances[above] + 3,
        distances[above - 1] + 4, distances[above + 1] + 4);
    }
  }
  return distances;
}

const routeDistance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const routeLerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function laneScore(scene, a, b) {
  const steps = Math.max(1, Math.ceil(routeDistance(a, b) / routeStep));
  let score = 0;
  for (let i = 0; i <= steps; i++) {
    const p = routeLerp(a, b, i / steps);
    score += scene.clearances[routeIndex(p.x, p.y)];
  }
  return score / (steps + 1);
}

function straightRouteLanes(scene, path) {
  const pts = path.slice();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], next = pts[i + 1];
    const axis = Math.abs(next.x - a.x) > Math.abs(next.y - a.y) ? "x" : "y";
    const side = axis === "x" ? "y" : "x", sign = Math.sign(next[axis] - a[axis]);
    let last = i, low = a[side], high = low;
    while (last + 1 < pts.length) {
      const p = pts[last], q = pts[last + 1], along = (q[axis] - p[axis]) * sign;
      const min = Math.min(low, q[side]), max = Math.max(high, q[side]);
      const across = Math.abs(q[side] - p[side]);
      if (along <= 0 || across > along * (along <= 10 ? .55 : .27) || max - min > 20) break;
      low = min; high = max; last++;
    }
    if (last === i || Math.abs(pts[last][axis] - a[axis]) < 24) continue;
    const b = pts[last], before = pts[i - 1], after = pts[last + 1];
    const center = (low + high) / 2;
    let best = null, originalLength = 0;
    for (let k = i; k < last; k++) originalLength += routeDistance(pts[k], pts[k + 1]);
    function offer(from, to, allowance) {
      if ((!before && routeDistance(a, from)) || (!after && routeDistance(b, to))) return;
      if (!clearRouteLine(scene.grid, from, to) || (before && !clearRouteLine(scene.grid, before, from)) ||
          (after && !clearRouteLine(scene.grid, to, after))) return;
      const detour = routeDistance(from, to) - originalLength +
        (before ? routeDistance(before, from) - routeDistance(before, a) : 0) +
        (after ? routeDistance(to, after) - routeDistance(b, after) : 0);
      if (detour > allowance) return;
      const shift = (Math.abs(from[side] - center) + Math.abs(to[side] - center)) / 2;
      const score = laneScore(scene, from, to) - shift * .15 - Math.max(0, detour) * .25;
      if (!best || score > best.score) best = { from, to, score };
    }
    // At most 12 board units sideways from every point in the original lane.
    const lanes = !before ? [a[side]] : !after ? [b[side]] : [];
    if (before && after) {
      for (let at = Math.ceil((high - 12) / routeStep) * routeStep; at <= low + 12; at += routeStep) lanes.push(at);
    }
    for (const at of lanes) {
      if ((!after && at !== b[side]) || Math.max(at - low, high - at) > 12) continue;
      offer({ ...a, [side]: at }, { ...b, [side]: at }, 7);
    }
    // Offset pillars at opposite ends sometimes prevent an exactly axial
    // route. A single shallow diagonal can still replace a long zigzag.
    if (!best && last > i + 1 && originalLength >= 52) {
      const radius = Math.min(16, Math.ceil(originalLength * .08 / 2) * 2);
      for (let start = before ? -radius : 0; start <= (before ? radius : 0); start += 2) {
        for (let end = after ? -radius : 0; end <= (after ? radius : 0); end += 2) {
          const x = a[side] + start, y = b[side] + end;
          if (Math.abs(y - x) > originalLength * .15) continue;
          offer({ ...a, [side]: x }, { ...b, [side]: y }, Math.min(16, originalLength * .07));
        }
      }
    }
    if (best) pts.splice(i, last - i + 1, best.from, best.to);
  }
  // Leave the hall along its center line when its junction with the main
  // aisle is unobstructed. Keep the first real bend inside the same junction.
  if (pts.length > 2) {
    const [a, b, c] = pts;
    const h = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
    const side = h ? "y" : "x", axis = h ? "x" : "y";
    const along = c[side] - b[side], across = c[axis] - b[axis];
    if (Math.abs(along) > 24 && Math.abs(across) < Math.abs(along) * .3 && Math.abs(a[side] - b[side]) <= 15) {
      const cross = { [side]: a[side], [axis]: b[axis] + (a[side] - b[side]) * across / along };
      if (clearRouteLine(scene.grid, a, cross) && clearRouteLine(scene.grid, cross, c)) pts[1] = cross;
    }
  }
  for (let i = 1; i < pts.length - 1;) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1], length = routeDistance(a, c);
    const detour = routeDistance(a, b) + routeDistance(b, c) - length;
    const offset = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / (length || 1);
    if (offset <= 4 && detour <= 3 && clearRouteLine(scene.grid, a, c)) {
      pts.splice(i, 1);
      i = Math.max(1, i - 1);
    } else i++;
  }
  return pts;
}

// A quadratic stays in the convex hull of its control points. Subdivide until
// each hull's bounding box covers only free cells. This covers the entire arc,
// including the stretches between samples and the exact tangent endpoints.
function clearRouteCurve(grid, a, b, c, depth = 0) {
  const left = Math.ceil(Math.min(a.x, b.x, c.x) / routeStep - .5);
  const right = Math.floor(Math.max(a.x, b.x, c.x) / routeStep + .5);
  const top = Math.ceil(Math.min(a.y, b.y, c.y) / routeStep - .5);
  const bottom = Math.floor(Math.max(a.y, b.y, c.y) / routeStep + .5);
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      if (grid[row * routeWidth + col] !== 0) {
        if (depth >= 6) return false;
        const ab = routeLerp(a, b, .5), bc = routeLerp(b, c, .5), mid = routeLerp(ab, bc, .5);
        if (grid[routeIndex(mid.x, mid.y)]) return false;
        return clearRouteCurve(grid, a, ab, mid, depth + 1) && clearRouteCurve(grid, mid, bc, c, depth + 1);
      }
    }
  }
  return true;
}

function buildRouteStroke(plan, parts, spots, path) {
  if (!plan?.toBoard || !Array.isArray(plan.objects) || !Array.isArray(parts) || !Array.isArray(spots) ||
      !Array.isArray(path) || path.length < 2) return [];
  const scene = floorRouteScene(plan, parts, spots);
  if (!scene || path.some((p, i) => i && !clearRouteLine(scene.grid, path[i - 1], p))) return [];
  scene.clearances ??= aisleClearance(scene.grid);
  const points = straightRouteLanes(scene, path);
  const commands = [{ op: "M", ...points[0] }];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const incoming = routeDistance(a, b), outgoing = routeDistance(b, c);
    let rounded = false;
    for (let trim = Math.min(12, incoming * .45, outgoing * .45); trim >= .75; trim /= 2) {
      const from = routeLerp(b, a, trim / incoming), to = routeLerp(b, c, trim / outgoing);
      if (!clearRouteCurve(scene.grid, from, b, to)) continue;
      commands.push({ op: "L", ...from }, { op: "Q", cx: b.x, cy: b.y, ...to });
      rounded = true;
      break;
    }
    if (!rounded) commands.push({ op: "L", ...b });
  }
  commands.push({ op: "L", ...points.at(-1) });
  return commands;
}
