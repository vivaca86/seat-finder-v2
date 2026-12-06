import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const navigation = source.slice(source.indexOf("function findAddressUrl("), source.indexOf("function requestedFloor("));

function browser(url) {
  const location = { href: url };
  const state = { mode: "find", floor: "6", seats: [], selectedId: null };
  const history = { state: null, entries: [],
    pushState(data, _, to) { this.state = data; location.href = String(to); this.entries.push(location.href); },
    replaceState(data, _, to) { this.state = data; location.href = String(to); }
  };
  const ui = { search: { value: "" }, searchMessage: {} };
  const context = {
    URL, window: { location }, location, history, state, ui, initialFloor: "6",
    seatPrefix: /^([1-9]\d*)[ -]*([NS])/, codeKey: value => value.toUpperCase().replace(/[\s-]/g, ""),
    seatSync: { status: "starting", records: new Map() }, floors: new Map([["6", true], ["8", true], ["9", true]]),
    editorUI: { dialog: { open: false } }, pendingFindAddress: null, deferredFindAddress: false,
    showMessage(node, text) { node.textContent = text; },
    chooseFloor(floor) { state.floor = floor; state.selectedId = null; },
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
