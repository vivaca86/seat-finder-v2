// No audit data is bundled with the public site. The editor loads this
// private snapshot only after its grant is verified and clears it on exit.
let seatReviewCatalog = Object.freeze([]);
let privateReviewReady = false;

globalThis.loadPrivateReview = data => {
  seatReviewCatalog = Object.freeze([]);
  privateReviewReady = false;
  if (data == null) {
    globalThis.seatReview?.close();
    return;
  }
  const payload = data.payload ?? data;
  let rows;
  try {
    rows = typeof payload === "string" ? JSON.parse(payload) : payload;
  } catch {
    return false;
  }
  if (!Array.isArray(rows)) return false;
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.floor !== "string" || !/^[2-9]$/.test(row.floor) ||
        typeof row.id !== "string" || !/^f[2-9]-(?:[ns][0-9]{1,3}|desk)$/.test(row.id) ||
        row.id[1] !== row.floor || ids.has(row.id) || !["seat", "desk"].includes(row.editKind) ||
        typeof row.code !== "string" || !row.code || typeof row.reason !== "string" || !row.reason ||
        !Number.isFinite(row.x) || !Number.isFinite(row.y) || typeof row.deskId !== "string" ||
        (row.seatId !== null && typeof row.seatId !== "string") ||
        (row.spotId !== null && typeof row.spotId !== "string")) return false;
    ids.add(row.id);
  }
  seatReviewCatalog = Object.freeze(rows.map(row => Object.freeze({ ...row })));
  privateReviewReady = true;
  return true;
};

function resolveSeatReview(issue, layout, plan) {
  const parts = layout.objects ?? plan.objects;
  const desk = parts.find(part => part.kind === "desk" && part.id === issue.deskId) ??
    (issue.spotId && parts.find(part => part.kind === "desk" && part.spotId === issue.spotId)) ?? null;
  function findSpot(id) {
    if (!id) return null;
    const custom = layout.customSpots.find(point => point.id === id);
    if (custom || layout.removedSpotIds.includes(id)) return custom ?? null;
    return floors.get(issue.floor)?.spots.find(point => point.id === id) ?? null;
  }
  const spot = findSpot(issue.spotId) ?? findSpot(desk?.spotId);
  const spotId = spot?.id ?? desk?.spotId ?? issue.spotId;
  const anchor = spot ?? issue;
  // Older registrations may lack a spot ID. Match their audited UUID only
  // while they still occupy this chair, even if the old code is reused elsewhere.
  const seat = (spotId && layout.seats.find(item => item.spotId === spotId)) ||
    layout.seats.find(item => item.id === issue.seatId && !item.spotId &&
      Math.hypot(item.x - anchor.x, item.y - anchor.y) < 0.001) || null;
  const point = (issue.seatId && (spot ?? seat)) || (desk && plan.fromBoard(desk)) || issue;
  return { x: point.x, y: point.y, label: seat?.code ?? issue.code, seat, spot, desk };
}
