const worktopDepth = .535;
const worktopWing = Math.sqrt(3) / 2;
const worktopRadius = 2 * worktopWing - worktopDepth;
const worktopLip = .5 + worktopWing * worktopDepth;
const worktopCorner = worktopWing - worktopDepth / 2;
const worktopA = [-worktopWing, .5], worktopB = [worktopWing, .5];
const returnOffset = worktopWing * worktopDepth;

function arcPoints(cx, cy, radius, start, end) {
  return Array.from({ length: 25 }, (_, index) => {
    const angle = (start + (end - start) * index / 24) * Math.PI / 180;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
  });
}

// Coordinates use the rear junction as the origin and the length of one rear panel as the unit.
const deskProfiles = {
  "joined-workstation": [worktopA, [0, 0], worktopB, ...arcPoints(0, 2, worktopRadius, -60, -120)],
  "rounded-worktop-return": [worktopA, [0, 0], worktopB, [worktopWing + worktopDepth / 2, .5 - returnOffset],
    ...arcPoints(0, 0, worktopDepth, -60, -120), [-worktopWing - worktopDepth / 2, .5 - returnOffset]],
  "worktop-end": [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, .5]]
};

function profileBounds(contour, shear) {
  const xs = contour.map(([x, y]) => x + shear * y), ys = contour.map(point => point[1]);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  return { width: right - left, height: bottom - top, mx: (left + right) / 2, my: (top + bottom) / 2 };
}

function profileFrame(part) {
  const shear = part.worktopShear ?? 0;
  const { width, height, mx, my } = profileBounds(deskProfiles[part.shape], shear);
  return { sx: part.width / width, sy: part.height / height, shear, mx, my };
}

function useProfileFrame(ctx, frame, centered = false) {
  const { sx, sy, shear, mx, my } = frame;
  ctx.transform(sx, 0, sx * shear, sy, centered ? 0 : -sx * mx, centered ? 0 : -sy * my);
}

function outlineWorktop(ctx, shape) {
  ctx.beginPath();
  if (shape === "worktop-end") {
    ctx.rect(-.5, -.5, 1, 1);
  } else {
    ctx.moveTo(...worktopA);
    ctx.lineTo(0, 0);
    ctx.lineTo(...worktopB);
    if (shape === "joined-workstation") {
      ctx.lineTo(worktopCorner, worktopLip);
      ctx.arc(0, 2, worktopRadius, -Math.PI / 3, -2 * Math.PI / 3, true);
    } else {
      ctx.lineTo(worktopWing + worktopDepth / 2, .5 - returnOffset);
      ctx.lineTo(worktopDepth / 2, -returnOffset);
      ctx.arc(0, 0, worktopDepth, -Math.PI / 3, -2 * Math.PI / 3, true);
      ctx.lineTo(-worktopWing - worktopDepth / 2, .5 - returnOffset);
    }
  }
  ctx.closePath();
}

function paintJoinedWorktop(ctx, part, selected) {
  const frame = profileFrame(part);
  const desk = part.shape === "joined-workstation";
  ctx.save();
  useProfileFrame(ctx, frame);
  outlineWorktop(ctx, part.shape);
  const fill = selected ? planInk.edit : desk ? (part.highlight ? "#cbd7ed" : planInk.desk) : "#cbd4e2";
  paintPart(ctx, fill, selected ? planInk.joined : planInk.deskEdge,
    part.shape === "worktop-end" ? .14 / Math.max(frame.sx, frame.sy) : .021);
  if (desk) {
    const panels = [worktopA, worktopB].map(([x, y]) => [[x * .03, y * .03], [x * .97, y * .97]]);
    partLines(ctx, panels, selected ? "#213cb8" : "#8194af", .042);
    partLines(ctx, panels, selected ? "#6888ff" : "#adbbcf", .019);
    if (part.monitorPose) {
      const [x, y, degrees] = part.monitorPose;
      ctx.translate(x, y);
      ctx.rotate(degrees * Math.PI / 180);
      ctx.beginPath();
      ctx.moveTo(-.22, -.015);
      ctx.quadraticCurveTo(0, .007, .22, -.015);
      ctx.lineTo(.22, .012);
      ctx.quadraticCurveTo(0, .039, -.22, .012);
      ctx.closePath();
      paintPart(ctx, selected ? "#fff" : "#657791", selected ? "#edf1ff" : "#536680", .007);
      partLines(ctx, [[[-.08, -.06], [.08, -.06]], [[0, -.05], [0, -.01]]], selected ? "#c6d4ff" : "#8a9ab0", .018);
      ctx.beginPath();
      ctx.roundRect(-.13, .126, .26, .08, .018);
      paintPart(ctx, selected ? "#b8c7ff" : "#e9edf5", selected ? "#d7e1ff" : "#9aaac0", .008);
      partLines(ctx, [[[-.09, .155], [.08, .155]], [[-.08, .179], [.05, .179]]], selected ? "#91a8fa" : "#afbccf", .007);
    }
  } else if (part.shape === "rounded-worktop-return") {
    partLines(ctx, [[[-.13, .07], [-.19, -.49]], [[.13, .07], [.19, -.49]]], planInk.seam, .01);
  } else {
    partLines(ctx, [[[0, -.5], [0, .5]]], planInk.partition, .11 / Math.max(frame.sx, frame.sy));
  }
  ctx.restore();
}

function paintWorkstationChair(ctx, spot, part, selected) {
  ctx.save();
  ctx.translate(spot.x, spot.y);
  ctx.rotate(part.rotation * Math.PI / 180);
  useProfileFrame(ctx, profileFrame(part), true);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  partLines(ctx, [[[0, 0], [0, -.21]], [[0, 0], [-.21, -.06]], [[0, 0], [.21, -.06]],
    [[0, 0], [-.14, .2]], [[0, 0], [.14, .2]]], selected ? "#718bee" : "#8da0b9", .018);
  ctx.beginPath();
  ctx.moveTo(-.15, -.15);
  ctx.quadraticCurveTo(0, -.20, .15, -.15);
  ctx.quadraticCurveTo(.19, -.14, .18, -.06);
  ctx.lineTo(.17, .08);
  ctx.quadraticCurveTo(.15, .20, 0, .16);
  ctx.quadraticCurveTo(-.16, .19, -.17, .08);
  ctx.closePath();
  paintPart(ctx, selected ? "#3e63ff" : "#c1cde0", selected ? "#1e3fc7" : "#788ba6", .018);
  partLines(ctx, [[[-.199, -.09], [-.199, .065]], [[.199, -.09], [.199, .065]]], selected ? "#7793ff" : "#879ab4", .025);
  ctx.beginPath();
  ctx.moveTo(-.17, .105);
  ctx.quadraticCurveTo(0, .185, .17, .105);
  ctx.lineTo(.16, .153);
  ctx.quadraticCurveTo(0, .222, -.16, .153);
  ctx.closePath();
  paintPart(ctx, selected ? "#7994ff" : "#a4b4cb", selected ? "#2549cc" : "#768aa6", .012);
  partLines(ctx, [[[-.076, .225], [0, .238], [.076, .225]]], selected ? "#476ade" : "#8598b2", .023);
  ctx.restore();
}

function worktopContains(part, x, y, padding) {
  const { sx, sy, shear, mx, my } = profileFrame(part);
  const points = deskProfiles[part.shape].map(([u, v]) => [(u + shear * v - mx) * sx, (v - my) * sy]);
  let inside = false, nearest = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[j], [bx, by] = points[i];
    if ((ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay)) inside = !inside;
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return inside ? nearest >= -padding : nearest <= padding;
}

function paintWorkstationNumbers(ctx, seats, desks, toBoard, reserved, boardScale) {
  const occupied = [...reserved], labels = [], painted = [];
  for (const seat of seats) {
    const desk = desks.get(seat.spotId);
    const p = toBoard(seat);
    occupied.push({ x: p.x, y: p.y, w: 4.6, h: 4.6 });
    labels.push({ seat, desk, p });
  }
  ctx.save();
  const pixel = 1 / boardScale;
  ctx.font = `650 ${11 * pixel}px "Segoe UI", "Malgun Gothic", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const { seat, desk, p } of labels) {
    const w = ctx.measureText(seat.code).width + 7 * pixel, h = 15 * pixel;
    const angle = desk ? Math.atan2(p.y - desk.y, p.x - desk.x) : -Math.PI / 2;
    let best = null, leastOverlap = Infinity;
    for (const turn of [0, .52, -.52, 1.05, -1.05, 1.57, -1.57, Math.PI]) {
      const dx = Math.cos(angle + turn), dy = Math.sin(angle + turn);
      const distance = 3 + Math.min(w / (2 * Math.max(.01, Math.abs(dx))), h / (2 * Math.max(.01, Math.abs(dy))));
      const x = p.x + dx * distance, y = p.y + dy * distance;
      let overlap = 0;
      for (const other of occupied) {
        const width = (w + other.w) / 2 - Math.abs(x - other.x);
        const height = (h + other.h) / 2 - Math.abs(y - other.y);
        if (width > 0 && height > 0) overlap += width * height;
      }
      if (overlap < leastOverlap) {
        leastOverlap = overlap;
        best = { x, y, w, h };
      }
      if (overlap === 0) break;
    }
    if (leastOverlap > w * h * .1) continue;
    occupied.push(best);
    painted.push({ ...best, seat });
    ctx.beginPath();
    ctx.roundRect(best.x - w / 2, best.y - h / 2, w, h, 3 * pixel);
    paintPart(ctx, "#fbfcff", "#c2cedf", .85 * pixel);
    ctx.fillStyle = "#344761";
    ctx.fillText(seat.code, best.x, best.y);
  }
  ctx.restore();
  return painted;
}
