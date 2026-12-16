// Render the selected point over the unnumbered floor in the recipient's browser.
const shareCanvas = document.getElementById("share-map") ?? document.createElement("canvas");
shareCanvas.width = shareCanvas.height = 1600;
let shareFloor;

function prepareShareFloor(number, layout = {}) {
  number = String(number);
  const { plan, spots } = number === "4" ? { plan: floorPlan, spots: seatSpots } :
    additionalFloor(number, additionalSeatCoordinates[number])[1];
  const removed = new Set(layout.removedSpotIds);
  const points = spots.filter(spot => !removed.has(spot.id)).concat(layout.customSpots ?? []);
  const byId = new Map(points.map(spot => [spot.id, spot]));
  const parts = layout.objects ? (plan.upgradeWorktops?.(layout.objects) ?? layout.objects) : plan.objects;
  const desks = new Map(parts.filter(part => part.kind === "desk" && part.spotId).map(part => [part.spotId, part]));

  const aspect = plan.horizontalScale * plan.frame.width / plan.frame.height;
  const pixels = shareCanvas.width / (boardSize * Math.max(1, aspect));
  const center = { x: boardSize / 2, y: boardSize / 2 };
  const matrix = floorViewMatrix(plan.viewTurns, pixels * aspect, pixels, center,
    { x: shareCanvas.width / 2, y: shareCanvas.height / 2 });
  const project = point => projectMapPoint(matrix, point);
  const seats = new Map();
  for (const seat of layout.seats ?? []) {
    const area = seat.areaId && plan.landmarkAreas?.find(item => item.id === seat.areaId);
    const spot = seat.areaId ? null : (seat.spotId ? byId.get(seat.spotId) : nearestSeatSpot(points, seat, 21));
    if ((seat.spotId && !spot && !area) || (seat.areaId && !area)) throw Error("Missing map location for " + seat.code);
    const point = area ? { x: area.bounds.x + area.bounds.width / 2, y: area.bounds.y + area.bounds.height / 2 } : spot ?? seat;
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error("Invalid share point for " + seat.code);
    const key = SeatSharePath.key(seat.code);
    if (seats.has(key)) throw Error("Duplicate share code " + key);
    const anchor = project(plan.toBoard(point));
    const desk = desks.get(spot?.id);
    const outline = desk ? deskGeometry(desk).outline.map(project) : [];
    const top = Math.min(anchor.y - 11, ...outline.map(p => p.y));
    const bottom = Math.max(anchor.y + 11, ...outline.map(p => p.y));
    seats.set(key, { seat, area, spot, anchor, top, bottom });
  }
  const chairLocations = points.map(spot => project(plan.toBoard(spot)));
  shareFloor = { plan, parts, points, seats, matrix, pixels, chairLocations };
  return [...seats.keys()];
}

function drawSeatLabel(ctx, { seat, anchor, top, bottom }) {
  const height = 70, gap = 8, inset = 6;
  ctx.font = '700 48px "Segoe UI", "Malgun Gothic", sans-serif';
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const width = Math.min(shareCanvas.width / 2, Math.ceil(ctx.measureText(seat.code).width) + 28);
  const x = Math.max(inset, Math.min(shareCanvas.width - inset - width, anchor.x - width / 2));
  // Place the number outside the selected desk, on the side with fewer nearby chairs.
  const positions = [top - gap - height, bottom + gap];
  const cost = y => {
    if (y < inset || y + height > shareCanvas.height - inset) return Infinity;
    const covered = shareFloor.chairLocations.filter(p => p.x >= x - 6 && p.x <= x + width + 6 &&
      p.y >= y - 6 && p.y <= y + height + 6).length;
    return covered * height + Math.abs(anchor.y - (y + height / 2));
  };
  const y = cost(positions[0]) <= cost(positions[1]) ? positions[0] : positions[1];
  const above = y < anchor.y;
  const tip = above ? y + height : y;
  const stemX = Math.max(x + 15, Math.min(x + width - 15, anchor.x));

  ctx.fillStyle = "#2346cb";
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(stemX - 9, tip);
  ctx.lineTo(anchor.x, anchor.y + (above ? -11 : 11));
  ctx.lineTo(stemX + 9, tip);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 14);
  ctx.stroke();
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.fillText(seat.code, x + width / 2, y + height / 2, width - 22);
}

function renderShareSeat(code) {
  const selection = shareFloor?.seats.get(code);
  if (!selection) throw Error("Unknown share code " + code);
  const { plan, parts, points, matrix, pixels } = shareFloor;
  const { spot, area, anchor } = selection;
  const ctx = shareCanvas.getContext("2d");
  ctx.resetTransform();
  ctx.fillStyle = planInk.outside;
  ctx.fillRect(0, 0, shareCanvas.width, shareCanvas.height);
  ctx.save();
  ctx.setTransform(matrix);
  ctx.scale(boardSize / plan.frame.width, boardSize / plan.frame.height);
  ctx.translate(-plan.frame.x, -plan.frame.y);
  // Floor labels are laid out for a phone-width first view, then rasterized at full resolution.
  plan.draw(ctx, points, parts, [], [], { boardScale: pixels * 390 / shareCanvas.width, activeSpotId: spot?.id });
  if (area) plan.drawLandmarkArea(ctx, area);
  ctx.restore();
  if (!area && !spot) {
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = planInk.edit;
    ctx.fill();
  }
  drawSeatLabel(ctx, selection);
  return shareCanvas;
}
