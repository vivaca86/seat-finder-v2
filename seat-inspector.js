const inspector = Object.fromEntries([
  "seat-title", "seat-context", "seat-location", "seat-edit", "nearby", "nearby-section",
  "overview", "sheet", "sheet-grip", "secondary", "rotate", "edge"
].map(key => [key, document.getElementById(`app-${key}`)]));

let sheetExpanded = false;
let pendingSeatEdit = null;
let launchSelectionPending = true;
const recentSeatKey = "seat-finder-v2:recent:6";

function deskForRegistration(seat) {
  if (!seat || seat.areaId) return null;
  const spotId = claimedSpotId(seat, allSeatSpots());
  if (!spotId) return null;
  const desks = activeFloorParts().filter(part => part.kind === "desk" && part.spotId === spotId);
  return desks.length === 1 ? desks[0] : null;
}

function selectedLayoutRegistration(points = allSeatSpots()) {
  const refs = state.layoutEdit?.selected;
  if (refs?.length !== 1) return null;
  const [ref] = refs;
  if (ref.legacySeatId) return state.seats.find(seat => seat.id === ref.legacySeatId);
  const spotId = ref.kind === "seat" ? ref.id :
    ref.kind === "desk" && activeFloorParts().find(part => part.id === ref.id)?.spotId;
  return spotId ? state.seats.find(seat => claimedSpotId(seat, points) === spotId) : null;
}

function inspectorSelection() {
  if (state.layoutEdit) {
    return { selected: selectedLayoutItems(), seat: selectedLayoutRegistration() };
  }
  if (state.batch || state.spotEdit || state.photoEdit) return { selected: [], seat: null };
  return { selected: [], seat: state.seats.find(entry => entry.id === (state.draft?.id ?? state.selectedId)) };
}

function showSheetSecondary(hasContent) {
  const mobile = smallScreen.matches;
  const expanded = !mobile || sheetExpanded;
  inspector.secondary.hidden = !hasContent || !expanded;
  inspector["sheet-grip"].hidden = !mobile || !hasContent;
  inspector["sheet-grip"].setAttribute("aria-expanded", String(hasContent && expanded));
  inspector["sheet-grip"].setAttribute("aria-label", expanded ? "추가 정보 접기" : "추가 정보 펼치기");
  document.body.classList.toggle("is-sheet-expanded", mobile && hasContent && expanded);
}

function renderSeatInspector() {
  const finding = state.mode === "find";
  const { selected, seat } = inspectorSelection();
  const area = legacyArea(seat?.areaId);
  const editing = state.layoutEdit;
  const zone = seat?.zone ?? state.draft?.zone;
  const linked = seat && deskForRegistration(seat);
  const context = finding ? (seat ? "선택한 좌석" : "층별 안내") :
    editing ? "도면 편집" : state.photoEdit ? "사진으로 수정" : state.batch ? "연속 등록" : "좌석 편집";
  const title = seat?.code ?? (selected.length ? selectionName(selected) :
    state.draft ? "좌석 번호 등록" : editing ? "요소 선택" : `${state.floor}층 도면`);
  const location = zone ? [`${state.floor}층`, `${zone} 구역`, area?.label].filter(Boolean).join(" · ") :
    selected.length ? `${state.floor}층` : editing ? "도면에서 편집할 책상이나 좌석을 선택하세요." :
    state.seats.length ? `등록 좌석 ${state.seats.length}석 · 도면에서 좌석을 선택하세요.` :
    state.mode === "register" && seatSync.canEdit ? "도면에서 좌석 점을 선택해 번호를 등록하세요." :
    seatSync.status === "ready" || seatSync.records.has(state.floor) ? "이 층에는 아직 등록된 좌석이 없습니다." : syncSearchMessage();
  inspector["seat-context"].textContent = context;
  inspector["seat-title"].textContent = title;
  inspector["seat-location"].textContent = location;
  document.body.classList.toggle("has-inspected-seat", Boolean(seat));
  const button = inspector["seat-edit"];
  button.hidden = !finding && (seatSync.canEdit === true || hasActiveEditorTool());
  button.disabled = state.busy;
  const label = linked ? "배치 편집" : seat ? "좌석 편집" : "좌석 등록";
  (button.querySelector("[data-edit-label]") ?? button).textContent = label;

  const neighbors = finding && seat && !area ? state.seats.filter(other => other.id !== seat.id && !other.areaId)
    .map(other => ({ seat: other, distance: Math.hypot((seat.x - other.x) * mapView.plan.horizontalScale, seat.y - other.y) }))
    .sort((a, b) => a.distance - b.distance || codeOrder.compare(a.seat.code, b.seat.code))
    .slice(0, 3).map(item => item.seat) : [];
  const nearby = inspector.nearby;
  const key = JSON.stringify(neighbors.map(other => [other.id, other.code, other.zone]));
  if (nearby.dataset.seats !== key) {
    nearby.dataset.seats = key;
    nearby.replaceChildren(...neighbors.map(other => {
      const target = element("button", "app-nearby-seat");
      target.type = "button";
      target.dataset.seatId = other.id;
      const detail = element("span");
      detail.append(element("strong", "", other.code), element("small", "", `${other.zone} 구역`));
      target.append(detail);
      return target;
    }));
  }
  inspector["nearby-section"].hidden = !neighbors.length;
  inspector.overview.setAttribute("aria-label", `${state.floor}층 전체 도면 보기`);
  const resetLabel = finding && seat ? `${seat.code} 위치로 이동` : "전체 보기";
  ui.reset.setAttribute("aria-label", resetLabel);
  ui.reset.title = resetLabel;
  showSheetSecondary(Boolean(neighbors.length) || !finding && !editing && !state.photoEdit);
}

function restoreLaunchSelection() {
  if (!launchSelectionPending || (!seatSync.records.has(state.floor) && seatSync.status !== "ready")) return;
  launchSelectionPending = false;
  if (state.mode !== "find" || state.floor !== initialFloor || ui.search.value) return;
  let remembered = null;
  try { remembered = sessionStorage.getItem(recentSeatKey); } catch { /* Storage may be disabled. */ }
  const seat = state.seats.find(entry => entry.id === remembered) ?? state.seats.find(entry => codeKey(entry.code) === "6N13");
  if (seat) locateSeat(seat, false);
  else mapView.showFloorWorkspaces();
}

function enterInspectedSeatEdit({ floor, id }) {
  if (!seatSync.canEdit || state.busy || floor !== state.floor || hasActiveEditorTool()) return;
  const seat = state.seats.find(entry => entry.id === id);
  if (id && !seat) {
    showMessage(ui.spotMessage, "선택한 좌석 정보가 변경되었습니다. 좌석을 다시 선택하세요.", "error");
    return;
  }
  const desk = deskForRegistration(seat);
  changeMode("register");
  if (desk) {
    state.selectedId = seat.id;
    resetLayoutEditor();
    chooseLayoutRefs([{ kind: "desk", id: desk.id }]);
    mapView.showSearchSeat(seat);
    ui.canvas.focus({ preventScroll: true });
  } else if (seat) {
    editSeat(seat);
  } else if (!allSeatSpots().length) {
    resetLayoutEditor();
    presentLayoutChange();
    layoutUI.add.focus({ preventScroll: true });
  }
}

function bindSeatInspector() {
  inspector.nearby.addEventListener("click", event => {
    const id = event.target.closest("button")?.dataset.seatId;
    const seat = state.seats.find(entry => entry.id === id);
    if (!seat || state.mode !== "find") return;
    locateSeat(seat);
    inspector["sheet-grip"].focus({ preventScroll: true });
    if (!smallScreen.matches) inspector["seat-edit"].focus({ preventScroll: true });
  });
  inspector["sheet-grip"].addEventListener("click", () => {
    sheetExpanded = !sheetExpanded;
    renderSeatInspector();
  });
  smallScreen.addEventListener("change", renderSeatInspector);
  inspector.overview.addEventListener("click", () => mapView.fit());
  inspector["seat-edit"].addEventListener("click", () => {
    const target = { floor: state.floor, id: state.selectedId };
    if (seatSync.canEdit) enterInspectedSeatEdit(target);
    else {
      pendingSeatEdit = target;
      renderEditorAccess();
      editorUI.dialog.showModal();
    }
  });
  editorUI.dialog.addEventListener("close", () => {
    const target = pendingSeatEdit;
    pendingSeatEdit = null;
    if (target && seatSync.canEdit) enterInspectedSeatEdit(target);
  });
  for (const type of ["pointerdown", "keydown", "wheel", "input"]) {
    document.addEventListener(type, () => { launchSelectionPending = false; }, { once: true, capture: true, passive: true });
  }
}
