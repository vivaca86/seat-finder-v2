import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const app = source("app.js");
const part = (from, to, src = app) => src.slice(src.indexOf("function " + from + "("), src.indexOf(to));
const search = [
  part("codeText", "function checkedCode("),
  part("validSeat", "function allSeatSpots("),
  part("emptySeatData", "function readLocalSeatData("),
  part("readSeatData", "async function updateSeatData("),
  part("findMatches", "function setFloorMenu("),
  part("presentQuery", "function hasActiveEditorTool("),
  part("showSeatSearch", "ui.search.addEventListener(\"input\", updateSearchInput"),
  part("waitForSeatSearch", "function showSeatSearch("),
  part("changeSearchZone", "ui.searchZone.addEventListener(\"change\", changeSearchZone"),
  part("refreshViewerSelection", "\nrefreshSeatData();"),
  part("locateSeat", "function selectedFindLocation(", source("seat-inspector.js"))
].join("\n");

function fixture() {
  const state = { floor: "8", mode: "find", seats: [], query: "", selectedId: null };
  const rows = ["8N007", "8N2", "8S007", "8S3", "8S4", "8S5"].map((code, i) => ({
    id: "id-" + i, zone: code.slice(0, 2), x: 3 * i, y: 20, code
  }));
  const snapshot = (revision, full = false) => ({
    revision, public: !full,
    layout: JSON.stringify({ customSpots: [], removedSpotIds: [],
      seats: full ? rows : rows.map(({ code, ...geometry }) => geometry).reverse() })
  });
  const calls = [], timers = new Map(), entries = [];
  const store = {
    lookupSeat: (floor, key) => new Promise((resolve, reject) => {
      calls.push({ floor, ...key, resolve, reject });
    })
  };
  const seatSync = { store, status: "ready", records: new Map([["8", snapshot(1)]]) };
  const field = () => ({ value: "", setAttribute() {}, removeAttribute() {}, contains: () => false });
  const ui = {
    search: field(), searchForm: field(), searchZone: { value: "N" }, searchZoneToggle: field(),
    searchMessage: {}, spotMessage: {}, storageMessage: {}, result: { querySelector: () => null },
    canvas: { focus() {} }
  };
  const location = { href: "https://example.test/?floor=8" };
  const history = {
    pushState(data, _, url) { this.state = data; entries.push(String(url)); location.href = String(url); },
    replaceState(data, _, url) { this.state = data; if (url) location.href = String(url); }
  };
  const b = {
    state, seatSync, ui, rows, calls, entries, history, location, URL, initialFloor: "6",
    window: { location }, document: {}, smallScreen: { matches: false }, editorUI: { dialog: {} },
    seatPrefix: /^([1-9]\d*)[ -]*([NS])/, codeOrder: new Intl.Collator("ko", { numeric: true }),
    floors: new Map([["8", { zones: ["8N", "8S"], plan: {} }]]),
    mapView: { center: { x: 0, y: 0 }, zoom: 2, fit() { this.zoom = 1; } },
    inspector: { sheet: { querySelector: () => ({ scrollTop: 0 }) } },
    pendingSeatSearch: null, pendingFindAddress: null, sheetExpanded: false,
    normalizeDeskGroups: () => [], validDeskGroup: () => true,
    setTimeout(fn, delay) { assert.ok([180, 600].includes(delay)); const id = Symbol(); timers.set(id, fn); return id; },
    clearTimeout: id => timers.delete(id),
    showMessage(node, text) { node.textContent = text; },
    renderFind() {}, renderRegister() {}, renderRegistered() {}, reconcileLayoutSelection() {}, renderPins() {},
    setActiveFloor() {},
    type(input) { ui.search.value = input; b.updateSearchInput(); },
    submit() { b.showSeatSearch(b.currentSeatSearch(), "submit"); },
    settle() { for (const [id, callback] of [...timers]) { timers.delete(id); callback(); } },
    snapshot(revision, full) { seatSync.records.set("8", snapshot(revision, full)); b.renderUpdatedSeatData(); },
    numbers() { return Array.from(state.seats, seat => seat.code).filter(Boolean).sort(); }
  };
  runInNewContext(search, b);
  b.refreshSeatData();
  assert.equal(ui.storageMessage.textContent, "");
  return b;
}

test("public layout retains all geometry, only one lookup is made for a settled preview and Enter", async () => {
  const b = fixture();
  assert.equal(b.state.seats.length, 6);
  assert.deepEqual(b.numbers(), []);
  b.type("8N");
  b.settle();
  assert.equal(b.calls.length, 0);
  b.type("0");
  b.type("00");
  b.type("００７");
  assert.equal(b.calls.length, 0);
  b.settle();
  b.submit();
  assert.equal(b.calls.length, 1);
  assert.equal(b.calls[0].code, "8N007");
  b.calls[0].resolve({ seat: b.rows[0], nearby: b.rows.slice(1, 4) });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, "id-0");
  assert.equal(b.ui.search.value, "００７");
  assert.match(b.entries[0], /seat=8N007/);
  assert.deepEqual(b.numbers(), ["8N007", "8N2", "8S007", "8S3"]);
  assert.doesNotMatch(b.seatSync.records.get("8").layout, /"code"/);
  b.snapshot(1);
  assert.equal(b.calls.length, 1);
  assert.equal(b.state.selectedId, "id-0");
  b.clearFindSearch();
  assert.deepEqual(b.numbers(), []);
});

test("side changes supersede earlier replies, and clearing a map tap discards its response", async () => {
  const b = fixture();
  b.type("007");
  b.settle();
  b.ui.searchZone.value = "S";
  b.changeSearchZone();
  assert.equal(b.calls[1].code, "8S007");
  b.calls[1].resolve({ seat: b.rows[2] });
  await new Promise(setImmediate);
  b.calls[0].resolve({ seat: b.rows[0] });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, "id-2");
  assert.equal(b.ui.search.value, "007");
  assert.deepEqual(b.numbers(), ["8S007"]);
  b.chooseFindSeat(b.state.seats[0]);
  assert.equal(b.calls[2].id, "id-5");
  b.clearFindSearch();
  b.calls[2].resolve({ seat: b.rows[5] });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, null);
  assert.deepEqual(b.numbers(), []);
});

test("map and nearby taps resolve by ID without fitting the map or accumulating old numbers", async () => {
  const b = fixture();
  for (const [index, neighbor] of [[5, 4], [4, 3]]) {
    b.chooseFindSeat(b.state.seats.find(row => row.id === b.rows[index].id), { showWholeFloor: false });
    const call = b.calls.at(-1);
    assert.equal(call.id, b.rows[index].id);
    call.resolve({ seat: b.rows[index], nearby: [b.rows[neighbor]] });
    await new Promise(setImmediate);
    assert.equal(b.state.selectedId, b.rows[index].id);
    assert.equal(b.mapView.zoom, 2);
    assert.equal(b.ui.searchZone.value, "S");
    assert.deepEqual(b.numbers(), [b.rows[neighbor].code, b.rows[index].code]);
  }
});

test("direct links, stale responses and editor transitions follow the latest layout", async () => {
  const b = fixture();
  b.pendingFindAddress = { floor: "8", seat: "8s007" };
  b.finishFindAddress();
  b.snapshot(2);
  assert.equal(b.calls[1].code, "8S007");
  b.calls[0].resolve({ seat: b.rows[2], nearby: [b.rows[5]] });
  b.calls[1].resolve({ seat: b.rows[2], nearby: [b.rows[4]] });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, "id-2");
  assert.equal(b.entries.length, 0);
  assert.deepEqual(b.numbers(), ["8S007", "8S4"]);
  b.snapshot(2, true);
  assert.equal(b.numbers().length, 6);
  b.snapshot(2, false);
  assert.equal(b.calls[2].id, "id-2");
  b.calls[2].resolve({ seat: b.rows[2] });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, "id-2");
  assert.deepEqual(b.numbers(), ["8S007"]);
  assert.match(b.location.href, /seat=8S007/);
});

test("a failed lookup is retryable and opposite-side results are never auto-selected", async () => {
  const b = fixture();
  b.type("3");
  b.submit();
  b.calls[0].reject({ code: "resource-exhausted" });
  await new Promise(setImmediate);
  assert.match(b.ui.searchMessage.textContent, /잠시 후/);
  assert.equal(b.state.selectedId, null);
  b.submit();
  b.calls[1].resolve({ seat: null, other: b.rows[3] });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, null);
  assert.equal(b.state.query, "8N3");
  assert.deepEqual(b.numbers(), ["8S3"]);
});

test("a delayed response from a different geometry cannot highlight a stale position", async () => {
  const b = fixture();
  b.type("2");
  b.submit();
  b.settle();
  assert.match(b.ui.searchMessage.textContent, /찾고 있습니다/);
  b.calls[0].resolve({ seat: { ...b.rows[1], x: 999 } });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, null);
  assert.deepEqual(b.numbers(), []);
  assert.match(b.ui.searchMessage.textContent, /다시 검색/);
  b.submit();
  b.calls[1].resolve({ seat: b.rows[1] });
  await new Promise(setImmediate);
  assert.equal(b.state.selectedId, "id-1");
  assert.equal(b.ui.searchMessage.textContent, "");
});
