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

function paintJoinedWorktop(ctx, part) {
  const frame = profileFrame(part);
  const desk = part.shape === "joined-workstation";
  ctx.save();
  useProfileFrame(ctx, frame);
  outlineWorktop(ctx, part.shape);
  paintPart(ctx, desk ? (part.highlight ? "#c7e1d1" : "#e5efe6") : "#e9dec4",
    desk ? "#698374" : "#9f9171", part.shape === "worktop-end" ? .14 / Math.max(frame.sx, frame.sy) : .015);
  if (desk) {
    const panels = [worktopA, worktopB].map(([x, y]) => [[x * .03, y * .03], [x * .97, y * .97]]);
    partLines(ctx, panels, "#63796c", .042);
    partLines(ctx, panels, "#a2b1a3", .021);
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
      paintPart(ctx, "#586e61", "#506657", .007);
      partLines(ctx, [[[-.08, -.06], [.08, -.06]], [[0, -.05], [0, -.01]]], "#879b8d", .018);
      ctx.beginPath();
      ctx.roundRect(-.13, .126, .26, .08, .018);
      paintPart(ctx, "#dce6dd", "#8fa293", .008);
      partLines(ctx, [[[-.09, .155], [.08, .155]], [[-.08, .179], [.05, .179]]], "#a4b5a7", .007);
    }
  } else if (part.shape === "rounded-worktop-return") {
    partLines(ctx, [[[-.13, .07], [-.19, -.49]], [[.13, .07], [.19, -.49]]], "#b09f80", .01);
  } else {
    partLines(ctx, [[[0, -.5], [0, .5]]], "#ae9d80", .11 / Math.max(frame.sx, frame.sy));
  }
  ctx.restore();
}

function paintWorkstationChair(ctx, spot, part) {
  ctx.save();
  ctx.translate(spot.x, spot.y);
  ctx.rotate(part.rotation * Math.PI / 180);
  useProfileFrame(ctx, profileFrame(part), true);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  partLines(ctx, [[[0, 0], [0, -.21]], [[0, 0], [-.21, -.06]], [[0, 0], [.21, -.06]],
    [[0, 0], [-.14, .2]], [[0, 0], [.14, .2]]], "#879e8e", .018);
  ctx.beginPath();
  ctx.moveTo(-.15, -.15);
  ctx.quadraticCurveTo(0, -.20, .15, -.15);
  ctx.quadraticCurveTo(.19, -.14, .18, -.06);
  ctx.lineTo(.17, .08);
  ctx.quadraticCurveTo(.15, .20, 0, .16);
  ctx.quadraticCurveTo(-.16, .19, -.17, .08);
  ctx.closePath();
  paintPart(ctx, "#dce5dc", "#738b7b", .015);
  partLines(ctx, [[[-.199, -.09], [-.199, .065]], [[.199, -.09], [.199, .065]]], "#839889", .025);
  ctx.beginPath();
  ctx.moveTo(-.17, .105);
  ctx.quadraticCurveTo(0, .185, .17, .105);
  ctx.lineTo(.16, .153);
  ctx.quadraticCurveTo(0, .222, -.16, .153);
  ctx.closePath();
  paintPart(ctx, "#9caf9e", "#698270", .012);
  partLines(ctx, [[[-.076, .225], [0, .238], [.076, .225]]], "#748d7c", .023);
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

function paintWorkstationNumbers(ctx, seats, desks, toBoard, reserved) {
  const occupied = [...reserved], labels = [];
  for (const seat of seats) {
    const desk = desks.get(seat.spotId);
    if (!desk) continue;
    const p = toBoard(seat);
    occupied.push({ x: p.x, y: p.y, w: 4.6, h: 4.6 });
    labels.push({ seat, desk, p });
  }
  ctx.save();
  ctx.font = '700 3.6px "Segoe UI", "Malgun Gothic", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = .85;
  ctx.strokeStyle = "#fffefa";
  ctx.fillStyle = "#224a38";
  for (const { seat, desk, p } of labels) {
    const w = ctx.measureText(seat.code).width + .6, h = 3.8;
    const angle = Math.atan2(p.y - desk.y, p.x - desk.x);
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
    occupied.push(best);
    ctx.strokeText(seat.code, best.x, best.y);
    ctx.fillText(seat.code, best.x, best.y);
  }
  ctx.restore();
}
