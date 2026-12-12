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
  outside: "#e6eaf1", floor: "#f9fafc", wall: "#8795ab", light: "#b1bdce", room: "#f2f4f7",
  opening: "#e6eaf1", cross: "#cdd6e3", edge: "#94a4bb", seat: "#c7d3e3",
  desk: "#dce3ee", deskEdge: "#8798b1", seam: "#a9b5c7", text: "#47576f",
  worktop: "#dce3ee", partition: "#8597b3", planterBench: "#e0e6ef", planterBed: "#cbd5e3",
  edit: "#284ee8", guide: "#3868ff", joined: "#172e98"
};

const commonSpaceInk = {
  meeting: "#f6f1e9", booth: "#eee5d8", meetingWall: "#9d9283", meetingPartition: "#ac9f8f",
  table: "#e1d2bc", tableEdge: "#a69782", chair: "#ad9d89", sofa: "#c6b6a0",
  service: "#e1e6ed", partition: "#bbc5d0", lift: "#bac6d5", liftEdge: "#75869c",
  hall: "#fbfcfe"
};

function floorPart(kind, x, y, width, height, extra = {}) {
  return { kind, x, y, width, height, rotation: 0, ...extra };
}

class FloorParts {
  constructor() {
    this.items = [];
    // Drawing roles live in the template, separate from editable and exported furniture.
    this.roomUses = new Map();
  }

  box(kind, x, y, width, height, extra) {
    return this.add(floorPart(kind, x + width / 2, y + height / 2, width, height, extra));
  }

  room(use, x, y, width, height, extra) {
    this.box("room", x, y, width, height, extra);
    this.roomUses.set(this.items.at(-1).id, use);
    return this;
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

const namedRoomUses = new Map([
  ["엘리베이터 홀", "hall"], ["회의실", "meeting"], ["공조실", "service"], ["화장실", "service"]
]);

function paintRoom(ctx, object, templateUse) {
  const { label, light } = object;
  const use = namedRoomUses.get(label) ?? templateUse;
  const ink = commonSpaceInk;
  partPath(ctx, object);
  if (use === "hall") {
    paintPart(ctx, ink.hall, ink.partition, .7);
  } else if (use === "booth" || use === "meeting") {
    const booth = use === "booth";
    const partition = light && !booth;
    paintPart(ctx, booth ? ink.booth : ink.meeting,
      partition ? ink.meetingPartition : ink.meetingWall, partition ? 1 : 1.25);
  } else if (use === "service") {
    paintPart(ctx, ink.service, light ? ink.partition : planInk.wall, light ? .6 : 1.15);
  } else {
    paintPart(ctx, light ? planInk.floor : planInk.room, light ? ink.partition : planInk.wall, light ? .7 : 1.1);
  }
}

function paintFloorPart(ctx, object, selected = false, roomUse) {
  const { kind, x, y, width: w, height: h, rotation, shape } = object;
  const halfW = w / 2, halfH = h / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (Object.hasOwn(deskProfiles, shape)) {
    paintJoinedWorktop(ctx, object, selected);
    ctx.restore();
    return;
  }
  switch (kind) {
    case "wall":
      partPath(ctx, object, Math.min(1, h / 2));
      paintPart(ctx, object.light ? planInk.light : planInk.wall);
      if (w > 35 && h <= 2.5 && !object.light) {
        partLines(ctx, [[[-halfW, 0], [halfW, 0]]], "#d6dee9", .35);
      }
      break;
    case "opening":
      partPath(ctx, object);
      paintPart(ctx, planInk.opening, planInk.light, .9);
      ctx.save();
      ctx.clip();
      ctx.beginPath();
      for (let x = -halfW - h; x < halfW; x += 5) {
        ctx.moveTo(x, -halfH);
        ctx.lineTo(x + h, halfH);
      }
      paintPart(ctx, null, planInk.cross, .32);
      ctx.restore();
      break;
    case "room":
      paintRoom(ctx, object, roomUse);
      break;
    case "desk":
      partPath(ctx, object, Math.min(4.8, h / 2));
      if (shape === "curved-workstation") {
        paintPart(ctx, selected ? planInk.edit : planInk.worktop, planInk.deskEdge, .55);
        partLines(ctx, [[[-w * .45, -halfH], [w * .45, -halfH]]], planInk.partition, Math.min(1.37, h * .19));
      } else {
        paintPart(ctx, selected ? planInk.edit : planInk.desk, planInk.deskEdge, .65);
        partLines(ctx, [[[-halfW + Math.min(3, w / 4), 0], [halfW - Math.min(3, w / 4), 0]]], planInk.seam);
      }
      break;
    case "table":
      if (shape === "planter") {
        paintPlanterBench(ctx, object);
        break;
      }
      partPath(ctx, object, Math.min(w, h) * .16);
      paintPart(ctx, commonSpaceInk.table, commonSpaceInk.tableEdge, .75);
      break;
    case "sofa":
      partPath(ctx, object, 1.5);
      paintPart(ctx, commonSpaceInk.sofa, commonSpaceInk.tableEdge, .65);
      partLines(ctx, [[[-w * .43, -h * .26], [w * .43, -h * .26]]], commonSpaceInk.tableEdge, .7);
      break;
    case "cabinet":
      partPath(ctx, object, .4);
      paintPart(ctx, "#dce1e7", commonSpaceInk.partition, .7);
      break;
    case "seat":
      partPath(ctx, object, 1.3);
      paintPart(ctx, selected ? planInk.edit : planInk.seat, planInk.edge, .45);
      break;
    case "chair":
      partPath(ctx, object, Math.min(w, h) * .28);
      paintPart(ctx, commonSpaceInk.chair);
      break;
    case "pillar":
      partPath(ctx, { ...object, shape: "oval" });
      paintPart(ctx, "#c5cedb", planInk.wall, .6);
      ctx.fillStyle = planInk.light;
      ctx.fillRect(-w * .15, -h * .15, w * .3, h * .3);
      break;
    case "stairs":
      partPath(ctx, object);
      paintPart(ctx, "#f0f3f7", planInk.wall, .9);
      ctx.save();
      ctx.clip();
      if (shape === "spiral") {
        const rays = Array.from({ length: 12 }, (_, i) => {
          const angle = i * Math.PI / 6;
          return [[0, 0], [Math.cos(angle) * halfW, Math.sin(angle) * halfH]];
        });
        partLines(ctx, rays, planInk.light);
      } else {
        const steps = Math.min(12, Math.max(4, Math.round(w / 5.5)));
        const treads = Array.from({ length: steps - 1 }, (_, i) => {
          const x = -halfW + w * (i + 1) / steps;
          return [[x, -halfH], [x, halfH]];
        });
        partLines(ctx, treads, planInk.light, .8);
      }
      ctx.restore();
      break;
    case "elevator": {
      partPath(ctx, object);
      paintPart(ctx, commonSpaceInk.lift, commonSpaceInk.liftEdge, .95);
      const { a, b } = ctx.getTransform();
      ctx.rotate(-Math.atan2(b, a));
      const size = Math.min(w, h) * .22;
      ctx.scale(size, size);
      partLines(ctx, [
        [[-.48, .8], [-.48, -.8]], [[-.88, -.38], [-.48, -.8], [-.08, -.38]],
        [[.48, -.8], [.48, .8]], [[.08, .38], [.48, .8], [.88, .38]]
      ], "#5e7189", .24);
      break;
    }
    case "door":
      ctx.beginPath();
      ctx.moveTo(-halfW, halfH);
      ctx.lineTo(-halfW, -halfH);
      ctx.ellipse(-halfW, halfH, w, h, 0, -Math.PI / 2, 0);
      paintPart(ctx, null, planInk.light, .9);
      break;
  }

  ctx.restore();
}

const floorLabelWidths = new WeakMap();

function floorDisplayLabel(object, roomUse) {
  const saved = object.label?.trim();
  if (saved || object.kind !== "room") return saved;
  if (roomUse === "meeting") return "회의실";
  if (roomUse === "booth") return "부스";
  if (roomUse === "auditorium") return "대강당";
}

function paintFloorLabel(ctx, object, boardScale, label = object.label) {
  const { width, height } = object;
  const offset = object.labelOffset ?? 0;
  const hall = label === "엘리베이터 홀";
  const compactRoom = label === "회의실" || label === "부스";
  const padding = compactRoom ? 1.5 : 3;
  const family = '"Malgun Gothic", sans-serif';
  ctx.save();
  ctx.translate(object.x, object.y);
  ctx.rotate(object.rotation * Math.PI / 180);
  ctx.translate(0, offset * height);
  const m = ctx.getTransform(), unit = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  // Project an upright text block back into the object's axes, including rotated rooms
  // and the nonuniform scale on the fourth floor. The block must fit on both axes.
  const fit = (emWidth, emHeight) => Math.min(hall ? 18 : 14, 14 / boardScale,
    (width - padding) * unit / (Math.abs(m.d) * emWidth + Math.abs(m.c) * emHeight),
    (height * (1 - 2 * Math.abs(offset)) - padding) * unit / (Math.abs(m.b) * emWidth + Math.abs(m.a) * emHeight));
  ctx.setTransform(unit, 0, 0, unit, m.e, m.f);
  let measured = floorLabelWidths.get(object);
  if (measured?.label !== label) {
    ctx.font = `600 100px ${family}`;
    measured = { label, widthEm: ctx.measureText(label).width / 100 };
    floorLabelWidths.set(object, measured);
  }
  const horizontal = fit(measured.widthEm, compactRoom ? 1.05 : 1.25);
  // Keep the Hangul upright in narrow rooms. Leave a word break before 홀.
  let letters = "", stacked = 0;
  if (hall && horizontal * boardScale < 10) {
    letters = "엘리베이터홀";
    stacked = fit(1.15, 6.9);
    if (stacked * boardScale < 8.5) {
      letters = "승강기홀";
      stacked = fit(1.15, 4.75);
    }
  } else if (compactRoom && horizontal * boardScale < 8) {
    letters = label;
    stacked = fit(1.15, letters.length * 1.1);
  }
  const size = Math.max(horizontal, stacked);
  if (size * boardScale >= 7) {
    ctx.font = `600 ${size}px ${family}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = planInk.text;
    if (stacked > horizontal) {
      for (let i = 0; i < letters.length; i++) {
        const wordGap = hall ? (i === letters.length - 1 ? .18 : -.18) : 0;
        const y = (i - (letters.length - 1) / 2) * 1.08 + wordGap;
        ctx.fillText(letters[i], 0, y * size);
      }
    } else {
      ctx.fillText(label, 0, 0);
    }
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
    ctx.fillStyle = "#284ee815";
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

function outlineMobileLayoutItem(ctx, part, chairDesk, boardScale) {
  ctx.save();
  ctx.translate(part.x, part.y);
  ctx.rotate((chairDesk ?? part).rotation * Math.PI / 180);
  // Construct the path in the object's own frame, then stroke in board units
  // so the outline stays equally readable on small and sheared workstations.
  ctx.save();
  if (chairDesk) {
    useProfileFrame(ctx, profileFrame(chairDesk), true);
    ctx.beginPath();
    ctx.roundRect(-.225, -.225, .45, .475, .085);
  } else if (Object.hasOwn(deskProfiles, part.shape)) {
    useProfileFrame(ctx, profileFrame(part));
    outlineWorktop(ctx, part.shape);
  } else if (part.kind === "door") {
    const x = -part.width / 2, y = part.height / 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.ellipse(x, y, part.width, part.height, 0, -Math.PI / 2, 0);
    ctx.closePath();
  } else {
    partPath(ctx, part.kind === "pillar" ? { ...part, shape: "oval" } : part, Math.min(2, part.height / 2));
  }
  ctx.restore();
  const pixels = Math.max(1.5, Math.min(2.5, boardScale * .8));
  ctx.lineJoin = "round";
  ctx.fillStyle = "#284ee81a";
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = (pixels + 2) / boardScale;
  ctx.stroke();
  ctx.strokeStyle = planInk.edit;
  ctx.lineWidth = pixels / boardScale;
  ctx.stroke();
  ctx.restore();
}

function isLayoutPart(object) {
  return object && typeof object.id === "string" && Object.hasOwn(floorKinds, object.kind) && object.kind !== "seat" &&
    [object.x, object.y, object.width, object.height, object.rotation].every(Number.isFinite) &&
    object.width > 0 && object.width <= boardSize && object.height > 0 && object.height <= boardSize &&
    (object.worktopShear === undefined || (Number.isFinite(object.worktopShear) && Math.abs(object.worktopShear) <= 1)) &&
    (object.endSpan === undefined || object.endSpan === 1 || object.endSpan === 2) &&
    (object.endDivider === undefined || (Number.isFinite(object.endDivider) && object.endDivider > 0 && object.endDivider < 1)) &&
    (object.monitorPose === undefined || (Array.isArray(object.monitorPose) && object.monitorPose.length === 3 &&
      object.monitorPose.every(Number.isFinite))) &&
    (object.spotId === undefined || typeof object.spotId === "string") &&
    (object.curve === undefined || (Number.isFinite(object.curve) && object.curve > 0 && object.curve < 1)) &&
    (object.deskEnds === undefined || (Array.isArray(object.deskEnds) && object.deskEnds.length === 2 &&
      object.deskEnds.every(join => Number.isFinite(join) && Math.abs(join) <= 1))) &&
    (object.label === undefined || typeof object.label === "string");
}

function elevatorViewTurns(objects) {
  const hall = objects.find(p => p.kind === "room" && p.label === "엘리베이터 홀");
  const cars = objects.filter(p => p.kind === "elevator");
  // The shared floor template places the core on the east, including partial surveys.
  if (!hall && !cars.length) return 1;
  const center = hall ?? { x: cars.reduce((n, p) => n + p.x, 0) / cars.length,
    y: cars.reduce((n, p) => n + p.y, 0) / cars.length };
  const dx = center.x - boardSize / 2, dy = center.y - boardSize / 2;
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 1 : 3) : (dy >= 0 ? 0 : 2);
}

const enclosedRoomUses = new Set(["meeting", "booth", "common", "auditorium"]);
const decorativeKinds = new Set(["chair", "table", "sofa", "cabinet"]);

function objectFloor({ frame, horizontalScale = 1, objects, roomUses, suggestZone, coverageNote, ...extras }) {
  const unitX = frame.width / boardSize, unitY = frame.height / boardSize;
  function guideParts(parts = objects) {
    const rooms = parts.filter(part => part.kind === "room" &&
      enclosedRoomUses.has(namedRoomUses.get(part.label) ?? roomUses?.get(part.id)));
    return parts.filter(part => {
      if (!decorativeKinds.has(part.kind) || part.spotId || Object.hasOwn(deskProfiles, part.shape)) return true;
      return !rooms.some(room => {
        const reach = (room.width + room.height) / 2;
        return Math.abs(room.x - part.x) <= reach && Math.abs(room.y - part.y) <= reach && partContains(room, part);
      });
    });
  }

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

  function draw(ctx, seatPoints, parts = objects, selection = [], preview = [], { activeSpotId, boardScale = 1, viewport, mobileScope, editingLayout = false } = {}) {
    ctx.save();
    ctx.translate(frame.x, frame.y);
    ctx.scale(unitX, unitY);
    ctx.fillStyle = planInk.floor;
    ctx.fillRect(boardInset, boardInset, boardSize - boardInset * 2, boardSize - boardInset * 2);
    ctx.strokeStyle = "#d2dbe7";
    ctx.lineWidth = .9;
    ctx.strokeRect(boardInset, boardInset, boardSize - boardInset * 2, boardSize - boardInset * 2);
    ctx.beginPath();
    ctx.rect(0, 0, boardSize, boardSize);
    ctx.clip();
    const ordered = editingLayout ? [...parts] : guideParts(parts);
    ordered.sort((a, b) => floorKinds[a.kind].layer - floorKinds[b.kind].layer);
    const selectedDesks = new Set(selection.filter(part => part.kind === "desk").map(part => part.id));
    const selectedSpots = mobileScope && new Set(mobileScope.filter(item => item.object.kind === "seat").map(item => item.newSpotId ?? item.seats?.spot?.id));
    const desks = new Map();
    const visible = (p, margin) => !viewport || (p.x + margin >= viewport.left && p.x - margin <= viewport.right &&
      p.y + margin >= viewport.top && p.y - margin <= viewport.bottom);
    for (const object of ordered) {
      if (object.shape === "joined-workstation" && object.spotId) desks.set(object.spotId, object);
      if (!visible(object, (object.width + object.height) / 2 + 1)) continue;
      const active = selectedDesks.has(object.id) || Boolean(!mobileScope && object.spotId && object.spotId === activeSpotId);
      paintFloorPart(ctx, object, active, object.kind === "room" ? roomUses?.get(object.id) : undefined);
    }
    for (const spot of seatPoints) {
      const seat = seatPart(spot), desk = desks.get(spot.id);
      if (!visible(seat, desk ? Math.max(desk.width, desk.height) : 5)) continue;
      const active = selectedSpots ? selectedSpots.has(spot.id) : spot.id === activeSpotId || (desk && selectedDesks.has(desk.id));
      if (desk) paintWorkstationChair(ctx, seat, desk, active);
      else paintFloorPart(ctx, seat, active);
    }
    for (const object of ordered) {
      const label = floorDisplayLabel(object, !editingLayout && object.kind === "room" && roomUses?.get(object.id));
      if (label && !Object.hasOwn(deskProfiles, object.shape) && visible(object, (object.width + object.height) / 2)) {
        paintFloorLabel(ctx, object, boardScale, label);
      }
    }
    if (mobileScope) {
      for (const item of mobileScope) {
        const part = item.object;
        if (!visible(part, (part.width + part.height) / 2 + 5)) continue;
        const desk = part.kind === "seat" ? desks.get(item.newSpotId ?? item.seats?.spot?.id) : null;
        outlineMobileLayoutItem(ctx, part, desk, boardScale);
      }
    } else {
      for (const object of selection) outlinePart(ctx, object, false);
    }
    if (preview.length) {
      ctx.save();
      ctx.globalAlpha = .76;
      for (const object of preview) {
        paintFloorPart(ctx, object, false, object.kind === "room" ? roomUses?.get(object.id) : undefined);
        const label = floorDisplayLabel(object);
        if (label && !Object.hasOwn(deskProfiles, object.shape)) paintFloorLabel(ctx, object, boardScale, label);
      }
      ctx.restore();
      for (const object of preview) outlinePart(ctx, object, true);
    }
    ctx.restore();
    return desks;
  }

  return { frame, horizontalScale, objects, coverageNote, ...extras, viewTurns: elevatorViewTurns(objects),
    toBoard, fromBoard, floorZone, seatPart, guideParts, draw };
}
