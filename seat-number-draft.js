// Keep an unfinished number in this tab only. A restored draft still goes through
// the editor password and the normal transactional save checks.
const seatNumberDraftKey = "seat-finder-v2:number-draft:1";

function readSeatNumberDraft() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(seatNumberDraftKey));
    const floor = floors.get(saved?.floor);
    if (!floor || typeof saved.value !== "string" || saved.value.length > 48 || !floor.zones.includes(saved.zone)) return null;
    if (saved.original && !validSeat(saved.original, saved.floor, floor.zones)) return null;
    if (!saved.original && !saved.pickedSpot) return null;
    if ((saved.pickedSpot || !saved.original) && (typeof saved.spotId !== "string" ||
        !Number.isFinite(saved.x) || !Number.isFinite(saved.y))) return null;
    return saved;
  } catch {
    return null;
  }
}

function warnNumberDraftExit(event) {
  if (!state.draft || canLeaveSeatDraft()) return;
  event.preventDefault();
  event.returnValue = true;
}

function clearSeatNumberDraft() {
  window.removeEventListener("beforeunload", warnNumberDraftExit);
  try { window.sessionStorage.removeItem(seatNumberDraftKey); } catch { /* Storage may be disabled. */ }
}

function rememberSeatNumberDraft() {
  const draft = state.draft;
  if (!draft || !seatSync.canEdit || state.confirming) return;
  const value = ui.register.value;
  if (canLeaveSeatDraft() || (!draft.id && !value)) return clearSeatNumberDraft();
  const saved = { floor: state.floor, value, original: draft.original, zone: draft.zone, pickedSpot: !!draft.pickedSpot,
    spotId: draft.spotId, x: draft.x, y: draft.y, keepZone: !!draft.keepZone };
  try {
    window.sessionStorage.setItem(seatNumberDraftKey, JSON.stringify(saved));
    window.removeEventListener("beforeunload", warnNumberDraftExit);
  } catch {
    window.addEventListener("beforeunload", warnNumberDraftExit);
  }
}

function resumeSeatNumberDraft(saved) {
  if (!seatSync.canEdit || state.mode !== "find") return;
  setActiveFloor(saved.floor);
  const original = saved.original;
  const seat = original && state.seats.find(s => s.id === original.id);
  const points = allSeatSpots();
  const target = saved.pickedSpot && points.find(p => p.id === saved.spotId);
  const changed = (original && !sameSeatRecord(seat, original)) || (saved.pickedSpot &&
    (!target || !sameSeatCoordinates(saved, target) || state.seats.some(s => s.id !== original?.id && claimedSpotId(s, points) === target.id)));
  changeMode("register", seat);
  if (changed) {
    showMessage(ui.spotMessage, `초안 작성 후 좌석이 변경되었습니다. 위치를 다시 선택해 주세요. 입력했던 값: ${saved.value || "(비어 있음)"}`, "error");
    return;
  }
  const draft = { ...seat, original: seat && { ...seat }, id: seat?.id ?? null, zone: saved.zone, keepZone: saved.keepZone };
  if (target) {
    delete draft.areaId;
    Object.assign(draft, { pickedSpot: true, spotId: target.id, x: target.x, y: target.y });
  }
  if (!draft.areaId) mapView.focus(draft);
  selectDraft(draft, saved.value, "list");
  showMessage(ui.registerMessage, "이 탭의 미저장 번호를 복원했습니다. 확인한 뒤 저장해 주세요.");
}
