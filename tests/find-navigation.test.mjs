import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const navigation = source.slice(source.indexOf("function findAddressUrl("), source.indexOf("function requestedFloor("));
const searchCodes = source.slice(source.indexOf("function codeText("), source.indexOf("function checkedCode("));

class ZoneToggle extends EventTarget {
  attributes = new Map();
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
}

test("directions follow floor revisions only while the same seat is selected", () => {
  const inspectorSource = readFileSync(new URL("../seat-inspector.js", import.meta.url), "utf8");
  const button = Object.assign(new ZoneToggle(), { lastElementChild: {} });
  const status = { classList: { toggle() {} } };
  const inspector = { directions: { hidden: true }, "route-status": status };
  const seat = { id: "seat", code: "8N12" };
  const records = new Map([["8", { revision: 5 }]]);
  const paths = [[{ x: 1, y: 1 }, { x: 4, y: 7 }], null];
  const view = { requestDraw() {} };
  const api = runInNewContext(`let requestedRoute = null;
    ${inspectorSource.slice(inspectorSource.indexOf("function renderSeatDirections("), inspectorSource.indexOf("function renderSeatInspector("))}
    ({ render: renderSeatDirections, start() { requestedRoute = { floor: state.floor, id: "seat" }; } })`, {
    inspector, routeToggle: button, state: { floor: "8" }, seatSync: { records }, mapView: view,
    activeFloorParts: () => [], allSeatSpots: () => [], findFloorRoute: () => paths.shift(),
    buildRouteStroke: (_plan, _parts, _spots, path) => path.map(({ x, y }, i) => ({ op: i ? "L" : "M", x, y }))
  });
  api.render(seat);
  assert.equal(paths.length, 2);
  api.start();
  api.render(seat);
  api.render(seat);
  assert.equal(paths.length, 1);
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.deepEqual(view.walkingStroke, [{ op: "M", x: 1, y: 1 }, { op: "L", x: 4, y: 7 }]);
  records.set("8", { revision: 6 });
  api.render(seat);
  assert.equal(view.walkingRoute, null);
  assert.equal(view.walkingStroke, null);
  assert.match(status.textContent, /통로/);
  api.render(null);
  assert.equal(inspector.directions.hidden, true);
  assert.equal(status.textContent, "");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  api.render(seat);
  assert.equal(paths.length, 0);
  assert.equal(button.lastElementChild.textContent, "길 안내");
});

function browser(url, navigationType = "navigate") {
  const location = { href: url };
  const state = { mode: "find", floor: "6", seats: [], selectedId: null, query: "" };
  const history = { state: null, entries: [],
    pushState(data, _, to) { this.state = data; location.href = String(to); this.entries.push(location.href); },
    replaceState(data, _, to) { this.state = data; if (to !== undefined) location.href = String(to); }
  };
  const ui = { search: Object.assign(new EventTarget(), { value: "" }), searchZone: Object.assign(new EventTarget(), { value: "N" }),
    searchZoneToggle: new ZoneToggle(), searchKeyboard: new ZoneToggle(), searchMessage: {} };
  const window = Object.assign(new EventTarget(), { location, performance: { getEntriesByType: () => [{ type: navigationType }] } });
  const timers = [];
  const context = {
    URL, URLSearchParams, window, location, history, state, ui, initialFloor: "6",
    setTimeout: fn => timers.push(fn), settle: () => { while (timers.length) timers.shift()(); },
    seatPrefix: /^([1-9]\d*)[ -]*([NS])/,
    seatSync: { status: "starting", records: new Map() }, floors: new Map([["6", true], ["8", true], ["9", true]]),
    editorUI: { dialog: { open: false } }, pendingFindAddress: null, pendingSeatSearch: null, deferredFindAddress: false,
    showMessage(node, text) { node.textContent = text; },
    chooseFloor(floor) {
      state.floor = floor; state.selectedId = null; state.query = ""; ui.search.value = "";
      context.pendingSeatSearch = context.pendingFindAddress = null;
    },
    locateSeat(seat) { state.selectedId = seat.id; }, renderFind() {}
  };
  runInNewContext(searchCodes + navigation, context);
  return context;
}

test("a shared seat waits for its floor snapshot, retains other URL parameters and opens in viewer mode", () => {
  const b = browser("https://example.test/?v=release&seat=8n66");
  b.restoreFindAddress();
  assert.equal(b.state.floor, "8");
  assert.equal(b.state.selectedId, null);
  b.state.seats = [{ id: "chair", code: "8N66" }];
  b.seatSync.status = "ready";
  b.finishFindAddress();
  assert.equal(b.state.selectedId, "chair");
  const params = new URL(b.location.href).searchParams;
  assert.deepEqual([params.get("floor"), params.get("seat"), params.get("v")], ["8", "8N66", "release"]);
  assert.equal(b.history.entries.length, 0);
  assert.equal(b.editorUI.dialog.open, false);
});

test("reloading a selected seat or search result stays on its floor, clears only viewer selection and cannot restore on late sync", () => {
  for (const address of [
    "?v=abc&seat=8N66#guide",
    "?v=abc&floor=8&seat=8N66#floor=9&seat=other",
    "?v=abc&floor=8#guide"
  ]) {
    const b = browser("https://example.test/" + address, "reload");
    b.history.state = { findResults: { query: "8N", scroll: 120 }, other: "kept" };
    b.ui.search.value = "8N66";
    b.restoreInitialFindAddress();
    b.state.seats = [{ id: "chair", code: "8N66" }];
    b.seatSync.status = "ready";
    b.finishFindAddress();
    b.restoreInitialFindAddress();
    assert.deepEqual([b.state.floor, b.state.selectedId, b.state.query, b.ui.search.value, b.pendingFindAddress],
      ["8", null, "", "", null]);
    assert.equal(b.location.href, "https://example.test/?v=abc&floor=8" + new URL(address, "https://example.test").hash);
    assert.deepEqual(Object.keys(b.history.state), ["other"]);
    assert.equal(b.history.entries.length, 0);
  }
});

test("the last visible floor wins on refresh while a history visit and a new tab still follow the shared seat", () => {
  const shared = "https://example.test/?floor=8&seat=8N66";
  const b = browser(shared, "reload");
  b.state.floor = "9"; // Typed 9N before submitting; the URL still points to the previous seat.
  b.rememberReloadFloor();
  b.restoreInitialFindAddress();
  assert.equal(b.state.floor, "9");
  assert.equal(b.location.href, "https://example.test/?floor=9");
  // A previous entry may have shown a temporary floor before the user committed a new seat.
  b.history.state = { findReloadFloor: "9", custom: "keep" };
  b.location.href = shared;
  b.restoreFindAddress({ type: "popstate" });
  assert.equal(b.pendingFindAddress.seat, "8N66");
  assert.equal(b.history.state.findReloadFloor, undefined);
  b.restoreInitialFindAddress();
  assert.equal(b.state.floor, "8");
  assert.equal(b.pendingFindAddress, null);
  assert.equal(b.history.state.custom, "keep");
  for (const type of ["navigate", "back_forward"]) {
    const fresh = browser(shared, type);
    fresh.restoreInitialFindAddress();
    assert.equal(fresh.pendingFindAddress.seat, "8N66");
  }
  const upgrade = browser("https://example.test/?editor-upgrade=2&fresh=1#floor=8&seat=internal-id", "reload");
  upgrade.restoreInitialFindAddress();
  assert.equal(upgrade.location.href, "https://example.test/?editor-upgrade=2&fresh=1#floor=8&seat=internal-id");
  const matching = browser("https://example.test/?floor=8");
  matching.state.floor = "8";
  matching.rememberReloadFloor();
  assert.equal(matching.history.state, null);
});

test("late browser text restoration is cleared on refresh without erasing new input or a deliberately chosen seat", () => {
  for (const input of ["restored", "typed", "selected"]) {
    const b = browser("https://example.test/?floor=8", "reload");
    b.restoreInitialFindAddress();
    b.window.dispatchEvent(new Event("pageshow"));
    b.ui.search.value = "8N4";
    if (input === "typed") b.ui.search.dispatchEvent(new Event("input"));
    if (input === "selected") b.state.selectedId = "seat";
    b.settle();
    assert.equal(b.ui.search.value, input === "restored" ? "" : "8N4");
  }
});

test("invalid floors and missing seats open a valid overview without adding a history step", () => {
  for (const [query, floor] of [["floor=42&seat=8N66", "6"], ["floor=8&seat=8N999", "8"]]) {
    const b = browser("https://example.test/?" + query);
    b.seatSync.status = "ready";
    b.restoreFindAddress();
    assert.equal(b.state.floor, floor);
    assert.equal(new URL(b.location.href).searchParams.has("seat"), false);
    assert.ok(b.ui.searchMessage.textContent);
    assert.equal(b.history.entries.length, 0);
  }
});

test("committing the same seat twice creates one visit, while editor upgrade addresses stay reserved", () => {
  const b = browser("https://example.test/?v=keep");
  b.state.floor = "8";
  b.rememberFindAddress("8N66");
  b.rememberFindAddress("8N66");
  assert.equal(b.history.entries.length, 1);
  b.state.mode = "register";
  b.rememberFindAddress("8N1");
  assert.equal(b.history.entries.length, 1);
  const upgrade = browser("https://example.test/?editor-upgrade=2&fresh=1#floor=8");
  upgrade.restoreFindAddress();
  assert.equal(upgrade.state.floor, "6");
  assert.equal(upgrade.history.entries.length, 0);
  assert.ok(upgrade.location.href.endsWith("#floor=8"));
});

function searchPage() {
  const b = browser("https://example.test/?v=release&floor=8&seat=8N66#guide");
  b.state.floor = "8";
  b.state.seats = ["8N6", "8N60", "8N66", "8S66"].map(code => ({ id: code, code }));
  b.seatSync.status = "ready";
  Object.assign(b, {
    mapView: { zoom: 4, fit() { this.zoom = 1; } },
    requestedFloor: () => null, sheetExpanded: true,
    selectSearchResult(seat) { b.state.selectedId = seat.id; b.rememberFindAddress(seat.code); },
    presentQuery(query) { b.state.selectedId = null; b.state.query = query; }
  });
  b.ui.search.removeAttribute = () => {};
  runInNewContext(source.slice(source.indexOf("function findMatches("), source.indexOf("function findAddressUrl(")) +
    source.slice(source.indexOf("function showSeatSearch("), source.indexOf("function updateSearchInput(")), b);
  return b;
}

test("an ambiguous short exact code shows all longer candidates and Enter confirms the exact code", () => {
  const b = searchPage();
  b.showSeatSearch("8N6");
  assert.equal(b.state.selectedId, null);
  assert.equal(b.state.query, "8N6");
  assert.deepEqual(Array.from(b.findMatches("8N6"), seat => seat.code), ["8N6", "8N60", "8N66"]);
  assert.equal(b.history.entries.length, 0);
  b.showSeatSearch("8N6", "submit");
  assert.equal(b.state.selectedId, "8N6");
  assert.equal(new URL(b.location.href).searchParams.get("seat"), "8N6");
  b.showSeatSearch("8N60");
  assert.equal(b.state.selectedId, "8N60");
});

test("a zone and partial number can show longer candidates even when the short code is unassigned", () => {
  const b = searchPage();
  b.state.seats = ["7N40", "7N41", "7S4"].map(code => ({ code, id: code }));
  for (const query of ["7", "7N", "4", "7N9"]) {
    b.showSeatSearch(query);
    assert.equal(b.state.query, "");
  }
  b.showSeatSearch("7N4");
  assert.equal(b.state.selectedId, null);
  assert.equal(b.state.query, "7N4");
  assert.deepEqual(Array.from(b.findMatches("7N4"), seat => seat.code), ["7N40", "7N41"]);
  assert.equal(b.history.entries.length, 0);
  b.showSeatSearch("7N40");
  assert.equal(b.state.selectedId, "7N40");
});

test("clear and a submitted miss remove the old shareable seat while keeping unrelated URL fields", () => {
  const b = searchPage();
  b.ui.search.value = "8N66";
  b.pendingFindAddress = { seat: "8N66" };
  b.pendingSeatSearch = { query: "8N66" };
  b.clearFindSearch();
  assert.equal(b.state.selectedId, null);
  assert.equal(b.ui.search.value, "");
  assert.equal(b.mapView.zoom, 1);
  assert.equal(b.pendingFindAddress, null);
  assert.equal(b.pendingSeatSearch, null);
  assert.equal(b.location.href, "https://example.test/?v=release&floor=8#guide");
  b.rememberFindAddress("8N66");
  b.showSeatSearch("8N999", "submit");
  assert.equal(b.location.href, "https://example.test/?v=release&floor=8#guide");
  assert.equal(b.history.state.findResults.query, "8N999");
  assert.equal(b.state.selectedId, null);
});

test("numeric and side-prefixed seat searches use the selected context, keep leading zeroes, and let explicit floors override it", () => {
  const b = browser("https://example.test/");
  for (const [raw, floor, side, expected] of [
    ["7", "8", "S", "8S7"], ["66", "6", "N", "6N66"], [" ００７ ", "8", "S", "8S007"],
    ["n-００７", "8", "S", "8N007"], ["Ｓ ０９", "9", "N", "9S09"],
    ["９ｎ‐００７", "8", "S", "9N007"], ["9층", "8", "N", "9층"], ["9f", "8", "S", "9F"],
    ["", "8", "S", ""]
  ]) assert.equal(b.resolveSeatSearch(raw, floor, side), expected, raw);
});

function interactiveSearch(codes, { ready = true, side = "S" } = {}) {
  const b = searchPage();
  const rows = codes.map(code => ({ id: code, code }));
  b.state.seats = ready ? rows : [];
  b.seatSync.status = ready ? "ready" : "starting";
  b.ui.searchZone.value = side;
  b.mapView.center = { x: 10, y: 20 };
  b.ui.searchForm = Object.assign(new EventTarget(), { contains: () => false });
  b.ui.spotMessage = {};
  b.ui.search.focus = () => {};
  b.ui.result = Object.assign(new EventTarget(), { querySelector: () => null });
  b.ui.canvas = { focus() {} };
  b.ui.clearSearch = new EventTarget();
  Object.assign(b, {
    document: new EventTarget(), inspector: { sheet: { querySelector: () => ({ scrollTop: 0 }) } },
    smallScreen: { matches: false }, setActiveFloor(floor) { if (b.floors.has(floor)) b.state.floor = floor; },
    refreshSeatData() { b.state.seats = rows; }, reconcileLayoutSelection() {}, renderRegister() {}, renderRegistered() {}, renderPins() {}
  });
  const inspector = readFileSync(new URL("../seat-inspector.js", import.meta.url), "utf8");
  runInNewContext(inspector.slice(inspector.indexOf("function locateSeat("), inspector.indexOf("function selectedFindLocation(")) +
    source.slice(source.indexOf("function requestedFloor("), source.indexOf("function setFloorMenu(")) +
    source.slice(source.indexOf("function chooseFindSeat("), source.indexOf("function finishFindAddress(")) +
    source.slice(source.indexOf("function waitForSeatSearch("), source.indexOf("function setDraftZone(")) +
    source.slice(source.indexOf("function renderUpdatedSeatData("), source.indexOf("\nrefreshSeatData();")), b);
  b.type = value => { b.ui.search.value = value; b.ui.search.dispatchEvent(new Event("input")); };
  b.submit = () => b.ui.searchForm.dispatchEvent(new Event("submit", { cancelable: true }));
  b.arrive = () => { b.seatSync.status = "ready"; b.renderUpdatedSeatData(); };
  return b;
}

test("live numeric input and Enter use only the chosen side; a complete seat number searches its own floor", () => {
  const b = interactiveSearch(["8S6", "8S60", "8N6", "8N60", "9N006"]);
  b.type("6");
  assert.equal(b.state.selectedId, null);
  assert.equal(b.state.query, "8S6");
  assert.deepEqual(Array.from(b.findMatches(b.state.query), seat => seat.code), ["8S6", "8S60"]);
  b.submit();
  assert.equal(b.state.selectedId, "8S6");
  assert.equal(b.ui.search.value, "6");
  assert.equal(new URL(b.location.href).searchParams.get("seat"), "8S6");
  b.type("9n-006");
  assert.equal(b.state.floor, "9");
  assert.equal(b.state.selectedId, "9N006");
  assert.equal(b.ui.searchZone.value, "S");
  assert.equal(b.ui.search.value, "9n-006");
});

test("mobile search opens with a numeric keypad and can switch to enter a full seat code", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /<input id="search-code"[^>]*type="text"[^>]*inputmode="numeric"/);
  const b = interactiveSearch(["8S007", "9N007"]);
  const { search, searchKeyboard, clearSearch } = b.ui;
  search.inputMode = "numeric";
  search.focus = () => { b.document.activeElement = search; };
  search.blur = () => { b.document.activeElement = null; };
  for (const mode of ["text", "numeric", "text"]) {
    searchKeyboard.dispatchEvent(new Event("click"));
    assert.equal(search.inputMode, mode);
    assert.equal(b.document.activeElement, search);
  }
  b.type("9N007");
  b.submit();
  assert.equal(b.state.selectedId, "9N007");
  clearSearch.dispatchEvent(new Event("click"));
  assert.equal(search.inputMode, "numeric");
  assert.equal(search.value, "");
  assert.equal(searchKeyboard.textContent, "ABC");
});

test("an arriving and a later unchanged snapshot preserve shorthand for live and submitted searches", () => {
  for (const submitted of [false, true]) {
    const b = interactiveSearch(["8N7", "8N007", "8S007"], { ready: false });
    b.type("ｎ-００７");
    if (submitted) b.submit();
    assert.equal(b.pendingSeatSearch.query, "8N007");
    assert.equal(b.state.selectedId, null);
    b.arrive();
    assert.equal(b.state.selectedId, "8N007");
    assert.equal(b.pendingSeatSearch, null);
    b.arrive();
    assert.equal(b.ui.search.value, "ｎ-００７");
    assert.equal(b.ui.searchZone.value, "S");
  }
});

test("a pending number search cannot select a seat from the previous side once the side changes", () => {
  const b = interactiveSearch(["8N007", "8S007"], { ready: false });
  b.type("007");
  assert.equal(b.pendingSeatSearch.query, "8S007");
  b.ui.searchZone.value = "N";
  b.ui.searchZone.dispatchEvent(new Event("change"));
  b.arrive();
  assert.equal(b.state.selectedId, "8N007");
  assert.equal(b.ui.search.value, "007");
});

test("one mobile button click changes the numeric seat, preserves the input and exposes the current side", () => {
  const b = interactiveSearch(["8N007", "8S007"], { side: "N" });
  const button = b.ui.searchZoneToggle;
  b.type("007");
  assert.equal(b.state.selectedId, "8N007");
  const visits = [];
  for (const [next, opposite] of [["S", "N"], ["N", "S"]]) {
    button.dispatchEvent(new Event("click"));
    assert.equal(b.ui.searchZone.value, next);
    assert.equal(button.textContent, next);
    assert.equal(button.getAttribute("aria-label"), `검색 구역 ${next}, ${opposite}로 전환`);
    assert.equal(b.state.selectedId, `8${next}007`);
    assert.equal(b.ui.search.value, "007");
    assert.equal(b.history.state.findSide, next);
    visits.push({ href: b.location.href, state: b.history.state });
  }
  b.location.href = visits[0].href;
  b.history.state = visits[0].state;
  b.restoreFindAddress({ type: "popstate" });
  assert.equal(b.ui.searchZone.value, "S");
  assert.equal(button.textContent, "S");
  assert.equal(button.getAttribute("aria-label"), "검색 구역 S, N로 전환");
});

test("toggling the mobile side does not redirect a side or floor already specified by the user", () => {
  for (const [input, code] of [["n-007", "8N007"], ["9n-007", "9N007"]]) {
    const b = interactiveSearch(["8N007", "8S007", "9N007", "9S007"], { side: "N" });
    b.type(input);
    assert.equal(b.state.selectedId, code);
    b.ui.searchZoneToggle.dispatchEvent(new Event("click"));
    assert.equal(b.ui.searchZone.value, "S");
    assert.equal(b.ui.searchZoneToggle.textContent, "S");
    assert.equal(b.state.selectedId, code);
    assert.equal(b.ui.search.value, input);
  }
});

test("a zone press keeps the active number field, including when results arrive late", () => {
  for (const ready of [true, false]) {
    const b = interactiveSearch(["8N007", "8S007"], { ready, side: "N" });
    const { search, searchZoneToggle } = b.ui;
    b.ui.canvas.focus = () => assert.fail("Zone changes must keep the search keyboard open");
    b.ui.searchForm.contains = el => el === search;
    const press = (type, button = 0) => {
      const event = Object.assign(new Event(type, { cancelable: true }), { button });
      searchZoneToggle.dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(press("pointerdown"), false);
    b.document.activeElement = search;
    b.type("007");
    assert.equal(press("pointerdown"), true);
    assert.equal(press("mousedown"), true);
    assert.equal(press("pointerdown", 2), false);
    searchZoneToggle.dispatchEvent(new Event("click"));
    if (!ready) b.arrive();
    assert.equal(b.state.selectedId, "8S007");
    assert.equal(search.value, "007");
    assert.equal(b.document.activeElement, search);
  }
});

test("switching zone mid-number keeps the typed prefix even if only one longer number matches", () => {
  const b = interactiveSearch(["8N11", "8S110"], { side: "N" });
  b.document.activeElement = b.ui.search;
  b.type("11");
  b.ui.searchZoneToggle.dispatchEvent(new Event("click"));
  assert.equal(b.ui.search.value, "11");
  assert.equal(b.state.selectedId, null);
  b.submit();
  assert.equal(b.state.selectedId, "8S110");
});

test("a late snapshot never selects the previous number when the visible input has changed", () => {
  const b = interactiveSearch(["8S007", "8S008"], { ready: false });
  b.type("007");
  b.submit();
  b.ui.search.value = "008";
  b.arrive();
  assert.equal(b.pendingSeatSearch, null);
  assert.equal(b.state.selectedId, null);
  assert.equal(b.ui.search.value, "008");
});

test("an explicit side preference survives a same-tab reload while a fresh shared seat link follows its full code", () => {
  const b = interactiveSearch(["8N66", "8S66"], { side: "N" });
  b.ui.searchZone.value = "S";
  b.ui.searchZone.dispatchEvent(new Event("change"));
  b.type("66");
  b.submit();
  assert.equal(b.state.selectedId, "8S66");
  const reload = browser(b.location.href, "reload");
  reload.history.state = { ...b.history.state };
  reload.restoreInitialFindAddress();
  assert.equal(reload.ui.searchZone.value, "S");
  assert.equal(reload.ui.searchZoneToggle.textContent, "S");
  assert.equal(reload.ui.searchZoneToggle.getAttribute("aria-label"), b.ui.searchZoneToggle.getAttribute("aria-label"));
  assert.equal(reload.currentSeatSearch(), "");
  assert.equal(reload.state.selectedId, null);
  const fresh = browser(b.location.href);
  fresh.restoreInitialFindAddress();
  fresh.state.seats = [{ id: "shared", code: "8S66" }];
  fresh.seatSync.status = "ready";
  fresh.finishFindAddress();
  assert.equal(fresh.ui.searchZone.value, "N");
  assert.equal(fresh.ui.searchZoneToggle.textContent, "N");
  assert.equal(fresh.state.selectedId, "shared");
});
