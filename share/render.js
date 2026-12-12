// Both published snapshots and on-demand images use the same floor and roster renderer.
const shareCanvas = document.getElementById("share-map") ?? document.createElement("canvas");
shareCanvas.width = shareCanvas.height = 1200;
const detailBox = { x: 32, y: 318, width: 1136, height: 850 };
const overviewBox = { x: 901, y: 18, width: 262, height: 262 };
let shareFloor;

function boardProjection(plan, rect, point, pixels) {
  const aspect = plan.horizontalScale * plan.frame.width / plan.frame.height;
  const sideways = plan.viewTurns % 2 === 1;
  const halfX = (sideways ? rect.height : rect.width) / (2 * pixels * aspect);
  const halfY = (sideways ? rect.width : rect.height) / (2 * pixels);
  // Near an outside wall, include more of the floor in the image.
  const center = (value, half) => half >= boardSize / 2 ? boardSize / 2 :
    Math.max(half - 8, Math.min(boardSize + 8 - half, value));
  const x = center(point.x, halfX), y = center(point.y, halfY);
  return {
    matrix: floorViewMatrix(plan.viewTurns, pixels * aspect, pixels, { x, y }, {
      x: rect.x + rect.width / 2, y: rect.y + rect.height / 2
    }),
    viewport: { left: x - halfX, right: x + halfX, top: y - halfY, bottom: y + halfY }
  };
}

function drawSharePlan(ctx, floor, matrix, options, area) {
  const { plan, points, parts } = floor;
  ctx.save();
  ctx.setTransform(matrix);
  // plan.draw takes reference-image coordinates; floor furniture lives in board coordinates.
  ctx.scale(boardSize / plan.frame.width, boardSize / plan.frame.height);
  ctx.translate(-plan.frame.x, -plan.frame.y);
  plan.draw(ctx, points, parts, [], [], options);
  if (area) plan.drawLandmarkArea(ctx, area);
  ctx.restore();
}

function prepareShareFloor(number, layout = {}) {
  number = String(number);
  const { plan, spots } = number === "4" ? { plan: floorPlan, spots: seatSpots } :
    additionalFloor(number, additionalSeatCoordinates[number])[1];
  const removed = new Set(layout.removedSpotIds);
  const points = spots.filter(spot => !removed.has(spot.id)).concat(layout.customSpots ?? []);
  const byId = new Map(points.map(spot => [spot.id, spot]));
  const parts = layout.objects ? (plan.upgradeWorktops?.(layout.objects) ?? layout.objects) : plan.objects;
  const seats = new Map();
  for (const seat of layout.seats ?? []) {
    const area = seat.areaId && plan.landmarkAreas?.find(item => item.id === seat.areaId);
    const spot = seat.areaId ? null : (seat.spotId ? byId.get(seat.spotId) : nearestSeatSpot(points, seat, 21));
    if ((seat.spotId && !spot) || (seat.areaId && !area)) throw Error("Missing map location for " + seat.code);
    const point = area ? { x: area.bounds.x + area.bounds.width / 2, y: area.bounds.y + area.bounds.height / 2 } : spot ?? seat;
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw Error("Invalid share point for " + seat.code);
    const key = SeatSharePath.key(seat.code);
    if (seats.has(key)) throw Error("Duplicate share code " + key);
    seats.set(key, { seat, area, spot, board: plan.toBoard(point) });
  }
  const overview = document.createElement("canvas");
  overview.width = overviewBox.width;
  overview.height = overviewBox.height;
  const aspect = plan.horizontalScale * plan.frame.width / plan.frame.height;
  const pixels = (overview.width - 8) / (boardSize * Math.max(1, aspect));
  const middle = { x: boardSize / 2, y: boardSize / 2 };
  const { matrix } = boardProjection(plan, { ...overviewBox, x: 0, y: 0 }, middle, pixels);
  shareFloor = { number, plan, parts, points, seats, overview, overviewMatrix: matrix };
  // At this scale the label would cover several rooms. Use a single orientation caption below the map.
  const plainParts = parts.map(part => part.label ? { ...part, label: undefined } : part);
  drawSharePlan(overview.getContext("2d"), { ...shareFloor, parts: plainParts }, matrix, { boardScale: pixels });
  return [...seats.keys()];
}

function paintOverview(ctx, board, viewport) {
  const { overview, overviewMatrix } = shareFloor;
  ctx.save();
  ctx.translate(overviewBox.x, overviewBox.y);
  ctx.drawImage(overview, 0, 0);
  const p1 = projectMapPoint(overviewMatrix, { x: Math.max(boardInset, viewport.left), y: Math.max(boardInset, viewport.top) });
  const p2 = projectMapPoint(overviewMatrix, {
    x: Math.min(boardSize - boardInset, viewport.right), y: Math.min(boardSize - boardInset, viewport.bottom)
  });
  ctx.fillStyle = "rgba(40, 78, 232, .10)";
  ctx.strokeStyle = "#8199f3";
  ctx.lineWidth = 2;
  ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
  ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
  const pin = projectMapPoint(overviewMatrix, board);
  ctx.beginPath();
  ctx.arc(pin.x, pin.y, 9, 0, Math.PI * 2);
  ctx.fillStyle = planInk.edit;
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function renderShareSeat(code) {
  const selection = shareFloor?.seats.get(code);
  if (!selection) throw Error("Unknown share code " + code);
  const { seat, spot, area, board } = selection;
  const { plan } = shareFloor;
  const ctx = shareCanvas.getContext("2d");
  ctx.resetTransform();
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, shareCanvas.width, shareCanvas.height);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const family = '"Segoe UI", "Malgun Gothic", sans-serif';
  ctx.fillStyle = planInk.text;
  ctx.font = "600 40px " + family;
  ctx.fillText(shareFloor.number + "층 · " + seat.zone.slice(shareFloor.number.length) + "구역", 49, 106);
  ctx.fillStyle = "#172137";
  ctx.font = "700 122px " + family;
  ctx.fillText(seat.code, 42, 236, 810);

  const pixels = 5;
  const { matrix, viewport } = boardProjection(plan, detailBox, board, pixels);
  paintOverview(ctx, board, viewport);
  ctx.textAlign = "center";
  ctx.fillStyle = planInk.text;
  ctx.font = "600 24px " + family;
  ctx.fillText("↓ 엘리베이터 홀", overviewBox.x + overviewBox.width / 2, 299);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(detailBox.x, detailBox.y, detailBox.width, detailBox.height, 18);
  ctx.clip();
  ctx.fillStyle = planInk.outside;
  ctx.fillRect(detailBox.x, detailBox.y, detailBox.width, detailBox.height);
  drawSharePlan(ctx, shareFloor, matrix, { boardScale: pixels / 2, activeSpotId: spot?.id, viewport }, area);
  if (!area && !spot) {
    // A legacy pin that has no chair attachment still refers to this exact saved coordinate.
    const pin = projectMapPoint(matrix, board);
    ctx.beginPath();
    ctx.arc(pin.x, pin.y, 12, 0, Math.PI * 2);
    ctx.fillStyle = planInk.edit;
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = "#d6ddea";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(detailBox.x, detailBox.y, detailBox.width, detailBox.height, 18);
  ctx.stroke();
  return shareCanvas;
}
