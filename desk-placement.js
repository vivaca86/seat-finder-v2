// Only the two back panels and the two short sides can form a straight joint.
const workstationJoints = [
  [worktopA, [0, 0]], [[0, 0], worktopB],
  [worktopB, [worktopCorner, worktopLip]], [[-worktopCorner, worktopLip], worktopA]
];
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
  const project = ([x, y]) => matrix.transformPoint({ x, y });
  const outline = (profiled ? deskProfiles[part.shape] : deskProfiles["worktop-end"]).map(project);
  const xs = outline.map(p => p.x), ys = outline.map(p => p.y);
  const bounds = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  const winding = Math.sign(outline.reduce((area, p, i) => {
    const next = outline[(i + 1) % outline.length];
    return area + p.x * next.y - next.x * p.y;
  }, 0));
  const joints = part.shape === "joined-workstation" ? workstationJoints.map(pair => pair.map(project)) : [];
  const chair = joints.length ? project([0, 1.055]) : null;
  const geometry = { matrix, outline, bounds, winding, joints, chair };
  deskGeometryCache.set(part, geometry);
  return geometry;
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
  const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const crosses = (a, b) => (a > .001 && b < -.001) || (b > .001 && a < -.001);
  for (const [index, p] of first.outline.entries()) {
    const q = first.outline[(index + 1) % first.outline.length];
    for (const [j, r] of second.outline.entries()) {
      const s = second.outline[(j + 1) % second.outline.length];
      if (crosses(side(p, q, r), side(p, q, s)) && crosses(side(r, s, p), side(r, s, q))) return true;
    }
  }
  // Inset probes distinguish a coincident face from pieces merely sharing an edge.
  const extendsInside = (source, other) => source.outline.some((a, i) => {
    const b = source.outline[(i + 1) % source.outline.length];
    const dx = b.x - a.x, dy = b.y - a.y, scale = source.winding * .008 / (Math.hypot(dx, dy) || 1);
    return insideDesk({ x: (a.x + b.x) / 2 - dy * scale, y: (a.y + b.y) / 2 + dx * scale }, other);
  });
  return extendsInside(first, second) || extendsInside(second, first);
}

function deskPlacementScene(layout, items) {
  const moved = new Set(items.map(item => item.ref?.id));
  const parts = activeFloorParts(layout).filter(p => !moved.has(p.id) && (p.kind === "desk" || p.kind === "cabinet"));
  const spots = allSeatSpots(layout).filter(p => !moved.has(p.id)).map(mapView.plan.toBoard);
  return { parts, spots };
}

function blockedWorkstation(items, scene) {
  const desks = items.map(item => item.object).filter(part => part.shape === "joined-workstation");
  if (!desks.length) return false;
  const surfaces = items.map(item => item.object).filter(part => part.kind === "desk" || part.kind === "cabinet");
  const chairs = items.filter(item => item.object.kind === "seat").map(item => item.object);
  const fixed = scene.parts.map(deskGeometry);
  return surfaces.some(part => {
    const shape = deskGeometry(part);
    return fixed.some(other => deskOutlinesOverlap(shape, other)) || scene.spots.some(p => insideDesk(p, shape));
  }) || chairs.some(p => fixed.some(surface => insideDesk(p, surface)));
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
  const sx = Math.hypot(m.a, m.b), sy = (m.a * m.d - m.b * m.c) / sx;
  const shear = (m.a * m.c + m.b * m.d) / (sx * sx);
  const bounds = profileBounds(deskProfiles["joined-workstation"], shear);
  const center = m.transformPoint({ x: bounds.mx - shear * bounds.my, y: bounds.my });
  return { ...source, x: center.x, y: center.y, width: sx * bounds.width, height: sy * bounds.height,
    rotation: signedDegrees(angleDegrees(Math.atan2(m.b, m.a))), worktopShear: shear };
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

function moveToJoinedDesk(items, source, placed) {
  const turn = signedDegrees(placed.rotation - source.rotation);
  const transform = new DOMMatrix().translate(placed.x, placed.y).rotate(turn).translate(-source.x, -source.y);
  const chair = deskGeometry(placed).chair;
  return items.map(item => {
    if (item.object === source) return { ...item, object: placed };
    const id = item.newSpotId ?? item.seats?.spot?.id;
    const { x, y } = id && id === placed.spotId ? chair : transform.transformPoint(item.object);
    return { ...item, object: { ...item.object, x, y, rotation: signedDegrees(item.object.rotation + turn) } };
  });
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
    const joints = deskGeometry(target).joints;
    for (const [j, seam] of joints.entries()) {
      for (const i of (j < 2 ? [0, 1] : [2, 3])) {
        const [a, b] = deskGeometry(base).joints[i];
        const fit = adding ? joinedNeighbor(base, target, i, j) : alignMovedDesk(base, [a, b], seam);
        const mismatch = adding ? 0 : Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - Math.hypot(seam[0].x - seam[1].x, seam[0].y - seam[1].y));
        for (const mirrored of orientations) {
          const placed = mirrored ? mirroredNeighbor(fit, seam) : fit;
          const dist = Math.hypot(placed.x - source.x, placed.y - source.y);
          const turn = Math.abs(signedDegrees(placed.rotation - source.rotation));
          if (dist > limit || turn > maxTurn) continue;
          proposals.push({ placed, seam, mateId: target.id, mirrored, partial: mismatch > .25,
            score: dist + turn / 100 + mismatch / 2 });
        }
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
