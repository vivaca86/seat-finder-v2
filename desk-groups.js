const groupFurniture = new Set(["desk", "table", "chair", "cabinet"]);

function layoutRefKey({ kind, id, legacySeatId }) {
  return `${kind}:${legacySeatId ? "legacy:" : ""}${id}`;
}

function validDeskGroup(group) {
  return group && typeof group.id === "string" && ["parts", "spots"].every(key =>
    Array.isArray(group[key]) && group[key].every(id => typeof id === "string"));
}

function canGroupFurniture(object) {
  return object.kind === "desk" || object.kind === "table";
}

function normalizeDeskGroups(groups, layout, floor) {
  if (!groups.length) return groups;
  const parts = layout.objects ?? floors.get(floor).plan.objects;
  const furniture = new Map(parts.filter(part => groupFurniture.has(part.kind)).map(part => [part.id, part]));
  const spots = new Set(allSeatSpots(layout, floor).map(spot => spot.id));
  const usedParts = new Set(), usedSpots = new Set();
  const normalized = [];
  for (const group of groups) {
    const partIds = [...new Set(group.parts)].filter(id => furniture.has(id) && !usedParts.has(id));
    const spotIds = [...new Set(group.spots)].filter(id => spots.has(id) && !usedSpots.has(id));
    if (partIds.length + spotIds.length < 2 || !partIds.some(id => canGroupFurniture(furniture.get(id)))) continue;
    partIds.forEach(id => usedParts.add(id));
    spotIds.forEach(id => usedSpots.add(id));
    normalized.push({ id: group.id, parts: partIds, spots: spotIds });
  }
  return normalized;
}

function deskGroupContains(group, ref) {
  return !ref.legacySeatId && (ref.kind === "seat" ? group.spots : group.parts).includes(ref.id);
}

function selectedDeskGroup(selection, groups = state.groups) {
  return groups.find(group => group.parts.length + group.spots.length === selection.length &&
    selection.every(({ ref }) => deskGroupContains(group, ref)));
}

function expandDeskGroupSelection(refs) {
  if (state.layoutEdit.individual) return refs;
  const groups = state.groups.filter(group => refs.some(ref => deskGroupContains(group, ref)));
  if (!groups.length) return refs;
  const expanded = new Map(refs.map(ref => [layoutRefKey(ref), ref]));
  for (const { ref } of layoutItems(state)) {
    if (groups.some(group => deskGroupContains(group, ref))) expanded.set(layoutRefKey(ref), ref);
  }
  return [...expanded.values()];
}

function groupableLayoutSelection(selection) {
  return selection.filter(({ ref }) => !ref.legacySeatId && (ref.kind === "seat" || groupFurniture.has(ref.kind)));
}

function groupsForSelection(groups, selection) {
  return groups.filter(group => selection.some(({ ref }) => deskGroupContains(group, ref)));
}

function groupWithoutDesk(group, desk) {
  return { ...group, parts: group.parts.filter(id => id !== desk.id), spots: group.spots.filter(id => id !== desk.spotId) };
}

function detachSelectedDesk(layout, selection) {
  const desk = selection.length === 1 && selection[0].object;
  const group = desk?.kind === "desk" && layout.groups.find(item => item.parts.includes(desk.id));
  if (!group) return { error: "분리할 책상과 묶음을 다시 선택해 주세요." };
  layout.groups = layout.groups.map(item => item === group ? groupWithoutDesk(item, desk) : item);
  return { selected: [selection[0].ref] };
}

function storeDeskGroup(layout, selection, id) {
  const eligible = groupableLayoutSelection(selection);
  if (eligible.length < 2 || !eligible.some(({ object }) => canGroupFurniture(object))) {
    return { error: "책상과 함께 묶을 요소를 선택해 주세요." };
  }
  const parts = new Set(eligible.filter(({ seats }) => !seats).map(({ ref }) => ref.id));
  const spots = new Set(eligible.filter(({ seats }) => seats).map(({ ref }) => ref.id));
  layout.groups = [...layout.groups.map(group => ({
    ...group,
    parts: group.parts.filter(id => !parts.has(id)),
    spots: group.spots.filter(id => !spots.has(id))
  })), { id, parts: [...parts], spots: [...spots] }];
  return { selected: eligible.map(({ ref }) => ref) };
}

function removeDeskGroups(layout, selection) {
  const groups = layout.groups.filter(group => !selection.some(({ ref }) => deskGroupContains(group, ref)));
  if (groups.length === layout.groups.length) return { error: "묶음의 구성이 바뀌었습니다. 다시 선택해 주세요." };
  layout.groups = groups;
  return { selected: [] };
}

function joinWorkstationGroup(layout, partId, mateId, mateIds = []) {
  const parts = activeFloorParts(layout);
  const part = parts.find(item => item.id === partId);
  const mate = mateId && parts.find(part => part.id === mateId);
  const other = part.kind === "cabinet" && mate && mateIds.length > 1 &&
    parts.find(item => item.kind === "desk" && item.id !== mateId && mateIds.includes(item.id));
  const clickedGroup = mate && layout.groups.find(group => group.parts.includes(mate.id));
  const otherGroup = other ? layout.groups.find(group => group.parts.includes(other.id)) : undefined;
  const group = clickedGroup ?? otherGroup;
  for (const previous of layout.groups) {
    if (previous === group) continue;
    previous.parts = previous.parts.filter(id => id !== part.id);
    if (part.spotId) previous.spots = previous.spots.filter(id => id !== part.spotId);
  }
  if (!mate) return;
  const joined = group ?? { id: `manual-bank-${crypto.randomUUID()}`, parts: [], spots: [] };
  // A spanning end panel may extend a bank, but it never merges two existing banks.
  const mates = other && (!otherGroup || otherGroup === group) ? [mate, other] : [mate];
  const addedDesks = mates.filter(desk => !joined.parts.includes(desk.id));
  joined.parts = [...new Set([...joined.parts, ...mates.map(desk => desk.id), part.id])];
  if (part.kind === "desk" || addedDesks.length) {
    const active = new Set(allSeatSpots(layout).map(s => s.id));
    const seats = part.kind === "desk" ? [mate.spotId, part.spotId] : addedDesks.map(desk => desk.spotId);
    const available = seats.filter(id => active.has(id) &&
      (!other || !layout.groups.some(bank => bank !== joined && bank.spots.includes(id))));
    const previousSpots = part.kind === "desk" ? joined.spots.filter(id => active.has(id)) : joined.spots;
    joined.spots = [...new Set([...previousSpots, ...available])];
  }
  if (!group) layout.groups.push(joined);
}

function deskGroupCenter(selection, rotation = 0) {
  const xs = selection.map(({ object }) => object.x), ys = selection.map(({ object }) => object.y);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left + 12, height: bottom - top + 12, rotation };
}

function canMirrorDeskGroup(selection) {
  return selection.every(({ object }) => object.kind === "seat" || Object.hasOwn(deskProfiles, object.shape));
}

function rotateDeskGroup(selection, center, flipped = false) {
  const angle = center.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return selection.map(item => {
    const object = flipped ? mirrorWorktop(item.object) : item.object;
    const x = (object.x - center.x) * (flipped ? -1 : 1), y = object.y - center.y;
    const rotation = center.rotation + (flipped ? -object.rotation : object.rotation);
    return { ...item, object: { ...object, x: center.x + x * cos - y * sin, y: center.y + x * sin + y * cos,
      rotation: signedDegrees(rotation) } };
  });
}

function deskGroupRotationPlacement(layout, selection, draft, snapDistance) {
  const anchor = deskGroupCenter(selection, draft.rotation);
  const items = rotateDeskGroup(withWorkstationSeats(layout, selection), anchor, draft.flipped);
  if (!draft.rotation && !draft.flipped) return { items, anchor, error: "" };
  if (draft.rotationStep !== "snap") return { items, anchor, error: layoutPlacementError(items, layout) };
  const scene = deskPlacementScene(layout, items);
  const validate = candidate => {
    const error = layoutPlacementError(candidate, layout, scene);
    if (error) return error;
    for (const { object } of candidate) {
      if (object.kind !== "table" && object.kind !== "chair") continue;
      const surface = floorObstacleGeometry(object);
      if (surface.outline.some(p => !mapView.plan.floorZone(mapView.plan.fromBoard(p)))) return "가구 전체가 도면 안에 들어오도록 놓아 주세요.";
      if (scene.obstacles.some(other => deskOutlinesOverlap(surface, other.geometry)) ||
          scene.spots.some(point => chairTouchesSurface(point, surface))) return "가구가 다른 가구·좌석과 겹칩니다.";
    }
    return "";
  };
  const placed = snapRotatedDeskGroup(items, anchor, snapDistance, scene, validate);
  return { ...placed, error: placed.seam ? "" : validate(placed.items) };
}

function visibleDeskGroupRotation() {
  const edit = state.layoutEdit, draft = edit?.properties;
  if (!draft?.groupId) return null;
  const selection = selectedLayoutItems();
  if (selectedDeskGroup(selection)?.id !== draft.groupId) return null;
  const placed = deskGroupRotationPlacement(state, selection, draft, edit.snapDistance);
  return { ...previewLayoutItems(placed.items, placed.anchor), ...placed };
}

function previewLayoutItems(items, anchor = null) {
  const spots = new Map(), seats = new Map(), newSpots = [];
  for (const item of items) {
    if (item.newSpotId) newSpots.push({ id: item.newSpotId, ...mapView.plan.fromBoard(item.object) });
    if (!item.seats) continue;
    const position = mapView.plan.fromBoard(item.object);
    if (item.seats.spot) spots.set(item.seats.spot.id, position);
    for (const seat of item.seats.seats) seats.set(seat.id, position);
  }
  return { items, anchor, spots, seats, newSpots };
}
