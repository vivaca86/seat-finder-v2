const inspector = Object.fromEntries([
  "seat-title", "seat-context", "seat-location", "nearby", "nearby-section",
  "overview", "sheet", "sheet-grip", "secondary", "rotate", "edge", "directions", "route-status"
].map(key => [key, document.getElementById(`app-${key}`)]));
const routeToggle = document.getElementById("seat-route-toggle");
let requestedRoute = null;

let sheetExpanded = false;
let pendingSeatEdit = null;

const scopeHint = Object.fromEntries(["selection-hint", "hint-subject", "hint-detail", "hint-symbol", "hint-blocked"]
  .map(key => [key, document.getElementById(`layout-${key}`)]));
const scopeSymbols = { desk: "workstation", seat: "pin", group: "floor", item: "selection" };

function renderMobileLayoutScope(items, placement) {
  const hint = scopeHint["selection-hint"];
  if (!hint) return;
  const summary = mobileLayoutScreen.matches && state.mode === "register" && state.layoutEdit &&
    mobileLayoutHint(state.layoutEdit, items, placement);
  if (!summary) {
    if (!hint.hidden) hint.hidden = true;
    return;
  }
  const blocked = Boolean(placement?.error && !placement.awaitingEdge);
  const symbol = `#i-${blocked ? "blocked" : scopeSymbols[summary.kind]}`;
  // Drag and snap previews repaint frequently. Announce only a change in scope or validity.
  if (hint.hidden) hint.hidden = false;
  const subject = scopeHint["hint-subject"], detail = scopeHint["hint-detail"];
  if (subject.textContent !== summary.subject) subject.textContent = summary.subject;
  if (detail.textContent !== summary.detail) detail.textContent = summary.detail;
  if (scopeHint["hint-blocked"].hidden === blocked) scopeHint["hint-blocked"].hidden = !blocked;
  if (scopeHint["hint-symbol"].getAttribute("href") !== symbol) scopeHint["hint-symbol"].setAttribute("href", symbol);
}

function locateSeat(seat, { fillInput = true, showWholeFloor = true } = {}) {
  pendingSeatSearch = null;
  state.selectedId = seat.id;
  if (fillInput) ui.search.value = seat.code;
  showMessage(ui.searchMessage, "");
  showMessage(ui.spotMessage, "");
  ui.search.removeAttribute("aria-invalid");
  renderFind();
  renderPins();
  if (showWholeFloor) mapView.fit();
}

function selectedFindLocation() {
  if (state.mode !== "find" || !state.selectedId) return null;
  const seat = state.seats.find(entry => entry.id === state.selectedId);
  if (!seat?.areaId) return seat;
  const area = legacyArea(seat.areaId);
  return area && { id: seat.id, x: area.bounds.x + area.bounds.width / 2, y: area.bounds.y + area.bounds.height / 2 };
}

function renderOverviewAction(isFloorOverview) {
  const selected = state.mode === "find" && Boolean(state.selectedId);
  const action = selected && isFloorOverview ? "좌석 확대" : "전체 보기";
  const label = action === "좌석 확대" ? "선택한 좌석 확대" : `${state.floor}층 전체 도면 보기`;
  const button = inspector.overview;
  if (button.title === label && Boolean(button.dataset.action) === selected) return;
  button.title = label;
  button.setAttribute("aria-label", label);
  if (selected) button.dataset.action = action;
  else delete button.dataset.action;
}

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
  const finding = state.mode === "find";
  const expanded = !finding || !mobile || sheetExpanded;
  inspector.secondary.hidden = !hasContent || !expanded;
  inspector["sheet-grip"].hidden = !finding || !mobile || !hasContent;
  inspector["sheet-grip"].setAttribute("aria-expanded", String(hasContent && expanded));
  inspector["sheet-grip"].setAttribute("aria-label", expanded ? "추가 정보 접기" : "추가 정보 펼치기");
  document.body.classList.toggle("is-sheet-expanded", finding && mobile && hasContent && expanded);
}

function batchTaskLabel(batch) {
  return batch.mode === "sequence" ? "연속 등록" : "번호 목록 등록";
}

function renderSeatDirections(seat) {
  if (!seat && inspector.directions.hidden) return;
  inspector.directions.hidden = !seat;
  if (requestedRoute && (requestedRoute.id !== seat?.id || requestedRoute.floor !== state.floor)) requestedRoute = null;
  if (requestedRoute) {
    const revision = seatSync.records.get(state.floor)?.revision ?? 0;
    if (requestedRoute.revision !== revision) {
      const parts = activeFloorParts(), spots = allSeatSpots();
      requestedRoute.path = findFloorRoute(mapView.plan, parts, spots, seat);
      requestedRoute.stroke = requestedRoute.path && buildRouteStroke(mapView.plan, parts, spots, requestedRoute.path);
      requestedRoute.revision = revision;
    }
  }
  const path = requestedRoute?.path ?? null;
  if (mapView.walkingRoute !== path) {
    mapView.walkingRoute = path;
    mapView.walkingStroke = requestedRoute?.stroke ?? null;
    mapView.requestDraw();
  }
  const action = path ? "안내 종료" : "길 안내";
  routeToggle.lastElementChild.textContent = action;
  routeToggle.setAttribute("aria-pressed", String(Boolean(path)));
  routeToggle.title = seat ? `엘리베이터 홀에서 ${seat.code}까지 ${action}` : action;
  routeToggle.setAttribute("aria-label", routeToggle.title);
  const status = inspector["route-status"];
  const message = !requestedRoute ? "" : path ? `엘리베이터 홀에서 ${seat.code}까지의 도면 경로입니다.` :
    "도면에서 이 좌석까지 연결된 통로를 찾지 못했습니다.";
  status.classList.toggle("sr-only", !requestedRoute || Boolean(path));
  if (status.textContent !== message) status.textContent = message;
}

function renderSeatInspector() {
  const finding = state.mode === "find";
  const { selected, seat } = inspectorSelection();
  renderSeatDirections(finding ? seat : null);
  const area = legacyArea(seat?.areaId);
  const editing = state.layoutEdit;
  const zone = seat?.zone ?? state.draft?.zone;
  const context = finding ? (seat ? "선택한 좌석" : "층별 안내") :
    editing ? "도면 편집" : state.photoEdit ? "사진으로 수정" : state.batch ? batchTaskLabel(state.batch) : "좌석 편집";
  const title = seat?.code ?? (selected.length ? selectionName(selected) :
    state.draft ? "좌석 번호 등록" : editing ? "요소 선택" : `${state.floor}층 도면`);
  const location = zone ? [`${state.floor}층`, `${zone} 구역`, area?.label].filter(Boolean).join(" · ") :
    selected.length ? `${state.floor}층` : editing ? "도면에서 편집할 책상이나 좌석을 선택하세요." :
    state.seats.length ? (finding ? `등록 좌석 ${state.seats.length}석` : "도면에서 좌석 점을 선택해 번호를 등록하세요.") :
    state.mode === "register" && seatSync.canEdit ? "도면에서 좌석 점을 선택해 번호를 등록하세요." :
    seatSync.status === "ready" || seatSync.records.has(state.floor) ? "이 층에는 아직 등록된 좌석이 없습니다." : syncSearchMessage();
  inspector["seat-context"].textContent = context;
  inspector["seat-title"].textContent = title;
  inspector["seat-location"].textContent = location;
  document.body.classList.toggle("has-inspected-seat", Boolean(seat));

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
  renderOverviewAction(mapView.isFloorOverview);
  showSheetSecondary(Boolean(neighbors.length) || !finding && !editing && !state.photoEdit);
}

function enterInspectedSeatEdit({ floor, id }) {
  if (!seatSync.canEdit || state.busy || floor !== state.floor || hasActiveEditorTool()) return;
  const seat = state.seats.find(entry => entry.id === id);
  if (id && !seat) {
    showMessage(ui.spotMessage, "선택한 좌석 정보가 변경되었습니다. 좌석을 다시 선택하세요.", "error");
    return;
  }
  changeMode("register", seat);
  if (seat) {
    editSeat(seat);
  } else if (!allSeatSpots().length) {
    resetLayoutEditor();
    presentLayoutChange();
    layoutUI["quick-desk"].focus({ preventScroll: true });
  }
}

function requestEditorEntry() {
  if (state.mode !== "find" || state.busy || editorUI.dialog.open) return;
  cancelPendingEditorEntry();
  if (seatSync.canEdit) setSeatEditor(false);
  pendingSeatEdit = { floor: state.floor, id: state.selectedId };
  editorUI.form.reset();
  const numberDraft = readSeatNumberDraft();
  const batchDraft = readBatchDraft();
  const resumeBatch = batchDraft && (!numberDraft || (batchDraft.savedAt ?? 0) > (numberDraft.savedAt ?? 0));
  const saved = resumeBatch ? batchDraft : numberDraft;
  editorUI["draft-option"].hidden = !saved;
  if (saved) {
    if (resumeBatch) pendingSeatEdit.batchDraft = saved;
    else pendingSeatEdit.numberDraft = saved;
    editorUI["draft-resume"].checked = false;
    const task = resumeBatch ? `${batchTaskLabel(saved)} 이어서 하기` : "미저장 번호 이어서 편집";
    editorUI["draft-label"].textContent = `${saved.floor}층 ${task}`;
  }
  clearEditorFormError();
  renderEditorAccess();
  editorUI.dialog.showModal();
  editorUI.password.focus();
  checkEditorScreen(pendingSeatEdit);
}

function cancelPendingEditorEntry() {
  if (!pendingSeatEdit) return;
  pendingSeatEdit.screenController?.abort();
  pendingSeatEdit = null;
  seatSync.unlocking = false;
  seatSync.store?.disableEditor();
}

function completeEditorEntry(target) {
  if (target !== pendingSeatEdit || !editorUI.dialog.open || state.mode !== "find" || state.floor !== target.floor) {
    if (target === pendingSeatEdit) cancelPendingEditorEntry();
    return;
  }
  pendingSeatEdit = null;
  seatSync.unlocking = false;
  try {
    const resume = editorUI["draft-resume"].checked;
    setSeatEditor(true);
    editorUI.dialog.close();
    if (resume && target.batchDraft) {
      resumeBatchDraft(target.batchDraft);
    } else if (resume && target.numberDraft) {
      resumeSeatNumberDraft(target.numberDraft);
    } else {
      enterInspectedSeatEdit(target);
    }
  } finally {
    if (state.mode !== "register") setSeatEditor(false);
  }
}

function bindSeatInspector() {
  routeToggle.addEventListener("click", () => {
    const seat = state.mode === "find" && state.seats.find(entry => entry.id === state.selectedId);
    if (!seat) return;
    requestedRoute = mapView.walkingRoute ? null : { floor: state.floor, id: seat.id };
    renderSeatDirections(seat);
    if (mapView.walkingRoute) mapView.fit();
  });
  inspector.nearby.addEventListener("click", event => {
    const id = event.target.closest("button")?.dataset.seatId;
    const seat = state.seats.find(entry => entry.id === id);
    if (!seat || state.mode !== "find") return;
    chooseFindSeat(seat, { showWholeFloor: false });
    mapView.revealSeat(seat);
    (smallScreen.matches ? inspector["sheet-grip"] : ui.canvas).focus({ preventScroll: true });
  });
  inspector["sheet-grip"].addEventListener("click", () => {
    sheetExpanded = !sheetExpanded;
    renderSeatInspector();
  });
  smallScreen.addEventListener("change", renderSeatInspector);
  inspector.overview.addEventListener("click", () => {
    const point = selectedFindLocation();
    if (point && mapView.isFloorOverview) mapView.focusSeatDetail(point);
    else mapView.fit();
  });
}
