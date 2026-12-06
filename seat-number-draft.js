// Keep an unfinished number in this tab only. A restored draft still goes through
// the editor password and the normal transactional save checks.
const seatNumberDraftKey = "seat-finder-v2:number-draft:1";
const recentSeatNumbers = new Map();

function numericSeatSuffix(code, zone) {
  if (typeof code !== "string") return "";
  const value = codeText(code).replace(/\s/g, "");
  const prefix = seatPrefix.exec(value);
  if (!prefix || prefix[1] + prefix[2] !== zone) return "";
  const suffix = value.slice(prefix[0].length);
  return /^-?\d+$/.test(suffix) && zone.length + suffix.length <= 48 ? suffix : "";
}

function rememberRegisteredNumber(floor, code, zone) {
  if (!floors.get(floor)?.zones.includes(zone)) return;
  const suffix = numericSeatSuffix(code, zone);
  if (!suffix) return;
  const key = `seat-finder-v2:last-number:1:${floor}:${zone}`;
  recentSeatNumbers.set(key, suffix);
  try { window.sessionStorage.setItem(key, suffix); } catch { /* Keep this tab's in-memory value. */ }
}

function suggestedSeatSuffix(zone) {
  if (!floors.get(state.floor)?.zones.includes(zone)) return "";
  const key = `seat-finder-v2:last-number:1:${state.floor}:${zone}`;
  let style = recentSeatNumbers.get(key);
  if (!style) {
    try { style = window.sessionStorage.getItem(key); } catch { /* The floor's registrations still apply. */ }
  }
  if (typeof style !== "string" || style.length + zone.length > 48 || !/^-?\d+$/.test(style)) style = "";
  const occupied = new Set();
  const examples = [];
  for (const seat of state.seats) {
    const code = codeKey(seat.code);
    if (!code.startsWith(zone)) continue;
    const digits = code.slice(zone.length);
    if (!/^\d{1,48}$/.test(digits)) continue;
    const value = BigInt(digits);
    occupied.add(value);
    if (!style) {
      const suffix = numericSeatSuffix(seat.code, zone);
      if (suffix) examples.push({ value, suffix });
    }
  }
  let next = style ? BigInt(style.replace("-", "")) + 1n : 1n;
  while (occupied.has(next)) next++;
  // For the first suggestion use the closest existing number's printed format.
  let closest;
  for (const example of examples) {
    const distance = next >= example.value ? next - example.value : example.value - next;
    if (!closest || distance < closest.distance || (distance === closest.distance &&
        (example.value < closest.value || (example.value === closest.value && example.suffix < closest.suffix)))) {
      closest = { ...example, distance };
    }
  }
  style ||= closest?.suffix ?? "";
  const digits = style.replace("-", "");
  const suffix = (style.startsWith("-") ? "-" : "") + String(next).padStart(digits.startsWith("0") ? digits.length : 1, "0");
  return zone.length + suffix.length <= 48 ? suffix : "";
}

function readSeatNumberDraft() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(seatNumberDraftKey));
    const floor = floors.get(saved?.floor);
    if (!floor || typeof saved.value !== "string" || saved.value.length > 48 || !floor.zones.includes(saved.zone)) return null;
    if (saved.original && !validSeat(saved.original, saved.floor, floor.zones)) return null;
    if (!saved.original && !saved.pickedSpot && saved.needsSelection !== true) return null;
    if (saved.pickedSpot && (typeof saved.spotId !== "string" ||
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
  if (canLeaveSeatDraft() || (!draft.needsSelection && !draft.original && !value)) return clearSeatNumberDraft();
  const saved = { floor: state.floor, value, original: draft.original, zone: draft.zone, pickedSpot: !!draft.pickedSpot,
    spotId: draft.spotId, x: draft.x, y: draft.y, keepZone: !!draft.keepZone,
    needsSelection: !!draft.needsSelection, createFromDeleted: !!draft.createFromDeleted };
  if (draft.autoSuggestedSuffix === value) saved.autoSuggestedSuffix = value;
  try {
    window.sessionStorage.setItem(seatNumberDraftKey, JSON.stringify(saved));
    window.removeEventListener("beforeunload", warnNumberDraftExit);
  } catch {
    window.addEventListener("beforeunload", warnNumberDraftExit);
  }
}

function requestDraftSelection(draft, value, seat) {
  const original = draft.original;
  const createFromDeleted = Boolean(original && (!seat || draft.createFromDeleted));
  const replacement = { original, id: original?.id ?? null, zone: draft.zone, keepZone: true, needsSelection: true, createFromDeleted };
  if (draft.autoSuggestedSuffix === value) replacement.autoSuggestedSuffix = value;
  selectDraft(replacement, value, "map");
  const instruction = original && !seat ? "기존 등록이 삭제되었습니다. 새 번호로 등록하려면 빈 좌석을 선택하세요." :
    original && (createFromDeleted || !sameSeatRecord(seat, original)) ? `기존 등록이 바뀌었습니다. 계속 수정하려면 지도나 목록에서 현재 번호(${seat.code})를 다시 선택하세요.` :
    "선택한 좌석이 바뀌었습니다. 도면에서 빈 좌석을 다시 선택하세요.";
  showMessage(ui.spotMessage, instruction, "error");
}

function resumeSeatNumberDraft(saved) {
  if (!seatSync.canEdit || state.mode !== "find") return;
  setActiveFloor(saved.floor);
  const original = saved.original;
  const seat = original && state.seats.find(s => s.id === original.id);
  const points = allSeatSpots();
  const target = saved.pickedSpot && points.find(p => p.id === saved.spotId);
  const changed = (saved.createFromDeleted ? Boolean(seat) : original && !sameSeatRecord(seat, original)) || (saved.pickedSpot &&
    (!target || !sameSeatCoordinates(saved, target) || state.seats.some(s => s.id !== original?.id && claimedSpotId(s, points) === target.id)));
  changeMode("register", seat);
  if (saved.needsSelection || changed) {
    requestDraftSelection(saved, saved.value, seat);
    return;
  }
  const draft = { ...seat, original, id: seat?.id ?? null, zone: saved.zone, keepZone: saved.keepZone,
    createFromDeleted: !!saved.createFromDeleted };
  if (saved.autoSuggestedSuffix === saved.value) draft.autoSuggestedSuffix = saved.value;
  if (target) {
    delete draft.areaId;
    Object.assign(draft, { pickedSpot: true, spotId: target.id, x: target.x, y: target.y });
  }
  if (!draft.areaId) mapView.focus(draft);
  selectDraft(draft, saved.value, "list");
  showMessage(ui.registerMessage, "이 탭의 미저장 번호를 복원했습니다. 확인한 뒤 저장해 주세요.");
}
