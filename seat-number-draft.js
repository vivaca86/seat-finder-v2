// Keep an unfinished number in this tab only. A restored draft still goes through
// the editor password and the normal transactional save checks.
const seatNumberDraftKey = "seat-finder-v2:number-draft:1";
let activeNumberCheckpoint = null;
let unsavedCheckpoints = null; // Retain recoverable input even when this tab's storage is full.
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

function nearbySeatNumber(spot, examples, occupied, plan) {
  if (!plan?.toBoard || !Number.isFinite(spot?.x) || !Number.isFinite(spot.y)) return;
  const owner = new Map();
  for (const group of state.groups ?? []) for (const id of group.spots) owner.set(id, group.id);
  const targetGroup = owner.get(spot.id);
  const target = plan.toBoard(spot);
  let nearby = [];
  for (const example of examples) {
    const seat = example.seat;
    if (seat.areaId || !Number.isFinite(seat.x) || !Number.isFinite(seat.y)) continue;
    const p = plan.toBoard(seat);
    const dx = p.x - target.x, dy = p.y - target.y, distance = Math.hypot(dx, dy);
    if (distance > 0 && distance <= 36) nearby.push({ ...example, group: owner.get(seat.spotId), dx, dy, distance });
  }
  const sameGroup = targetGroup && nearby.filter(n => n.group === targetGroup);
  const outsideGroup = targetGroup && !sameGroup.length;
  if (sameGroup?.length) nearby = sameGroup;
  nearby.sort((a, b) => a.distance - b.distance);
  let best;
  function offer(value, anchor, score) {
    if (value > 0n && !occupied.has(value) && (!best || score < best.score)) {
      best = { value, suffix: anchor.suffix, score };
    }
  }
  for (let i = 0; i < nearby.length; i++) {
    const a = nearby[i];
    for (let j = i + 1; j < nearby.length; j++) {
      const b = nearby[j];
      if (a.group && b.group && a.group !== b.group) continue;
      const delta = b.value - a.value;
      const steps = Number(delta < 0n ? -delta : delta);
      if (steps < 1 || steps > 4) continue;
      const vx = b.dx - a.dx, vy = b.dy - a.dy;
      const length = Math.hypot(vx, vy);
      if (length < 1) continue;
      const direction = delta > 0n ? 1n : -1n;
      // Around a turn, two nearby members of the same small number range may
      // be the only evidence. Prefer a gap between them to an extension.
      if (sameGroup?.length && steps <= 3 && b.distance <= 25 && length <= 30) {
        for (let offset = -2; offset <= steps + 2; offset++) {
          const fromA = Math.abs(offset), fromB = Math.abs(steps - offset);
          if (!fromA || !fromB || Math.max(fromA, fromB) > 3) continue;
          const score = 100 + a.distance + b.distance + 4 * (fromA + fromB) +
            (a.distance * fromB + b.distance * fromA) / (fromA + fromB);
          offer(a.value + BigInt(offset) * direction, a, score);
        }
      }
      // In a line the empty seat lies on the segment. Around a desk island
      // its two neighbors can instead be on the two sides of a corner.
      if (!outsideGroup && steps === 2 && b.distance <= 28 && b.distance < a.distance * 2.3) {
        const cos = (a.dx * b.dx + a.dy * b.dy) / (a.distance * b.distance);
        if (cos < 0.55) offer(a.value + direction, a, (a.distance + b.distance) / 2 + 8 * (cos + 1));
      }
      // For both interpolation and extension compare the actual center to
      // the center predicted by the numeric step along this row of chairs.
      const spacing = length / steps;
      if (spacing < 5 || spacing > 27) continue;
      const t = -(a.dx * vx + a.dy * vy) / (length * length) * steps;
      const step = Math.round(t);
      if (step === 0 || step === steps || step < -1 || step > steps + 1) continue;
      const error = Math.hypot(a.dx + vx * step / steps, a.dy + vy * step / steps);
      // A new, unnumbered group may continue a row. Require two anchors
      // aligned with this chair before crossing a furniture-group boundary.
      const tolerance = outsideGroup ? Math.min(3, spacing * 0.23) : spacing * 0.55;
      if (error <= tolerance && a.distance <= (outsideGroup ? 20 : 26)) {
        offer(a.value + BigInt(step) * direction, a, a.distance + error + (step < 0 || step > steps ? 3 : 0));
      }
    }
  }
  if (best) return best;
  const [first, second] = nearby;
  if (outsideGroup || !first || first.distance > 23 || (second && second.distance < first.distance * 1.25)) return;
  offer(first.value + 1n, first, first.distance);
  offer(first.value - 1n, first, first.distance);
  return best;
}

// Follow the exterior of physically joined worktops. The chair faces the curved
// edge between straight joints 2 and 3, irrespective of the desk's rotation.
const numberingContours = new WeakMap();
function workstationSeatContours(parts) {
  if (numberingContours.has(parts)) return numberingContours.get(parts);
  const desks = parts.filter(p => p.kind === "desk" && p.shape === "joined-workstation");
  const links = desks.map(() => []), edges = [], uncertain = new Set();
  desks.forEach((desk, i) => {
    deskGeometry(desk).joints.forEach(([p, q], joint) => {
      edges.push({ i, edge: joint === 3 ? 4 : joint, p, q, x: (p.x + q.x) / 2 });
    });
  });
  edges.sort((a, b) => a.x - b.x);
  const near = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) <= 0.22;
  edges.forEach((a, i) => {
    for (let j = i + 1; j < edges.length && edges[j].x - a.x <= 0.22; j++) {
      const b = edges[j];
      if (a.i === b.i || !near(a.p, b.q) || !near(a.q, b.p)) continue;
      if (links[a.i][a.edge] || links[b.i][b.edge]) {
        for (const end of [a, b, links[a.i][a.edge], links[b.i][b.edge]]) if (end) uncertain.add(end.i);
      } else {
        links[a.i][a.edge] = b;
        links[b.i][b.edge] = a;
      }
    }
  });
  const seen = new Set(), contours = new Map();
  desks.forEach((desk, start) => {
    if (seen.has(start)) return;
    let i = start, edge = 3, ambiguous = false;
    const ids = [];
    for (let step = 0; step <= desks.length * 5; step++) {
      if (uncertain.has(i)) ambiguous = true;
      if (edge === 3) {
        if (seen.has(i)) {
          if (!ambiguous && i === start && ids.length >= 2 && ids.every(Boolean) && new Set(ids).size === ids.length) {
            for (const id of ids) contours.set(id, ids);
          }
          break;
        }
        seen.add(i);
        ids.push(desks[i].spotId);
      }
      edge = (edge + 1) % 5;
      const link = links[i][edge];
      if (link) { i = link.i; edge = link.edge; }
    }
  });
  numberingContours.set(parts, contours);
  return contours;
}

function connectedSeatNumber(zone, spot, examples, occupied, plan) {
  const parts = state.objects ?? plan?.objects;
  const ring = parts && workstationSeatContours(parts).get(spot.id);
  if (!ring) return;
  const points = new Map(allSeatSpots().map(p => [p.id, p]));
  if (ring.some(id => points.get(id)?.zone !== zone)) return;
  const size = ring.length, target = ring.indexOf(spot.id);
  const anchors = [];
  for (const example of examples) {
    const seat = example.seat;
    if (seat.areaId || seat.zone !== zone) continue;
    let id = seat.spotId;
    if (!id && Number.isFinite(seat.x) && Number.isFinite(seat.y)) {
      // Old registrations may lack a link. Only use a uniquely coincident
      // chair as an anchor, since a nearby tap can belong to another island.
      const coincident = [...points.values()].filter(p => Math.hypot(p.x - seat.x, p.y - seat.y) <= 1);
      if (coincident.length === 1) id = coincident[0].id;
    }
    const index = ring.indexOf(id);
    if (index >= 0) anchors.push({ ...example, index });
  }
  if (!anchors.length) return;
  const known = new Set(anchors.map(a => a.value));
  if (known.size !== anchors.length) return;
  const wrap = i => (i % size + size) % size;
  const distance = (a, b) => Math.min(wrap(a - b), wrap(b - a));
  anchors.sort((a, b) => distance(a.index, target) - distance(b.index, target));
  const anchor = anchors[0];

  // On the numbered floors the usual break is at the southern end of the
  // island. When several ends align, start at the easternmost one and follow
  // its bottom edge. Confirmed numbers and occupied ranges override this tie-break.
  const positions = ring.map(id => plan.toBoard(points.get(id)));
  const south = Math.max(...positions.map(p => p.y));
  const atBottom = p => p.y >= south - 1.5;
  let start = positions.reduce((best, p, i) =>
    atBottom(p) && (!atBottom(positions[best]) || p.x > positions[best].x) ? i : best, 0);
  for (let n = 1; n < size && atBottom(positions[wrap(start + 1)]); n++) start = wrap(start + 1);

  // An exceptional number may have been used on another island. Compare an
  // unbroken sequence with one that skips that number, using occupied numbers
  // immediately outside the inferred range to distinguish a skip from a swap.
  const outside = value => occupied.has(value) && !known.has(value);
  let best;
  for (const skip of [false, true]) {
    const run = new Map([[0, { value: anchor.value, exceptions: 0 }]]);
    for (const sign of [-1, 1]) {
      let value = anchor.value, exceptions = 0;
      for (let i = 1; i < size; i++) {
        value += BigInt(sign);
        if (outside(value)) {
          exceptions++;
          if (skip) value += BigInt(sign);
          if (exceptions > 1 || (skip && outside(value))) break;
        }
        run.set(sign * i, { value, exceptions });
      }
    }
    for (const direction of anchors.length === 1 ? [1] : [1, -1]) {
      for (let first = 0; first < size; first++) {
        const rank = i => wrap(direction * (i - first));
        const pivot = rank(anchor.index), low = run.get(-pivot), high = run.get(size - 1 - pivot);
        if (!low || !high || low.value <= 0n) continue;
        const exceptions = low.exceptions + high.exceptions;
        if (exceptions > 1 || anchors.some(a => run.get(rank(a.index) - pivot).value !== a.value)) continue;
        const value = run.get(rank(target) - pivot).value;
        if (occupied.has(value)) continue;
        const after = outside(high.value + 1n);
        const before = outside(low.value - 1n) || (low.value === 1n && after);
        const openBounds = Number(!before) + Number(!after);
        const score = (exceptions * 3 + openBounds) * (size + 1) + distance(first, start);
        if (!best || score < best.score) best = { value, suffix: anchor.suffix, score };
      }
    }
  }
  return best;
}

function suggestedSeatSuffix(zone, spot) {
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
    if (!style || spot) {
      const suffix = numericSeatSuffix(seat.code, zone);
      if (suffix) examples.push({ value, suffix, seat });
    }
  }
  const plan = floors.get(state.floor).plan;
  const local = spot && (connectedSeatNumber(zone, spot, examples, occupied, plan) ??
    nearbySeatNumber(spot, examples, occupied, plan));
  if (local) style = local.suffix;
  let next = local?.value ?? (style ? BigInt(style.replace("-", "")) + 1n : 1n);
  while (occupied.has(next)) next++;
  // For the first suggestion use the closest existing number's printed format.
  let closest;
  for (const example of style ? [] : examples) {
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

function validNumberCheckpoint(saved) {
  const floor = floors.get(saved?.floor);
  if (!floor || typeof saved.value !== "string" || saved.value.length > 48 || !floor.zones.includes(saved.zone)) return false;
  if (saved.original && !validSeat(saved.original, saved.floor, floor.zones)) return false;
  if (!saved.original && !saved.pickedSpot && saved.needsSelection !== true) return false;
  if (saved.pickedSpot && (typeof saved.spotId !== "string" || !Number.isFinite(saved.x) || !Number.isFinite(saved.y))) return false;
  const attempt = saved.pendingSave;
  if (attempt) {
    const savedId = typeof attempt.id === "string" && (attempt.id === saved.original?.id ||
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attempt.id));
    return savedId && typeof attempt.code === "string" && floor.zones.includes(attempt.zone) &&
      Number.isFinite(attempt.x) && Number.isFinite(attempt.y);
  }
  if (saved.needsSelection || saved.requestLocationChange || saved.createFromDeleted) return true;
  if (!saved.original) return Boolean(saved.value) && (saved.keepZone || saved.autoSuggestedSuffix !== saved.value);
  return saved.pickedSpot || saved.zone !== saved.original.zone || saved.value !== saved.original.code.slice(saved.zone.length);
}

function numberCheckpoints() {
  if (unsavedCheckpoints) return unsavedCheckpoints;
  try {
    const record = JSON.parse(window.sessionStorage.getItem(seatNumberDraftKey));
    if (!record) return [];
    const { earlier = [], ...latest } = record;
    return [latest, ...(Array.isArray(earlier) ? earlier : [])].filter(validNumberCheckpoint);
  } catch {
    return [];
  }
}

function numberCheckpointKey(saved) {
  return saved.checkpointKey ?? JSON.stringify([saved.floor, saved.original?.id ?? null, saved.original ? null : saved.spotId]);
}

function readSeatNumberDraft() { return numberCheckpoints()[0] ?? null; }

function pausedSeatNumberDraft() {
  const currentKey = activeNumberCheckpoint === state.draft ? state.draft?.checkpointKey : null;
  return numberCheckpoints().find(saved => saved.floor === state.floor && numberCheckpointKey(saved) !== currentKey);
}

function writeNumberCheckpoints(records) {
  try {
    const [latest, ...earlier] = records;
    if (latest) window.sessionStorage.setItem(seatNumberDraftKey, JSON.stringify(earlier.length ? { ...latest, earlier } : latest));
    else window.sessionStorage.removeItem(seatNumberDraftKey);
    unsavedCheckpoints = null;
    window.removeEventListener("beforeunload", warnNumberDraftExit);
  } catch {
    unsavedCheckpoints = records;
    if (records.length) window.addEventListener("beforeunload", warnNumberDraftExit);
    else window.removeEventListener("beforeunload", warnNumberDraftExit);
  }
}

function warnNumberDraftExit(event) {
  if (!unsavedCheckpoints?.length) return;
  event.preventDefault();
  event.returnValue = true;
}

function clearSeatNumberDraft() {
  // A clean selection or its Cancel button does not own a deferred checkpoint.
  if (!activeNumberCheckpoint || activeNumberCheckpoint !== state.draft) return;
  const key = activeNumberCheckpoint.checkpointKey;
  activeNumberCheckpoint = null;
  writeNumberCheckpoints(numberCheckpoints().filter(saved => numberCheckpointKey(saved) !== key));
}

function rememberSeatNumberDraft() {
  const draft = state.draft;
  if (!draft || !seatSync.canEdit || state.confirming) return;
  const value = ui.register.value;
  if (!draft.pendingSave && (canLeaveSeatDraft() || (!draft.needsSelection && !draft.original && !value))) return clearSeatNumberDraft();
  const saved = { floor: state.floor, value, savedAt: Date.now(), original: draft.original, zone: draft.zone, pickedSpot: !!draft.pickedSpot,
    spotId: draft.spotId, x: draft.x, y: draft.y, keepZone: !!draft.keepZone,
    needsSelection: !!draft.needsSelection, createFromDeleted: !!draft.createFromDeleted };
  if (draft.requestLocationChange) saved.requestLocationChange = true;
  if (draft.autoSuggestedSuffix === value) saved.autoSuggestedSuffix = value;
  if (draft.pendingSave) saved.pendingSave = draft.pendingSave;
  draft.checkpointKey ??= numberCheckpointKey(saved);
  saved.checkpointKey = draft.checkpointKey;
  activeNumberCheckpoint = draft;
  writeNumberCheckpoints([saved, ...numberCheckpoints().filter(other => numberCheckpointKey(other) !== saved.checkpointKey)]);
}

function requestDraftSelection(draft, value, seat) {
  const original = draft.original;
  const createFromDeleted = Boolean(original && (!seat || draft.createFromDeleted));
  const replacement = { original, id: original?.id ?? null, zone: draft.zone, keepZone: true, needsSelection: true, createFromDeleted };
  replacement.checkpointKey = draft.checkpointKey ?? numberCheckpointKey({ ...draft, floor: state.floor });
  if (draft.requestLocationChange) replacement.requestLocationChange = true;
  if (draft.autoSuggestedSuffix === value) replacement.autoSuggestedSuffix = value;
  selectDraft(replacement, value, "map");
  const instruction = original && !seat ? "기존 등록이 삭제되었습니다. 새 번호로 등록하려면 빈 좌석을 선택하세요." :
    original && (createFromDeleted || !sameSeatRecord(seat, original)) ? `기존 등록이 바뀌었습니다. 계속 수정하려면 지도나 목록에서 현재 번호(${seat.code})를 다시 선택하세요.` :
    draft.requestLocationChange ? "이 번호를 옮길 빈 의자를 다시 선택하세요." : "선택한 좌석이 바뀌었습니다. 도면에서 빈 좌석을 다시 선택하세요.";
  showMessage(ui.spotMessage, instruction, "error");
}

function resumeSeatNumberDraft(saved, inEditor = false) {
  if (!saved || !seatSync.canEdit || state.busy || state.confirming || state.mode !== (inEditor ? "register" : "find")) return;
  if (inEditor && (state.floor !== saved.floor || state.layoutEdit || state.batch || state.photoEdit || state.spotEdit)) return;
  if (!inEditor) setActiveFloor(saved.floor);
  const checkpointKey = numberCheckpointKey(saved);
  const confirmed = saved.pendingSave && state.seats.find(row => matchesNumberSave(saved.pendingSave, row));
  if (confirmed) {
    if (!inEditor) changeMode("register");
    const checked = checkedCode(saved.value, saved.zone);
    if (checked.code === confirmed.code) {
      writeNumberCheckpoints(numberCheckpoints().filter(other => numberCheckpointKey(other) !== checkpointKey));
      if (!saved.original) markRecentRegistration(confirmed.id);
      closeDraft(`${confirmed.code} 좌석이 이미 저장되었습니다.`, true);
      return;
    }
    selectDraft({ ...confirmed, original: { ...confirmed }, zone: saved.zone, keepZone: true, checkpointKey }, saved.value, "list");
    showMessage(ui.registerMessage, `${confirmed.code} 저장을 확인했습니다. 수정한 번호를 확인하세요.`);
    return;
  }
  const original = saved.original;
  const seat = original && state.seats.find(s => s.id === original.id);
  const points = allSeatSpots();
  const target = saved.pickedSpot && points.find(p => p.id === saved.spotId);
  const changed = (saved.createFromDeleted ? Boolean(seat) : original && !sameSeatRecord(seat, original)) || (saved.pickedSpot &&
    (!target || !sameSeatCoordinates(saved, target) || state.seats.some(s => s.id !== original?.id && claimedSpotId(s, points) === target.id)));
  if (!inEditor) changeMode("register", seat);
  const unconfirmedMove = target && original && !original.areaId && !saved.createFromDeleted &&
    !saved.requestLocationChange && claimedSpotId(original, points) !== target.id;
  if (saved.needsSelection || changed || unconfirmedMove) {
    requestDraftSelection(saved, saved.value, seat);
    if (unconfirmedMove && !changed && !saved.needsSelection) {
      showMessage(ui.spotMessage, "이전 초안에 다른 의자가 지정되어 있습니다. 이 번호를 옮길 빈 의자를 다시 선택하세요.");
    }
    return;
  }
  const draft = { ...seat, original, id: seat?.id ?? null, zone: saved.zone, keepZone: saved.keepZone,
    createFromDeleted: !!saved.createFromDeleted, checkpointKey };
  if (saved.pendingSave) draft.pendingSave = saved.pendingSave;
  if (saved.requestLocationChange) draft.requestLocationChange = true;
  if (saved.autoSuggestedSuffix === saved.value) draft.autoSuggestedSuffix = saved.value;
  if (target) {
    delete draft.areaId;
    Object.assign(draft, { pickedSpot: true, spotId: target.id, x: target.x, y: target.y });
  }
  if (!draft.areaId) mapView.focus(draft);
  selectDraft(draft, saved.value, "list");
  showMessage(ui.registerMessage, "이 탭의 미저장 번호를 복원했습니다. 확인한 뒤 저장해 주세요.");
}
