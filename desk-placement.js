// Only the two back panels and the two short sides can form a straight joint.
const workstationJoints = [
  [worktopA, [0, 0]], [[0, 0], worktopB],
  [worktopB, [worktopCorner, worktopLip]], [[-worktopCorner, worktopLip], worktopA]
];
const mirroredJointIndex = [1, 0, 3, 2];
const deskGeometryCache = new WeakMap();
const angleDegrees = radians => radians * 180 / Math.PI;
const signedDegrees = degrees => ((degrees % 360) + 540) % 360 - 180;
const directionOf = (a, b) => angleDegrees(Math.atan2(b.y - a.y, b.x - a.x));
const midpointOf = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

function deskGeometry(part) {
  const cached = deskGeometryCache.get(part);
  if (cached) return cached;
  const profiled = Object.hasOwn(deskProfiles, part.shape);
  let matrix = new DOMMatrix().translate(part.x, part.y).rotate(part.rotation);
  if (profiled) {
    const { sx, sy, shear, mx, my } = profileFrame(part);
    matrix = matrix.multiply(new DOMMatrix([sx, 0, sx * shear, sy, -sx * mx, -sy * my]));
  } else {
    matrix = matrix.scale(part.width, part.height);
  }
  const { a, b, c, d, e, f } = matrix;
  const project = ([x, y]) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
  const outline = (profiled ? deskProfiles[part.shape] : deskProfiles["worktop-end"]).map(project);
  const joints = part.shape === "joined-workstation" ? workstationJoints.map(pair => pair.map(project)) : [];
  const chair = joints.length ? project([0, 1.055]) : null;
  const geometry = { ...outlineGeometry(outline), matrix, joints, chair };
  deskGeometryCache.set(part, geometry);
  return geometry;
}

function outlineGeometry(outline) {
  const xs = outline.map(p => p.x), ys = outline.map(p => p.y);
  const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  const winding = Math.sign(outline.reduce((area, p, i) => {
    const next = outline[(i + 1) % outline.length];
    return area + p.x * next.y - next.x * p.y;
  }, 0));
  const sides = outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length], dx = q.x - p.x, dy = q.y - p.y;
    const inset = winding * .008 / (Math.hypot(dx, dy) || 1);
    return { p, q, dx, dy, left: Math.min(p.x, q.x), right: Math.max(p.x, q.x),
      top: Math.min(p.y, q.y), bottom: Math.max(p.y, q.y),
      probe: { x: (p.x + q.x) / 2 - dy * inset, y: (p.y + q.y) / 2 + dx * inset } };
  });
  return { outline, bounds, winding, sides };
}

function insideDesk(point, geometry) {
  const { bounds: b, outline } = geometry;
  if (point.x <= b.left || point.x >= b.right || point.y <= b.top || point.y >= b.bottom) return false;
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[j], b = outline[i];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < a.x + (b.x - a.x) * (point.y - a.y) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

function deskOutlinesOverlap(first, second) {
  const a = first.bounds, b = second.bounds;
  if (a.right <= b.left + .001 || b.right <= a.left + .001 || a.bottom <= b.top + .001 || b.bottom <= a.top + .001) return false;
  const side = (s, r) => s.dx * (r.y - s.p.y) - s.dy * (r.x - s.p.x);
  const crosses = (a, b) => (a > .001 && b < -.001) || (b > .001 && a < -.001);
  for (const s of first.sides) {
    if (s.right < b.left || s.left > b.right || s.bottom < b.top || s.top > b.bottom) continue;
    for (const t of second.sides) {
      if (s.right < t.left || s.left > t.right || s.bottom < t.top || s.top > t.bottom) continue;
      if (crosses(side(s, t.p), side(s, t.q)) && crosses(side(t, s.p), side(t, s.q))) return true;
    }
  }
  // Inset probes distinguish a coincident face from pieces merely sharing an edge.
  const extendsInside = (source, other) => source.sides.some(s => insideDesk(s.probe, other));
  return extendsInside(first, second) || extendsInside(second, first);
}

function deskPlacementScene(layout, items) {
  const moved = new Set(items.map(item => item.ref?.id));
  const fixed = activeFloorParts(layout).filter(p => !moved.has(p.id) && p.kind !== "room");
  const parts = fixed.filter(p => p.kind === "desk" || p.kind === "cabinet");
  const obstacles = fixed.map(part => ({ kind: part.kind, geometry: floorObstacleGeometry(part) }));
  const movedSeats = new Set(items.flatMap(item => item.seats?.seats.map(seat => seat.id) ?? []));
  const points = allSeatSpots(layout);
  const spotIds = new Set(points.map(p => p.id));
  const standalone = layout.seats.filter(seat => !seat.areaId && !movedSeats.has(seat.id) && !spotIds.has(seat.spotId));
  const spots = [...points.filter(p => !moved.has(p.id)), ...standalone].map(mapView.plan.toBoard);
  return { parts, spots, obstacles };
}

function chairTouchesSurface(chair, geometry) {
  const radius = 1.6;
  const { left, right, top, bottom } = geometry.bounds;
  if (chair.x < left - radius || chair.x > right + radius || chair.y < top - radius || chair.y > bottom + radius) return false;
  return insideDesk(chair, geometry) || geometry.sides.some(({ p, q }) => distanceToDeskJoint(chair, [p, q]) < radius);
}

function isFurnitureSurface(part) {
  return part.kind === "desk" || part.kind === "cabinet" || part.kind === "table";
}

function blockedWorkstation(items, scene) {
  const surfaces = items.map(item => item.object).filter(isFurnitureSurface);
  const chairs = items.filter(item => item.object.kind === "seat").map(item => item.object);
  return surfaces.some(part => {
    const shape = floorObstacleGeometry(part);
    return scene.obstacles.some(other => deskOutlinesOverlap(shape, other.geometry)) ||
      scene.spots.some(point => chairTouchesSurface(point, shape));
  }) || chairs.some(point => scene.obstacles.some(obstacle =>
    obstacle.kind !== "chair" && obstacle.kind !== "seat" && chairTouchesSurface(point, obstacle.geometry)));
}

function newWorkstation(point, parts, edit) {
  let closest, distance = Infinity;
  for (const part of parts) {
    if (part.shape !== "joined-workstation") continue;
    const d = Math.hypot(part.x - point.x, part.y - point.y);
    if (d < distance) { closest = part; distance = d; }
  }
  const part = floorPart("desk", point.x, point.y, closest?.width ?? 22, closest?.height ?? 12, {
    shape: "joined-workstation", rotation: edit.heading ?? closest?.rotation ?? 0,
    worktopShear: closest?.worktopShear ?? 0, monitorPose: [.08, .34, 14], spotId: edit.newSpotId
  });
  return edit.flipped ? mirrorWorktop(part) : part;
}

// The profiles are symmetric in local x. Negating their skew reflects the actual
// surface, while the monitor position and angle must be reflected independently.
function mirrorWorktop(part) {
  const mirrored = { ...part };
  if (part.worktopShear !== undefined) mirrored.worktopShear = -part.worktopShear;
  if (part.endDivider !== undefined) mirrored.endDivider = 1 - part.endDivider;
  if (part.monitorPose) {
    const [x, y, angle] = part.monitorPose;
    mirrored.monitorPose = [-x, y, -angle];
  }
  return mirrored;
}

// A new module shares the row's affine frame, including its skew on traced floors.
function joinedNeighbor(source, target, sourceJoint, targetJoint) {
  const [p, q] = workstationJoints[sourceJoint].map(([x, y]) => ({ x, y }));
  const [a, b] = workstationJoints[targetJoint].map(([x, y]) => ({ x, y }));
  const angle = directionOf(b, a) - directionOf(p, q);
  const m = deskGeometry(target).matrix.translate(b.x, b.y).rotate(angle).translate(-p.x, -p.y);
  return workstationFromMatrix(source, m);
}

function workstationFromMatrix(source, m) {
  const sx = Math.hypot(m.a, m.b), sy = (m.a * m.d - m.b * m.c) / sx;
  const shear = (m.a * m.c + m.b * m.d) / (sx * sx);
  const bounds = profileBounds(deskProfiles[source.shape], shear);
  const center = m.transformPoint({ x: bounds.mx - shear * bounds.my, y: bounds.my });
  return { ...source, x: center.x, y: center.y, width: sx * bounds.width, height: sy * bounds.height,
    rotation: signedDegrees(angleDegrees(Math.atan2(m.b, m.a))), worktopShear: shear };
}

const curvedObstacleCache = new WeakMap();

function floorObstacleGeometry(part) {
  const cached = curvedObstacleCache.get(part);
  if (cached) return cached;
  if (part.shape === "curved-workstation") {
    // Trace the same slanted ends and recessed front that the floor canvas shows.
    const outline = [];
    const point = (x, y) => outline.push({ x, y });
    const curve = (...controls) => {
      const start = outline.at(-1);
      for (let step = 1; step <= 12; step++) {
        const t = step / 12, points = [start];
        for (let i = 0; i < controls.length; i += 2) points.push({ x: controls[i], y: controls[i + 1] });
        for (let n = points.length - 1; n > 0; n--) {
          for (let i = 0; i < n; i++) points[i] = { x: points[i].x * (1 - t) + points[i + 1].x * t,
            y: points[i].y * (1 - t) + points[i + 1].y * t };
        }
        outline.push(points[0]);
      }
    };
    partPath({ beginPath() {}, closePath() {}, moveTo: point, lineTo: point, quadraticCurveTo: curve, bezierCurveTo: curve }, part);
    outline.pop(); // The final corner ends at the starting point.
    const m = new DOMMatrix().translate(part.x, part.y).rotate(part.rotation);
    const geometry = outlineGeometry(outline.map(p => m.transformPoint(p)));
    curvedObstacleCache.set(part, geometry);
    return geometry;
  }
  const oval = part.kind === "pillar" || ["oval", "planter", "spiral"].includes(part.shape);
  if (!oval && part.shape !== "east" && part.shape !== "south" && part.kind !== "door") return deskGeometry(part);
  // Use the visible arc of the furniture/opening, in its rotated local frame.
  // Its rectangular bounds can include an entire free corner beside a table.
  let cx = 0, cy = 0, rx = .5, ry = .5, start = 0, end = 360;
  const points = [];
  if (part.kind === "door") {
    // The door swing is a quarter ellipse about its hinge.
    cx = -.5; cy = .5; rx = 1; ry = 1; start = -90; end = 0;
    points.push([cx, cy]);
  } else if (!oval) {
    points.push([-.5, -.5]);
    if (part.shape === "east") {
      cx = (part.curve ?? .5) - .5;
      rx = .5 - cx;
      start = -90; end = 90;
    } else {
      points.push([.5, -.5]);
      cy = .15; ry = .35; end = 180;
    }
  }
  const steps = Math.ceil((end - start) / 7.5);
  for (let i = 0; i <= (oval ? steps - 1 : steps); i++) {
    const a = (start + (end - start) * i / steps) * Math.PI / 180;
    points.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  if (!oval && part.shape === "east") points.push([-.5, .5]);
  const m = deskGeometry(part).matrix;
  const geometry = outlineGeometry(points.map(([x, y]) => m.transformPoint({ x, y })));
  curvedObstacleCache.set(part, geometry);
  return geometry;
}

function rearPanel(target, wing, shape) {
  const desk = deskGeometry(target), seam = desk.joints[wing];
  let matrix = desk.matrix;
  if (shape === "worktop-end") {
    const [[ax, ay], [bx, by]] = workstationJoints[wing];
    const dx = bx - ax, dy = by - ay;
    // Each rear panel is one unit long. Extrude its outside normal in the
    // desk's own frame so a skewed row keeps the same depth at both ends.
    const nx = dy * worktopDepth, ny = -dx * worktopDepth;
    matrix = matrix.multiply(new DOMMatrix([-dx, -dy, nx, ny, (ax + bx + nx) / 2, (ay + by + ny) / 2]));
  }
  const object = workstationFromMatrix({ kind: "cabinet", shape }, matrix);
  return { object, seam, seams: shape === "worktop-end" ? [seam] : desk.joints.slice(0, 2), mateId: target.id, mateIds: [target.id] };
}

function shortEnd(target, wing) {
  const { joints } = deskGeometry(target);
  const seam = joints[wing], hub = joints[0][1];
  // The rear endpoint is also the tip of the partition extending from the hub.
  const rear = seam[wing === 2 ? 0 : 1], front = seam[wing === 2 ? 1 : 0];
  return { target, wing, seam, hub, rear, front };
}

function adjoiningEnd(end, parts) {
  const gap = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  let match = null;
  for (const part of parts) {
    if (part.shape !== "joined-workstation" || part === end.target || (part.id && part.id === end.target.id)) continue;
    const other = shortEnd(part, end.wing === 2 ? 3 : 2);
    // Back-to-back desks share the partition, not merely a corner. At the
    // tip their short faces must continue in opposite directions on one line.
    if (gap(end.hub, other.hub) > .025 || gap(end.rear, other.rear) > .025) continue;
    if (distanceToDeskJoint(end.rear, [end.front, other.front]) > .025) continue;
    if (match) return null;
    match = other;
  }
  return match;
}

function endPanel(target, wing, double, parts) {
  const end = shortEnd(target, wing);
  const other = double ? adjoiningEnd(end, parts) : null;
  if (double && !other) return { error: "등을 맞댄 두 책상의 짧은 끝이 일직선으로 이어진 곳을 선택하세요." };
  const start = wing === 2 && other ? other.front : end.seam[0];
  const finish = wing === 3 && other ? other.front : end.seam[1];
  const rear = other ? midpointOf(end.rear, other.rear) : end.rear;
  const hub = other ? midpointOf(end.hub, other.hub) : end.hub;
  // The surveyed end cabinets on 9F project .35 or .37 panel lengths along
  // the shared partition. Its direction already includes any survey skew.
  const depth = other ? .37 : .35;
  const nx = (rear.x - hub.x) * depth, ny = (rear.y - hub.y) * depth;
  const dx = start.x - finish.x, dy = start.y - finish.y;
  const m = new DOMMatrix([dx, dy, nx, ny, (start.x + finish.x + nx) / 2, (start.y + finish.y + ny) / 2]);
  const source = { kind: "cabinet", shape: "worktop-end", endSpan: double ? 2 : 1 };
  if (other) source.endDivider = ((rear.x - finish.x) * dx + (rear.y - finish.y) * dy) / (dx * dx + dy * dy);
  return { object: workstationFromMatrix(source, m), seam: end.seam, seams: other ? [end.seam, other.seam] : [end.seam],
    mateId: target.id, mateIds: other ? [target.id, other.target.id] : [target.id] };
}

function rearWorktopPlacement(target, wing, shape, scene) {
  const end = shape === "desk-end-single" || shape === "desk-end-double";
  const rear = shape === "worktop-end" || shape === "rounded-worktop-return";
  const validWing = (end && (wing === 2 || wing === 3)) || (rear && (wing === 0 || wing === 1));
  if (target?.kind !== "desk" || target.shape !== "joined-workstation" || !validWing) {
    return { error: end ? "곡면 책상의 짧은 끝을 선택하세요." : "곡면 책상의 뒷변을 선택하세요." };
  }
  const panel = end ? endPanel(target, wing, shape === "desk-end-double", scene.parts) : rearPanel(target, wing, shape);
  if (panel.error) return panel;
  const { object } = panel;
  if (!isLayoutPart({ ...object, id: "preview" })) return { error: "이 책상의 크기와 방향에 맞는 상판을 만들 수 없습니다." };
  const outline = deskGeometry(object);
  const blocked = scene.parts.some(part => part !== target && (!target.id || part.id !== target.id) &&
    part.kind !== "room" && deskOutlinesOverlap(outline, floorObstacleGeometry(part)));
  if (blocked) return { error: end ? "이 끝에는 다른 가구나 시설이 있습니다. 빈 끝면을 선택하세요." :
    "이 뒤쪽에는 다른 가구나 시설이 있습니다. 빈 뒷변을 선택하세요." };
  const blocksChair = scene.spots.some(p => chairTouchesSurface(p, outline));
  if (blocksChair) {
    return { error: end ? "이 끝에는 좌석이 있습니다. 빈 끝면을 선택하세요." : "이 뒤쪽에는 좌석이 있습니다. 빈 뒷변을 선택하세요." };
  }
  return panel;
}

function alignMovedDesk(source, pair, destination) {
  const [p, q] = pair, [a, b] = destination;
  const delta = signedDegrees(directionOf(b, a) - directionOf(p, q));
  const from = midpointOf(p, q), to = midpointOf(a, b);
  const center = new DOMMatrix().translate(to.x, to.y).rotate(delta).translate(-from.x, -from.y).transformPoint(source);
  return { ...source, x: center.x, y: center.y, rotation: signedDegrees(source.rotation + delta) };
}

// Reflect across the perpendicular bisector: the endpoints exchange places,
// the joint stays flush, and the new desk stays on the free side of the seam.
function mirroredNeighbor(part, [a, b]) {
  const middle = midpointOf(a, b);
  const dx = b.x - a.x, dy = b.y - a.y;
  const projection = ((part.x - middle.x) * dx + (part.y - middle.y) * dy) / (dx * dx + dy * dy);
  return { ...mirrorWorktop(part), x: part.x - 2 * projection * dx, y: part.y - 2 * projection * dy,
    rotation: signedDegrees(2 * directionOf(a, b) - part.rotation) };
}

function joinedDeskTransform(source, placed) {
  const turn = signedDegrees(placed.rotation - source.rotation);
  const matrix = new DOMMatrix().translate(placed.x, placed.y).rotate(turn).translate(-source.x, -source.y);
  return { turn, matrix };
}

function moveToJoinedDesk(items, source, placed) {
  const { turn, matrix } = joinedDeskTransform(source, placed);
  const chair = deskGeometry(placed).chair;
  return items.map(item => {
    if (item.object === source) return { ...item, object: placed };
    const id = item.newSpotId ?? item.seats?.spot?.id;
    const { x, y } = id && id === placed.spotId ? chair : matrix.transformPoint(item.object);
    return { ...item, object: { ...item.object, x, y, rotation: signedDegrees(item.object.rotation + turn) } };
  });
}

function distanceToDeskJoint(point, [a, b]) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}

function nearestWorkstationEdge(parts, point, padding = 0) {
  let closest = null, distance = Infinity;
  const reach = padding + .000001;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.shape !== "joined-workstation") continue;
    const geometry = deskGeometry(part), b = geometry.bounds;
    if (point.x < b.left - reach || point.x > b.right + reach ||
        point.y < b.top - reach || point.y > b.bottom + reach) continue;
    if (insideDesk(point, geometry)) return part;
    const gap = Math.min(...geometry.joints.map(seam => distanceToDeskJoint(point, seam)));
    if (gap <= reach && gap < distance) { closest = part; distance = gap; }
  }
  return closest;
}

function workstationEdgeFits(source, target, j, adding, orientations) {
  const seam = deskGeometry(target).joints[j], sourceJoints = deskGeometry(source).joints;
  const proposals = [];
  for (const i of (j < 2 ? [0, 1] : [2, 3])) {
    const [a, b] = sourceJoints[i];
    const fit = adding ? joinedNeighbor(source, target, i, j) : alignMovedDesk(source, [a, b], seam);
    const mismatch = adding ? 0 : Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(seam[0].x - seam[1].x, seam[0].y - seam[1].y));
    for (const mirrored of orientations) {
      const placed = mirrored ? mirroredNeighbor(fit, seam) : fit;
      const dist = Math.hypot(placed.x - source.x, placed.y - source.y);
      const turn = Math.abs(signedDegrees(placed.rotation - source.rotation));
      const sourceJoint = mirrored ? mirroredJointIndex[i] : i;
      proposals.push({ placed, seam, mateId: target.id, mirrored, sourceJoint, dist, turn, partial: mismatch > .25,
        score: dist + turn / 100 + mismatch / 2 });
    }
  }
  return proposals;
}

function validEdgeChoices(items, source, proposals, validate, firstOnly) {
  proposals.sort((a, b) => a.mirrored - b.mirrored || a.turn - b.turn || a.dist - b.dist);
  const choices = [];
  for (const proposal of proposals) {
    const { placed, seam, mateId, mirrored, sourceJoint } = proposal;
    // A mirrored fit can offer the same side of the source desk again with a slightly different skew.
    if (choices.some(other => other.sourceJoint === sourceJoint)) continue;
    const snapped = moveToJoinedDesk(items, source, placed);
    if (!validate(snapped)) {
      choices.push({ items: snapped, seam, mateId, mirrored, sourceJoint });
      if (firstOnly) break;
    }
  }
  return choices;
}

function workstationPrincipalScales(part) {
  const { a, b, c, d } = deskGeometry(part).matrix;
  const xx = a * a + b * b, yy = c * c + d * d, xy = a * c + b * d;
  const major = Math.sqrt((xx + yy + Math.hypot(xx - yy, 2 * xy)) / 2);
  return [major, Math.abs(a * d - b * c) / major];
}

function workstationEdgeObstruction(target, [a, b], parts) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const outward = deskGeometry(target).winding * .03 / Math.hypot(dx, dy);
  const outside = [.2, .5, .8].map(t => ({ x: a.x + t * dx + outward * dy, y: a.y + t * dy - outward * dx }));
  return parts.find(part => part.id !== target.id && outside.some(p => insideDesk(p, deskGeometry(part))));
}

function workstationJointOptions(items, anchor, target, index, validate, flipped, allowReframe, firstOnly = false) {
  const source = anchor.object, adding = Boolean(anchor.newDesk);
  const base = adding && flipped ? mirrorWorktop(source) : source;
  const orientations = flipped === undefined ? [false, true] : [flipped];
  const fits = part => workstationEdgeFits(part, target, index, adding, orientations).filter(fit => !fit.partial);
  const rigid = fits(base);
  let choices = validEdgeChoices(items, source, rigid, validate, firstOnly);
  let lengthsMatch = rigid.length > 0;
  if (!choices.length && !adding && allowReframe) {
    const src = workstationPrincipalScales(base), dst = workstationPrincipalScales(target);
    if (src.every((s, i) => Math.abs(s / dst[i] - 1) <= .02)) {
      // A traced row projects a standard desk differently at each 60-degree turn.
      // Rotate in its own frame to preserve both of the source's principal scales.
      const m = deskGeometry(base).matrix;
      const projected = [-60, 60].flatMap(turn => fits(workstationFromMatrix(base, m.rotate(turn))));
      for (const fit of projected) {
        fit.turn = Math.abs(signedDegrees(fit.placed.rotation - source.rotation));
        fit.dist = Math.hypot(fit.placed.x - source.x, fit.placed.y - source.y);
      }
      choices = validEdgeChoices(items, source, projected, validate, firstOnly);
      lengthsMatch ||= projected.length > 0;
    }
  }
  return { choices, lengthsMatch };
}

function snapWorkstationToEdge(items, targetId, pointBoard, scene, validate, choice = 0, flipped, allowReframe = true) {
  const anchor = items.find(item => item.object.shape === "joined-workstation");
  const target = scene.parts.find(part => part.id === targetId && part.shape === "joined-workstation");
  if (!anchor || !target) return { items, choices: 0, error: "연결할 다른 곡면 책상의 모서리를 선택하세요." };
  const joints = deskGeometry(target).joints;
  const distances = joints.map(seam => distanceToDeskJoint(pointBoard, seam));
  const index = distances.indexOf(Math.min(...distances));
  const { choices, lengthsMatch } = workstationJointOptions(items, anchor, target, index, validate, flipped, allowReframe);
  if (!choices.length) {
    const obstruction = workstationEdgeObstruction(target, joints[index], scene.parts);
    let error = "선택한 모서리에 연결할 공간이 없습니다. 다른 모서리를 선택하세요.";
    if (obstruction?.kind === "desk") error = "이 모서리에는 이미 다른 책상이 붙어 있습니다. 다른 모서리를 선택하세요.";
    else if (obstruction?.kind === "cabinet") error = "이 모서리는 수납장이나 칸막이로 막혀 있습니다. 다른 모서리를 선택하세요.";
    else if (!lengthsMatch) error = "두 책상의 모서리 길이가 다릅니다. 다른 모서리를 선택하세요.";
    return { items, choices: 0, error };
  }
  const { items: snapped, seam, mateId, mirrored } = choices[((choice % choices.length) + choices.length) % choices.length];
  return { items: snapped, seam, mateId, mirrored, choices: choices.length };
}

function snapWorkstation(items, edit, scene, validate) {
  const anchor = items.find(item => item.ref?.id === edit.grabbedId && item.object.shape === "joined-workstation") ??
    items.find(item => item.object.shape === "joined-workstation");
  if (!anchor) return { items };
  const source = anchor.object, adding = Boolean(anchor.newDesk), limit = edit.snapDistance;
  const multi = items.some(item => item !== anchor && (item.object.kind !== "seat" || !source.spotId ||
    (item.newSpotId ?? item.seats?.spot?.id) !== source.spotId));
  // A 30-degree placement step must cover the headings halfway to the next step.
  const maxTurn = edit.turnTolerance ?? (edit.heading !== undefined ? 15.001 : multi ? 3 : 180);
  const base = adding && edit.flipped ? mirrorWorktop(source) : source;
  let orientations = multi || edit.allowMirror === false ? [false] : [false, true];
  if (adding && edit.flipped !== undefined) orientations = [edit.flipped];
  const proposals = [];
  for (const target of scene.parts) {
    if (target.shape !== "joined-workstation" ||
        Math.hypot(target.x - source.x, target.y - source.y) > limit + (Math.hypot(target.width, target.height) + Math.hypot(source.width, source.height)) / 2) continue;
    for (const j of deskGeometry(target).joints.keys()) {
      for (const candidate of workstationEdgeFits(base, target, j, adding, orientations)) {
        if (candidate.dist <= limit && candidate.turn <= maxTurn && !(edit.fullJointsOnly && candidate.partial)) proposals.push(candidate);
      }
    }
  }
  proposals.sort((a, b) => a.partial - b.partial || a.mirrored - b.mirrored || a.score - b.score);
  for (const { placed, seam, mateId, mirrored } of proposals) {
    const snapped = moveToJoinedDesk(items, source, placed);
    if (!validate(snapped)) return { items: snapped, seam, mateId, mirrored };
  }
  return { items };
}

function snapRotatedDeskGroup(items, anchor, snapDistance, scene, validate) {
  const reach = Math.min(snapDistance, 8), proposals = [];
  const targets = scene.parts.filter(p => p.shape === "joined-workstation")
    .map(target => ({ target, bounds: deskGeometry(target).bounds }));
  for (const { object: desk } of items) {
    if (desk.shape !== "joined-workstation") continue;
    const source = deskGeometry(desk).bounds;
    for (const { target, bounds } of targets) {
      if (source.left > bounds.right + reach || source.right < bounds.left - reach ||
          source.top > bounds.bottom + reach || source.bottom < bounds.top - reach) continue;
      for (let joint = 0; joint < workstationJoints.length; joint++) {
        for (const fit of workstationEdgeFits(desk, target, joint, false, [false])) {
          if (!fit.partial && fit.dist <= reach && fit.turn <= 15.001) proposals.push({ desk, ...fit });
        }
      }
    }
  }
  if (!proposals.length) return { items, anchor };
  const bounds = items.map(({ object }) => floorObstacleGeometry(object).bounds);
  const xs = [Math.min(...bounds.map(b => b.left)), Math.max(...bounds.map(b => b.right))];
  const ys = [Math.min(...bounds.map(b => b.top)), Math.max(...bounds.map(b => b.bottom))];
  const corners = xs.flatMap(x => ys.map(y => ({ x, y })));
  // Even the far end of a long bank must stay within the same small snap radius.
  proposals.sort((a, b) => a.score - b.score);
  for (const { desk, placed, seam } of proposals) {
    const { matrix, turn } = joinedDeskTransform(desk, placed);
    if (corners.some(corner => {
      const p = matrix.transformPoint(corner);
      return Math.hypot(p.x - corner.x, p.y - corner.y) > reach + .000001;
    })) continue;
    const transform = object => {
      const { x, y } = matrix.transformPoint(object);
      return { ...object, x, y, rotation: signedDegrees(object.rotation + turn) };
    };
    const fitted = items.map(item => ({ ...item, object: transform(item.object) }));
    if (!validate(fitted)) return { items: fitted, anchor: transform(anchor), seam };
  }
  return { items, anchor };
}
