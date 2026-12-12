const layoutUI = Object.fromEntries([
  "toggle", "toolbar", "add-tools", "kind", "region", "selection", "selection-label", "move", "clear",
  "edit-size", "remove", "step", "step-label", "apply", "cancel", "properties", "width", "height",
  "rotate-left", "rotate-right", "rotate-handle", "shape", "shape-field", "label", "label-field",
  "save-size", "cancel-size", "message", "individual", "group", "detach", "ungroup", "dimensions",
  "place-rotation", "property-rotation", "turn-left", "turn-right", "place-flip", "flip", "feedback",
  "edge-tools", "snap-edge", "snap-next", "rear-tools", "rear-next", "rear-repeat", "rear-shape",
  "quick-add", "quick-desk", "quick-group"
].map(key => [key, document.getElementById(`layout-${key}`)]));

const worktopModes = {
  "worktop-end": { label: "뒤 상판 · 직선형", joints: [0, 1], matched: "뒷변 한쪽에 맞췄습니다." },
  "rounded-worktop-return": { label: "뒤 상판 · 코너형", joints: [0, 1], matched: "양쪽 뒷변에 맞췄습니다." },
  "desk-end-single": { label: "끝 상판 · 한 칸", joints: [2, 3], matched: "책상 한 개의 끝에 맞췄습니다." },
  "desk-end-double": { label: "끝 상판 · 두 칸 연결", joints: [2, 3], matched: "나란한 책상 두 개의 끝에 맞췄습니다." }
};

function cabinetShapeLabel(part) {
  if (part.shape === "worktop-end") {
    if (part.endSpan === 1) return worktopModes["desk-end-single"].label;
    if (part.endSpan === 2) return worktopModes["desk-end-double"].label;
    return "직선 상판";
  }
  return worktopModes[part.shape]?.label;
}

function addingRearWorktop(edit) {
  return edit?.action === "add" && Boolean(edit.rearShape);
}

function activeFloorParts(layout = state) {
  return layout.objects ?? floors.get(state.floor).plan.objects;
}

function resetLayoutEditor() {
  state.layoutEdit = { selected: [], region: false, individual: true, action: null, point: null, properties: false };
  rememberLayoutSelection(state.layoutEdit, []);
  showMessage(layoutUI.message, "");
}

function layoutSelectionGroups(edit) {
  const items = edit.selected.map(ref => ({ ref }));
  if (!edit.individual) return groupsForSelection(state.groups, items);
  // An exact region selection also exposes the group's rotate and move tools.
  const group = selectedDeskGroup(items);
  return group ? [group] : [];
}

function rememberLayoutSelection(edit, refs) {
  edit.selected = refs;
  edit.selectionRevision = seatSync.records.get(state.floor)?.revision ?? 0;
  edit.selectionGroups = layoutSelectionGroups(edit);
}

function endLayoutPreview(edit) {
  Object.assign(edit, { action: null, properties: false, point: null, hoverPoint: null, edgeFit: null,
    dragging: false, grabOrigin: null, grabbedId: null, rearTarget: null, priorWorktopSelection: null, baseRevision: undefined });
}

function reconcileLayoutSelection(edit) {
  if (!edit || edit.saving) return "";
  const revision = seatSync.records.get(state.floor)?.revision ?? 0;
  const stalePreview = (edit.action || edit.properties) && edit.baseRevision !== revision;
  if (!stalePreview && edit.selectionRevision === revision) return "";
  const groups = layoutSelectionGroups(edit);
  const reviewed = edit.selectionGroups ?? [];
  const changedGroup = groups.length !== reviewed.length || groups.some(group =>
    !reviewed.some(old => old.id === group.id && sameGroupMembers(old, group)));
  const removed = edit.selected.length !== selectedLayoutItems(state, edit.selected).length;
  edit.selectionRevision = revision;
  if (changedGroup || removed) {
    endLayoutPreview(edit);
    rememberLayoutSelection(edit, []);
    return changedGroup ? "묶음 구성이 변경되었습니다. 도면에서 묶음을 다시 선택하세요." :
      "선택한 요소가 삭제되었습니다. 도면에서 다시 선택하세요.";
  }
  if (!stalePreview) return "";
  endLayoutPreview(edit);
  return "다른 편집에서 이 층의 도면을 변경해 미리보기를 닫았습니다. 최신 도면에서 다시 편집하세요.";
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
  const kind = (object.kind === "cabinet" && cabinetShapeLabel(object)) || floorKinds[object.kind].label;
  return label ? `${kind} · ${label}` : kind;
}

function mobileLayoutHint(edit, items, placement) {
  if (!edit) return null;
  const { action, properties, selected = [] } = edit;
  if (action === "add") {
    if (edit.rearShape) {
      const mode = worktopModes[edit.rearShape];
      if (!mode) return null;
      const end = mode.joints[0] === 2;
      const detail = placement?.object ? "선택한 가장자리에 추가" : end ? "붙일 책상 끝 선택" : "붙일 책상 뒷변 선택";
      return { subject: mode.label, detail, kind: "item" };
    }
    const kind = edit.adding;
    if (!floorKinds[kind]) return null;
    const subject = `새 ${floorKinds[kind].label}`;
    if (kind === "desk") {
      const detail = edit.edgeFit ? "의자와 함께 모서리 맞춤" : "의자 1개 함께 추가";
      return { subject, detail, kind };
    }
    return { subject, detail: placement?.items?.length ? "선택한 위치에 추가" : "놓을 위치 선택", kind: kind === "seat" ? "seat" : "item" };
  }
  if (!selected.length || !items.length || (action && action !== "move" && action !== "remove")) return null;
  let operation = "선택";
  if (action === "remove") operation = "삭제";
  else if (edit.edgeFit && (action || properties)) operation = "모서리 맞춤";
  else if (action === "move") operation = "이동";
  else if (properties) {
    if (properties.flipped) operation = "좌우 반전";
    else if (properties.groupId || properties.quick || properties.rotation !== properties.original.rotation) operation = "회전";
    else operation = "속성 편집";
  }
  if (selected.length > 1) {
    const group = selectedDeskGroup(selected.map(ref => ({ ref })));
    const showSelectionCount = !group && !action && !properties;
    let furniture = 0, chairs = 0, facilities = 0;
    for (const { kind } of showSelectionCount ? selected : items.map(item => item.object)) {
      if (kind === "seat" || kind === "chair") chairs++;
      else if (groupFurniture.has(kind) || kind === "sofa") furniture++;
      else facilities++;
    }
    const counts = [furniture && `가구 ${furniture}개`, chairs && `의자 ${chairs}개`, facilities && `시설 ${facilities}개`].filter(Boolean);
    if (showSelectionCount) return { subject: `${selected.length}개 선택`, detail: counts.join(" · "), kind: "group" };
    return { subject: group ? "책상 묶음" : "여러 요소", detail: `${counts.join(" · ")} ${operation}`, kind: "group" };
  }
  const [ref] = selected;
  const item = items.find(item => item.ref?.id === ref.id && item.ref.kind === ref.kind);
  if (!item) return null;
  const { object } = item;
  const desk = items.find(item => item.object.kind === "desk");
  const chair = items.find(item => item.object.kind === "seat");
  const codes = chair?.seats?.seats ?? (object.kind === "desk" && object.spotId ?
    state.seats.filter(seat => seat.spotId === object.spotId) : []);
  const subject = codes[0]?.code || object.label || (object.kind === "cabinet" && cabinetShapeLabel(object)) || floorKinds[object.kind].label;
  let detail = desk && chair ? `책상과 의자 함께 ${operation}` :
    `${object.kind === "seat" ? "의자만" : object.kind === "desk" ? "책상만" : "단독"} ${operation}`;
  if (action === "remove" && object.kind === "seat") {
    detail = edit.review?.seats.length ? "의자·번호 삭제" : "의자 삭제";
    if (edit.review?.deskIds.length) detail += " · 책상 연결 해제";
  }
  return { subject: codes.length > 1 ? `${subject} 외 ${codes.length - 1}석` : subject,
    detail, kind: ref.kind === "seat" || ref.kind === "desk" ? ref.kind : "item" };
}

function withWorkstationSeats(layout, selection) {
  const ids = new Set(selection.filter(i => i.object.kind === "desk" && i.object.spotId).map(i => i.object.spotId));
  for (const item of selection) ids.delete(item.seats?.spot?.id);
  if (!ids.size) return selection;
  return selection.concat(layoutItems(layout).filter(item => ids.has(item.seats?.spot?.id)));
}

function movingLayoutItems(layout, selection) {
  const spotId = selection.length === 1 && selection[0].seats?.spot?.id;
  if (spotId) {
    const owners = activeFloorParts(layout).filter(part => part.kind === "desk" && part.spotId === spotId);
    if (owners.length === 1) {
      const desk = owners[0];
      return [...selection, { ref: { id: desk.id, kind: desk.kind }, object: desk }];
    }
  }
  return withWorkstationSeats(layout, selection);
}

function layoutPlacementPoint(edit) {
  return edit.point ?? (edit.edgeFit?.point && mapView.plan.fromBoard(edit.edgeFit.point));
}

function fitChosenEdge(items, edit, scene, validate, flipped, allowReframe = true) {
  const { targetId, point, choice } = edit.edgeFit;
  if (!targetId) return { items, awaitingEdge: !Object.hasOwn(edit.edgeFit, "targetId"), error: "붙일 기존 책상의 모서리를 눌러 주세요." };
  return snapWorkstationToEdge(items, targetId, point, scene, validate, choice, flipped, allowReframe);
}

function layoutPlacementItems(edit, point, selection, layout) {
  const board = mapView.plan.toBoard(point);
  let items;
  if (edit.action === "add") {
    if (edit.adding === "desk") {
      const desk = newWorkstation(board, activeFloorParts(layout), edit);
      const chair = deskGeometry(desk).chair;
      items = [{ object: desk, newDesk: true }, {
        object: floorPart("seat", chair.x, chair.y, ...floorKinds.seat.size), newSpotId: edit.newSpotId
      }];
    } else {
      items = [{ object: floorPart(edit.adding, board.x, board.y, ...floorKinds[edit.adding].size),
        newSpotId: edit.adding === "seat" ? edit.newSpotId : undefined }];
    }
  } else {
    const origin = edit.grabOrigin ?? deskGroupCenter(selection);
    const dx = board.x - origin.x, dy = board.y - origin.y;
    const fromChair = selection.length === 1 && selection[0].seats?.spot;
    items = movingLayoutItems(layout, selection).map(item => {
      const chair = fromChair && item.object.shape === "joined-workstation" && deskGeometry(item.object).chair;
      const x = item.object.x + (chair ? board.x - chair.x : dx);
      const y = item.object.y + (chair ? board.y - chair.y : dy);
      return { ...item, object: { ...item.object, x, y } };
    });
  }
  return items;
}

function layoutPlacement(edit, point, selection, layout) {
  if (addingRearWorktop(edit)) {
    const scene = rearLayoutScene(layout);
    const target = scene.parts.find(p => p.id === edit.rearTarget?.id);
    const placement = target && rearLayoutCandidate(target, edit.rearTarget.wing, edit.rearShape, scene);
    return placement?.object ? { ...placement, items: [{ object: placement.object }] } :
      { items: [], error: placement?.error || "상판을 붙일 책상 가장자리를 선택하세요." };
  }
  const movingChair = edit.action === "move" && selection.length === 1 && selection[0].seats && !edit.edgeFit;
  if (movingChair) {
    const board = mapView.plan.toBoard(point), original = selection[0].object;
    if (Math.hypot(board.x - original.x, board.y - original.y) <= (edit.moveTolerance ?? .001)) {
      return { items: movingLayoutItems(layout, selection), unchanged: true, error: "" };
    }
  }
  const items = layoutPlacementItems(edit, point, selection, layout);
  const scene = deskPlacementScene(layout, items);
  const validate = candidate => layoutPlacementError(candidate, layout, scene);
  if (edit.edgeFit) return fitChosenEdge(items, edit, scene, validate, edit.flipped);
  // Moving by the chair puts that chair at the tapped point, with its desk in tow.
  if (movingChair) return { items, error: validate(items) };
  const placement = snapWorkstation(items, edit, scene, validate);
  return { ...placement, error: placement.seam ? "" : validate(placement.items) };
}

function rearLayoutScene(layout) {
  const points = allSeatSpots(layout).concat(layout.seats.filter(seat => !seat.areaId));
  return { parts: activeFloorParts(layout), spots: points.map(mapView.plan.toBoard) };
}

let worktopPointerScene;

function liveWorktopScene() {
  const key = [mapView.plan, activeFloorParts(), state.customSpots, state.removedSpotIds, state.seats];
  if (!worktopPointerScene || !key.every((v, i) => v === worktopPointerScene.key[i])) {
    worktopPointerScene = { ...rearLayoutScene(state), key, candidates: new Map(), templates: new Map() };
  }
  return worktopPointerScene;
}

function rearLayoutCandidate(target, wing, shape, scene) {
  const key = target.id + "/" + shape + "/" + wing;
  const cached = scene.candidates?.get(key);
  if (cached) return cached;
  let placement = rearWorktopPlacement(target, wing, shape, scene);
  if (placement.object && deskGeometry(placement.object).outline.some(p => !mapView.plan.floorZone(mapView.plan.fromBoard(p)))) {
    placement = { error: "상판 전체가 도면 안에 들어오는 위치를 선택하세요." };
  }
  scene.candidates?.set(key, placement);
  return placement;
}

function* checkRearWorktopEdges(edit, scene = rearLayoutScene(state), near) {
  const center = near ?? mapView.plan.toBoard(mapView.center);
  const distance = p => Math.hypot(p.x - center.x, p.y - center.y);
  const desks = scene.parts.filter(p => p.shape === "joined-workstation" &&
    (!near || distance(p) <= 2 * Math.hypot(p.width, p.height))).sort((a, b) => distance(a) - distance(b));
  for (const target of desks) {
    for (const wing of worktopModes[edit.rearShape].joints) {
      const placement = rearLayoutCandidate(target, wing, edit.rearShape, scene);
      if (!placement.seam) { yield null; continue; }
      // Both halves of a shared cap are tappable, but cycling should visit the cap once.
      const locationKey = edit.rearShape === "desk-end-double" ? JSON.stringify([...placement.mateIds].sort()) :
        edit.rearShape === "rounded-worktop-return" ? target.id : JSON.stringify([target.id, wing]);
      yield { targetId: target.id, wing, seam: placement.seam, footprint: deskGeometry(placement.object), locationKey };
    }
  }
}

function rearFootprintAt(point, edges) {
  let closest = null, distance = Infinity;
  for (const edge of edges) {
    if (!edge || !insideDesk(point, edge.footprint)) continue;
    const gap = distanceToDeskJoint(point, edge.seam);
    if (gap < distance) { closest = edge; distance = gap; }
  }
  return closest;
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
  if (draft.flipped && layoutUI.shape.value === "joined-workstation") {
    const mirrored = mirrorWorktop(original);
    changes.worktopShear = mirrored.worktopShear ?? 0;
    if (mirrored.monitorPose) changes.monitorPose = mirrored.monitorPose;
  }
  if (!layoutUI["shape-field"].hidden && layoutUI.shape.value !== (original.shape ?? "")) {
    changes.shape = layoutUI.shape.value;
  }
  const label = layoutUI.label.value.trim();
  if (!layoutUI["label-field"].hidden && label !== (original.label ?? "").trim()) changes.label = label;
  return changes;
}

function workstationPropertyItems(layout, selection, changes) {
  const original = selection[0], desk = { ...original.object, ...changes };
  if (desk.shape !== "joined-workstation") return [{ ...original, object: desk }];
  const attached = withWorkstationSeats(layout, selection);
  const chair = deskGeometry(desk).chair;
  return attached.map(item => item === original ? { ...item, object: desk } :
    { ...item, object: { ...item.object, x: chair.x, y: chair.y } });
}

function propertyPlacement(layout, selection, changes, edit) {
  const items = workstationPropertyItems(layout, selection, changes);
  const part = items[0].object;
  if (part.shape !== "joined-workstation") {
    const geometryChanged = ["width", "height", "rotation", "shape"].some(key => Object.hasOwn(changes, key));
    const surface = isFurnitureSurface(part);
    return { items, error: surface && geometryChanged ? layoutPlacementError(items, layout) : "" };
  }
  const scene = deskPlacementScene(layout, items);
  const validate = candidate => layoutPlacementError(candidate, layout, scene);
  if (edit.edgeFit) {
    const preserveHandedness = edit.properties?.flipped !== undefined;
    const resized = changes.width !== undefined || changes.height !== undefined;
    return fitChosenEdge(items, edit, scene, validate, preserveHandedness ? false : undefined, !resized);
  }
  const rotationStep = edit.properties?.rotationStep;
  const placed = rotationStep === "exact" || (changes.rotation === undefined && changes.worktopShear === undefined) ? { items } : snapWorkstation(items, {
    snapDistance: edit.snapDistance, turnTolerance: rotationStep === "snap" ? 15.001 : 10,
    fullJointsOnly: rotationStep === "snap", allowMirror: rotationStep !== "snap" && edit.properties?.flipped === undefined
  }, scene, validate);
  return { ...placed, error: placed.seam ? "" : validate(placed.items) };
}

// The same candidate validation is used for the guides, preview and final placement.
// Yield after every joint so a dense floor cannot hold up a tap, pan or pinch.
function* checkWorkstationEdges(edit, changes) {
  const selection = selectedLayoutItems();
  const items = changes ? workstationPropertyItems(state, selection, changes) :
    layoutPlacementItems(edit, edit.point ?? mapView.center, selection, state);
  const anchor = items.find(item => item.object.shape === "joined-workstation");
  if (!anchor) return;
  const scene = deskPlacementScene(state, items);
  const validate = candidate => layoutPlacementError(candidate, state, scene);
  const flipped = changes ? (edit.properties.flipped === undefined ? undefined : false) : edit.flipped;
  const allowReframe = !changes || changes.width === undefined && changes.height === undefined;
  const center = mapView.plan.toBoard(mapView.center);
  const distance = desk => Math.hypot(desk.x - center.x, desk.y - center.y);
  const targets = scene.parts.filter(part => part.shape === "joined-workstation").sort((a, b) => distance(a) - distance(b));
  for (const target of targets) {
    for (const [index, seam] of deskGeometry(target).joints.entries()) {
      const { choices } = workstationJointOptions(items, anchor, target, index, validate, flipped, allowReframe, true);
      yield choices.length ? { targetId: target.id, seam } : null;
    }
  }
}

let workstationEdgeGuides = null;

function invalidEdgeDimensions(edit) {
  return edit?.edgeFit && edit.properties && (!layoutUI.width.validity.valid || !layoutUI.height.validity.valid);
}

function availableWorkstationEdges(edit) {
  const rear = addingRearWorktop(edit);
  if ((!edit?.edgeFit && !rear) || invalidEdgeDimensions(edit)) {
    workstationEdgeGuides = null;
    return edit?.edgeFit ? [] : null;
  }
  const changes = edit.properties ? layoutPropertyChanges(edit.properties) : null;
  const key = [edit, edit.selected, edit.action, edit.rearShape, edit.newSpotId, rear ? null : edit.point, edit.flipped, edit.heading,
    edit.properties?.flipped, JSON.stringify(changes), mapView.plan, activeFloorParts(), state.customSpots,
    state.removedSpotIds, state.seats];
  if (workstationEdgeGuides && key.every((item, i) => workstationEdgeGuides.key[i] === item)) return workstationEdgeGuides.edges;
  const job = { key, edges: [], pending: true, rearShape: edit.rearShape, scene: rear ? liveWorktopScene() : null };
  workstationEdgeGuides = job;
  const checks = rear ? checkRearWorktopEdges(edit, job.scene) : checkWorkstationEdges(edit, changes);
  let painted = 0, lastPaint = -Infinity;
  function checkFrame() {
    if (workstationEdgeGuides !== job || state.layoutEdit !== edit) return;
    const until = performance.now() + 5;
    do {
      const { value, done } = checks.next();
      if (done) {
        job.pending = false;
        renderLayoutDrawing();
        return;
      }
      if (value) job.edges.push(value);
    } while (performance.now() < until);
    // Repainting all furniture for each discovered edge is expensive on touch devices.
    if (painted < job.edges.length && performance.now() - lastPaint >= 100) {
      if (!painted) renderLayoutDrawing();
      else mapView.requestDraw();
      painted = job.edges.length;
      lastPaint = performance.now();
    }
    requestAnimationFrame(checkFrame);
  }
  requestAnimationFrame(checkFrame);
  return job.edges;
}

function visibleLayoutPlacement() {
  const edit = state.layoutEdit;
  if (!edit) return null;
  if (edit.properties?.groupId) return visibleDeskGroupRotation();
  const point = layoutPlacementPoint(edit) ?? edit.hoverPoint;
  if ((edit.action === "add" || edit.action === "move") && point) {
    const selection = selectedLayoutItems();
    if (edit.action === "move" && !selection.length) return null;
    const placement = layoutPlacement(edit, point, selection, state);
    const anchor = edit.action === "add" && edit.adding === "desk" && edit.point ? placement.items[0].object : null;
    return { ...previewLayoutItems(placement.items, anchor), ...placement };
  }
  if (edit.properties) {
    const selection = selectedLayoutItems();
    if (selection.length !== 1) return null;
    if (invalidEdgeDimensions(edit)) {
      const items = withWorkstationSeats(state, selection);
      return { ...previewLayoutItems(items), error: "가로와 세로를 입력 범위에 맞는 값으로 고쳐 주세요." };
    }
    const placed = propertyPlacement(state, selection, layoutPropertyChanges(edit.properties), edit);
    return { ...previewLayoutItems(placed.items, placed.items[0].object), ...placed };
  }
  return null;
}

function mobileLayoutTargetItems(edit, selection, placement, layout) {
  if (placement) return placement.items;
  if (edit.action === "add") return [];
  if (edit.action === "remove") return withWorkstationSeats(layout, selection);
  return movingLayoutItems(layout, selection);
}

function layoutPainting(placement) {
  const edit = state.layoutEdit;
  const parts = activeFloorParts();
  const selected = !placement && edit ? selectedLayoutItems() : [];
  const mobileScope = edit && mobileLayoutScreen.matches ? mobileLayoutTargetItems(edit, selected, placement, state) : null;
  if (placement) {
    const objects = placement.items.filter(item => item.object.kind !== "seat");
    const changes = new Map(objects.filter(item => item.ref).map(item => [item.ref.id, item.object]));
    const linked = new Set(objects.map(item => item.object.spotId).filter(Boolean));
    return {
      parts: parts.map(part => changes.get(part.id) ?? part).concat(objects.filter(item => !item.ref).map(item => item.object)),
      selection: (mobileScope ?? placement.items.filter(item => !linked.has(item.newSpotId ?? item.seats?.spot?.id))).map(item => item.object),
      mobileScope,
      rotationPart: !state.busy && seatSync.canEdit && !edit.edgeFit ? placement.anchor : null,
      seam: placement.seam
    };
  }
  if (mobileScope) return { parts, selection: mobileScope.map(item => item.object), mobileScope };
  const selection = selected.map(item => item.object);
  const review = edit?.action === "remove" ? edit.review : state.spotEdit?.removal ?? (state.confirming ? state.draft?.removal : null);
  if (review?.deskIds.length) selection.push(...parts.filter(part => review.deskIds.includes(part.id)));
  return { parts, selection, mobileScope };
}

function renderLayoutDrawing(placement = visibleLayoutPlacement()) {
  const { parts, selection, mobileScope, rotationPart, seam } = layoutPainting(placement);
  const edit = state.layoutEdit;
  const availableEdges = availableWorkstationEdges(edit);
  const joinedEdges = placement?.seams ?? (seam ? [seam] : []);
  mapView.setFloorParts(parts, selection, [], rotationPart, joinedEdges, availableEdges, mobileScope, Boolean(edit));
  renderMobileLayoutScope(mobileScope ?? [], mobileScope ? placement : null);
  if (!edit || edit.dragging) return;
  const placing = edit.action === "move" || edit.action === "add";
  const rear = addingRearWorktop(edit);
  const edgeFit = edit.edgeFit;
  layoutUI["rear-next"].disabled = state.busy || !availableEdges?.length;
  layoutUI["step-label"].hidden = Boolean(edgeFit || rear);
  layoutUI["snap-edge"].setAttribute("aria-pressed", String(Boolean(edgeFit)));
  layoutUI["snap-next"].hidden = !edgeFit || !(placement?.choices > 1);
  layoutUI["place-rotation"].hidden = Boolean(edgeFit) || edit.action !== "add" || edit.adding !== "desk";
  layoutUI["property-rotation"].hidden = Boolean(edgeFit);
  if (edit.properties && !edit.properties.groupId) {
    layoutUI.flip.hidden = edit.properties.original.shape !== "joined-workstation" || layoutUI.shape.value !== "joined-workstation";
  }
  layoutUI["place-flip"].setAttribute("aria-pressed", String(placement?.mirrored ?? Boolean(edit.flipped)));
  layoutUI.flip.setAttribute("aria-pressed", String(Boolean(edit.properties?.flipped || placement?.mirrored)));
  const waitingForEdge = edgeFit && !placement?.seam;
  if (placing) layoutUI.apply.disabled = state.busy || !layoutPlacementPoint(edit) || !placement || Boolean(placement.error || waitingForEdge);
  if (edit.properties) layoutUI["save-size"].disabled = state.busy || Boolean(placement?.error || waitingForEdge);
  const desk = placing && (edit.adding === "desk" && edit.action === "add" || placement?.items.some(i => i.object.shape === "joined-workstation"));
  const dragHint = !edit.action && !edit.properties && edit.selected.some(ref => ref.kind === "desk");
  const snappedMessage = placement?.mirrored || edit.properties?.flipped ? "좌우 반전 · 모서리 맞춤" : "모서리 맞춤";
  const edgeHint = availableEdges?.length ? "붙일 책상의 파란색 모서리를 눌러 주세요." :
    workstationEdgeGuides?.pending ? "연결 가능한 모서리를 확인하고 있습니다." : "현재 배치에서 연결 가능한 모서리가 없습니다.";
  const edgeMessage = edgeFit && !invalidEdgeDimensions(edit) && (!edgeFit.targetId ? edgeHint :
    placement?.choices > 1 ? `모서리 맞춤 · 방향 ${edgeFit.choice % placement.choices + 1}/${placement.choices}` : "");
  const addHint = desk && edit.action === "add" && edit.point;
  const rotationHint = edit.properties?.rotationStep && !seam ?
    `${Number(edit.properties.rotation.toFixed(1))}° 회전 미리보기 · 적용을 누르면 저장됩니다.` : "";
  const rearMessage = rear && (placement?.error || (seam ? worktopModes[edit.rearShape].matched :
    availableEdges?.length ? (matchMedia("(hover: hover) and (pointer: fine)").matches ?
      "파란 가장자리나 그 옆 빈칸을 클릭하면 상판이 바로 추가됩니다." : "빈 가장자리를 선택한 뒤 ‘상판 추가’를 누르세요.") :
    workstationEdgeGuides?.pending ? "상판이 맞는 곳을 찾고 있습니다." :
    edit.rearShape === "desk-end-double" ? "나란히 이어진 빈 끝면 두 칸이 없습니다." : "이 상판이 맞는 빈 가장자리가 없습니다."));
  const movingBySeat = edit.action === "move" && edit.selected.length === 1 && edit.selected[0].kind === "seat";
  const message = rearMessage || edgeMessage || placement?.error || rotationHint || (seam ? snappedMessage : addHint ? "↻를 끌어 돌리거나 모서리 맞춤으로 붙일 곳을 고르세요." :
    desk && movingBySeat ? "선택한 좌석 위치에 맞춰 연결된 책상을 함께 옮깁니다." :
    desk ? "기존 책상 가장자리 가까이 놓으면 자동으로 붙습니다." :
    dragHint ? "책상을 잡아 끌면 의자도 함께 이동합니다." : "");
  layoutUI.feedback.textContent = message;
  layoutUI.feedback.hidden = !message;
  layoutUI.feedback.classList.toggle("is-error", Boolean(placement?.error && !edgeMessage));
}

function renderLayoutEditor() {
  const edit = state.layoutEdit;
  const selection = selectedLayoutItems();
  const action = edit?.action;
  const properties = Boolean(selection.length && edit.properties);
  const quickEdit = Boolean(properties && edit.properties.quick);
  const region = state.photoEdit ? photoRegionSelecting() : Boolean(edit?.region && !action && !properties && !state.busy);
  mapView.setRegionSelecting(region);
  document.body.classList.toggle("is-layout-editing", Boolean(edit));
  document.body.classList.toggle("has-layout-selection", Boolean(edit && selection.length));
  document.body.classList.toggle("is-quick-edit", quickEdit);
  document.body.classList.toggle("is-placing-part", action === "move" || action === "add");
  layoutUI.toolbar.hidden = !edit;
  const more = byId("app-layout-more");
  more.hidden = !edit || Boolean(action || properties);
  const other = layoutUI.kind.closest(".editor-other-objects");
  if (other) {
    other.hidden = more.hidden;
    if (other.hidden) other.open = false;
  }
  if (!edit) {
    delete more.dataset.selection;
    document.body.classList.remove("is-picking-edge");
    return;
  }

  const group = selectedDeskGroup(selection);
  const eligible = groupableLayoutSelection(selection);
  const touchesGroup = state.groups.some(item => selection.some(({ ref }) => deskGroupContains(item, ref)));
  const selectionKey = JSON.stringify(selection.map(item => layoutRefKey(item.ref)));
  if (more.dataset.selection !== selectionKey) {
    more.dataset.selection = selectionKey;
    ui.editorMore.open = false;
  }
  layoutUI["quick-add"].hidden = Boolean(action || properties || region);
  for (const button of layoutUI["quick-add"].querySelectorAll("button")) button.disabled = state.busy;
  byId("app-selection-options").hidden = !selection.length || Boolean(action || properties);
  layoutUI["add-tools"].hidden = Boolean(action || properties);
  layoutUI.region.setAttribute("aria-pressed", String(region));
  layoutUI.individual.setAttribute("aria-pressed", String(!edit.individual));
  layoutUI.selection.hidden = (!region && !selection.length) || Boolean(action);
  layoutUI["selection-label"].textContent = group ? `책상 묶음 · 좌석 ${group.spots.length}` : selectionName(selection);
  layoutUI["edit-size"].hidden = !group && (selection.length !== 1 || Boolean(selection[0]?.seats));
  layoutUI["edit-size"].textContent = group ? "묶음 회전" : "크기·회전";
  layoutUI.group.hidden = Boolean(action) || properties || eligible.length < 2 || Boolean(selectedDeskGroup(eligible)) ||
    !eligible.some(({ object }) => canGroupFurniture(object));
  layoutUI["quick-group"].hidden = layoutUI.group.hidden;
  layoutUI["quick-group"].disabled = state.busy || !seatSync.canEdit;
  if (layoutUI.detach) layoutUI.detach.hidden = properties || !touchesGroup || selection.length !== 1 || selection[0].object.kind !== "desk";
  layoutUI.ungroup.hidden = properties || !touchesGroup;
  layoutUI.dimensions.hidden = Boolean(edit.properties?.groupId);
  if (group) layoutUI.flip.hidden = !canMirrorDeskGroup(selection);
  layoutUI.clear.hidden = properties || !selection.length;
  layoutUI["edit-size"].setAttribute("aria-expanded", String(properties));
  layoutUI.properties.hidden = !properties;
  layoutUI.step.hidden = !action;
  const singleDesk = selection.length === 1 && selection[0].object.shape === "joined-workstation";
  const rear = addingRearWorktop(edit);
  layoutUI["rear-tools"].hidden = !rear;
  layoutUI["rear-repeat"].disabled = state.busy;
  layoutUI["rear-shape"].disabled = state.busy;
  if (rear) layoutUI["rear-shape"].value = edit.rearShape;
  inspector.rotate.hidden = Boolean(action || properties && !quickEdit) || !(group || selection.length === 1 && selection[0].object.kind === "desk");
  inspector.rotate.disabled = state.busy || !seatSync.canEdit;
  inspector.edge.hidden = Boolean(action || properties && !quickEdit) || !singleDesk;
  inspector.edge.setAttribute("aria-pressed", String(Boolean(edit.edgeFit)));
  inspector.edge.disabled = state.busy || !seatSync.canEdit;
  layoutUI["edge-tools"].hidden = !(action === "add" && edit.adding === "desk" ||
    singleDesk && (action === "move" || properties && !group && layoutUI.shape.value === "joined-workstation"));
  if (layoutUI["edge-tools"].hidden) edit.edgeFit = null;
  document.body.classList.toggle("is-picking-edge", Boolean(edit.edgeFit || rear));
  const deleting = action === "remove";
  const moving = action === "move";
  const movingSpotId = moving && selection.length === 1 && selection[0].seats?.spot?.id;
  const movingDeskWithChair = movingSpotId && activeFloorParts().some(part => part.kind === "desk" && part.spotId === movingSpotId);
  layoutUI["step-label"].textContent = deleting ? (selection.length > 1 ? `요소 ${selection.length}개 삭제` : `${selectionName(selection)} 삭제`) :
    movingDeskWithChair ? "연결된 책상과 함께 옮길 좌석 위치" : moving ? (selection.length > 1 ? "선택 영역의 새 위치" : "이동 위치 선택") :
    rear ? worktopModes[edit.rearShape].label : action ? `${floorKinds[edit.adding].label} 놓을 위치 선택` : "";
  layoutUI.apply.textContent = deleting ? "삭제 확인" : moving ? "이 위치로 이동" : rear ? "상판 추가" : "이 위치에 추가";
  layoutUI.apply.classList.toggle("button-primary", !deleting);
  layoutUI.apply.classList.toggle("button-danger", deleting);
  layoutUI.apply.disabled = state.busy || (deleting ? !selection.length : !layoutPlacementPoint(edit));

  layoutUI.move.disabled = state.busy || properties || !selection.length;
  layoutUI.remove.hidden = !selection.length || Boolean(action || properties);
  layoutUI.remove.disabled = state.busy || !seatSync.canEdit;
  if (layoutUI.detach) layoutUI.detach.disabled = state.busy;
  for (const key of ["kind", "region", "individual", "group", "ungroup", "edit-size", "clear", "cancel", "rotate-left", "rotate-right",
    "shape", "label", "cancel-size", "turn-left", "turn-right", "flip", "place-flip", "snap-edge", "snap-next"]) {
    layoutUI[key].disabled = state.busy;
  }
  layoutUI["save-size"].disabled = state.busy || !properties;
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
  rememberLayoutSelection(edit, expandDeskGroupSelection(refs));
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

function layoutPlacementError(items, layout, scene = deskPlacementScene(layout, items)) {
  if (!items.length) return "선택한 요소를 다시 확인하세요.";
  const plan = mapView.plan;
  const surfaces = items.filter(({ object }) => isFurnitureSurface(object));
  if (surfaces.some(({ object }) => !isLayoutPart({ ...object, id: "preview" }))) {
    return "가구의 크기와 방향을 확인해 주세요.";
  }
  if (items.some(({ object }) => !plan.floorZone(plan.fromBoard(object)))) return "도면 밖에 놓이는 요소가 있습니다.";
  if (surfaces.some(({ object }) => floorObstacleGeometry(object).outline.some(p => !plan.floorZone(plan.fromBoard(p))))) {
    return "가구 전체가 도면 안에 들어오도록 놓아 주세요.";
  }
  const chairs = items.filter(({ object }) => object.kind === "seat");
  for (const { object, seats } of chairs) {
    const spot = seats?.spot;
    if (spot && scene.parts.some(part => part.kind === "desk" && part.spotId === spot.id)) {
      const previous = plan.toBoard(spot);
      if (Math.hypot(object.x - previous.x, object.y - previous.y) > .001) return "이 좌석에 연결된 책상도 함께 선택해 주세요.";
    }
  }
  if (blockedWorkstation(items, scene)) return "좌석이나 가구가 다른 가구·시설과 겹칩니다. 빈 위치를 선택해 주세요.";
  if (!chairs.length) return "";
  const movedSpots = new Set(chairs.map(item => item.seats?.spot?.id));
  const movedSeats = new Set(chairs.flatMap(item => item.seats?.seats.map(seat => seat.id) ?? []));
  const points = allSeatSpots(layout).filter(spot => !movedSpots.has(spot.id));
  const seats = layout.seats.filter(seat => !movedSeats.has(seat.id));
  return chairs.some(({ object }) => spotAlreadyMarked(plan.fromBoard(object), seats, points)) ?
    "이미 좌석 점이 표시된 위치입니다." : "";
}

function newSpotPlacementError(point, layout) {
  return layoutPlacementError([{ object: mapView.plan.seatPart(point) }], layout);
}

function previewRearSelection(edit, point, target, wing) {
  edit.point = point;
  edit.worktopDeskId = target?.id;
  edit.rearTarget = wing === undefined ? null : { id: target.id, wing };
  presentLayoutChange();
  if (layoutUI.apply.disabled) return;
  const seam = deskGeometry(target).joints[wing];
  const midpoint = mapView.plan.fromBoard(midpointOf(...seam));
  const screen = mapView.toScreen(midpoint);
  if (!edit.rearReviewed && mapView.isFloorOverview && mapView.boardScale < 1.5) {
    mapView.focusSeatDetail(midpoint);
  } else if (screen.x < 0 || screen.x > mapView.width || screen.y < 0 || screen.y > mapView.height) {
    mapView.moveTo(midpoint, mapView.zoom);
  }
  edit.rearReviewed = true;
}

function previewWorktopOnDesk(edit, target, preferredWing) {
  if (!target || target.shape !== "joined-workstation") return false;
  edit.worktopDeskId = target.id;
  const scene = rearLayoutScene(state);
  const joints = worktopModes[edit.rearShape].joints;
  for (const wing of joints.includes(preferredWing) ? [preferredWing] : joints) {
    const placement = rearLayoutCandidate(target, wing, edit.rearShape, scene);
    if (!placement.seam) continue;
    previewRearSelection(edit, mapView.plan.fromBoard(midpointOf(...placement.seam)), target, wing);
    return true;
  }
  return false;
}

function rearTargetAt(edit, point, pointerType, scene) {
  const board = mapView.plan.toBoard(point);
  const padding = Math.min(7, (pointerType === "touch" ? 16 : 8) / mapView.boardScale);
  // While the guide layer is filling in, test nearby desks now. Hover and click
  // must be able to find a complete top even before its full-floor guide exists.
  const job = workstationEdgeGuides;
  const edges = job?.scene === scene && job.rearShape === edit.rearShape && !job.pending ? job.edges :
    [...checkRearWorktopEdges(edit, scene, board)].filter(Boolean);
  let target = nearestWorkstationEdge(scene.parts, board, padding);
  const guide = mapView.guideAt(board, padding, target, edges);
  if (guide) target = scene.parts.find(part => part.id === guide.targetId);
  let wing;
  if (!guide && (!target || !insideDesk(board, deskGeometry(target)))) {
    const footprint = rearFootprintAt(board, edges);
    if (footprint) {
      target = scene.parts.find(part => part.id === footprint.targetId);
      wing = footprint.wing;
    }
  }
  if (target && wing === undefined) {
    const geometry = deskGeometry(target), joints = worktopModes[edit.rearShape].joints;
    const gaps = joints.map(index => distanceToDeskJoint(guide?.point ?? board, geometry.joints[index]));
    if (Math.min(...gaps) <= padding || insideDesk(board, geometry)) {
      const closer = gaps[0] <= gaps[1] ? 0 : 1;
      wing = joints[closer];
      const other = joints[1 - closer];
      if (!guide && gaps[closer] > padding && edit.rearShape !== "rounded-worktop-return" &&
          rearLayoutCandidate(target, wing, edit.rearShape, scene).error &&
          !rearLayoutCandidate(target, other, edit.rearShape, scene).error) wing = other;
    }
  }
  const placement = wing === undefined ? null : rearLayoutCandidate(target, wing, edit.rearShape, scene);
  return { board, target, wing, placement };
}

function floatingWorktop(shape, board, scene) {
  let template = scene.templates.get(shape);
  if (!template) {
    const desk = scene.parts.find(part => part.shape === "joined-workstation") ?? newWorkstation(board, [], {});
    template = (worktopModes[shape].joints[0] === 0 ? rearPanel(desk, 0, shape) : endPanel(desk, 2, false, [])).object;
    if (shape === "desk-end-double") {
      // An unattached two-seat silhouette spans two equal ends. Once joined,
      // rearWorktopPlacement supplies the two actual widths and their divider.
      template = workstationFromMatrix({ ...template, endSpan: 2, endDivider: .5 },
        deskGeometry(template).matrix.scale(2, .37 / .35));
    }
    scene.templates.set(shape, template);
  }
  return { ...template, x: board.x, y: board.y };
}

function hoverLayoutWorktop(point) {
  const edit = state.layoutEdit;
  if (!point || !addingRearWorktop(edit) || state.busy || !seatSync.canEdit) return null;
  const scene = liveWorktopScene();
  const { placement, board } = rearTargetAt(edit, point, "mouse", scene);
  if (placement?.object) return { object: placement.object, valid: true, seams: placement.seams };
  return { object: floatingWorktop(edit.rearShape, board, scene), valid: false, error: placement?.error };
}

function pickLayoutLocation(point, pointerType) {
  const edit = state.layoutEdit;
  if (addingRearWorktop(edit)) {
    if (state.busy || !seatSync.canEdit) return;
    const { target, wing, placement } = rearTargetAt(edit, point, pointerType, liveWorktopScene());
    if (pointerType === "mouse") {
      if (!placement?.object) {
        edit.point = edit.rearTarget = edit.worktopDeskId = null;
        presentLayoutChange(placement?.error || "상판을 붙일 수 있는 가장자리를 클릭하세요.", true);
        return;
      }
      edit.point = point;
      edit.worktopDeskId = target.id;
      edit.rearTarget = { id: target.id, wing };
      void saveLayoutChange("add");
      return;
    }
    previewRearSelection(edit, point, target, wing);
    if (!layoutUI.apply.disabled && pointerType === "keyboard") layoutUI.apply.focus({ preventScroll: true });
    return;
  }
  if (edit.edgeFit) {
    const board = mapView.plan.toBoard(point);
    const selectedIds = new Set(edit.selected.map(ref => ref.id));
    const desks = activeFloorParts().filter(p => p.shape === "joined-workstation" && !selectedIds.has(p.id));
    const padding = Math.min(6, (pointerType === "touch" ? 14 : 8) / mapView.boardScale);
    const target = nearestWorkstationEdge(desks, board, padding);
    const guide = mapView.guideAt(board, padding, target);
    edit.edgeFit = { targetId: guide?.targetId ?? target?.id, point: guide?.point ?? (target ? board : null), choice: 0 };
    presentLayoutChange();
    return;
  }
  if (edit.action === "remove" || edit.properties) return;
  if (edit.action) {
    edit.point = { x: point.x, y: point.y };
    if (edit.action === "move") edit.moveTolerance = Math.min(1, 1 / mapView.boardScale);
    edit.hoverPoint = null;
    edit.snapDistance = layoutSnapDistance(edit.heading !== undefined);
    presentLayoutChange();
    if (!layoutUI.apply.disabled && pointerType === "keyboard") layoutUI.apply.focus({ preventScroll: true });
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

function layoutRemovalImpact(layout, removing) {
  const removedParts = new Set(removing.filter(item => !item.seats).map(item => item.ref.id));
  const removedSpots = new Set(removing.flatMap(item => item.seats?.spot ? [item.seats.spot.id] : []));
  const deskIds = deskIdsForSpots(layout, removedSpots).filter(id => !removedParts.has(id));
  return { seats: removing.flatMap(item => item.seats?.seats ?? []), deskIds };
}

function layoutSnapDistance(rotating = false) {
  const touch = matchMedia("(pointer: coarse)").matches;
  const pixels = rotating ? (touch ? 38 : 32) : 22;
  return Math.max(2, Math.min(rotating ? 18 : 15, pixels / mapView.boardScale));
}

function hoverLayoutDesk(point) {
  const edit = state.layoutEdit;
  if (!edit || state.busy || !seatSync.canEdit) return;
  if (point && !edit.action && !edit.properties && !edit.region) {
    return layoutPartAt(activeFloorParts(), mapView.plan.toBoard(point), 0)?.kind === "desk";
  }
  if (edit.action !== "add" || edit.adding !== "desk" || edit.point || edit.edgeFit) return;
  edit.hoverPoint = point;
  edit.snapDistance = layoutSnapDistance(edit.heading !== undefined);
  renderPins();
}

function beginLayoutDeskDrag(start, pointerType) {
  const edit = state.layoutEdit;
  if (!edit || state.busy || !seatSync.canEdit || edit.action || edit.properties || edit.region) return null;
  const board = mapView.plan.toBoard(start);
  const hit = layoutPartAt(activeFloorParts(), board, 0);
  if (hit?.kind !== "desk") return null;
  const previous = edit.selected;
  const ref = { id: hit.id, kind: hit.kind };
  if (!previous.some(item => layoutRefKey(item) === layoutRefKey(ref))) {
    if (pointerType === "touch") return null;
    rememberLayoutSelection(edit, expandDeskGroupSelection([ref]));
  }
  Object.assign(edit, { action: "move", point: start, dragging: true, heading: undefined, hoverPoint: null, grabbedId: hit.id, grabOrigin: board,
    snapDistance: layoutSnapDistance(), baseRevision: seatSync.records.get(state.floor)?.revision ?? 0 });
  renderPins();
  const active = () => state.layoutEdit === edit && edit.dragging && edit.grabOrigin === board && edit.action === "move" && !state.busy && seatSync.canEdit;
  const reset = message => {
    if (state.layoutEdit !== edit || !edit.dragging || edit.grabOrigin !== board || state.busy) return;
    endLayoutPreview(edit);
    rememberLayoutSelection(edit, previous);
    presentLayoutChange(message, Boolean(message));
  };
  return {
    move(point) {
      if (!active()) return;
      edit.point = point;
      renderPins();
    },
    finish(point) {
      if (!active()) return reset();
      const end = mapView.plan.toBoard(point);
      if (Math.hypot(end.x - board.x, end.y - board.y) < .2) return reset();
      edit.point = point;
      const placement = visibleLayoutPlacement();
      if (!placement || placement.error) return reset(placement?.error);
      edit.dragging = false;
      void saveLayoutChange("move");
    },
    cancel() { reset(); }
  };
}

function startLayoutAction(action, kind) {
  const edit = state.layoutEdit;
  if (state.busy || !edit || edit.properties || edit.action) return;
  const selected = selectedLayoutItems();
  if (action !== "add" && !selected.length) return;
  const rearShape = action === "add" && Object.hasOwn(worktopModes, kind) ? kind : null;
  if (action === "add" && !rearShape && !Object.hasOwn(floorKinds, kind)) return;
  const adding = rearShape ? "cabinet" : kind;
  Object.assign(edit, { action, point: null, hoverPoint: null, heading: undefined, flipped: undefined, edgeFit: null, grabOrigin: null, grabbedId: null,
    snapDistance: layoutSnapDistance(), baseRevision: seatSync.records.get(state.floor)?.revision ?? 0,
    priorWorktopSelection: rearShape ? edit.selected : null,
    adding, rearShape, rearTarget: null, worktopDeskId: null, rearReviewed: false,
    newSpotId: action === "add" && (adding === "desk" || adding === "seat") ? `manual-${crypto.randomUUID()}` : null, properties: false });
  if (action === "add") rememberLayoutSelection(edit, []);
  edit.review = action === "remove" ? layoutRemovalImpact(state, withWorkstationSeats(state, selected)) : null;
  const seats = edit.review?.seats ?? [];
  const seatCodes = seats.slice(0, 3).map(seat => seat.code).join(", ");
  const summary = seats.length > 3 ? `${seatCodes} 외 ${seats.length - 3}개` : seatCodes;
  presentLayoutChange([summary && `함께 삭제될 번호 ${summary}`, deskUnlinkNotice(edit.review?.deskIds)].filter(Boolean).join(" · "));
  if (rearShape && selected.length === 1) previewWorktopOnDesk(edit, selected[0].object);
  (action === "remove" ? layoutUI.apply : ui.canvas).focus({ preventScroll: true });
}

function cancelLayoutAction() {
  if (state.busy) return;
  const edit = state.layoutEdit;
  const prior = edit.priorWorktopSelection;
  const current = edit.baseRevision === (seatSync.records.get(state.floor)?.revision ?? 0);
  endLayoutPreview(edit);
  if (prior && current) rememberLayoutSelection(edit, prior);
  presentLayoutChange();
  ui.canvas.focus({ preventScroll: true });
}

function openLayoutProperties(quick = false) {
  const selection = selectedLayoutItems();
  if (state.busy || state.layoutEdit?.properties) return;
  const group = selectedDeskGroup(selection);
  state.layoutEdit.baseRevision = seatSync.records.get(state.floor)?.revision ?? 0;
  state.layoutEdit.snapDistance = layoutSnapDistance(true);
  if (group) {
    state.layoutEdit.properties = { groupId: group.id, original: deskGroupCenter(selection), rotation: 0, quick };
    layoutUI["shape-field"].hidden = true;
    layoutUI["label-field"].hidden = true;
    presentLayoutChange();
    if (!quick) layoutUI["rotate-left"].focus({ preventScroll: true });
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
    cabinet: [["", "기본형"], ["worktop-end", cabinetShapeLabel({ ...object, shape: "worktop-end" })],
      ["rounded-worktop-return", worktopModes["rounded-worktop-return"].label]],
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
  state.layoutEdit.properties = { original: object, rotation: object.rotation, quick };
  presentLayoutChange();
  if (!quick) layoutUI["rotate-left"].focus({ preventScroll: true });
}

function setLayoutRotation(rotation, rotationStep) {
  const draft = state.layoutEdit?.properties;
  if (!draft || state.busy || !seatSync.canEdit) return;
  const angle = (rotation % 360 + 540) % 360 - 180;
  draft.rotation = rotationStep ? angle : Math.round(angle * 10) / 10;
  draft.rotationStep = rotationStep;
  renderPins();
}

let forwardedToolbarButton = null;

function touchRotationClick(event) {
  return event.pointerType === "touch" || event.pointerType === "pen" ||
    (!event.isTrusted && forwardedToolbarButton !== null && event.currentTarget === forwardedToolbarButton);
}

function rotationBearing(event, frame) {
  const dx = event.clientX - frame.x, dy = event.clientY - frame.y;
  if (Math.hypot(dx, dy) < 12) return null;
  const direction = turnMapVector(dx, dy, -frame.turns);
  return angleDegrees(Math.atan2(direction.y / frame.scaleY, direction.x / frame.scaleX));
}

function bindLayoutRotation() {
  const operation = () => {
    const edit = state.layoutEdit;
    if (!edit || edit.edgeFit || state.busy || !seatSync.canEdit) return null;
    return edit.properties || (edit.action === "add" && edit.adding === "desk" && edit.point ? edit.newSpotId : null);
  };
  mapView.beginRotationDrag = event => {
    const token = operation(), pivot = mapView.rotationPart;
    if (!token || !pivot) return null;
    const edit = state.layoutEdit;
    // Snap feedback can wrap the toolbar and move the canvas during this gesture.
    const center = mapView.toScreen(mapView.plan.fromBoard(pivot));
    const rect = mapView.canvas.getBoundingClientRect();
    const frame = { x: rect.left + center.x, y: rect.top + center.y, turns: mapView.plan.viewTurns,
      scaleX: mapView.scaleX * mapView.plan.frame.width / boardSize, scaleY: mapView.boardScale };
    const bearing = rotationBearing(event, frame);
    if (bearing === null) return null;
    const start = edit.properties ? edit.properties.rotation : edit.heading;
    const rotationStep = edit.properties?.rotationStep;
    const snapDistance = edit.snapDistance, offset = pivot.rotation - bearing;
    const origin = { x: event.clientX, y: event.clientY };
    let moved = false;
    return {
      move(event) {
        if (operation() !== token) return;
        if (!moved && event.clientX === origin.x && event.clientY === origin.y) return;
        const next = rotationBearing(event, frame);
        if (next === null) return;
        moved = true;
        edit.snapDistance = layoutSnapDistance(true);
        if (edit.properties) setLayoutRotation(next + offset);
        else {
          edit.heading = signedDegrees(next + offset);
          renderPins();
        }
      },
      cancel() {
        if (operation() !== token) return;
        if (edit.properties) {
          edit.properties.rotation = start;
          edit.properties.rotationStep = rotationStep;
        } else edit.heading = start;
        edit.snapDistance = snapDistance;
        renderPins();
      }
    };
  };
  for (const [key, step] of [["rotate-left", -5], ["rotate-right", 5]]) {
    layoutUI[key].addEventListener("click", () => {
      const draft = state.layoutEdit?.properties;
      if (draft) setLayoutRotation(draft.rotation + step);
    });
  }
}

function storeLayoutSeat(layout, point, selectedSeats, newSpotId) {
  const zone = mapView.plan.floorZone(point);
  const id = selectedSeats?.spot?.id ?? newSpotId ?? `manual-${crypto.randomUUID()}`;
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
  const selected = items.map(({ ref, object, seats, newSpotId }) => {
    if (object.kind === "seat") return storeLayoutSeat(layout, mapView.plan.fromBoard(object), seats, newSpotId);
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
    const { items, error, unchanged, mateId, mateIds } = layoutPlacement(edit, layoutPlacementPoint(edit), selected, layout);
    if (error) return { error };
    if (unchanged) return { selected: edit.selected, unchanged: true };
    const result = storeLayoutPlacement(layout, items);
    if (addingRearWorktop(edit)) {
      joinWorkstationGroup(layout, result.selected[0].id, mateId, mateIds);
      return result;
    }
    const desks = items.filter(item => item.object.kind !== "seat");
    if ((action === "add" || selected.length === 1 && selected[0].ref.kind === "desk") &&
        desks.length === 1 && desks[0].object.shape === "joined-workstation") {
      joinWorkstationGroup(layout, result.selected.find(ref => ref.kind === "desk").id, mateId);
    }
    if (action === "move") {
      // A coordinate-only registration becomes a physical seat on its first move.
      const stored = new Map(items.map((item, index) => [layoutRefKey(item.ref), result.selected[index]]));
      return { selected: edit.selected.map(ref => stored.get(layoutRefKey(ref))) };
    }
    if (edit.adding === "desk") result.selected = result.selected.filter(ref => ref.kind === "desk");
    return result;
  }
  if (action === "group") return storeDeskGroup(layout, selected, properties.id);
  if (action === "detach") return detachSelectedDesk(layout, selected);
  if (action === "ungroup") return removeDeskGroups(layout, selected);
  if (action === "rotate-group") {
    if (selectedDeskGroup(selected, layout.groups)?.id !== properties.groupId) {
      return { error: "책상 묶음의 구성이 바뀌었습니다. 다시 선택해 주세요." };
    }
    if (!properties.rotation && !properties.flipped) return { selected: edit.selected };
    const { items, error } = deskGroupRotationPlacement(layout, selected, properties, edit.snapDistance);
    if (error) return { error };
    storeLayoutPlacement(layout, items);
    return { selected: edit.selected };
  }
  if (action === "remove") {
    const removing = withWorkstationSeats(layout, selected);
    if (JSON.stringify(layoutRemovalImpact(layout, removing)) !== JSON.stringify(edit.review)) {
      return { error: "좌석 정보가 바뀌었습니다. 다시 확인하세요." };
    }
    const parts = new Set();
    for (const item of removing) {
      if (item.seats) applySpotRemoval(layout, item.seats);
      else parts.add(item.ref.id);
    }
    if (parts.size) layout.objects = activeFloorParts(layout).filter(object => !parts.has(object.id));
    return { selected: [] };
  }
  if (selected.length !== 1 || selected[0].seats) return { error: "편집할 요소를 하나 선택하세요." };
  const { items, error, mateId } = propertyPlacement(layout, selected, properties, edit);
  if (error) return { error };
  storeLayoutPlacement(layout, items);
  if ((edit.edgeFit || properties.rotation !== undefined || properties.worktopShear !== undefined) && items[0].object.shape === "joined-workstation") {
    joinWorkstationGroup(layout, selected[0].ref.id, mateId);
  }
  return { selected: edit.selected };
}

async function saveLayoutChange(action, properties) {
  const edit = state.layoutEdit;
  if (!edit || state.busy || !action) return;
  if ((action === "move" || action === "add") && !layoutPlacementPoint(edit)) return;
  if (action === "move" && edit.selected.length === 1 && edit.selected[0].kind === "seat" && visibleLayoutPlacement()?.unchanged) {
    endLayoutPreview(edit);
    presentLayoutChange("같은 위치입니다. 기존 배치를 유지했습니다.");
    ui.canvas.focus({ preventScroll: true });
    return;
  }
  const pending = { ...edit };
  edit.saving = true;
  setBusy(true);
  if (edit.properties) renderLayoutDrawing();
  let message;
  let failed = false;
  try {
    const result = await updateSeatData((layout, revision) => {
      if (["group", "detach", "ungroup"].includes(action) && properties?.revision !== revision) {
        return { stale: true, error: "도면이나 묶음이 변경되었습니다. 현재 구성을 확인한 뒤 다시 선택하세요." };
      }
      if (action === "remove" && pending.baseRevision !== revision) {
        return { stale: true, error: "도면이 변경되었습니다. 삭제할 대상을 다시 선택하세요." };
      }
      if (["add", "move", "rotate-group", "resize"].includes(action) && pending.baseRevision !== revision) {
        return { stale: true, error: "도면이 변경되었습니다. 최신 도면에서 대상을 다시 선택하세요." };
      }
      // A furniture edit may reposition a registration, but only a reviewed removal may drop one.
      if (action === "remove") return updateLayoutObjects(layout, pending, action, properties);
      const oldPoints = allSeatSpots(layout);
      const oldById = new Map(oldPoints.map(spot => [spot.id, spot]));
      const before = layout.seats.map(seat => {
        const linkedId = claimedSpotId(seat, oldPoints);
        const chair = oldById.get(linkedId);
        return { seat: { ...seat }, linkedId, chair: chair && { x: chair.x, y: chair.y } };
      });
      const result = updateLayoutObjects(layout, pending, action, properties);
      if (result.error) return result;
      const after = new Map(layout.seats.map(seat => [seat.id, seat]));
      const newPoints = allSeatSpots(layout);
      const newById = new Map(newPoints.map(spot => [spot.id, spot]));
      const intact = before.length === layout.seats.length && after.size === before.length && before.every(({ seat, linkedId, chair }) => {
        const next = after.get(seat.id);
        if (!next || next.code !== seat.code || next.zone !== seat.zone || next.areaId !== seat.areaId ||
            (seat.spotId && seat.spotId !== next.spotId)) return false;
        const nextId = claimedSpotId(next, newPoints);
        if (nextId !== linkedId && (linkedId || !next.spotId)) return false;
        const nextChair = newById.get(nextId);
        if (nextId === linkedId && next.x === seat.x && next.y === seat.y &&
            ((!chair && !nextChair) || sameSeatCoordinates(chair, nextChair))) return true;
        return sameSeatCoordinates(next, nextChair);
      });
      return intact ? result : { error: "책상 편집으로 등록 번호나 좌석 연결이 바뀌어 저장하지 않았습니다." };
    });
    if (result.error) {
      failed = true;
      message = result.error;
      if (!result.retryable) {
        refreshSeatData();
        endLayoutPreview(edit);
        if (result.stale) rememberLayoutSelection(edit, []);
      }
    } else {
      const superseded = (seatSync.records.get(state.floor)?.revision ?? 0) > result.record.revision;
      const rear = addingRearWorktop(pending);
      const repeat = !superseded && rear && layoutUI["rear-repeat"].checked;
      endLayoutPreview(edit);
      rememberLayoutSelection(edit, repeat || superseded ? [] : expandDeskGroupSelection(result.selected));
      edit.worktopDeskId = null;
      if (repeat) Object.assign(edit, { action: "add", baseRevision: result.record.revision });
      message = {
        add: rear ? `${worktopModes[pending.rearShape].label} 추가 완료` : "요소를 추가했습니다.",
        move: "위치를 저장했습니다.", remove: "요소를 삭제했습니다.",
        resize: "변경 내용을 저장했습니다.", group: "책상과 좌석을 묶었습니다.", detach: "선택한 책상을 묶음에서 분리했습니다.",
        ungroup: "선택한 묶음을 모두 해제했습니다.",
        "rotate-group": "묶음의 방향을 저장했습니다."
      }[action];
      if (superseded) message += " 이후 이 층이 다시 변경되었습니다. 최신 도면에서 대상을 선택하세요.";
    }
  } catch {
    failed = true;
    message = "변경 사항을 저장할 수 없습니다. 공유 저장 연결을 확인하세요.";
  } finally {
    edit.saving = false;
    const layoutChange = reconcileLayoutSelection(edit);
    if (layoutChange) {
      failed = true;
      message = layoutChange;
    }
    setBusy(false);
    presentLayoutChange(message, failed);
    renderRegistered();
    if (!failed) ui.canvas.focus({ preventScroll: true });
  }
}

function requestGroupChange(action) {
  const edit = state.layoutEdit;
  if (!edit || state.busy || !seatSync.canEdit || layoutUI[action].hidden) return;
  const floor = state.floor;
  const revision = seatSync.records.get(floor)?.revision ?? 0;
  const selection = selectedLayoutItems();
  const groups = groupsForSelection(state.groups, selection);
  const properties = { revision };
  if (action === "group") properties.id = crypto.randomUUID();
  const selected = JSON.stringify(edit.selected.map(layoutRefKey));
  function apply() {
    if (state.floor !== floor || state.layoutEdit !== edit || !seatSync.canEdit) return;
    if ((seatSync.records.get(floor)?.revision ?? 0) !== revision || JSON.stringify(edit.selected.map(layoutRefKey)) !== selected) {
      presentLayoutChange("도면이나 묶음이 변경되었습니다. 현재 구성을 확인한 뒤 다시 선택하세요.", true);
      return;
    }
    void saveLayoutChange(action, properties);
  }
  let title, message;
  if (action === "detach") {
    const desk = selection[0]?.object, group = groups[0];
    if (!group || desk?.kind !== "desk" || selection.length !== 1) return;
    const rest = groupWithoutDesk(group, desk);
    if (normalizeDeskGroups([rest], state, floor).length) return apply();
    title = "책상 분리 및 묶음 해제";
    message = `책상을 분리하면 남은 요소로 묶음을 유지할 수 없어 묶음이 해제됩니다. 도면 요소 ${group.parts.length}개와 좌석 점 ${group.spots.length}개는 현재 위치에 남습니다.`;
  } else if (action === "ungroup") {
    if (!groups.length) return;
    const parts = groups.reduce((n, group) => n + group.parts.length, 0);
    const spots = groups.reduce((n, group) => n + group.spots.length, 0);
    title = "묶음 전체 해제";
    message = `선택에 걸친 묶음 ${groups.length}개를 모두 해제합니다. 도면 요소 ${parts}개와 좌석 점 ${spots}개는 현재 위치에 남습니다.`;
  } else {
    if (!groups.length) return apply();
    title = "선택 요소를 새로 묶기";
    message = `기존 묶음 ${groups.length}개의 구성이 바뀝니다. 선택한 요소 ${groupableLayoutSelection(selection).length}개를 새 묶음으로 옮길까요?`;
  }
  const dialog = byId("group-dialog");
  if (!dialog) {
    if (window.confirm(message)) apply();
    return;
  }
  byId("group-title").textContent = title;
  byId("group-impact").textContent = message;
  byId("group-confirm").textContent = title;
  dialog.returnValue = "";
  dialog.addEventListener("close", () => {
    if (dialog.returnValue === "apply") apply();
  }, { once: true });
  dialog.showModal();
}

function bindLayoutEditor() {
  layoutUI["rear-shape"].replaceChildren(...Object.entries(worktopModes).map(([mode, { label }]) => new Option(label, mode)));
  const placeholder = new Option("기타 요소 추가…", "", true, true);
  placeholder.disabled = true;
  const options = Object.entries(floorKinds).filter(([kind]) => kind !== "desk").map(([kind, { label }]) => new Option(label, kind));
  layoutUI.kind.replaceChildren(placeholder, ...options);
  byId("register-tab").addEventListener("click", () => switchEditorWorkspace(false));
  layoutUI.toggle.addEventListener("click", () => switchEditorWorkspace(true));
  layoutUI.kind.addEventListener("change", () => {
    const kind = layoutUI.kind.value;
    layoutUI.kind.value = "";
    if (kind) startLayoutAction("add", kind);
  });
  layoutUI["quick-desk"].addEventListener("click", () => startLayoutAction("add", "desk"));
  for (const button of layoutUI["quick-add"].querySelectorAll("[data-worktop]")) {
    button.addEventListener("click", () => startLayoutAction("add", button.dataset.worktop));
  }
  layoutUI["rear-shape"].addEventListener("change", () => {
    const edit = state.layoutEdit;
    if (state.busy || !addingRearWorktop(edit)) return;
    const previousWing = edit.rearTarget?.wing;
    const target = activeFloorParts().find(part => part.id === edit.worktopDeskId);
    edit.rearShape = layoutUI["rear-shape"].value;
    edit.point = edit.rearTarget = null;
    if (!previewWorktopOnDesk(edit, target, previousWing)) presentLayoutChange();
  });
  layoutUI["rear-next"].addEventListener("click", () => {
    const edit = state.layoutEdit;
    if (state.busy || !addingRearWorktop(edit)) return;
    const guides = availableWorkstationEdges(edit);
    const seen = new Set();
    const edges = guides.filter(({ locationKey }) => {
      if (seen.has(locationKey)) return false;
      seen.add(locationKey);
      return true;
    });
    if (!edges.length) return;
    const current = guides.find(edge => edge.targetId === edit.rearTarget?.id && edge.wing === edit.rearTarget.wing);
    const previous = edges.findIndex(edge => edge.locationKey === current?.locationKey);
    const next = edges[(previous + 1) % edges.length];
    const target = activeFloorParts().find(part => part.id === next.targetId);
    if (target) previewRearSelection(edit, mapView.plan.fromBoard(midpointOf(...next.seam)), target, next.wing);
  });
  layoutUI["snap-edge"].addEventListener("click", () => {
    const edit = state.layoutEdit;
    if (!edit || state.busy || layoutUI["edge-tools"].hidden) return;
    edit.hoverPoint = null;
    edit.edgeFit = edit.edgeFit ? null : { choice: 0 };
    presentLayoutChange();
  });
  layoutUI["snap-next"].addEventListener("click", () => {
    const fit = state.layoutEdit?.edgeFit;
    if (!fit?.targetId || state.busy) return;
    fit.choice++;
    renderPins();
  });
  layoutUI["place-flip"].addEventListener("click", () => {
    const edit = state.layoutEdit;
    if (state.busy || edit?.action !== "add" || edit.adding !== "desk") return;
    edit.flipped = !(visibleLayoutPlacement()?.mirrored ?? edit.flipped);
    renderPins();
  });
  layoutUI.flip.addEventListener("click", () => {
    const draft = state.layoutEdit?.properties;
    if (state.busy || !draft || layoutUI.flip.hidden) return;
    draft.flipped = !(draft.flipped || visibleLayoutPlacement()?.mirrored);
    renderPins();
  });
  for (const [key, degrees] of [["turn-left", -30], ["turn-right", 30]]) {
    layoutUI[key].addEventListener("click", event => {
      const edit = state.layoutEdit;
      if (state.busy || edit?.action !== "add" || edit.adding !== "desk") return;
      const preview = visibleLayoutPlacement()?.items[0]?.object;
      const base = preview ?? newWorkstation(mapView.plan.toBoard(mapView.center), activeFloorParts(), edit);
      const heading = touchRotationClick(event) ? base.rotation : (edit.heading ?? base.rotation);
      edit.heading = signedDegrees(heading + degrees);
      edit.snapDistance = layoutSnapDistance(true);
      renderPins();
    });
  }
  layoutUI.region.addEventListener("click", () => {
    const edit = state.layoutEdit;
    if (!edit || state.busy || edit.action || edit.properties) return;
    edit.region = !edit.region;
    ui.editorMore.open = false;
    presentLayoutChange();
    ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.individual.addEventListener("click", () => {
    const edit = state.layoutEdit;
    if (!edit || state.busy || edit.action || edit.properties) return;
    edit.individual = !edit.individual;
    ui.editorMore.open = false;
    chooseLayoutRefs([]);
    ui.canvas.focus({ preventScroll: true });
  });
  for (const action of ["group", "detach", "ungroup"]) {
    layoutUI[action]?.addEventListener("click", () => requestGroupChange(action));
  }
  layoutUI["quick-group"].addEventListener("click", () => requestGroupChange("group"));
  layoutUI.clear.addEventListener("click", () => {
    chooseLayoutRefs([]);
    ui.canvas.focus({ preventScroll: true });
  });
  layoutUI.move.addEventListener("click", () => startLayoutAction("move"));
  layoutUI.remove.addEventListener("click", () => startLayoutAction("remove"));
  layoutUI.apply.addEventListener("click", () => saveLayoutChange(state.layoutEdit?.action));
  layoutUI.cancel.addEventListener("click", cancelLayoutAction);
  layoutUI["cancel-size"].addEventListener("click", cancelLayoutAction);
  layoutUI["edit-size"].addEventListener("click", () => openLayoutProperties());
  inspector.rotate.addEventListener("click", event => {
    if (!seatSync.canEdit || state.busy || !state.layoutEdit || inspector.rotate.hidden) return;
    const edit = state.layoutEdit;
    if (edit.edgeFit) {
      edit.edgeFit = null;
      presentLayoutChange();
    }
    openLayoutProperties(true);
    const draft = state.layoutEdit.properties;
    if (!draft) return;
    const snap = touchRotationClick(event) && (draft.groupId ?
      selectedLayoutItems().some(item => item.object.shape === "joined-workstation") : layoutUI.shape.value === "joined-workstation");
    const preview = snap ? visibleLayoutPlacement() : null;
    const rotation = preview?.anchor?.rotation ?? draft.rotation;
    edit.snapDistance = layoutSnapDistance(true);
    setLayoutRotation(rotation + 30, snap ? "snap" : "exact");
    inspector.rotate.focus({ preventScroll: true });
  });
  inspector.edge.addEventListener("click", () => {
    if (!seatSync.canEdit || state.busy || !state.layoutEdit || inspector.edge.hidden) return;
    openLayoutProperties(true);
    layoutUI["snap-edge"].click();
    ui.canvas.focus({ preventScroll: true });
  });
  bindLayoutRotation();
  layoutUI.properties.addEventListener("input", event => {
    if (event.target === layoutUI.shape) renderLayoutEditor();
    renderPins();
  });
  bindMapToolbarTouchButtons();
  layoutUI.properties.addEventListener("submit", event => {
    event.preventDefault();
    const draft = state.layoutEdit?.properties;
    if (!draft) return;
    if (draft.groupId) {
      if (!draft.rotation && !draft.flipped) return cancelLayoutAction();
      saveLayoutChange("rotate-group", { groupId: draft.groupId, rotation: draft.rotation, flipped: draft.flipped,
        rotationStep: draft.rotationStep });
      return;
    }
    const properties = layoutPropertyChanges(draft);
    if (!Object.keys(properties).length && !state.layoutEdit.edgeFit) {
      cancelLayoutAction();
      return;
    }
    saveLayoutChange("resize", properties);
  });
}

function bindMapToolbarTouchButtons() {
  let tap, activatedAt = null;
  const moreSummary = document.querySelector("#editor-more > summary");
  document.addEventListener("pointerdown", () => { activatedAt = null; }, true);
  const beginTap = event => {
    const button = event.currentTarget === moreSummary ? moreSummary : event.target.closest("button");
    const contact = event.pointerType === "touch" || event.pointerType === "pen";
    tap = contact && event.isPrimary && event.button === 0 && button && !button.disabled ?
      { button, id: event.pointerId, type: event.pointerType, x: event.clientX, y: event.clientY } : null;
  };
  const endTap = event => {
    const start = tap;
    tap = null;
    if (!start || start.id !== event.pointerId || start.type !== event.pointerType || start.button.disabled ||
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10 ||
        !start.button.contains(document.elementFromPoint(event.clientX, event.clientY))) return;
    // Some browsers omit the click on the first tap after a canvas drag.
    activatedAt = performance.now();
    // A forwarded click can omit pointerType. Keep its origin only for this activation.
    const previous = forwardedToolbarButton;
    forwardedToolbarButton = start.button;
    try {
      start.button.click();
    } finally {
      forwardedToolbarButton = previous;
    }
  };
  for (const toolbar of [layoutUI.toolbar, ui.registerForm, photoUI.tools, moreSummary, layoutUI["quick-group"]]) {
    toolbar.addEventListener("pointerdown", beginTap);
    toolbar.addEventListener("pointercancel", () => { tap = null; });
    toolbar.addEventListener("pointerup", endTap);
  }
  // After reflow the same tap's native click can have a new target and coordinates.
  // A new physical press clears the marker above. Keyboard clicks have detail 0.
  document.addEventListener("click", event => {
    if (!event.isTrusted || !event.detail || activatedAt === null || performance.now() - activatedAt > 550) return;
    activatedAt = null;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
