const floors = new Map([
  ["4", { plan: floorPlan, spots: seatSpots, zones: ["4N", "4S"] }],
  ...Object.entries(additionalSeatCoordinates).map(([number, coordinates]) => additionalFloor(number, coordinates))
]);
const initialFloor = "6";
const seatPrefix = /^([1-9]\d*)[ -]*([NS])/;
const codeOrder = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
const byId = id => document.getElementById(id);
const ui = {
  mode: byId("switch-mode"), modeLabel: byId("switch-mode-label"),
  registerPageTitle: byId("register-page-title"),
  findPanel: byId("find-panel"), searchForm: byId("search-form"), search: byId("search-code"), searchZone: byId("search-zone"),
  searchZoneToggle: byId("search-zone-toggle"), clearSearch: byId("clear-search"), searchMessage: byId("search-message"), result: byId("search-result"),
  searchKeyboard: byId("search-keyboard"),
  registerPanel: byId("register-panel"), registerHeading: byId("register-heading"), registerTitle: byId("register-title"),
  registerForm: byId("register-form"), register: byId("register-code"), registerMessage: byId("register-message"),
  restoreNumberDraft: byId("restore-number-draft"),
  registerPrefix: byId("register-prefix"), registerZoneToggle: byId("register-zone-toggle"), changeLocation: byId("change-seat-location"),
  save: byId("save-seat"), cancelEdit: byId("cancel-edit"), showDelete: byId("show-delete"),
  confirm: byId("delete-confirm"), deleteQuestion: byId("delete-question"),
  cancelDelete: byId("cancel-delete"), deleteSeat: byId("delete-seat"),
  registeredPanel: byId("registered-panel"), count: byId("registered-count"), registeredList: byId("registered-list"),
  mapPanel: byId("map-panel"), mapTitle: byId("map-title"), mapSeatCode: byId("map-seat-code"), mapFooter: byId("map-footer"),
  floorPicker: byId("floor-picker"), floorToggle: byId("floor-toggle"), floorList: byId("floor-list"),
  mapCoverage: byId("map-coverage"),
  stage: byId("map-stage"), canvas: byId("floor-map"), spotMessage: byId("spot-message"),
  spotTools: byId("spot-tools"), startSpot: byId("start-spot"), startSpotRemoval: byId("start-spot-removal"),
  spotActions: byId("spot-actions"), saveSpot: byId("save-spot"), cancelSpot: byId("cancel-spot"), spotReview: byId("spot-review"),
  editorMore: byId("editor-more"),
  zoomIn: byId("zoom-in"), zoomOut: byId("zoom-out"), reset: byId("map-reset"),
  storageMessage: byId("storage-message"), landmarkLegend: byId("landmark-legend"), unregisteredKey: byId("unregistered-key")
};

const state = {
  mode: "find", floor: initialFloor, seats: [], customSpots: [], removedSpotIds: [], selectedId: null, recentSeatId: null, query: "", draft: null,
  spotEdit: null, layoutEdit: null, batch: null, photoEdit: null, objects: null, groups: [], confirming: false, busy: false
};
const smallScreen = window.matchMedia("(max-width: 760px)");
const mobileLayoutScreen = window.matchMedia("(max-width: 760px), (hover: none) and (pointer: coarse)");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let pendingSeatSearch = null;
let pendingFindAddress = null;
let deferredFindAddress = false;

const mapView = new MapView(ui.stage, byId("marker-layer"), {
  plan: floors.get(initialFloor).plan,
  pick: pickSeatLocation,
  beginPartDrag: beginLayoutDeskDrag,
  hoverPart: hoverLayoutDesk,
  worktopHover: hoverLayoutWorktop,
  ambiguousTouch() {
    showMessage(state.batch ? batchUI.message : ui.spotMessage, "다른 좌석에서 손을 뗐습니다. 원하는 좌석을 다시 눌러 주세요.");
  },
  selectRegion(start, end) {
    if (state.photoEdit) pickPhotoRegion(start, end);
    else pickLayoutArea(start, end);
  },
  zoomTarget: selectedFindLocation,
  zoomChange(zoom, min, max, isFloorOverview) {
    ui.zoomIn.disabled = zoom >= max;
    ui.zoomOut.disabled = zoom <= min;
    renderOverviewAction(isFloorOverview);
  }
});

function codeText(value) {
  return value.normalize("NFKC").trim().toUpperCase().replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+/g, " ");
}

function codeKey(value) {
  return codeText(value).replace(/[\s-]/g, "");
}

function resolveSeatSearch(value, floor, side) {
  const key = codeKey(value);
  if (/^\d+$/.test(key)) return floor + side + key;
  if (/^[NS]\d/.test(key)) return floor + key;
  return key;
}

function currentSeatSearch() {
  return resolveSeatSearch(ui.search.value, state.floor, ui.searchZone.value);
}

function checkedCode(input, zone) {
  const value = codeText(input);
  const prefix = seatPrefix.exec(value);
  const codeZone = prefix ? prefix[1] + prefix[2] : zone;
  const floor = floors.get(state.floor);
  if (!floor.zones.includes(codeZone)) return { error: `${state.floor}층 좌석 번호를 입력하세요.` };
  const suffix = prefix ? value.slice(prefix[0].length) : value;
  if (!codeKey(suffix)) return { error: `${codeZone} 뒤의 좌석 번호를 입력하세요.` };
  const code = codeZone + suffix;
  return code.length > ui.register.maxLength ? { error: "좌석 번호를 48자 이내로 입력하세요." } : { code, zone: codeZone };
}

function legacyArea(id, floor = state.floor) {
  return floors.get(floor).plan.landmarkAreas?.find(area => area.id === id);
}

function validSeat(seat, floor, zones) {
  if (!seat || typeof seat.id !== "string" || typeof seat.code !== "string" || !zones.includes(seat.zone)) return false;
  if (seat.areaId !== undefined) return legacyArea(seat.areaId, floor)?.zone === seat.zone;
  return Number.isFinite(seat.x) && Number.isFinite(seat.y);
}

function allSeatSpots({ customSpots, removedSpotIds } = state, floor = state.floor) {
  const removed = new Set(removedSpotIds);
  return [...floors.get(floor).spots.filter(spot => !removed.has(spot.id)), ...customSpots];
}

function claimedSpotId(seat, points) {
  if (seat.areaId) return null;
  // Older registrations stored the actual click without an identifier for the chair.
  return seat.spotId ?? nearestSeatSpot(points, seat, 21)?.id;
}

function sameSeatRecord(a, b) {
  return Boolean(a && b && ["id", "code", "zone", "areaId", "spotId", "x", "y"].every(key => a[key] === b[key]));
}

function sameSeatCoordinates(a, b) {
  return Boolean(a && b && Math.abs(a.x - b.x) < 0.00001 && Math.abs(a.y - b.y) < 0.00001);
}

function seatRosterError(seats, floor) {
  const ids = new Set(), codes = new Set();
  for (const seat of seats) {
    if (floor) {
      const mismatch = SeatCodePolicy.error(floor, seat);
      if (mismatch) return mismatch;
    }
    const code = codeKey(seat.code);
    if (!seat.id.trim() || !code) return "빈 등록 좌석 ID 또는 번호가 있습니다.";
    if (ids.has(seat.id) || codes.has(code)) return `${seat.code} 좌석의 ID 또는 번호가 중복됩니다.`;
    ids.add(seat.id);
    codes.add(code);
  }
  return "";
}

function seatLinks(layout, floor, legacySeatsToCheck = null) {
  const points = allSeatSpots(layout, floor);
  const spots = new Map(points.map(spot => [spot.id, spot]));
  const links = new Map(), claimed = new Map(), issues = new Map();
  const report = (key, message) => issues.set(JSON.stringify(key), message);
  function checkPairs(items, kind, label) {
    const seen = new Set();
    const ordered = [...items].sort((a, b) => a.x - b.x);
    for (const [index, item] of ordered.entries()) {
      if (seen.has(item.id)) report([kind, "id", item.id], `${label} ID ${item.id}가 중복됩니다.`);
      seen.add(item.id);
      for (let i = index - 1; i >= 0 && item.x - ordered[i].x < 0.00001; i--) {
        const other = ordered[i];
        if (!sameSeatCoordinates(item, other)) continue;
        report([kind, "xy", ...[item.id, other.id].sort()],
          `${label} ${item.code ?? item.id}, ${other.code ?? other.id}의 위치가 겹칩니다.`);
      }
    }
  }
  checkPairs(points, "spots", "좌석 점");
  checkPairs(layout.seats.filter(seat => !seat.areaId), "pins", "등록 좌석");
  const linkedDesks = new Map();
  for (const desk of layout.objects ?? floors.get(floor).plan.objects) {
    if (desk.kind !== "desk" || !desk.spotId) continue;
    const id = desk.spotId;
    if (!spots.has(id)) report(["desk-spot", desk.id, id], "책상에 연결된 좌석 점이 없습니다.");
    const others = linkedDesks.get(id) ?? [];
    for (const other of others) report(["desks", id, ...[other, desk.id].sort()], "여러 책상이 같은 좌석 점에 연결됩니다.");
    others.push(desk.id);
    linkedDesks.set(id, others);
  }
  for (const seat of layout.seats) {
    const id = claimedSpotId(seat, points);
    links.set(seat.id, id ?? null);
    if (!id) continue;
    const point = spots.get(id);
    if (!point) report(["missing", seat.id, id], `${seat.code} 번호에 연결된 좌석 점이 없습니다.`);
    else if ((seat.spotId || !legacySeatsToCheck || legacySeatsToCheck.has(seat.id)) && !sameSeatCoordinates(seat, point)) {
      report(["offset", seat.id, id, seat.x, seat.y, point.x, point.y], `${seat.code} 번호와 좌석 점의 위치가 다릅니다.`);
    }
    const others = claimed.get(id) ?? [];
    for (const other of others) {
      report(["occupied", id, ...[other.id, seat.id].sort()], `${other.code}, ${seat.code} 번호가 같은 좌석 점에 연결됩니다.`);
    }
    others.push(seat);
    claimed.set(id, others);
  }
  return { links, issues };
}

function retainedSeatError(original, revised, floor, allowAdded = false) {
  const rosterError = seatRosterError(original.seats, floor) || seatRosterError(revised.seats, floor);
  if (rosterError) return rosterError;
  if (!allowAdded && original.seats.length !== revised.seats.length) return "등록 좌석 수가 달라졌습니다.";
  const before = seatLinks(original, floor);
  const after = seatLinks(revised, floor, allowAdded ? new Set(before.links.keys()) : null);
  const revisedSeats = new Map(revised.seats.map(seat => [seat.id, seat]));
  for (const seat of original.seats) {
    const next = revisedSeats.get(seat.id);
    if (!next || seat.code !== next.code || seat.zone !== next.zone) return `${seat.code} 좌석의 ID, 번호 또는 구역이 바뀌었습니다.`;
    if (next.areaId !== seat.areaId || ((seat.areaId || seat.spotId) && next.spotId !== seat.spotId) ||
        before.links.get(seat.id) !== after.links.get(seat.id)) return `${seat.code} 번호에 연결된 좌석이 바뀌었습니다.`;
    if (!seat.areaId && !before.links.get(seat.id) && !sameSeatCoordinates(seat, next)) {
      return `좌석 점이 없는 기존 번호 ${seat.code}의 위치가 바뀌었습니다.`;
    }
  }
  for (const [key, message] of after.issues) if (!before.issues.has(key)) return message;
  return "";
}

function storageKeys(floor = state.floor) {
  const base = `seat-finder.floor-${floor}`;
  return { seats: `${base}.v1`, spots: `${base}.custom-spots.v1`, layout: `${base}.layout.v2` };
}

function emptySeatData() {
  return { seats: [], customSpots: [], removedSpotIds: [], objects: null, groups: [] };
}

function validateSeatData(layout, floor) {
  const { plan, zones } = floors.get(floor);
  const { seats, customSpots, removedSpotIds, objects = null, groups = [] } = layout;
  if (!Array.isArray(seats) || !seats.every(seat => validSeat(seat, floor, zones)) ||
      !Array.isArray(removedSpotIds) || !removedSpotIds.every(id => typeof id === "string") ||
      !Array.isArray(customSpots) || customSpots.some(spot => !spot || typeof spot.id !== "string" ||
        !Number.isFinite(spot.x) || !Number.isFinite(spot.y) || !zones.includes(spot.zone)) ||
      !Array.isArray(groups) || !groups.every(validDeskGroup) || new Set(groups.map(group => group.id)).size !== groups.length ||
      (objects !== null && (!Array.isArray(objects) || !objects.every(isLayoutPart) ||
        new Set(objects.map(object => object.id)).size !== objects.length))) {
    throw new Error("Invalid saved seat layout");
  }
  seats.sort((a, b) => codeOrder.compare(a.code, b.code));
  const furniture = objects && plan.upgradeWorktops ? plan.upgradeWorktops(objects) : objects;
  const saved = { seats, customSpots, removedSpotIds, objects: furniture };
  return { ...saved, groups: normalizeDeskGroups(groups, saved, floor) };
}

function readLocalSeatData(floor) {
  const keys = storageKeys(floor);
  const raw = localStorage.getItem(keys.layout);
  const local = raw === null ? {
    seats: JSON.parse(localStorage.getItem(keys.seats) ?? "[]"),
    customSpots: JSON.parse(localStorage.getItem(keys.spots) ?? "[]"),
    removedSpotIds: []
  } : JSON.parse(raw);
  const layout = validateSeatData(local, floor);
  if (local.groups?.length && (local.groups.length !== layout.groups.length ||
      !local.groups.every((group, i) => sameGroupMembers(group, layout.groups[i])))) {
    throw new Error("Invalid saved desk group members");
  }
  return layout;
}

function readSeatData(floor = state.floor) {
  const record = seatSync.records.get(floor);
  if (!record || (seatSync.canEdit === false && !record.public)) return emptySeatData();
  const layout = JSON.parse(record.layout);
  if (record.public) {
    // Keep the anonymous map complete for hit testing and the unregistered-chair legend.
    // Numbered results are transient and must never enter the shared layout or the editor.
    const codes = sameViewerFloor(viewerResult, floor, record) ? viewerResult.codes : null;
    for (const seat of layout.seats) seat.code = codes?.get(seat.id) ?? "";
  }
  return validateSeatData(layout, floor);
}

function refreshSeatData() {
  try {
    if (!sameViewerFloor(viewerResult)) viewerResult = null;
    Object.assign(state, readSeatData());
    showMessage(ui.storageMessage, "");
  } catch {
    if (seatSync.records.get(state.floor)?.public) Object.assign(state, emptySeatData());
    showMessage(ui.storageMessage, "저장된 좌석 정보를 읽을 수 없습니다.", "error");
  }
}

async function updateSeatData(update) {
  const floor = state.floor;
  const epoch = seatSync.epoch;
  const expired = () => !seatSync.canEdit || epoch !== seatSync.epoch;
  const ended = { error: "편집이 끝났습니다. 다시 편집할 때 저장 결과를 확인하세요.", retryable: true };
  if (!seatSync.canEdit || seatSync.records.get(floor)?.public) return { error: "상단에서 편집 비밀번호를 입력해 주세요." };
  if (seatSync.status !== "ready") return { error: "공유 저장에 연결되면 다시 저장하세요.", retryable: true };
  try {
    const result = await seatSync.store.updateCloudFloor(floor, (saved, revision) => {
      if (expired()) return ended;
      const layout = saved ? validateSeatData(saved, floor) : emptySeatData();
      const result = update(layout, revision) ?? {};
      if (result.error) return result;
      const rosterError = seatRosterError(layout.seats, floor);
      if (rosterError) return { error: rosterError };
      layout.groups = normalizeDeskGroups(layout.groups, layout, floor);
      layout.seats.sort((a, b) => codeOrder.compare(a.code, b.code));
      return { ...result, layout };
    }, [], seatSync.records.get(floor)?.revision);
    if (expired()) return ended;
    if (!result.error) {
      acceptSharedFloor(floor, result.record, epoch);
      if (state.floor === floor) refreshSeatData();
    }
    return result;
  } catch (error) {
    if (expired()) return ended;
    if (error.code !== "permission-denied") throw error;
    setSeatEditor(false);
    return { error: "상단에서 편집 비밀번호를 다시 입력해 주세요." };
  }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

function showMessage(node, message, kind = "") {
  node.hidden = !message;
  node.textContent = message;
  node.dataset.kind = kind;
}

function seatList(seats, onSelect, activeId) {
  const list = element("ul", "seat-list");
  for (const seat of seats) {
    const item = element("li");
    const button = element("button", "seat-row");
    button.type = "button";
    if (seat.id === activeId) button.setAttribute("aria-current", "true");
    const tag = element("span", "zone-tag", seat.zone);
    tag.dataset.side = seat.zone.slice(-1);
    tag.setAttribute("aria-hidden", "true");
    const detail = element("span");
    detail.append(element("strong", "", seat.code));
    if (seat.areaId) detail.append(element("small", "", "좌석 점 지정 필요"));
    button.append(tag, detail);
    button.addEventListener("click", () => onSelect(seat));
    item.append(button);
    list.append(item);
  }
  return list;
}

function findMatches(query) {
  const qualified = seatPrefix.test(query);
  const matches = state.seats.filter(seat => {
    if (!seat.code) return false;
    const code = codeKey(seat.code);
    return qualified ? code.startsWith(query) : code.includes(query);
  });
  const exact = matches.find(seat => codeKey(seat.code) === query);
  return exact ? [exact, ...matches.filter(seat => seat !== exact && codeKey(seat.code).startsWith(query))] : matches;
}

function findAddressUrl(floor, seat = "") {
  const url = new URL(window.location.href);
  if (floor === initialFloor && !seat) url.searchParams.delete("floor");
  else url.searchParams.set("floor", floor);
  if (seat) url.searchParams.set("seat", seat);
  else url.searchParams.delete("seat");
  return url;
}

// Only the last result (including its nearby seats or suggestions) lives in memory.
// The floor snapshot never needs to carry a directory of numbered seats.
let viewerRequest = null;
let viewerResult = null;

function sameViewerFloor(item, floor = state.floor, record = seatSync.records.get(floor)) {
  return item && record?.public && item.floor === floor && item.revision === record.revision;
}

function resetViewerLookup() {
  if (viewerRequest) {
    clearTimeout(viewerRequest.timer);
    clearTimeout(viewerRequest.messageTimer);
    ui.searchForm.removeAttribute("aria-busy");
    viewerRequest = null;
  }
  if (sameViewerFloor(viewerResult)) {
    for (const seat of state.seats) seat.code = "";
  }
  viewerResult = null;
}

function waitForViewerSeat(key, resume, preview = false) {
  const floor = state.floor;
  const record = seatSync.records.get(floor);
  if (state.mode !== "find" || !record?.public) return false;
  const matches = item => sameViewerFloor(item) && (key.id ? key.id === item.id : key.code === item.code);
  if (matches(viewerResult)) return false;
  if (matches(viewerRequest) && (!viewerRequest.timer || preview)) {
    // Enter while the preview is in flight commits that response without a second request.
    viewerRequest.resume = resume;
    return true;
  }
  resetViewerLookup();
  if (!key.id && (!key.code || key.code.length > 48 || key.code.length <= floor.length + 1 ||
      seatPrefix.exec(key.code)?.[1] !== floor)) return false;
  const request = viewerRequest = { floor, revision: record.revision, ...key, resume };
  ui.searchForm.setAttribute("aria-busy", "true");
  showMessage(ui.searchMessage, "");
  presentQuery("");
  const current = () => viewerRequest === request && state.mode === "find" && sameViewerFloor(request);
  const load = async () => {
    request.timer = null;
    request.messageTimer = setTimeout(() => {
      if (!current()) return;
      showMessage(ui.searchMessage, "좌석을 찾고 있습니다…");
      renderFind();
    }, 600);
    try {
      const result = await seatSync.store.lookupSeat(floor, key, current);
      if (!current()) return;
      const { seat, nearby = [], matches = [], other } = result;
      if ((key.id && key.id !== seat?.id) || (key.code && seat && codeKey(seat.code) !== key.code)) {
        throw new Error("Seat changed during lookup");
      }
      const rows = seat ? [seat, ...nearby.slice(0, 3)] : [...matches.slice(0, 5), other].filter(Boolean);
      // The guide and one-seat response can arrive on different sides of an edit.
      const codes = new Map();
      for (const row of rows) {
        const point = state.seats.find(s => s.id === row.id);
        if (!point || !row.code || point.zone !== row.zone || point.areaId !== row.areaId ||
            point.x !== row.x || point.y !== row.y || point.spotId !== row.spotId) throw new Error("Seat map changed");
        codes.set(row.id, row.code);
      }
      viewerResult = { floor, revision: request.revision, id: seat?.id, code: key.code ?? codeKey(seat.code), codes };
      for (const row of state.seats) row.code = codes.get(row.id) ?? "";
    } catch (error) {
      if (!current()) return;
      resetViewerLookup();
      const limited = error?.code === "resource-exhausted" || error?.status === 429;
      showMessage(ui.searchMessage, limited ? "조회가 많아 잠시 후 다시 검색해 주세요." :
        "좌석을 불러오지 못했습니다. 다시 검색하거나 좌석을 눌러 주세요.", "error");
      renderFind();
      return;
    }
    clearTimeout(request.messageTimer);
    viewerRequest = null;
    showMessage(ui.searchMessage, "");
    ui.searchForm.removeAttribute("aria-busy");
    request.resume();
  };
  if (preview) request.timer = setTimeout(load, 180);
  else void load();
  return true;
}

let searchActivityTimer;
let lastSearchActivity = null;

function recordSeatSearch(kind, code, preview = false) {
  if (!globalThis.seatActivity) return;
  clearTimeout(searchActivityTimer);
  const previous = lastSearchActivity;
  if (!kind || !/^[2-9][NS]\d{1,46}$/.test(code)) {
    lastSearchActivity = null;
    return;
  }
  if (previous?.kind === kind && previous.code === code) {
    // A settled preview followed by Enter is one search. A later explicit retry is another.
    if (preview) return;
    if (previous.preview) {
      previous.preview = false;
      return;
    }
  }
  lastSearchActivity = null;
  const record = () => {
    lastSearchActivity = { kind, code, preview };
    globalThis.seatActivity.record(kind, code);
  };
  if (preview) {
    searchActivityTimer = setTimeout(() => {
      if (state.mode === "find" && state.query === code && currentSeatSearch() === code) record();
    }, 750);
  } else {
    record();
  }
}

function findFloorFromUrl(url) {
  return url.searchParams.get("floor") ?? seatPrefix.exec(codeKey(url.searchParams.get("seat") ?? ""))?.[1] ?? initialFloor;
}

function rememberFindAddress(seat = "", { replace = false, results = null } = {}) {
  if (state.mode !== "find") return;
  const url = findAddressUrl(state.floor, seat);
  const current = history.state ?? {};
  const side = ui.searchZone.value;
  if (url.href === location.href && !results && !current.findResults && !current.findReloadFloor &&
      (current.findSide ?? "N") === side) return;
  const next = { ...current };
  if (side === "S" || current.findSide) next.findSide = side;
  delete next.findReloadFloor;
  if (results) next.findResults = results;
  else delete next.findResults;
  const method = replace || url.href === location.href ? "replaceState" : "pushState";
  history[method](next, "", url);
}

function chooseFindSeat(seat, options) {
  pendingFindAddress = null;
  pendingSeatSearch = null;
  if (waitForViewerSeat({ id: seat.id }, () => {
    const found = state.seats.find(row => row.id === seat.id);
    if (found) chooseFindSeat(found, options);
  })) return;
  state.query = codeKey(seat.code);
  locateSeat(seat, options);
  rememberFindAddress(seat.code);
}

function selectSearchResult(seat, { showWholeFloor = true, focusMap = true, fillInput = true } = {}) {
  recordSeatSearch("search", codeKey(seat.code));
  const scroll = inspector.sheet.querySelector(".sheet-scroll");
  const list = ui.result.querySelector(".seat-list");
  if (list && state.query) {
    rememberFindAddress("", { replace: history.state?.findResults?.query === state.query,
      results: { query: state.query, input: ui.search.value, scroll: scroll.scrollTop, listScroll: list.scrollTop, code: seat.code } });
  }
  sheetExpanded = false;
  chooseFindSeat(seat, { showWholeFloor, fillInput });
  scroll.scrollTop = 0;
  if (focusMap) ui.canvas.focus({ preventScroll: true });
}

function finishFindAddress() {
  const target = pendingFindAddress;
  if (!target || state.mode !== "find" || state.floor !== target.floor ||
      (seatSync.status !== "ready" && !seatSync.records.has(target.floor))) return;
  const query = target.seat ? codeKey(target.seat) : target.results?.query;
  if (target.seat && seatSync.records.get(target.floor)?.public) ui.search.value = target.seat;
  if (query && waitForViewerSeat({ code: query }, finishFindAddress)) return;
  pendingFindAddress = null;
  if (target.seat) {
    const seat = state.seats.find(s => codeKey(s.code) === codeKey(target.seat));
    if (seat) {
      state.query = codeKey(seat.code);
      locateSeat(seat);
      if (editorUI.dialog.open && pendingSeatEdit?.floor === target.floor) pendingSeatEdit.id = seat.id;
      rememberFindAddress(seat.code, { replace: true });
    } else {
      ui.search.value = "";
      showMessage(ui.searchMessage, `${target.floor}층에서 해당 좌석을 찾을 수 없어 층 전체를 표시합니다.`);
      rememberFindAddress("", { replace: true });
    }
  } else if (target.results) {
    const { input, query } = target.results;
    ui.search.value = typeof input === "string" && resolveSeatSearch(input, target.floor, ui.searchZone.value) === query ? input : query;
    const exact = state.seats.find(seat => codeKey(seat.code) === query);
    if (exact) {
      state.query = query;
      locateSeat(exact, { fillInput: false });
      rememberFindAddress(exact.code, { replace: true });
      return;
    }
    presentQuery(query);
    const scroll = inspector.sheet.querySelector(".sheet-scroll");
    requestAnimationFrame(() => {
      if (state.mode !== "find" || state.query !== target.results.query || state.floor !== target.floor) return;
      scroll.scrollTop = target.results.scroll || 0;
      const list = ui.result.querySelector(".seat-list");
      if (list) list.scrollTop = target.results.listScroll || 0;
      if (target.results.code && !smallScreen.matches) {
        [...ui.result.querySelectorAll(".seat-row")].find(row => row.querySelector("strong")?.textContent === target.results.code)?.focus({ preventScroll: true });
      }
    });
  }
}

function renderSearchZoneToggle() {
  const side = ui.searchZone.value;
  ui.searchZoneToggle.textContent = side;
  ui.searchZoneToggle.setAttribute("aria-label", `검색 구역 ${side}, ${side === "N" ? "S" : "N"}로 전환`);
}

function alignSearchZone(seat) {
  const side = seatPrefix.exec(codeKey(seat.code))?.[2] ?? seat.zone?.slice(-1);
  if ((side === "N" || side === "S") && side !== ui.searchZone.value) {
    ui.searchZone.value = side;
    renderSearchZoneToggle();
  }
}

function restoreFindAddress(event, reload = false) {
  const url = new URL(location.href);
  if (url.searchParams.get("editor-upgrade") === "2") return;
  if (state.mode !== "find") {
    deferredFindAddress = true;
    return;
  }
  if (event?.type === "popstate" && editorUI.dialog.open) {
    cancelPendingEditorEntry();
    editorUI.dialog.close();
  }
  deferredFindAddress = false;
  const seat = url.searchParams.get("seat") ?? "";
  const results = history.state?.findResults;
  const visibleFloor = reload && history.state?.findReloadFloor;
  const number = floors.has(visibleFloor) ? visibleFloor : findFloorFromUrl(url);
  const valid = floors.has(number);
  const floor = valid ? number : initialFloor;
  ui.searchZone.value = history.state?.findSide === "S" ? "S" : "N";
  renderSearchZoneToggle();
  chooseFloor(floor, { restoring: true });
  if (!reload) rememberReloadFloor();
  if (reload) {
    rememberFindAddress("", { replace: true });
  } else if (!valid || (url.searchParams.has("seat") && (!seat.trim() || seat.length > 48))) {
    showMessage(ui.searchMessage, `좌석 안내 주소를 확인해 주세요. ${floor}층 전체를 표시합니다.`);
    rememberFindAddress("", { replace: true });
  } else if (seat || (typeof results?.query === "string" && results.query.length <= 48)) {
    pendingFindAddress = { floor, seat, results };
    finishFindAddress();
  }
  renderFind();
}

function rememberReloadFloor() {
  // A typed preview or an edit can display a different floor from the last committed viewer URL.
  const url = new URL(location.href);
  if (!floors.has(state.floor) || url.searchParams.get("editor-upgrade") === "2") return;
  const differs = state.floor !== findFloorFromUrl(url);
  const saved = history.state?.findReloadFloor;
  if (differs ? saved === state.floor : !saved) return;
  const next = { ...history.state };
  if (differs) next.findReloadFloor = state.floor;
  else delete next.findReloadFloor;
  history.replaceState(next, "");
}

function restoreInitialFindAddress() {
  const perf = window.performance;
  const navigation = perf?.getEntriesByType?.("navigation")[0];
  const reload = navigation ? navigation.type === "reload" : perf?.navigation?.type === 1;
  restoreFindAddress(undefined, reload);
  if (!reload || new URL(location.href).searchParams.get("editor-upgrade") === "2") return;
  // Some browsers restore form values after pageshow. Preserve any input made during loading.
  let typed = false;
  const onInput = () => { typed = true; };
  ui.search.addEventListener("input", onInput, { once: true });
  window.addEventListener("pageshow", () => setTimeout(() => {
    ui.search.removeEventListener("input", onInput);
    if (!typed && ui.search.value && state.mode === "find" && !state.query && !state.selectedId &&
        !pendingFindAddress && !pendingSeatSearch) {
      ui.search.value = "";
      renderFind();
    }
  }, 0), { once: true });
}

function renderFindConnection() {
  const notice = byId("find-connection");
  if (!notice) return;
  const offline = state.mode === "find" && (!navigator.onLine || seatSync.waitingForServer ||
    ["offline", "unavailable"].includes(seatSync.status));
  let message = "";
  if (offline) {
    const time = seatSync.lastReceivedAt;
    message = time ? `연결이 끊겼습니다. 마지막 수신 ${time.toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} 기준입니다.` :
      "연결이 끊겨 최신 좌석 정보를 확인할 수 없습니다.";
  }
  if (notice.textContent !== message) showMessage(notice, message);
}

function requestedFloor(query) {
  return /^([1-9]\d*)(?:층|F)$/.exec(query)?.[1] ?? null;
}

function setFloorMenu(open) {
  const expanded = open && !ui.floorPicker.hidden && !ui.floorToggle.disabled && !ui.mapPanel.hidden;
  ui.floorList.hidden = !expanded;
  ui.floorToggle.setAttribute("aria-expanded", String(expanded));
}

function renderFloorPicker() {
  const label = `${state.floor}층`;
  const coverage = floors.get(state.floor).plan.coverageNote;
  (ui.floorToggle.querySelector("[data-floor-label]") ?? ui.floorToggle).textContent = label;
  ui.mapCoverage.textContent = coverage ?? "";
  ui.mapCoverage.hidden = !coverage;
  ui.floorPicker.hidden = Boolean(state.spotEdit);
  ui.floorToggle.disabled = state.busy ||
    Boolean(state.draft || state.batch || state.photoEdit || state.layoutEdit?.action || state.layoutEdit?.properties);
  if (ui.floorPicker.hidden || ui.floorToggle.disabled) setFloorMenu(false);
  ui.mapPanel.setAttribute("aria-label", `${label} 좌석 지도`);
  ui.canvas.setAttribute("aria-label", `${label} 좌석 지도`);
  for (const option of ui.floorList.querySelectorAll(".floor-option")) {
    if (option.dataset.floor === state.floor) option.setAttribute("aria-current", "true");
    else option.removeAttribute("aria-current");
  }
}

function buildFloorOptions() {
  const items = [...floors.keys()].sort((a, b) => codeOrder.compare(a, b)).map(number => {
    const item = element("li");
    const button = element("button", "floor-option", `${number}층`);
    button.type = "button";
    button.dataset.floor = number;
    button.addEventListener("click", event => chooseFloor(number, {
      keepSearch: document.activeElement === ui.search && isMobileFloorPress(event)
    }));
    item.append(button);
    return item;
  });
  ui.floorList.replaceChildren(...items);
  renderFloorPicker();
}

function setActiveFloor(number, { remember = true } = {}) {
  const floor = floors.get(number);
  if (!floor || state.floor === number || state.busy || state.draft || state.spotEdit || state.batch || state.photoEdit ||
      state.layoutEdit?.action || state.layoutEdit?.properties) return false;
  Object.assign(state, { floor: number, ...emptySeatData(), selectedId: null, recentSeatId: null });
  pendingSeatSearch = null;
  sheetExpanded = false;
  if (state.layoutEdit) resetLayoutEditor();
  refreshSeatData();
  mapView.setPlan(floor.plan);
  renderFloorPicker();
  if (remember) rememberReloadFloor();
  return true;
}

function chooseFloor(number, { restoring = false, keepSearch = false } = {}) {
  if (!floors.has(number) || ui.floorToggle.disabled || ui.floorPicker.hidden) return;
  setFloorMenu(false);
  if (keepSearch && number === state.floor) return;
  resetViewerLookup();
  if (!setActiveFloor(number, { remember: false }) && state.layoutEdit) resetLayoutEditor();
  state.selectedId = null;
  state.query = "";
  pendingSeatSearch = null;
  pendingFindAddress = null;
  sheetExpanded = false;
  const query = keepSearch && /^(?:[NS])?\d+$/.test(codeKey(ui.search.value)) ? currentSeatSearch() : "";
  if (!query) ui.search.value = "";
  ui.search.removeAttribute("aria-invalid");
  showMessage(ui.searchMessage, "");
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  renderRegister();
  renderRegistered();
  mapView.fit();
  if (query) {
    waitForSeatSearch(query, "floor");
    if (pendingSeatSearch) rememberFindAddress();
    showSeatSearch(query, "floor", { showWholeFloor: false, focusMap: false });
    return;
  }
  recordSeatSearch(null);
  renderFind();
  renderPins();
  if (!restoring) {
    if (state.mode === "find") rememberFindAddress();
    else rememberReloadFloor();
    if (!keepSearch) ui.floorToggle.focus({ preventScroll: true });
  }
}

function renderFind() {
  renderFindConnection();
  ui.clearSearch.hidden = !ui.search.value;
  if (state.mode !== "find") {
    ui.findPanel.hidden = true;
    ui.mapSeatCode.hidden = true;
    return;
  }
  const seat = state.seats.find(entry => entry.id === state.selectedId);
  const area = seat ? legacyArea(seat.areaId) : null;
  const floor = requestedFloor(state.query);
  const hasFloorPlan = floor === state.floor;
  ui.mapPanel.hidden = false;
  ui.mapSeatCode.hidden = !seat;
  ui.mapSeatCode.textContent = seat?.code ?? "";
  ui.findPanel.hidden = ui.searchMessage.hidden && (seat ? !area : !state.query || hasFloorPlan);
  renderSeatInspector();
  if (seat) {
    ui.result.replaceChildren();
    if (area) ui.result.append(element("p", "result-landmark", `${area.label} · ${area.landmark}`));
    return;
  }
  if (floor) {
    ui.result.replaceChildren();
    if (!hasFloorPlan) ui.result.append(element("p", "empty-copy", `${floor}층 도면이 아직 없습니다.`));
    return;
  }

  if (state.query) renderSeatMatches(state.query);
  else ui.result.replaceChildren();
}

function renderSeatMatches(query) {
  const matches = findMatches(query);
  const numbered = /^([1-9]\d*)([NS])(\d+)$/.exec(query);
  const ready = seatSync.status === "ready" || seatSync.records.has(state.floor);
  if (!matches.length && !ready) {
    ui.result.replaceChildren(element("p", "empty-copy", syncSearchMessage()));
    return;
  }
  ui.result.replaceChildren();
  const missingNumber = numbered && !matches.some(seat => codeKey(seat.code) === query);
  if (missingNumber || !matches.length) {
    ui.result.append(element("p", "empty-copy", `${query} 좌석을 찾을 수 없습니다.`));
  }
  if (matches.length) {
    const summary = missingNumber ? `비슷한 번호 ${matches.length}석` : `검색 결과 ${matches.length}석`;
    ui.result.append(element("p", "list-summary", summary), seatList(matches, selectSearchResult));
  }
  if (missingNumber && numbered[1] === state.floor) {
    const otherSide = numbered[2] === "N" ? "S" : "N";
    const otherCode = state.floor + otherSide + numbered[3];
    const other = state.seats.find(seat => codeKey(seat.code) === otherCode);
    if (other) {
      ui.result.append(element("p", "list-summary", `${otherSide} 구역의 같은 번호`), seatList([other], seat =>
        selectSearchResult(seat, { fillInput: !/^\d+$/.test(codeKey(ui.search.value)) })));
    }
  }
}

function presentQuery(query) {
  const floor = requestedFloor(query);
  if (floor) setActiveFloor(floor);
  if (floor === state.floor) sheetExpanded = false;
  state.query = query;
  state.selectedId = null;
  renderFind();
  renderPins();
  if (floor === state.floor) mapView.fit();
}

function hasActiveEditorTool() {
  return Boolean(state.draft || state.spotEdit || state.layoutEdit || state.batch || state.photoEdit);
}

function canLeaveSeatDraft() {
  const draft = state.draft;
  if (!draft) return true;
  if (!draft.original && !draft.keepZone && !draft.needsSelection && !state.confirming &&
      draft.autoSuggestedSuffix === ui.register.value) return true;
  const original = draft.original;
  return Boolean(original && !state.confirming && !draft.needsSelection && !draft.pickedSpot && original.zone === draft.zone &&
    ui.register.value === original.code.slice(original.zone.length));
}

function renderEditorNavigation() {
  const editing = state.mode === "register" && seatSync.canEdit;
  const layout = state.layoutEdit;
  const tool = Boolean(state.spotEdit || state.batch || state.photoEdit || layout?.action || layout?.properties);
  const locked = tool || !canLeaveSeatDraft();
  const nav = byId("editor-workspace-nav");
  nav.hidden = !editing || tool || Boolean(state.draft && !state.draft.id);
  const registerTab = byId("register-tab");
  registerTab.setAttribute("aria-pressed", String(!layout));
  layoutUI.toggle.setAttribute("aria-pressed", String(Boolean(layout)));
  registerTab.disabled = layoutUI.toggle.disabled = state.busy || locked;
  ui.mode.disabled = state.busy || (editing && locked);
  byId("guide-title").textContent = editing ? "편집할 층" : "층별 안내";
  byId("editor-seat-guide").hidden = !editing || Boolean(layout || tool || state.draft);
  ui.editorMore.hidden = !editing || Boolean(state.draft || state.spotEdit || state.photoEdit || layout?.action || layout?.properties);
  if (ui.editorMore.hidden) ui.editorMore.open = false;
  document.body.classList.toggle("editor-task-active", editing && Boolean(tool || state.draft));
}

function switchEditorWorkspace(wantLayout) {
  if (state.mode !== "register" || !seatSync.canEdit || state.busy || state.spotEdit || state.batch ||
      state.photoEdit || state.layoutEdit?.action || state.layoutEdit?.properties || !canLeaveSeatDraft() ||
      Boolean(state.layoutEdit) === wantLayout) return;
  const seat = inspectorSelection().seat;
  ui.editorMore.open = false;
  state.draft = null;
  state.layoutEdit = null;
  state.selectedId = seat?.id ?? null;
  showMessage(ui.registerMessage, "");
  if (wantLayout) {
    resetLayoutEditor();
    const desk = deskForRegistration(seat);
    if (desk) rememberLayoutSelection(state.layoutEdit, [{ kind: "desk", id: desk.id }]);
    else if (seat) {
      const id = claimedSpotId(seat, allSeatSpots());
      if (id) rememberLayoutSelection(state.layoutEdit, [{ kind: "seat", id }]);
    }
  } else if (seat) {
    editSeat(seat);
    return;
  }
  presentLayoutChange();
  ui.canvas.focus({ preventScroll: true });
}

function renderRegister() {
  const { draft, spotEdit, confirming, layoutEdit, batch, photoEdit } = state;
  const editing = state.mode === "register" && seatSync.canEdit;
  const awaitingSpot = Boolean(draft?.areaId || draft?.needsSelection);
  const removing = spotEdit?.mode === "remove";
  const removal = removing ? spotEdit.removal : null;
  const paused = editing && !layoutEdit && !batch && !photoEdit && !spotEdit && !confirming && pausedSeatNumberDraft();
  ui.restoreNumberDraft.hidden = !paused;
  if (paused) ui.restoreNumberDraft.textContent = `${paused.zone}${paused.value} 이전 입력 이어쓰기`;
  document.body.classList.toggle("is-point-entry", editing && !confirming);
  document.body.classList.toggle("is-placing-spot", spotEdit?.mode === "add");
  ui.registerPanel.hidden = state.mode !== "register" || Boolean(layoutEdit || batch || photoEdit) ||
    (!draft && !paused && ui.registerMessage.hidden);
  ui.registeredPanel.hidden = !editing || Boolean(layoutEdit || photoEdit || batch || spotEdit || (draft && !(draft.needsSelection && draft.id)));
  ui.registerHeading.hidden = !draft;
  ui.registerTitle.textContent = confirming ? "삭제 확인" : draft?.requestLocationChange ? "좌석 위치 변경" : draft?.needsSelection ? "좌석 다시 선택" :
    awaitingSpot ? "좌석 점 지정 필요" : draft?.id ? "좌석 수정" : "번호 입력";
  ui.mapTitle.hidden = !spotEdit;
  ui.mapTitle.textContent = removing ? "좌석 점 삭제" : "좌석 점 추가";
  ui.spotTools.hidden = !editing || hasActiveEditorTool();
  ui.startSpotRemoval.hidden = ui.spotTools.hidden;
  ui.spotActions.hidden = !spotEdit;
  ui.saveSpot.disabled = state.busy || !(removing ? removal : spotEdit?.point);
  ui.saveSpot.textContent = removing ? "이 좌석 삭제" : "이 위치에 추가";
  ui.saveSpot.classList.toggle("button-danger", removing);
  ui.saveSpot.classList.toggle("button-primary", !removing);
  const codes = removal?.seats.map(seat => seat.code).join(", ");
  showMessage(ui.spotReview, [codes && `함께 삭제될 번호 ${codes}`, deskUnlinkNotice(removal?.deskIds)].filter(Boolean).join(" · "));
  renderFloorPicker();
  renderLayoutEditor();
  renderBatchEntry();
  renderPhotoReview();
  renderFloorUndo();
  if (state.mode === "register") renderSeatInspector();
  renderEditorNavigation();
  ui.registerForm.hidden = !draft || confirming;
  ui.confirm.hidden = !confirming;
  if (!draft) return;
  const { zones } = floors.get(state.floor);
  if (ui.registerPrefix.options[0]?.value !== zones[0]) {
    ui.registerPrefix.replaceChildren(...zones.map(zone => new Option(zone, zone)));
  }
  ui.registerPrefix.value = draft.zone;
  renderEditorZoneToggle(ui.registerZoneToggle, draft.zone);
  renderSaveButton();
  ui.save.disabled = state.busy || awaitingSpot;
  ui.changeLocation.hidden = !draft.id || Boolean(draft.areaId || draft.needsSelection || draft.requestLocationChange);
  ui.changeLocation.disabled = state.busy;
  ui.showDelete.hidden = Boolean(draft.needsSelection || draft.requestLocationChange) || (!draft.id && !removableSpot(draft));
  ui.showDelete.textContent = draft.id ? "번호 삭제" : "좌석 점 삭제";
}

function renderRegistered() {
  ui.count.textContent = `${state.seats.length}석`;
  if (state.mode !== "register" || !seatSync.canEdit || seatSync.records.get(state.floor)?.public) {
    ui.registeredList.replaceChildren();
    return;
  }
  if (!ui.registeredPanel.open) return;
  ui.registeredList.replaceChildren(state.seats.length ? seatList(state.seats, editSeat, state.draft?.id ?? state.selectedId) :
    element("p", "empty-copy", "등록된 좌석이 없습니다."));
}

let recentRegistrationTimer;
function markRecentRegistration(id) {
  window.clearTimeout(recentRegistrationTimer);
  state.recentSeatId = id;
  recentRegistrationTimer = window.setTimeout(() => {
    if (state.recentSeatId !== id) return;
    state.recentSeatId = null;
    renderPins();
  }, 15000);
}

function renderPins() {
  const photoLayout = photoPreviewLayout();
  const layout = photoLayout ?? state;
  const placement = visibleLayoutPlacement();
  const floorSpots = allSeatSpots(layout);
  const points = placement ? floorSpots.map(spot => ({ ...spot, ...placement.spots.get(spot.id) })).concat(placement.newSpots) : floorSpots;
  const selected = layout.seats.find(seat => seat.id === state.selectedId);
  const searching = state.mode === "find";
  const editing = Boolean(state.layoutEdit);
  const area = legacyArea(searching ? selected?.areaId : state.draft?.areaId);
  ui.landmarkLegend.hidden = !area;
  mapView.setLandmarkArea(area);
  const visibleSeats = layout.seats;
  const pointSeats = visibleSeats.filter(seat => !seat.areaId)
    .map(seat => placement?.seats.has(seat.id) ? { ...seat, ...placement.seats.get(seat.id) } : seat);
  const pointDraft = state.draft?.areaId || state.draft?.needsSelection ? null : state.draft;
  let targets = [];
  const removing = state.spotEdit?.mode === "remove";
  if (!state.confirming && !state.photoEdit) {
    targets = points;
    if (!removing && !editing) {
      const occupied = new Set(pointSeats.filter(seat => seat.id !== pointDraft?.id).map(seat => claimedSpotId(seat, points)));
      targets = points.filter(spot => !occupied.has(spot.id));
    }
  }
  const pickTouchSeats = !state.confirming && !state.photoEdit && state.spotEdit?.mode !== "add" &&
    !(editing && (state.layoutEdit.action || state.layoutEdit.properties || state.layoutEdit.region));
  const showTargets = searching ? !selected && (seatSync.status === "ready" || seatSync.records.has(state.floor)) : !editing;
  ui.unregisteredKey.hidden = !searching || !showTargets || targets.length === 0;
  mapView.setSeatLayout(points, targets, showTargets, pickTouchSeats);
  mapView.setPhotoReference(state.photoEdit && !photoLayout ? state.photoEdit : null);
  if (photoLayout) mapView.setFloorParts(activeFloorParts(photoLayout), []);
  else renderLayoutDrawing(placement);
  const preview = state.spotEdit?.point;
  const label = removing ? "삭제 위치" : "추가 위치";
  const markerDraft = preview ? { ...preview, removal: removing, label: `${preview.zone} ${label}` } : pointDraft;
  const activeId = editing ? selectedLayoutRegistration(floorSpots)?.id : state.selectedId;
  const recentId = !searching && !editing && !state.spotEdit && !state.photoEdit && !state.draft ? state.recentSeatId : null;
  mapView.setMarkers(pointSeats, activeId, markerDraft, (id, input) => {
    if (state.photoEdit) {
      const position = visibleSeats.find(seat => seat.id === id);
      if (position) pickPhotoPoint(position);
      return;
    }
    if (state.batch) {
      showMessage(batchUI.message, "미등록 좌석 점을 선택해 주세요.", "error");
      return;
    }
    const seat = state.seats.find(item => item.id === id);
    if (!seat) return;
    if (state.mode === "find") chooseFindSeat(seat, { showWholeFloor: false });
    else if (state.layoutEdit) pickRegisteredLayoutSeat(seat);
    else if (state.spotEdit?.mode === "remove" && !state.busy) {
      const activePoints = allSeatSpots();
      const spotId = claimedSpotId(seat, activePoints);
      const spot = activePoints.find(item => item.id === spotId);
      previewSpotRemoval(spot ?? { x: seat.x, y: seat.y, zone: seat.zone, legacySeatId: seat.id });
    } else editSeat(seat, input);
  }, recentId, searching);
  globalThis.seatReview?.sync();
}

function changeMode(mode, selectedSeat = null) {
  const registering = mode === "register";
  if ((state.busy && (registering || seatSync.canEdit)) || state.mode === mode || (registering && !seatSync.canEdit)) return;
  recordSeatSearch(null);
  const previousSeat = registering ? selectedSeat : inspectorSelection().seat;
  resetViewerLookup();
  pendingSeatSearch = null;
  sheetExpanded = false;
  state.mode = mode;
  state.recentSeatId = null;
  if (!registering && seatSync.canEdit) setSeatEditor(false);
  state.draft = null;
  state.spotEdit = null;
  state.layoutEdit = null;
  state.batch = null;
  state.photoEdit = null;
  state.confirming = false;
  state.selectedId = previousSeat?.id ?? null;
  state.query = "";
  document.body.dataset.mode = mode;
  const actionLabel = registering ? "편집 종료하고 자리 찾기로 돌아가기" : "좌석 편집";
  ui.mode.setAttribute("aria-label", actionLabel);
  ui.mode.title = actionLabel;
  if (registering) ui.mode.removeAttribute("aria-haspopup");
  else ui.mode.setAttribute("aria-haspopup", "dialog");
  ui.modeLabel.textContent = registering ? "편집 종료" : "편집";
  ui.mode.querySelector(".icon").className = `icon ${registering ? "icon-close" : "icon-lock"}`;
  ui.searchForm.hidden = registering;
  ui.registerPageTitle.hidden = !registering;
  ui.registeredPanel.hidden = !registering;
  ui.mapPanel.hidden = false;
  ui.mapFooter.hidden = !registering;
  // A private number can only reappear after the public lookup validates it.
  ui.search.value = "";
  showMessage(ui.searchMessage, "");
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  ui.search.removeAttribute("aria-invalid");
  setFloorMenu(false);
  renderFind();
  renderRegister();
  renderRegistered();
  renderPins();
  renderSeatSync();
  mapView.fit();
  if (!registering) {
    if (deferredFindAddress) restoreFindAddress();
    else {
      rememberFindAddress("", { replace: true });
      if (previousSeat && seatSync.records.get(state.floor)?.public) refreshViewerSelection(previousSeat.id, true);
    }
  }
  (registering || smallScreen.matches ? ui.canvas : ui.search).focus({ preventScroll: true });
}

function focusArea(area) {
  const { x, y, width, height } = area.bounds;
  mapView.focusBounds({ x: x - 220, y: y - 160, width: width + 440, height: height + 320 });
}

function focusRegister(pointerType) {
  if (pointerType === "map") {
    ui.canvas.focus({ preventScroll: true });
    return;
  }
  if (pointerType === "touch" || (pointerType === "list" && smallScreen.matches)) {
    ui.register.scrollIntoView({ block: "center", behavior: reducedMotion.matches ? "instant" : "smooth" });
    return;
  }
  ui.register.focus({ preventScroll: true });
  if (state.draft?.autoSuggestedSuffix === ui.register.value) ui.register.select();
  else ui.register.setSelectionRange(ui.register.value.length, ui.register.value.length);
}

function clearRegisterMessage() {
  ui.register.removeAttribute("aria-invalid");
  showMessage(ui.registerMessage, "");
}

function selectDraft(location, value, pointerType) {
  state.recentSeatId = null;
  state.draft = location;
  state.confirming = false;
  state.selectedId = null;
  ui.register.value = value;
  ui.register.inputMode = value !== location.autoSuggestedSuffix && /\D/.test(value.normalize("NFKC")) ? "text" : "numeric";
  rememberSeatNumberDraft();
  clearRegisterMessage();
  showMessage(ui.spotMessage, "");
  renderRegister();
  renderRegistered();
  renderPins();
  focusRegister(pointerType);
}

function deskSeatAt(point) {
  const desk = layoutPartAt(mapView.plan.guideParts(activeFloorParts()), mapView.plan.toBoard(point), 0);
  if (desk?.kind !== "desk" || !desk.spotId) return null;
  const points = allSeatSpots();
  const spot = points.find(item => item.id === desk.spotId);
  return spot && { spot, seat: state.seats.find(item => claimedSpotId(item, points) === spot.id) };
}

function pickSeatLocation(point, pointerType) {
  if (state.mode === "find") {
    const hit = mapView.touchSeatAt(point);
    let seat = hit && state.seats.find(entry => entry.id === hit.point.id);
    if (!seat) seat = deskSeatAt(point)?.seat;
    if (seat) chooseFindSeat(seat, { showWholeFloor: false });
    return;
  }
  if (!seatSync.canEdit || state.busy || state.confirming) return;
  if (state.photoEdit) {
    pickPhotoPoint(point);
    return;
  }
  if (state.layoutEdit) {
    pickLayoutLocation(point, pointerType);
    return;
  }
  if (state.spotEdit?.mode === "add") {
    previewSpot(point, pointerType);
    return;
  }
  let spot = mapView.seatTargetAt(point);
  if (!spot && !state.batch && !state.spotEdit) {
    const desk = deskSeatAt(point);
    if (desk?.seat) return editSeat(desk.seat, pointerType);
    spot = desk?.spot;
  }
  if (!spot) {
    if (state.draft && !state.batch && !state.spotEdit) closeDraft("", true);
    return;
  }
  if (state.batch) {
    void registerBatchSpot(spot);
    return;
  }
  if (state.spotEdit?.mode === "remove") {
    previewSpotRemoval(spot, pointerType);
    return;
  }
  const previous = state.draft;
  const { id: spotId, x, y } = spot;
  if (previous && !previous.needsSelection && (previous.spotId === spotId ||
      (!previous.pickedSpot && previous.original && claimedSpotId(previous.original, allSeatSpots()) === spotId))) return;
  if (!previous?.needsSelection && !previous?.requestLocationChange && !previous?.areaId) {
    const draft = { id: null, pickedSpot: true, spotId, x, y, zone: spot.zone, autoSuggestedSuffix: suggestedSeatSuffix(spot.zone, spot) };
    selectDraft(draft, draft.autoSuggestedSuffix, pointerType);
    return;
  }
  const original = previous?.original;
  const current = previous?.needsSelection && original && state.seats.find(seat => seat.id === original.id);
  if (current && (previous.createFromDeleted || !sameSeatRecord(current, original))) {
    requestDraftSelection(previous, ui.register.value, current);
    return;
  }
  const createFromDeleted = previous?.createFromDeleted || Boolean(previous?.needsSelection && original && !current);
  const keepZone = Boolean(previous?.id || previous?.keepZone);
  const zone = keepZone ? previous.zone : spot.zone;
  const draft = { id: createFromDeleted ? null : previous?.id ?? null, original, createFromDeleted, pickedSpot: true, spotId, x, y, zone, keepZone };
  if (previous.checkpointKey) draft.checkpointKey = previous.checkpointKey;
  if (draft.id) draft.requestLocationChange = true;
  if (previous.autoSuggestedSuffix === ui.register.value) draft.autoSuggestedSuffix = suggestedSeatSuffix(zone, spot);
  selectDraft(draft, draft.autoSuggestedSuffix ?? ui.register.value, pointerType);
  if (draft.id) showMessage(ui.registerMessage, "선택한 의자로 위치를 변경하려면 저장하세요.");
}

function startSeatLocationChange(draft = state.draft) {
  if (!draft?.original || !draft.id || !seatSync.canEdit || state.busy || state.confirming) return;
  selectDraft({ original: draft.original, id: draft.id, zone: draft.zone, keepZone: true,
    needsSelection: true, requestLocationChange: true }, ui.register.value, "map");
  showMessage(ui.spotMessage, "이 번호를 옮길 빈 의자를 선택하세요.");
}

function editSeat(seat, source = "list") {
  if (state.busy || state.confirming || state.spotEdit || state.layoutEdit || state.batch || state.photoEdit) return;
  if (state.draft?.needsSelection && state.draft.original?.id === seat.id) {
    const { zone } = state.draft;
    const value = ui.register.value;
    if (state.draft.requestLocationChange) {
      startSeatLocationChange({ ...seat, original: { ...seat }, zone });
      return;
    }
    selectDraft({ ...seat, original: { ...seat }, zone, keepZone: true }, value, source);
    showMessage(ui.registerMessage, `현재 번호(${seat.code})를 선택했습니다. 입력한 번호를 확인한 뒤 저장하세요.`);
    return;
  }
  if (state.draft?.needsSelection || state.draft?.requestLocationChange) {
    showMessage(ui.registerMessage, "다른 등록 좌석으로 전환하려면 현재 작업을 취소하세요.");
    return;
  }
  if (state.draft?.id === seat.id) return;
  const area = legacyArea(seat.areaId);
  if (source === "list") {
    if (area) focusArea(area);
    else mapView.focus(seat);
  }
  if (!seatSync.canEdit) {
    state.selectedId = seat.id;
    renderRegistered();
    renderPins();
    return;
  }
  selectDraft({ ...seat, original: { ...seat } }, seat.code.slice(seat.zone.length), source);
}

function closeDraft(message = "", keepCheckpoint = false) {
  if (!keepCheckpoint) clearSeatNumberDraft();
  state.draft = null;
  state.confirming = false;
  ui.register.value = "";
  ui.register.removeAttribute("aria-invalid");
  showMessage(ui.registerMessage, message, message ? "success" : "");
  showMessage(ui.spotMessage, "");
  renderRegister();
  renderRegistered();
  renderPins();
  ui.canvas.focus({ preventScroll: true });
}

function renderSaveButton() {
  const saving = Boolean(state.busy && state.draft?.pendingSave && !state.confirming);
  ui.save.textContent = saving ? "저장 중…" : state.draft?.id ? "변경 저장" : "저장";
  ui.save.setAttribute("aria-busy", String(saving));
}

function setBusy(value) {
  state.busy = value;
  if (!value && state.mode === "register" && seatSync.canEdit === false) changeMode("find");
  ui.registerPrefix.disabled = value;
  ui.registerZoneToggle.disabled = value;
  ui.register.readOnly = value;
  ui.restoreNumberDraft.disabled = value;
  ui.save.disabled = value || Boolean(state.draft?.areaId || state.draft?.needsSelection);
  renderSaveButton();
  ui.deleteSeat.disabled = value;
  ui.showDelete.disabled = value;
  ui.cancelEdit.disabled = value;
  ui.changeLocation.disabled = value;
  ui.cancelDelete.disabled = value;
  ui.startSpot.disabled = value;
  ui.startSpotRemoval.disabled = value;
  const point = state.spotEdit?.point;
  ui.saveSpot.disabled = value || !point || (state.spotEdit.mode === "remove" && !resolveSpotRemoval(point));
  ui.cancelSpot.disabled = value;
  renderFloorPicker();
  renderLayoutEditor();
  renderBatchEntry();
  renderPhotoReview();
  renderSeatSync();
  renderEditorNavigation();
  globalThis.seatReview?.sync();
}

function removableSpot(draft) {
  if (!draft || draft.id) return null;
  return state.customSpots.find(spot => spot.id === draft.spotId);
}

function spotAlreadyMarked(point, seats, points) {
  const radius = 14;
  return Boolean(nearestSeatSpot(points, point, radius)) ||
    seats.some(seat => !seat.areaId && Math.hypot(seat.x - point.x, seat.y - point.y) <= radius);
}

function deskIdsForSpots(layout, spotIds) {
  return activeFloorParts(layout).filter(part => part.kind === "desk" && spotIds.has(part.spotId)).map(part => part.id);
}

function deskUnlinkNotice(ids) {
  return ids?.length ? `표시한 책상 ${ids.length}개의 좌석 연결이 해제됩니다.` : "";
}

function resolveSpotRemoval(point, layout = state) {
  if (!point) return null;
  const points = allSeatSpots(layout);
  if (point.legacySeatId) {
    const seat = layout.seats.find(item => item.id === point.legacySeatId);
    if (!seat || seat.areaId) return null;
    const id = claimedSpotId(seat, points);
    return points.some(spot => spot.id === id) ? null : { spot: null, seats: [seat], deskIds: [] };
  }
  const spot = points.find(item => item.id === point.id);
  if (!spot) return null;
  const seats = layout.seats.filter(seat => claimedSpotId(seat, points) === spot.id);
  return { spot, seats, deskIds: deskIdsForSpots(layout, new Set([spot.id])) };
}

function previewSpot(point, pointerType) {
  const position = { x: Math.round(point.x), y: Math.round(point.y) };
  const zone = mapView.plan.floorZone(position);
  let message = "";
  if (!zone) message = "도면 밖입니다.";
  else message = newSpotPlacementError(position, state);

  state.spotEdit.point = message ? null : { ...position, zone };
  showMessage(ui.spotMessage, message, message ? "error" : "");
  renderRegister();
  renderPins();
  if (!message && pointerType === "keyboard") ui.saveSpot.focus({ preventScroll: true });
}

function previewSpotRemoval(point, pointerType) {
  const removal = resolveSpotRemoval(point);
  state.spotEdit.removal = removal;
  state.spotEdit.point = removal ? point : null;
  showMessage(ui.spotMessage, removal ? "" : "삭제할 좌석 점을 다시 선택하세요.", removal ? "" : "error");
  renderRegister();
  renderPins();
  if (removal && pointerType === "keyboard") ui.saveSpot.focus({ preventScroll: true });
}

function spotEditButton(mode) {
  return mode === "remove" ? ui.startSpotRemoval : ui.startSpot;
}

function finishSpotEdit(message = "") {
  const mode = state.spotEdit?.mode;
  state.spotEdit = null;
  showMessage(ui.spotMessage, message);
  renderRegister();
  renderRegistered();
  renderPins();
  if (!state.busy) spotEditButton(mode).focus({ preventScroll: true });
}

function startSpotEdit(mode) {
  if (state.mode !== "register" || !seatSync.canEdit || state.draft || state.spotEdit || state.layoutEdit || state.busy) return;
  state.spotEdit = { mode, point: null };
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  renderRegister();
  renderPins();
  ui.canvas.focus({ preventScroll: true });
}

ui.startSpot.addEventListener("click", () => startSpotEdit("add"));
ui.startSpotRemoval.addEventListener("click", () => startSpotEdit("remove"));
ui.cancelSpot.addEventListener("click", () => finishSpotEdit());
ui.saveSpot.addEventListener("click", async () => {
  const edit = state.spotEdit;
  if (!edit?.point || state.busy) return;
  const { mode, point } = edit;
  const removing = mode === "remove";
  const previewedRemoval = edit.removal;
  if (removing && !previewedRemoval) return;
  setBusy(true);
  try {
    const { error } = await updateSeatData(layout => {
      if (removing) {
        const removal = resolveSpotRemoval(point, layout);
        if (!removal || JSON.stringify(removal) !== JSON.stringify(previewedRemoval)) {
          return { error: "좌석 정보가 바뀌었습니다. 삭제할 좌석을 다시 확인하세요." };
        }
        applySpotRemoval(layout, removal);
      } else {
        const problem = newSpotPlacementError(point, layout);
        if (problem) return { error: problem };
        layout.customSpots.push({ id: `manual-${crypto.randomUUID()}`, ...point });
      }
    });
    if (error) {
      refreshSeatData();
      if (removing) Object.assign(edit, { point: null, removal: null });
      showMessage(ui.spotMessage, error, "error");
      renderRegister();
      renderRegistered();
      renderPins();
    } else {
      finishSpotEdit(removing ? "선택한 좌석을 삭제했습니다." : "좌석 점을 추가했습니다.");
    }
  } catch {
    showMessage(ui.spotMessage, "좌석 점을 반영할 수 없습니다. 공유 저장 연결을 확인하세요.", "error");
  } finally {
    setBusy(false);
    if (!state.spotEdit) spotEditButton(mode).focus({ preventScroll: true });
  }
});

ui.mode.addEventListener("click", () => {
  if (state.mode === "register") changeMode("find");
  else requestEditorEntry();
});
ui.editorMore.addEventListener("keydown", event => {
  if (event.key !== "Escape" || !ui.editorMore.open) return;
  ui.editorMore.open = false;
  ui.editorMore.querySelector("summary").focus({ preventScroll: true });
});
function isMobileFloorPress(event) {
  return event.pointerType === "touch" || mobileLayoutScreen.matches;
}
keepInputFocusOnPress(ui.floorPicker, ui.search, isMobileFloorPress);
ui.floorToggle.addEventListener("click", () => setFloorMenu(ui.floorList.hidden));
ui.floorPicker.addEventListener("keydown", event => {
  if (event.key === "Escape" && !ui.floorList.hidden) {
    event.preventDefault();
    setFloorMenu(false);
    ui.floorToggle.focus({ preventScroll: true });
    return;
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key) || ui.floorToggle.disabled) return;
  event.preventDefault();
  setFloorMenu(true);
  const options = Array.from(ui.floorList.querySelectorAll(".floor-option"));
  const current = options.indexOf(document.activeElement);
  const direction = event.key === "ArrowDown" ? 1 : -1;
  const next = current < 0 ? (direction === 1 ? 0 : options.length - 1) : (current + direction + options.length) % options.length;
  options[next]?.focus();
});
ui.floorPicker.addEventListener("focusout", event => {
  if (!ui.floorPicker.contains(event.relatedTarget)) setFloorMenu(false);
});
ui.search.addEventListener("blur", event => {
  if (!ui.floorList.hidden && !ui.floorPicker.contains(event.relatedTarget)) setFloorMenu(false);
});
ui.search.addEventListener("keydown", event => {
  if (event.key !== "Escape" || ui.floorList.hidden || event.isComposing) return;
  setFloorMenu(false);
  event.preventDefault();
});
ui.search.addEventListener("input", () => {
  if (!ui.floorList.hidden) setFloorMenu(false);
});
document.addEventListener("pointerdown", event => {
  if (!ui.floorList.hidden && !ui.floorPicker.contains(event.target)) setFloorMenu(false);
});

function waitForSeatSearch(query, action = "input") {
  pendingSeatSearch = query && seatSync.status !== "ready" && !seatSync.records.has(state.floor) ?
    { query, action, floor: state.floor, x: mapView.center.x, y: mapView.center.y, zoom: mapView.zoom } : null;
}

function showSeatSearch(query, action = "input", { showWholeFloor = true, focusMap = true } = {}) {
  if (state.mode === "find" && seatSync.records.get(state.floor)?.public) {
    const { zoom, center: { x, y } } = mapView;
    if (waitForViewerSeat({ code: query }, () => showSeatSearch(query, action, {
      showWholeFloor: showWholeFloor && zoom === mapView.zoom && x === mapView.center.x && y === mapView.center.y,
      focusMap: focusMap && ui.searchForm.contains(document.activeElement)
    }), action === "input")) return;
  }
  const matches = requestedFloor(query) ? [] : findMatches(query);
  const exact = matches.length && codeKey(matches[0].code) === query ? matches[0] : null;
  if (!exact || action === "input") {
    const kind = exact ? "search" : seatSync.status === "ready" ? "search_miss" : null;
    recordSeatSearch(kind, query, action === "input");
  }
  if (action !== "input") {
    const submitting = action === "submit";
    if (exact) {
      selectSearchResult(exact, { showWholeFloor, focusMap: submitting && focusMap, fillInput: false });
      return;
    }
    // A completed search, including a miss, no longer represents the previously selected seat.
    if (!pendingSeatSearch) rememberFindAddress("", { results: { query, input: ui.search.value, scroll: 0 } });
    presentQuery(query);
    if (submitting && matches.length && smallScreen.matches && focusMap) ui.search.focus({ preventScroll: true });
  } else if (exact) {
    state.query = query;
    locateSeat(exact, { fillInput: false, showWholeFloor: showWholeFloor && state.selectedId !== exact.id });
  } else {
    presentQuery(/^[1-9]\d*[NS]\d/.test(query) ? query : "");
  }
}

function clearFindSearch() {
  resetViewerLookup();
  recordSeatSearch(null);
  pendingSeatSearch = null;
  pendingFindAddress = null;
  sheetExpanded = false;
  ui.search.value = "";
  ui.search.removeAttribute("aria-invalid");
  showMessage(ui.searchMessage, "");
  presentQuery("");
  rememberFindAddress();
  mapView.fit();
}

function updateSearchInput() {
  // A mobile keyboard can keep the last digits in composition until Search is pressed.
  // Preview the current value without replacing the text or moving the caret.
  ui.search.removeAttribute("aria-invalid");
  pendingFindAddress = null;
  showMessage(ui.searchMessage, "");
  const query = currentSeatSearch();
  if (!ui.search.value) {
    clearFindSearch();
    return;
  }
  if (requestedFloor(query)) {
    resetViewerLookup();
    recordSeatSearch(null);
    pendingSeatSearch = null;
    presentQuery(query);
    return;
  }
  const floor = seatPrefix.exec(query)?.[1];
  if (floor) setActiveFloor(floor);
  waitForSeatSearch(query);
  showSeatSearch(query);
}
ui.search.addEventListener("input", updateSearchInput);
ui.search.addEventListener("compositionend", updateSearchInput);
function changeSearchZone() {
  renderSearchZoneToggle();
  if (/^\d+$/.test(codeKey(ui.search.value))) {
    const query = currentSeatSearch();
    pendingFindAddress = null;
    ui.search.removeAttribute("aria-invalid");
    showMessage(ui.searchMessage, "");
    waitForSeatSearch(query, "zone");
    showSeatSearch(query, "zone");
  }
  history.replaceState({ ...history.state, findSide: ui.searchZone.value }, "");
}
ui.searchZone.addEventListener("change", changeSearchZone);
function keepInputFocusOnPress(button, input, applies = () => true) {
  // Let click activate the button without dismissing the keyboard during the press.
  const keepFocus = event => {
    if (event.button === 0 && document.activeElement === input && applies(event)) event.preventDefault();
  };
  button.addEventListener("pointerdown", keepFocus);
  button.addEventListener("mousedown", keepFocus);
}
keepInputFocusOnPress(ui.searchZoneToggle, ui.search);
ui.searchZoneToggle.addEventListener("click", () => {
  ui.searchZone.value = ui.searchZone.value === "N" ? "S" : "N";
  changeSearchZone();
});
ui.search.addEventListener("keydown", event => {
  if (event.isComposing || event.key !== "ArrowDown") return;
  const first = ui.result.querySelector(".seat-row");
  if (first) {
    event.preventDefault();
    first.focus();
  }
});
ui.result.addEventListener("keydown", event => {
  const row = event.target.closest(".seat-row");
  if (!row || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const rows = Array.from(ui.result.querySelectorAll(".seat-row"));
  const next = rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) next.focus();
  else if (event.key === "ArrowUp") ui.search.focus();
});
document.addEventListener("keydown", event => {
  if (event.key !== "/" || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
      event.isComposing || state.mode !== "find" || document.querySelector("dialog[open]") ||
      event.target.isContentEditable || event.target.closest?.("input, textarea, select")) return;
  event.preventDefault();
  ui.search.focus();
});
ui.searchForm.addEventListener("submit", event => {
  event.preventDefault();
  pendingFindAddress = null;
  const query = currentSeatSearch();
  if (!query) {
    resetViewerLookup();
    ui.search.setAttribute("aria-invalid", "true");
    showMessage(ui.searchMessage, "좌석 번호 또는 층을 입력하세요.", "error");
    presentQuery("");
    ui.search.focus();
  } else {
    ui.search.removeAttribute("aria-invalid");
    showMessage(ui.searchMessage, "");
    const floorQuery = requestedFloor(query);
    if (floorQuery && floors.has(floorQuery)) {
      chooseFloor(floorQuery);
      return;
    }
    const floor = seatPrefix.exec(query)?.[1];
    if (floor) setActiveFloor(floor);
    waitForSeatSearch(query, "submit");
    showSeatSearch(query, "submit");
  }
});

function setSearchKeyboard(mode) {
  ui.search.inputMode = mode;
  const numeric = mode === "numeric";
  ui.searchKeyboard.textContent = numeric ? "ABC" : "123";
  ui.searchKeyboard.setAttribute("aria-label", numeric ? "문자 키보드로 전환" : "숫자 키패드로 전환");
}

keepInputFocusOnPress(ui.searchKeyboard, ui.search);
ui.searchKeyboard.addEventListener("click", () => {
  const { selectionStart, selectionEnd, selectionDirection } = ui.search;
  if (document.activeElement === ui.search) ui.search.blur();
  setSearchKeyboard(ui.search.inputMode === "numeric" ? "text" : "numeric");
  ui.search.focus({ preventScroll: true });
  ui.search.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
});
ui.clearSearch.addEventListener("click", () => {
  setSearchKeyboard("numeric");
  clearFindSearch();
  ui.search.focus();
});

function setDraftZone(zone) {
  if (!state.draft || state.busy || state.confirming) return;
  if (state.draft.autoSuggestedSuffix === ui.register.value && zone !== state.draft.zone) {
    const spot = allSeatSpots().find(item => item.id === state.draft.spotId);
    state.draft.autoSuggestedSuffix = suggestedSeatSuffix(zone, spot);
    const input = ui.register;
    if (input.value !== state.draft.autoSuggestedSuffix) {
      const { selectionStart: start, selectionEnd: end, selectionDirection } = input;
      const allSelected = start === 0 && end === input.value.length;
      input.value = state.draft.autoSuggestedSuffix;
      if (document.activeElement === input) {
        input.setSelectionRange(start, allSelected ? input.value.length : end, selectionDirection);
      }
    }
  }
  state.draft.zone = zone;
  state.draft.keepZone = true;
  ui.registerPrefix.value = zone;
  renderEditorZoneToggle(ui.registerZoneToggle, zone);
  renderPins();
}

function renderEditorZoneToggle(button, zone) {
  const next = floors.get(state.floor).zones.find(other => other !== zone);
  button.textContent = zone;
  button.setAttribute("aria-label", `좌석 번호 구역 ${zone}, ${next}로 전환`);
}

function bindEditorZoneToggle(button, input, select) {
  keepInputFocusOnPress(button, input);
  button.addEventListener("click", () => {
    if (button.disabled || select.disabled || select.options.length !== 2) return;
    select.selectedIndex = 1 - select.selectedIndex;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

function updateRegisterNumber(event) {
  if (event.isComposing || !state.draft || state.busy) return;
  delete state.draft.autoSuggestedSuffix;
  clearRegisterMessage();
  const value = codeText(ui.register.value);
  const prefix = seatPrefix.exec(value);
  if (prefix?.[1] !== state.floor) return;
  ui.register.value = value.slice(prefix[0].length);
  setDraftZone(prefix[1] + prefix[2]);
}

ui.register.addEventListener("focus", () => {
  if (state.draft?.autoSuggestedSuffix === ui.register.value) ui.register.select();
});
ui.register.addEventListener("input", updateRegisterNumber);
ui.register.addEventListener("compositionend", updateRegisterNumber);
bindEditorZoneToggle(ui.registerZoneToggle, ui.register, ui.registerPrefix);
ui.registerPrefix.addEventListener("change", () => {
  clearRegisterMessage();
  setDraftZone(ui.registerPrefix.value);
  rememberSeatNumberDraft();
  renderEditorNavigation();
});
ui.register.addEventListener("input", renderEditorNavigation);
ui.register.addEventListener("compositionend", renderEditorNavigation);
ui.register.addEventListener("input", rememberSeatNumberDraft);
ui.register.addEventListener("compositionend", rememberSeatNumberDraft);
ui.cancelEdit.addEventListener("click", () => closeDraft());
ui.restoreNumberDraft.addEventListener("click", () => resumeSeatNumberDraft(pausedSeatNumberDraft(), true));
ui.changeLocation.addEventListener("click", () => startSeatLocationChange());

function storeSeatNumber(layout, draft, code, zone, id) {
  const { seats } = layout;
  if (draft.needsSelection) return { error: "먼저 좌석을 다시 선택하세요." };
  if (draft.createFromDeleted && seats.some(seat => seat.id === draft.original?.id)) {
    return { error: "이전 등록이 복원되었습니다. 현재 번호를 다시 선택하세요.", reselect: true };
  }
  const index = seats.findIndex(seat => seat.id === draft.id);
  if (draft.id && index === -1) return { error: "이미 삭제된 좌석입니다. 새 위치를 선택해 등록하세요.", reselect: true };
  if (draft.id && (!sameSeatRecord(seats[index], draft.original) || seats.filter(seat => seat.id === draft.id).length !== 1)) {
    return { error: "편집 중 이 좌석 정보가 바뀌었습니다. 목록에서 다시 선택해 주세요.", reselect: true };
  }
  const key = codeKey(code);
  if (seats.some(seat => seat.id !== draft.id && codeKey(seat.code) === key)) {
    return { error: "이미 등록된 좌석 번호입니다." };
  }
  const { x, y, spotId } = draft;
  const points = allSeatSpots(layout);
  const point = spotId ? points.find(spot => spot.id === spotId) : null;
  if (draft.id && draft.pickedSpot && !draft.original?.areaId && !draft.requestLocationChange &&
      spotId !== claimedSpotId(draft.original, points)) {
    return { error: "등록 좌석을 옮기려면 위치 변경을 선택한 뒤 빈 의자를 다시 지정하세요.", reselect: true };
  }
  if (spotId && !point) {
    return { error: "이 좌석 점이 삭제되었습니다. 다른 좌석 점을 선택하세요.", reselect: true };
  }
  if ((!draft.id || draft.pickedSpot) && point && !sameSeatCoordinates(point, draft)) {
    return { error: "좌석 점의 위치가 바뀌었습니다. 도면에서 다시 선택해 주세요.", reselect: true };
  }
  if (spotId && seats.some(seat => seat.id !== draft.id && claimedSpotId(seat, points) === spotId)) {
    return { error: "이 좌석 점은 이미 등록되어 있습니다. 다른 좌석 점을 선택하세요.", reselect: true };
  }
  const seat = { id, code, zone, x: point?.x ?? x, y: point?.y ?? y, spotId };
  if (index === -1) seats.push(seat);
  else seats[index] = seat;
}

function matchesNumberSave(attempt, seat) {
  return Boolean(seat && !seat.areaId && seat.id === attempt.id && seat.code === attempt.code &&
    seat.zone === attempt.zone && seat.spotId === attempt.spotId && sameSeatCoordinates(seat, attempt));
}

ui.registerForm.addEventListener("submit", async event => {
  event.preventDefault();
  const draft = state.draft;
  if (!draft || draft.areaId || draft.needsSelection || state.busy || state.confirming) return;
  const { code, zone, error } = checkedCode(ui.register.value, draft.zone);
  if (error) {
    ui.register.setAttribute("aria-invalid", "true");
    showMessage(ui.registerMessage, error, "error");
    ui.register.focus();
    return;
  }
  const previous = draft.pendingSave;
  const id = previous?.id ?? draft.id ?? crypto.randomUUID();
  const attempt = { id, code, zone, x: draft.x, y: draft.y, spotId: draft.spotId };
  draft.pendingSave = attempt;
  setBusy(true);
  showMessage(ui.registerMessage, `${code} 저장 중…`);
  rememberSeatNumberDraft();
  try {
    const { error: writeError, reselect, retryable } = await updateSeatData(layout => {
      const existing = layout.seats.find(seat => seat.id === id);
      if (previous && matchesNumberSave(attempt, existing)) return {};
      if (previous && matchesNumberSave(previous, existing)) {
        return storeSeatNumber(layout, { ...draft, id, original: existing }, code, zone, id);
      }
      if (!draft.id && existing) return { error: "이전에 저장한 좌석이 바뀌었습니다. 현재 번호를 다시 선택하세요.", reselect: true };
      return storeSeatNumber(layout, draft, code, zone, id);
    });
    if (writeError && !retryable) {
      delete draft.pendingSave;
      rememberSeatNumberDraft();
    }
    if (reselect) {
      requestDraftSelection(draft, ui.register.value, state.seats.find(seat => seat.id === draft.original?.id));
    } else if (writeError) {
      ui.register.setAttribute("aria-invalid", "true");
      showMessage(ui.registerMessage, writeError, "error");
      ui.register.focus();
    } else {
      if (!draft.id || draft.original?.code !== code) rememberRegisteredNumber(state.floor, code, zone);
      if (!draft.id) markRecentRegistration(id);
      closeDraft(`${code} 좌석을 ${draft.id ? "수정" : "등록"}했습니다.`);
    }
  } catch {
    showMessage(ui.registerMessage, "좌석을 저장할 수 없습니다. 공유 저장 연결을 확인하세요.", "error");
  } finally {
    setBusy(false);
  }
});

ui.showDelete.addEventListener("click", () => {
  const seat = state.seats.find(item => item.id === state.draft?.id);
  if (state.busy || state.draft?.needsSelection || (!seat && !removableSpot(state.draft))) return;
  state.confirming = true;
  state.draft.removal = seat ? null : resolveSpotRemoval(removableSpot(state.draft));
  ui.deleteQuestion.textContent = seat ? `${seat.code} 등록 번호를 삭제할까요?` :
    ["추가한 좌석 점을 삭제할까요?", deskUnlinkNotice(state.draft.removal?.deskIds)].filter(Boolean).join(" ");
  showMessage(ui.registerMessage, "");
  renderRegister();
  renderPins();
  ui.cancelDelete.focus();
});
ui.cancelDelete.addEventListener("click", () => {
  state.confirming = false;
  renderRegister();
  renderPins();
  ui.showDelete.focus();
});
ui.deleteSeat.addEventListener("click", async () => {
  const { id, original, removal: reviewed } = state.draft ?? {};
  const spot = removableSpot(state.draft);
  if ((!id && !spot) || state.busy || !state.confirming) return;
  setBusy(true);
  try {
    const result = await updateSeatData(layout => {
      if (id) {
        const current = layout.seats.filter(seat => seat.id === id);
        if (current.length !== 1 || !sameSeatRecord(current[0], original)) {
          return { error: "삭제하려던 좌석이 바뀌었습니다. 목록에서 다시 선택해 주세요." };
        }
        layout.seats = layout.seats.filter(seat => seat.id !== id);
        return;
      }
      const removal = resolveSpotRemoval(spot, layout);
      if (!removal || removal.seats.length || JSON.stringify(removal) !== JSON.stringify(reviewed)) {
        return { error: "좌석 점의 상태가 바뀌었습니다. 도면에서 다시 선택하세요." };
      }
      applySpotRemoval(layout, removal);
    });
    if (result.error) showMessage(ui.registerMessage, result.error, "error");
    else closeDraft(id ? "등록 번호를 삭제했습니다." : "추가한 좌석 점을 삭제했습니다.");
  } catch {
    showMessage(ui.registerMessage, "삭제할 수 없습니다. 공유 저장 연결을 확인하세요.", "error");
  } finally {
    setBusy(false);
  }
});

ui.zoomIn.addEventListener("click", () => mapView.zoomByStep(1.4));
ui.zoomOut.addEventListener("click", () => mapView.zoomByStep(1 / 1.4));
ui.reset.addEventListener("click", () => mapView.fit());
ui.registeredPanel.addEventListener("toggle", renderRegistered);

function refreshViewerSelection(id, wasInAddress) {
  if (waitForViewerSeat({ id }, () => refreshViewerSelection(id, wasInAddress))) return;
  const seat = state.seats.find(entry => entry.id === id);
  if (!seat?.code) return;
  alignSearchZone(seat);
  state.query = codeKey(seat.code);
  locateSeat(seat, { showWholeFloor: false, fillInput: currentSeatSearch() !== state.query });
  if (wasInAddress) rememberFindAddress(seat.code, { replace: true });
}

function renderUpdatedSeatData() {
  const oldSeat = state.mode === "find" && state.seats.find(entry => entry.id === state.selectedId);
  const wasInAddress = oldSeat && new URL(location.href).searchParams.get("seat") === oldSeat.code;
  const previousResult = viewerResult;
  refreshSeatData();
  if (viewerRequest && !sameViewerFloor(viewerRequest)) {
    const pending = viewerRequest;
    resetViewerLookup();
    if (state.mode === "find" && state.floor === pending.floor) pending.resume();
  }
  finishFindAddress();
  if (state.spotEdit?.mode === "remove" && state.spotEdit.point &&
      JSON.stringify(state.spotEdit.removal) !== JSON.stringify(resolveSpotRemoval(state.spotEdit.point))) {
    Object.assign(state.spotEdit, { point: null, removal: null });
    if (!state.busy) showMessage(ui.spotMessage, "좌석이나 연결된 책상이 바뀌었습니다. 삭제할 위치를 다시 선택하세요.", "error");
  }
  const layoutChange = reconcileLayoutSelection(state.layoutEdit);
  if (layoutChange) showMessage(layoutUI.message, layoutChange, "error");
  if (state.mode === "find" && state.selectedId) {
    const seat = state.seats.find(entry => entry.id === state.selectedId);
    if (seat && !seat.code && seatSync.records.get(state.floor)?.public) {
      refreshViewerSelection(seat.id, wasInAddress);
    } else if (!seat) {
      state.selectedId = null;
      state.query = currentSeatSearch();
    } else {
      if (oldSeat?.zone !== seat.zone) alignSearchZone(seat);
      if (ui.search.value && currentSeatSearch() !== codeKey(seat.code)) {
        ui.search.value = seat.code;
        state.query = codeKey(seat.code);
      }
    }
    if (!viewerRequest && wasInAddress && oldSeat.code !== seat?.code) rememberFindAddress(seat?.code, { replace: true });
  }
  if (previousResult && !viewerResult && !viewerRequest && state.mode === "find" &&
      !state.selectedId && state.query && state.query === currentSeatSearch()) {
    showSeatSearch(state.query, "input", { showWholeFloor: false, focusMap: false });
  }
  const pending = pendingSeatSearch;
  if (pending && (seatSync.records.has(state.floor) || seatSync.status === "ready")) {
    pendingSeatSearch = null;
    if (state.mode === "find" && pending.floor === state.floor && pending.query === currentSeatSearch()) {
      showSeatSearch(pending.query, pending.action, {
        showWholeFloor: pending.zoom === mapView.zoom && pending.x === mapView.center.x && pending.y === mapView.center.y,
        focusMap: ui.searchForm.contains(document.activeElement)
      });
    }
  }
  renderFind();
  renderRegister();
  renderRegistered();
  renderPins();
}

refreshSeatData();
buildFloorOptions();
bindSeatInspector();
bindLayoutEditor();
bindBatchEntry();
bindPhotoReview();
mobileLayoutScreen.addEventListener("change", () => {
  if (state.layoutEdit) renderLayoutDrawing();
});
window.addEventListener("popstate", restoreFindAddress);
window.addEventListener("online", () => {
  renderFindConnection();
  void connectSeatStore();
});
window.addEventListener("offline", () => {
  seatSync.waitingForServer = true;
  renderFindConnection();
});
restoreInitialFindAddress();
renderFind();
renderRegister();
renderRegistered();
renderPins();
mapView.fit();
startSeatSync();
