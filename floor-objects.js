const boardSize = 620;
const boardInset = 10;

const floorKinds = {
  seat: { label: "좌석", size: [6, 5], layer: 6 },
  desk: { label: "책상", size: [42, 13], layer: 4 },
  table: { label: "테이블", size: [36, 18], layer: 4 },
  chair: { label: "보조 의자", size: [6, 5], layer: 5 },
  sofa: { label: "소파", size: [32, 13], layer: 4 },
  cabinet: { label: "수납장", size: [26, 10], layer: 4 },
  wall: { label: "벽", size: [72, 3], layer: 2 },
  door: { label: "문", size: [16, 16], layer: 3 },
  room: { label: "방", size: [68, 46], layer: 1, canLabel: true },
  opening: { label: "오픈 공간", size: [96, 68], layer: 0, canLabel: true },
  stairs: { label: "계단", size: [43, 25], layer: 3, canLabel: true },
  elevator: { label: "엘리베이터", size: [24, 27], layer: 3 },
  pillar: { label: "기둥", size: [11, 11], layer: 3 }
};

const planInk = {
  wall: "#728785", light: "#a0b1ae", room: "#edf2f0", opening: "#e8efee",
  cross: "#c5d3d0", surface: "#dce5e2", edge: "#869d97", seat: "#f7faf8",
  desk: "#e4ece9", deskEdge: "#92a7a0", seam: "#b0c1bb", text: "#425d56",
  worktop: "#f4f6f3", partition: "#7f908c", planterBench: "#e6dcd2", planterBed: "#d5e2d5",
  edit: "#146758"
};

function floorPart(kind, x, y, width, height, extra = {}) {
  return { kind, x, y, width, height, rotation: 0, ...extra };
}

class FloorParts {
  constructor() {
    this.items = [];
  }

  box(kind, x, y, width, height, extra) {
    return this.add(floorPart(kind, x + width / 2, y + height / 2, width, height, extra));
  }

  dot(kind, x, y, width, extra) {
    return this.add(floorPart(kind, x, y, width, width, extra));
  }

  add(object) {
    this.items.push({ ...object, id: `part-${this.items.length + 1}` });
    return this;
  }

  line(kind, [x1, y1], [x2, y2], thickness, extra) {
    const width = Math.hypot(x2 - x1, y2 - y1);
    return this.add(floorPart(kind, (x1 + x2) / 2, (y1 + y2) / 2, width, thickness, {
      rotation: Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI, ...extra
    }));
  }

  runs(kind, paths, thickness, extra) {
    for (const path of paths) {
      for (let i = 1; i < path.length; i++) this.line(kind, path[i - 1], path[i], thickness, extra);
    }
    return this;
  }
}

function workstationFront({ width, height, deskEnds = [0, 0] }) {
  const limit = width * .22;
  const [left, right] = deskEnds.map(join => Math.max(-limit, Math.min(limit, join * height)));
  return [-width / 2 + left, width / 2 + right];
}

function partPath(ctx, object, radius = 0) {
  const { width: w, height: h, shape, curve = .5 } = object;
  ctx.beginPath();
  if (shape === "oval" || shape === "spiral" || shape === "planter") {
    ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (shape === "curved-workstation") {
    const [left, right] = workstationFront(object);
    const span = right - left;
    const corner = Math.min(w * .05, h * .14);
    const center = left + span * .54;
    ctx.moveTo(-w / 2 + corner, -h / 2);
    ctx.lineTo(w / 2 - corner, -h / 2);
    ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + corner);
    ctx.lineTo(right, h / 2 - corner);
    ctx.quadraticCurveTo(right, h / 2, right - corner, h / 2);
    ctx.bezierCurveTo(right - span * .18, h / 2, center + span * .18, h * .23, center, h * .23);
    ctx.bezierCurveTo(center - span * .2, h * .23, left + span * .22, h / 2, left + corner, h / 2);
    ctx.quadraticCurveTo(left, h / 2, left, h / 2 - corner);
    ctx.lineTo(-w / 2, -h / 2 + corner);
    ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + corner, -h / 2);
    ctx.closePath();
  } else if (shape === "east") {
    const bend = w * (curve - .5);
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(bend, -h / 2);
    ctx.ellipse(bend, 0, w / 2 - bend, h / 2, 0, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(-w / 2, h / 2);
    ctx.closePath();
  } else if (shape === "south") {
    ctx.moveTo(-w / 2, -h / 2);
    ctx.lineTo(w / 2, -h / 2);
    ctx.lineTo(w / 2, h * .15);
    ctx.ellipse(0, h * .15, w / 2, h * .35, 0, 0, Math.PI);
    ctx.closePath();
  } else {
    ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(radius, w / 2, h / 2));
  }
}

function paintPart(ctx, fill, stroke, thickness = 1.2) {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = thickness;
    ctx.stroke();
  }
}

function partLines(ctx, paths, color, width = .8) {
  ctx.beginPath();
  for (const path of paths) {
    ctx.moveTo(...path[0]);
    for (const point of path.slice(1)) ctx.lineTo(...point);
  }
  paintPart(ctx, null, color, width);
}

function paintPlanterBench(ctx, object) {
  const { width: w, height: h } = object;
  partPath(ctx, object);
  paintPart(ctx, planInk.planterBench, planInk.deskEdge, 1.05);
  const segments = Array.from({ length: 8 }, (_, index) => {
    const angle = (index + .5) * Math.PI / 4;
    return [.33, .49].map(radius => [Math.cos(angle) * w * radius, Math.sin(angle) * h * radius]);
  });
  partLines(ctx, segments, planInk.seam, .7);
  ctx.beginPath();
  ctx.ellipse(0, 0, w * .33, h * .33, 0, 0, Math.PI * 2);
  paintPart(ctx, planInk.planterBed, planInk.deskEdge, .85);
}

function paintFloorPart(ctx, object) {
  const { kind, x, y, width: w, height: h, rotation, label, shape } = object;
  const halfW = w / 2, halfH = h / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (Object.hasOwn(deskProfiles, shape)) {
    paintJoinedWorktop(ctx, object);
    ctx.restore();
    return;
  }
  switch (kind) {
    case "wall":
      partPath(ctx, object, Math.min(1, h / 2));
      paintPart(ctx, object.light ? planInk.light : planInk.wall);
      break;
    case "opening":
      partPath(ctx, object);
      paintPart(ctx, planInk.opening, planInk.wall, 1.8);
      ctx.save();
      ctx.clip();
      partLines(ctx, [[[-halfW, -halfH], [halfW, halfH]], [[-halfW, halfH], [halfW, -halfH]]], planInk.cross, 1.05);
      ctx.restore();
      break;
    case "room":
      partPath(ctx, object, 3.5);
      paintPart(ctx, object.light ? "#f5f8f6" : planInk.room, object.light ? planInk.light : planInk.wall, object.light ? 1 : 1.6);
      break;
    case "desk":
      partPath(ctx, object, Math.min(4.8, h / 2));
      if (shape === "curved-workstation") {
        paintPart(ctx, planInk.worktop, planInk.deskEdge, .95);
        partLines(ctx, [[[-w * .45, -halfH], [w * .45, -halfH]]], planInk.partition, Math.min(1.37, h * .19));
      } else {
        paintPart(ctx, planInk.desk, planInk.deskEdge, 1.45);
        partLines(ctx, [[[-halfW + Math.min(3, w / 4), 0], [halfW - Math.min(3, w / 4), 0]]], planInk.seam);
      }
      break;
    case "table":
    case "sofa":
    case "cabinet":
      if (kind === "table" && shape === "planter") {
        paintPlanterBench(ctx, object);
        break;
      }
      partPath(ctx, object, kind === "table" ? 3 : 2);
      paintPart(ctx, planInk.surface, planInk.edge, 1.05);
      if (kind === "sofa") partLines(ctx, [[[-halfW + 2, -h * .22], [halfW - 2, -h * .22]]], planInk.edge);
      if (kind === "cabinet") {
        const dividers = Math.min(12, Math.max(1, Math.round(w / 8) - 1));
        partLines(ctx, Array.from({ length: dividers }, (_, i) => {
          const x = -halfW + w * (i + 1) / (dividers + 1);
          return [[x, -halfH], [x, halfH]];
        }), planInk.edge, .65);
      }
      break;
    case "seat":
    case "chair":
      partPath(ctx, object, 1.3);
      paintPart(ctx, planInk.seat, planInk.edge, .85);
      break;
    case "pillar":
      partPath(ctx, { ...object, shape: "oval" });
      paintPart(ctx, planInk.room, planInk.wall, 1.1);
      ctx.fillStyle = planInk.light;
      ctx.fillRect(-w * .15, -h * .15, w * .3, h * .3);
      break;
    case "stairs":
      partPath(ctx, object, 1.2);
      paintPart(ctx, planInk.opening, planInk.wall);
      ctx.save();
      ctx.clip();
      if (shape === "spiral") {
        const rays = Array.from({ length: 18 }, (_, i) => {
          const angle = i * Math.PI / 9;
          return [[0, 0], [Math.cos(angle) * halfW, Math.sin(angle) * halfH]];
        });
        partLines(ctx, rays, planInk.light);
      } else {
        const steps = Math.min(25, Math.max(4, Math.round(w / 3.8)));
        const treads = Array.from({ length: steps - 1 }, (_, i) => {
          const x = -halfW + w * (i + 1) / steps;
          return [[x, -halfH], [x, halfH]];
        });
        partLines(ctx, treads, planInk.light);
        partLines(ctx, [[[-halfW, 0], [halfW, 0]]], planInk.wall);
      }
      ctx.restore();
      break;
    case "elevator":
      partPath(ctx, object, 1.4);
      paintPart(ctx, planInk.seat, planInk.wall);
      partLines(ctx, [[[-w * .22, halfH], [w * .22, halfH]]], planInk.wall, 2.3);
      break;
    case "door":
      ctx.beginPath();
      ctx.moveTo(-halfW, halfH);
      ctx.lineTo(-halfW, -halfH);
      ctx.ellipse(-halfW, halfH, w, h, 0, -Math.PI / 2, 0);
      paintPart(ctx, null, planInk.light, .9);
      break;
  }

  if (label) {
    ctx.fillStyle = planInk.text;
    ctx.font = `600 ${Math.min(15, h * .3, Math.max(8, w / (label.length * .82)))}px "Malgun Gothic", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, (object.labelOffset ?? 0) * h, Math.max(1, w - 2));
  }
  ctx.restore();
}

function partContains(object, point, padding = 0) {
  const angle = -object.rotation * Math.PI / 180;
  const dx = point.x - object.x, dy = point.y - object.y;
  const x = dx * Math.cos(angle) - dy * Math.sin(angle);
  const y = dx * Math.sin(angle) + dy * Math.cos(angle);
  const halfW = object.width / 2 + padding, halfH = object.height / 2 + padding;
  if (Object.hasOwn(deskProfiles, object.shape)) {
    if (Math.abs(x) > object.width / 2 + Math.max(0, padding) || Math.abs(y) > object.height / 2 + Math.max(0, padding)) return false;
    return worktopContains(object, x, y, padding);
  }
  if (object.kind === "pillar" || ["oval", "spiral", "planter"].includes(object.shape)) {
    return (x / halfW) ** 2 + (y / halfH) ** 2 <= 1;
  }
  if (object.shape === "east") {
    const bend = object.width * ((object.curve ?? .5) - .5);
    if (x > bend) return ((x - bend) / (halfW - bend)) ** 2 + (y / halfH) ** 2 <= 1;
  }
  if (object.shape === "curved-workstation" && Math.abs(y) <= halfH) {
    const [left, right] = workstationFront(object);
    const depth = Math.max(0, Math.min(1, y / object.height + .5));
    return x >= -halfW + (left + object.width / 2) * depth &&
      x <= halfW + (right - object.width / 2) * depth;
  }
  return Math.abs(x) <= halfW && Math.abs(y) <= halfH;
}

function layoutPartAt(objects, point, padding) {
  let hit = null;
  for (const object of objects) {
    if (hit && floorKinds[object.kind].layer < floorKinds[hit.kind].layer) continue;
    if (partContains(object, point, padding)) hit = object;
  }
  return hit;
}

function outlinePart(ctx, part, draft) {
  const { x, y, width, height, rotation } = part;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.strokeStyle = planInk.edit;
  ctx.lineWidth = 1.6;
  ctx.setLineDash(draft ? [3, 2] : []);
  if (Object.hasOwn(deskProfiles, part.shape)) {
    ctx.save();
    useProfileFrame(ctx, profileFrame(part));
    outlineWorktop(ctx, part.shape);
    ctx.restore();
    ctx.lineJoin = "round";
    ctx.lineWidth = .75;
    ctx.fillStyle = "#1575641c";
    ctx.fill();
    ctx.stroke();
  } else if (part.kind === "seat") {
    ctx.beginPath();
    ctx.ellipse(0, 0, width / 2 + 1, height / 2 + 1, 0, 0, 2 * Math.PI);
    ctx.lineWidth = .8;
    ctx.stroke();
  } else {
    ctx.strokeRect(-width / 2 - 2.5, -height / 2 - 2.5, width + 5, height + 5);
  }
  ctx.restore();
}

function isLayoutPart(object) {
  return object && typeof object.id === "string" && Object.hasOwn(floorKinds, object.kind) && object.kind !== "seat" &&
    [object.x, object.y, object.width, object.height, object.rotation].every(Number.isFinite) &&
    object.width > 0 && object.width <= boardSize && object.height > 0 && object.height <= boardSize &&
    (object.worktopShear === undefined || (Number.isFinite(object.worktopShear) && Math.abs(object.worktopShear) <= 1)) &&
    (object.monitorPose === undefined || (Array.isArray(object.monitorPose) && object.monitorPose.length === 3 &&
      object.monitorPose.every(Number.isFinite))) &&
    (object.spotId === undefined || typeof object.spotId === "string") &&
    (object.curve === undefined || (Number.isFinite(object.curve) && object.curve > 0 && object.curve < 1)) &&
    (object.deskEnds === undefined || (Array.isArray(object.deskEnds) && object.deskEnds.length === 2 &&
      object.deskEnds.every(join => Number.isFinite(join) && Math.abs(join) <= 1))) &&
    (object.label === undefined || typeof object.label === "string");
}

function objectFloor({ frame, horizontalScale = 1, objects, suggestZone, coverageNote, ...extras }) {
  const unitX = frame.width / boardSize, unitY = frame.height / boardSize;
  function toBoard({ x, y }) {
    return { x: (x - frame.x) / unitX, y: (y - frame.y) / unitY };
  }

  function fromBoard({ x, y }) {
    return { x: frame.x + x * unitX, y: frame.y + y * unitY };
  }

  function floorZone(point) {
    const { x, y } = toBoard(point);
    if (x < boardInset || y < boardInset || x > boardSize - boardInset || y > boardSize - boardInset) return null;
    return suggestZone(point);
  }

  function seatPart(spot) {
    const { x, y } = toBoard(spot);
    return floorPart("seat", x, y, ...floorKinds.seat.size);
  }

  function draw(ctx, seatPoints, parts = objects, selection = [], preview = [], seatLabels = [], reserved = []) {
    ctx.save();
    ctx.translate(frame.x, frame.y);
    ctx.scale(unitX, unitY);
    ctx.fillStyle = "#fff";
    ctx.fillRect(boardInset, boardInset, boardSize - boardInset * 2, boardSize - boardInset * 2);
    ctx.strokeStyle = "#e1e8e4";
    ctx.lineWidth = .9;
    ctx.strokeRect(boardInset, boardInset, boardSize - boardInset * 2, boardSize - boardInset * 2);
    ctx.beginPath();
    ctx.rect(0, 0, boardSize, boardSize);
    ctx.clip();
    const ordered = [...parts].sort((a, b) => floorKinds[a.kind].layer - floorKinds[b.kind].layer);
    const desks = new Map();
    for (const object of ordered) {
      paintFloorPart(ctx, object);
      if (object.shape === "joined-workstation" && object.spotId) desks.set(object.spotId, object);
    }
    for (const spot of seatPoints) {
      const seat = seatPart(spot), desk = desks.get(spot.id);
      if (desk) paintWorkstationChair(ctx, seat, desk);
      else paintFloorPart(ctx, seat);
    }
    if (seatLabels.length) paintWorkstationNumbers(ctx, seatLabels, desks, toBoard, reserved);
    for (const object of selection) outlinePart(ctx, object, false);
    if (preview.length) {
      ctx.save();
      ctx.globalAlpha = .76;
      for (const object of preview) paintFloorPart(ctx, object);
      ctx.restore();
      for (const object of preview) outlinePart(ctx, object, true);
    }
    ctx.restore();
  }

  return { frame, horizontalScale, objects, coverageNote, ...extras, toBoard, fromBoard, floorZone, seatPart, draw };
}
