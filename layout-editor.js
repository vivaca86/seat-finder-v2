const layoutUI = Object.fromEntries([
  "toggle", "toolbar", "add-tools", "kind", "add", "region", "selection", "selection-label", "move", "clear",
  "edit-size", "remove", "step", "step-label", "apply", "cancel", "properties", "width", "height",
  "rotate-left", "rotate-right", "rotate-handle", "shape", "shape-field", "label", "label-field",
  "save-size", "cancel-size", "message", "individual", "group", "ungroup", "dimensions"
].map(key => [key, document.getElementById(`layout-${key}`)]));

function activeFloorParts(layout = state) {
  return layout.objects ?? floors.get(state.floor).plan.objects;
}

function resetLayoutEditor() {
  state.layoutEdit = { selected: [], region: false, individual: false, action: null, point: null, properties: false };
  showMessage(layoutUI.message, "");
}

function layoutItems(layout) {
  const items = activeFloorParts(layout).map(object => ({ ref: { id: object.id, kind: object.kind }, object }));
  const points = allSeatSpots(layout);
  const spots = new Map(points.map(spot => [spot.id, { spot, seats: [] }]));
  const plan = mapView.plan;
  for (const seat of layout.seats) {
    if (seat.areaId) continue;
    const related = spots.get(claimedSpotId(seat, points));
    if (related) {
      related.seats.push(seat);
    } else {
      items.push({
        ref: { id: seat.id, kind: "seat", legacySeatId: seat.id },
        object: plan.seatPart(seat), seats: { spot: null, seats: [seat] }
      });
    }
  }
  for (const seats of spots.values()) {
    items.push({ ref: { id: seats.spot.id, kind: "seat" }, object: plan.seatPart(seats.spot), seats });
  }
  return items;
}

function selectedLayoutItems(layout = state, refs = state.layoutEdit?.selected ?? []) {
  if (!refs.length) return [];
  const items = new Map(layoutItems(layout).map(item => [layoutRefKey(item.ref), item]));
  return refs.map(ref => items.get(layoutRefKey(ref))).filter(Boolean);
}

function selectionName(items) {
  if (items.length > 1) return `${items.length}개 선택`;
  if (!items.length) return "";
  const [{ seats, object }] = items;
  const label = seats?.seats.map(seat => seat.code).join(", ") || object.label;
  const kind = floorKinds[object.kind].label;
  return label ? `${kind} · ${label}` : kind;
}

function layoutPlacement(edit, point, selection) {
  const { x, y } = mapView.plan.toBoard(point);
  if (edit.action === "add") {
    const kind = edit.adding;
    return [{ object: floorPart(kind, x, y, ...floorKinds[kind].size) }];
  }
  if (!selection.length) return [];
  const positionsX = selection.map(({ object }) => object.x);
  const positionsY = selection.map(({ object }) => object.y);
  const dx = x - (Math.min(...positionsX) + Math.max(...positionsX)) / 2;
  const dy = y - (Math.min(...positionsY) + Math.max(...positionsY)) / 2;
  return selection.map(item => ({ ...item, object: { ...item.object, x: item.object.x + dx, y: item.object.y + dy } }));
}

function displayLayoutDimension(value) {
  return Math.max(.1, value).toFixed(1);
}

function layoutPropertyChanges(draft) {
  const { original, rotation } = draft;
  const changes = {};
  for (const key of ["width", "height"]) {
    const input = layoutUI[key];
    if (input.validity.valid && input.value !== displayLayoutDimension(original[key])) changes[key] = input.valueAsNumber;
  }
  if (rotation !== original.rotation) changes.rotation = rotation;
  if (!layoutUI["shape-field"].hidden && layoutUI.shape.value !== (original.shape ?? "")) {
    changes.shape = layoutUI.shape.value;
  }
  const label = layoutUI.label.value.trim();
  if (!layoutUI["label-field"].hidden && label !== (original.label ?? "").trim()) changes.label = label;
  return changes;
}

function layoutPainting(groupRotation) {
  const edit = state.layoutEdit;
  const parts = activeFloorParts();
  if (groupRotation) {
    const changes = new Map(groupRotation.items.filter(item => !item.seats).map(item => [item.ref.id, item.object]));
    return {
      parts: parts.map(part => changes.get(part.id) ?? part),
      selection: groupRotation.items.map(item => item.object),
      rotationPart: !state.busy && seatSync.canEdit ? groupRotation.anchor : null
    };
  }
  const items = selectedLayoutItems();
  if (edit?.properties && items.length === 1) {
    const part = { ...items[0].object, ...layoutPropertyChanges(edit.properties) };
    const rotationPart = !state.busy && seatSync.canEdit ? part : null;
    return { parts: parts.map(object => object.id === part.id ? part : object), selection: [part], rotationPart };
  }
  const selection = items.map(item => item.object);
  if (!edit?.point) return { parts, selection };
  return { parts, selection, preview: layoutPlacement(edit, edit.point, items).map(item => item.object) };
}

function renderLayoutDrawing(groupRotation = visibleDeskGroupRotation()) {
  const { parts, selection, preview, rotationPart } = layoutPainting(groupRotation);
  mapView.setFloorParts(parts, selection, preview, rotationPart);
}

function renderLayoutEditor() {
  const edit = state.layoutEdit;
  const selection = selectedLayoutItems();
  const action = edit?.action;
  const available = state.mode === "register" && (seatSync.canEdit || edit) &&
    !state.draft && !state.spotEdit && !state.batch && !state.photoEdit;
  const properties = Boolean(selection.length && edit.properties);
  const region = state.photoEdit ? photoRegionSelecting() : Boolean(edit?.region && !action && !properties && !state.busy);
  mapView.setRegionSelecting(region);
  document.body.classList.toggle("is-layout-editing", Boolean(edit));
  document.body.classList.toggle("is-placing-part", action === "move" || action === "add");
  layoutUI.toggle.hidden = !available;
  layoutUI.toggle.disabled = state.busy;
  layoutUI.toggle.textContent = edit ? "편집 완료" : "도면 편집";
  layoutUI.toggle.setAttribute("aria-expanded", String(Boolean(edit)));
  layoutUI.toolbar.hidden = !edit;
  if (!edit) return;

  const group = selectedDeskGroup(selection);
  const eligible = groupableLayoutSelection(selection);
  const touchesGroup = state.groups.some(item => selection.some(({ ref }) => deskGroupContains(item, ref)));
  layoutUI["add-tools"].hidden = Boolean(action || properties);
  layoutUI.region.setAttribute("aria-pressed", String(region));
  layoutUI.individual.setAttribute("aria-pressed", String(edit.individual));
  layoutUI.selection.hidden = (!region && !selection.length) || Boolean(action);
  layoutUI["selection-label"].textContent = group ? `책상 묶음 · 좌석 ${group.spots.length}` : selectionName(selection);
  layoutUI["edit-size"].hidden = !group && (selection.length !== 1 || Boolean(selection[0]?.seats));
  layoutUI["edit-size"].textContent = group ? "묶음 회전" : "크기·회전";
  layoutUI.group.hidden = properties || eligible.length < 2 || Boolean(selectedDeskGroup(eligible)) ||
    !eligible.some(({ object }) => canGroupFurniture(object));
  layoutUI.ungroup.hidden = properties || !touchesGroup;
  layoutUI.dimensions.hidden = Boolean(edit.properties?.groupId);
  layoutUI.clear.hidden = properties || !selection.length;
  layoutUI["edit-size"].setAttribute("aria-expanded", String(properties));
  layoutUI.properties.hidden = !properties;
  layoutUI.step.hidden = !action;
  const deleting = action === "remove";
  const moving = action === "move";
  layoutUI["step-label"].textContent = deleting ? (selection.length > 1 ? `요소 ${selection.length}개 삭제` : `${selectionName(selection)} 삭제`) :
    moving ? (selection.length > 1 ? "선택 영역의 새 위치" : "이동 위치 선택") :
    action ? `${floorKinds[edit.adding].label} 놓을 위치 선택` : "";
  layoutUI.apply.textContent = deleting ? "삭제 확인" : moving ? "이 위치로 이동" : "이 위치에 추가";
  layoutUI.apply.classList.toggle("button-primary", !deleting);
  layoutUI.apply.classList.toggle("button-danger", deleting);
  layoutUI.apply.disabled = state.busy || (deleting ? !selection.length : !edit.point);

  layoutUI.move.disabled = state.busy || !selection.length;
  layoutUI.remove.disabled = state.busy || !selection.length;
  for (const key of ["kind", "add", "region", "individual", "group", "ungroup", "edit-size", "clear", "cancel", "rotate-left", "rotate-right",
    "shape", "label", "save-size", "cancel-size"]) {
    layoutUI[key].disabled = state.busy;
  }
  layoutUI.width.disabled = state.busy || layoutUI.dimensions.hidden;
  layoutUI.height.disabled = layoutUI.width.disabled;
}

function presentLayoutChange(message = "", error = false) {
  showMessage(layoutUI.message, message, error ? "error" : "");
  renderRegister();
  renderPins();
}

function chooseLayoutRefs(refs) {
  const edit = state.layoutEdit;
  edit.selected = expandDeskGroupSelection(refs);
  edit.properties = false;
  presentLayoutChange();
}

function pickLayoutArea(start, end) {
  const edit = state.layoutEdit;
  if (!edit?.region || edit.action || edit.properties || state.busy) return;
  const a = mapView.plan.toBoard(start), b = mapView.plan.toBoard(end);
  const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
  const inside = ({ x, y }) => x >= left && x <= right && y >= top && y <= bottom;
  const refs = layoutItems(state).filter(item => inside(item.object)).map(item => item.ref);
  chooseLayoutRefs(refs);
}

function layoutPlacementError(items, layout) {
  if (!items.length) return "선택한 요소를 다시 확인하세요.";
  const plan = mapView.plan;
  if (items.some(({ object }) => !plan.floorZone(plan.fromBoard(object)))) return "도면 밖에 놓이는 요소가 있습니다.";
  const chairs = items.filter(({ object }) => object.kind === "seat");
  if (!chairs.length) return "";
  const movedSpots = new Set(chairs.map(item => item.seats?.spot?.id));
  const movedSeats = new Set(chairs.flatMap(item => item.seats?.seats.map(seat => seat.id) ?? []));
  const points = allSeatSpots(layout).filter(spot => !movedSpots.has(spot.id));
  const seats = layout.seats.filter(seat => !movedSeats.has(seat.id));
  return chairs.some(({ object }) => spotAlreadyMarked(plan.fromBoard(object), seats, points)) ?
    "이미 좌석 점이 표시된 위치입니다." : "";
}

function pickLayoutLocation(point, pointerType) {
  const edit = state.layoutEdit;
  if (edit.action === "remove" || edit.properties) return;
  if (edit.action) {
    const position = { x: Math.round(point.x), y: Math.round(point.y) };
    const items = layoutPlacement(edit, position, selectedLayoutItems());
    const error = layoutPlacementError(items, state);
    edit.point = error ? null : position;
    presentLayoutChange(error, Boolean(error));
    if (!error && pointerType === "keyboard") layoutUI.apply.focus({ preventScroll: true });
    return;
  }

  const spot = mapView.seatTargetAt(point);
  if (spot) {
    chooseLayoutRefs([{ id: spot.id, kind: "seat" }]);
    return;
  }
  const board = mapView.plan.toBoard(point);
  const padding = Math.min(5, 3 / mapView.boardScale);
  const object = layoutPartAt(activeFloorParts(), board, 0) ?? layoutPartAt(activeFloorParts(), board, padding);
  chooseLayoutRefs(object ? [{ id: object.id, kind: object.kind }] : []);
}

function pickRegisteredLayoutSeat(seat) {
  if (state.busy) return;
  const edit = state.layoutEdit;
  if (edit.action || edit.properties) {
    pickLayoutLocation(seat);
    return;
  }
  const points = allSeatSpots();
  const id = claimedSpotId(seat, points);
  const spot = points.find(item => item.id === id);
  chooseLayoutRefs([spot ? { id, kind: "seat" } : { id: seat.id, kind: "seat", legacySeatId: seat.id }]);
}

function affectedLayoutSeats(selection) {
  return selection.flatMap(item => item.seats?.seats ?? []);
}

function startLayoutAction(action) {
  if (state.busy) return;
  const edit = state.layoutEdit;
  const selected = selectedLayoutItems();
  if (action !== "add" && !selected.length) return;
  Object.assign(edit, { action, point: null, adding: layoutUI.kind.value, properties: false });
  if (action === "add") edit.selected = [];
  const seats = action === "remove" ? affectedLayoutSeats(selected) : [];
  edit.review = JSON.stringify(seats);
  const seatCodes = seats.slice(0, 3).map(seat => seat.code).join(", ");
  const summary = seats.length > 3 ? `${seatCodes} 외 ${seats.length - 3}개` : seatCodes;
  presentLayoutChange(summary ? `함께 삭제될 번호 ${summary}` : "");
  (action === "remove" ? layoutUI.apply : ui.canvas).focus({ preventScroll: true });
}

function cancelLayoutAction() {
  if (state.busy) return;
  Object.assign(state.layoutEdit, { action: null, point: null, properties: false });
  presentLayoutChange();
  ui.canvas.focus({ preventScroll: true });
}

function openLayoutProperties() {
  const selection = selectedLayoutItems();
  if (state.busy || state.layoutEdit?.properties) return;
  const group = selectedDeskGroup(selection);
  if (group) {
    state.layoutEdit.properties = { groupId: group.id, original: deskGroupCenter(selection), rotation: 0 };
    layoutUI["shape-field"].hidden = true;
    layoutUI["label-field"].hidden = true;
    presentLayoutChange();
    layoutUI["rotate-left"].focus({ preventScroll: true });
    return;
  }
  const object = selection.length === 1 ? selection[0].object : null;
  if (!object || object.kind === "seat") return;
  for (const key of ["width", "height"]) {
    const input = layoutUI[key];
    input.value = displayLayoutDimension(object[key]);
    input.min = String(Math.min(2, input.valueAsNumber));
  }
  const shapeOptions = {
    desk: [["", "기본형"], ["curved-workstation", "곡면 상판"], ["joined-workstation", "연결형 곡면 책상"]],
    cabinet: [["", "기본형"], ["worktop-end", "끝 수납장"], ["rounded-worktop-return", "곡면 수납 상판"]],
    room: [["", "사각형"], ["oval", "타원"], ["south", "아래쪽 곡선"]],
    opening: [["", "사각형"], ["oval", "타원"], ["east", "오른쪽 곡선"], ["south", "아래쪽 곡선"]],
    table: [["", "사각형"], ["oval", "타원"], ["east", "오른쪽 곡선"], ["south", "아래쪽 곡선"], ["planter", "원형 플랜터"]],
    stairs: [["", "직선"], ["spiral", "나선형"]]
  }[object.kind];
  layoutUI["shape-field"].hidden = !shapeOptions;
  layoutUI.shape.replaceChildren(...(shapeOptions ?? []).map(([value, label]) => new Option(label, value)));
  layoutUI.shape.value = object.shape ?? "";
  layoutUI["label-field"].hidden = !floorKinds[object.kind].canLabel && object.label === undefined;
  layoutUI.label.value = object.label ?? "";
  state.layoutEdit.properties = { original: object, rotation: object.rotation };
  presentLayoutChange();
  layoutUI["rotate-left"].focus({ preventScroll: true });
}

function setLayoutRotation(rotation) {
  const draft = state.layoutEdit?.properties;
  if (!draft || state.busy || !seatSync.canEdit) return;
  const angle = (rotation % 360 + 540) % 360 - 180;
  draft.rotation = Math.round(angle * 10) / 10;
  if (draft.groupId) renderPins();
  else renderLayoutDrawing();
}

function rotationBearing(event, object) {
  const point = mapView.screenPoint(event);
  const center = mapView.toScreen(mapView.plan.fromBoard(object));
  const x = point.x - center.x, y = point.y - center.y;
  return Math.hypot(x, y) < 12 ? null : Math.atan2(y, x) * 180 / Math.PI;
}

function bindLayoutRotation() {
  const handle = layoutUI["rotate-handle"];
  let drag;
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag || state.busy || !seatSync.canEdit) return;
    const draft = state.layoutEdit?.properties;
    if (!draft) return;
    const bearing = rotationBearing(event, mapView.rotationPart ?? draft.original);
    if (bearing === null) return;
    drag = { pointerId: event.pointerId, draft, start: draft.rotation, offset: draft.rotation - bearing };
    handle.setPointerCapture(event.pointerId);
  });
  const move = event => {
    if (!drag || event.pointerId !== drag.pointerId || state.layoutEdit?.properties !== drag.draft) return;
    const bearing = rotationBearing(event, mapView.rotationPart ?? drag.draft.original);
    if (bearing !== null) setLayoutRotation(bearing + drag.offset);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", event => {
    if (event.pointerId !== drag?.pointerId) return;
    move(event);
    drag = null;
  });
  const cancel = event => {
    if (event.pointerId !== drag?.pointerId) return;
    if (state.layoutEdit?.properties === drag.draft) {
      drag.draft.rotation = drag.start;
      if (drag.draft.groupId) renderPins();
      else renderLayoutDrawing();
    }
    drag = null;
  };
  handle.addEventListener("pointercancel", cancel);
  handle.addEventListener("lostpointercapture", cancel);
  for (const [key, step] of [["rotate-left", -5], ["rotate-right", 5]]) {
    layoutUI[key].addEventListener("click", () => {
      const draft = state.layoutEdit?.properties;
      if (draft) setLayoutRotation(draft.rotation + step);
    });
  }
}

function storeLayoutSeat(layout, point, selectedSeats) {
  const zone = mapView.plan.floorZone(point);
  const id = selectedSeats?.spot?.id ?? `manual-${crypto.randomUUID()}`;
  const position = { id, ...point, zone };
  const customIndex = layout.customSpots.findIndex(spot => spot.id === id);
  if (customIndex >= 0) {
    layout.customSpots[customIndex] = position;
  } else {
    if (selectedSeats?.spot) layout.removedSpotIds.push(id);
    layout.customSpots.push(position);
  }
  if (selectedSeats) {
    const ids = new Set(selectedSeats.seats.map(seat => seat.id));
    layout.seats = layout.seats.map(seat => ids.has(seat.id) ? { ...seat, ...point, spotId: id } : seat);
  }
  return { id, kind: "seat" };
}

function storeLayoutPlacement(layout, items) {
  const added = [];
  const changed = new Map();
  const selected = items.map(({ ref, object, seats }) => {
    if (object.kind === "seat") return storeLayoutSeat(layout, mapView.plan.fromBoard(object), seats);
    if (ref) {
      changed.set(ref.id, object);
      return ref;
    }
    const id = `manual-${crypto.randomUUID()}`;
    added.push({ ...object, id });
    return { id, kind: object.kind };
  });
  if (added.length || changed.size) {
    layout.objects = [...activeFloorParts(layout).map(object => changed.get(object.id) ?? object), ...added];
  }
  return { selected };
}

function updateLayoutObjects(layout, edit, action, properties) {
  const selected = selectedLayoutItems(layout, edit.selected);
  if (action !== "add" && (!selected.length || selected.length !== edit.selected.length)) {
    return { error: "선택한 요소가 변경되었습니다. 다시 선택하세요." };
  }
  if (action === "add" || action === "move") {
    const placement = layoutPlacement(edit, edit.point, selected);
    const error = layoutPlacementError(placement, layout);
    return error ? { error } : storeLayoutPlacement(layout, placement);
  }
  if (action === "group") return storeDeskGroup(layout, selected, properties.id);
  if (action === "ungroup") return removeDeskGroups(layout, selected);
  if (action === "rotate-group") {
    if (selectedDeskGroup(selected, layout.groups)?.id !== properties.groupId) {
      return { error: "책상 묶음의 구성이 바뀌었습니다. 다시 선택해 주세요." };
    }
    const placement = rotateDeskGroup(selected, deskGroupCenter(selected, properties.rotation));
    const error = layoutPlacementError(placement, layout);
    return error ? { error } : storeLayoutPlacement(layout, placement);
  }
  if (action === "remove") {
    if (JSON.stringify(affectedLayoutSeats(selected)) !== edit.review) {
      return { error: "좌석 정보가 바뀌었습니다. 다시 확인하세요." };
    }
    const parts = new Set();
    for (const item of selected) {
      if (item.seats) applySpotRemoval(layout, item.seats);
      else parts.add(item.ref.id);
    }
    if (parts.size) layout.objects = activeFloorParts(layout).filter(object => !parts.has(object.id));
    return { selected: [] };
  }
  if (selected.length !== 1 || selected[0].seats) return { error: "편집할 요소를 하나 선택하세요." };
  const [{ ref }] = selected;
  layout.objects = activeFloorParts(layout).map(object => object.id === ref.id ? { ...object, ...properties } : object);
  return { selected: edit.selected };
}

async function saveLayoutChange(action, properties) {
  const edit = state.layoutEdit;
  if (!edit || state.busy || !action) return;
  if ((action === "move" || action === "add") && !edit.point) return;
  const pending = { ...edit };
  setBusy(true);
  if (edit.properties) renderLayoutDrawing();
  let message;
  let failed = false;
  try {
    const result = await updateSeatData(layout => updateLayoutObjects(layout, pending, action, properties));
    if (result.error) {
      failed = true;
      message = result.error;
      refreshSeatData();
      const selected = selectedLayoutItems().map(item => item.ref);
      Object.assign(edit, { selected, action: null, point: null, properties: false });
    } else {
      Object.assign(edit, { selected: result.selected, action: null, point: null, properties: false });
      message = {
        add: "요소를 추가했습니다.", move: "위치를 저장했습니다.", remove: "요소를 삭제했습니다.",
        resize: "변경 내용을 저장했습니다.", group: "책상과 좌석을 묶었습니다.", ungroup: "책상 묶음을 해제했습니다.",
        "rotate-group": "묶음의 방향을 저장했습니다."
      }[action];
    }
  } catch {
    failed = true;
    message = "변경 사항을 저장할 수 없습니다. 공유 저장 연결을 확인하세요.";
  } finally {
    setBusy(false);
    presentLayoutChange(message, failed);
    renderRegistered();
    if (!failed) ui.canvas.focus({ preventScroll: true });
  }
}

function bindLayoutEditor() {
  layoutUI.kind.replaceChildren(...Object.entries(floorKinds).map(([kind, { label }]) => new Option(label, kind)));
  layoutUI.toggle.addEventListener("click", () => {
    if (state.busy || state.mode !== "register" || state.draft || state.spotEdit || state.batch || state.photoEdit) return;
    const opening = !state.layoutEdit;
    if (opening && !seatSync.canEdit) return;
    if (opening) resetLayoutEditor();
    else state.layoutEdit = null;
    presentLayoutChange();
    mapView.fit();
    if (opening) ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.add.addEventListener("click", () => startLayoutAction("add"));
  layoutUI.region.addEventListener("click", () => {
    state.layoutEdit.region = !state.layoutEdit.region;
    presentLayoutChange();
    ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.individual.addEventListener("click", () => {
    state.layoutEdit.individual = !state.layoutEdit.individual;
    chooseLayoutRefs([]);
    ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.group.addEventListener("click", () => {
    if (!layoutUI.group.hidden) saveLayoutChange("group", { id: crypto.randomUUID() });
  });
  layoutUI.ungroup.addEventListener("click", () => saveLayoutChange("ungroup"));
  layoutUI.clear.addEventListener("click", () => {
    chooseLayoutRefs([]);
    ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.move.addEventListener("click", () => startLayoutAction("move"));
  layoutUI.remove.addEventListener("click", () => startLayoutAction("remove"));
  layoutUI.apply.addEventListener("click", () => saveLayoutChange(state.layoutEdit?.action));
  layoutUI.cancel.addEventListener("click", cancelLayoutAction);
  layoutUI["cancel-size"].addEventListener("click", cancelLayoutAction);
  layoutUI["edit-size"].addEventListener("click", openLayoutProperties);
  bindLayoutRotation();
  layoutUI.properties.addEventListener("input", () => renderLayoutDrawing());
  for (const key of ["group", "save-size"]) {
    const button = layoutUI[key];
    button.addEventListener("pointerup", event => {
      if (event.pointerType !== "touch" || !event.isPrimary || button.disabled) return;
      if (!button.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
      // A tap right after a map drag can end without a synthesized click.
      button.click();
    });
  }
  layoutUI.properties.addEventListener("submit", event => {
    event.preventDefault();
    const draft = state.layoutEdit?.properties;
    if (!draft) return;
    if (draft.groupId) {
      if (!draft.rotation) return cancelLayoutAction();
      saveLayoutChange("rotate-group", { groupId: draft.groupId, rotation: draft.rotation });
      return;
    }
    const properties = layoutPropertyChanges(draft);
    if (!Object.keys(properties).length) {
      cancelLayoutAction();
      return;
    }
    saveLayoutChange("resize", properties);
  });
}
