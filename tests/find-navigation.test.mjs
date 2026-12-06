import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const navigation = source.slice(source.indexOf("function findAddressUrl("), source.indexOf("function requestedFloor("));

function browser(url, navigationType = "navigate") {
  const location = { href: url };
  const state = { mode: "find", floor: "6", seats: [], selectedId: null, query: "" };
  const history = { state: null, entries: [],
    pushState(data, _, to) { this.state = data; location.href = String(to); this.entries.push(location.href); },
    replaceState(data, _, to) { this.state = data; if (to !== undefined) location.href = String(to); }
  };
  const ui = { search: Object.assign(new EventTarget(), { value: "" }), searchMessage: {} };
  const window = Object.assign(new EventTarget(), { location, performance: { getEntriesByType: () => [{ type: navigationType }] } });
  const timers = [];
  const context = {
    URL, URLSearchParams, window, location, history, state, ui, initialFloor: "6",
    setTimeout: fn => timers.push(fn), settle: () => { while (timers.length) timers.shift()(); },
    seatPrefix: /^([1-9]\d*)[ -]*([NS])/, codeKey: value => value.toUpperCase().replace(/[\s-]/g, ""),
    seatSync: { status: "starting", records: new Map() }, floors: new Map([["6", true], ["8", true], ["9", true]]),
    editorUI: { dialog: { open: false } }, pendingFindAddress: null, pendingSeatSearch: null, deferredFindAddress: false,
    showMessage(node, text) { node.textContent = text; },
    chooseFloor(floor) {
      state.floor = floor; state.selectedId = null; state.query = ""; ui.search.value = "";
      context.pendingSeatSearch = context.pendingFindAddress = null;
    },
    locateSeat(seat) { state.selectedId = seat.id; }, renderFind() {}
  };
  runInNewContext(navigation, context);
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
