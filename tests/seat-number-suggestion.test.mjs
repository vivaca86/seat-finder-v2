import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const normalization = app.slice(app.indexOf("function codeText("), app.indexOf("function checkedCode("));
const draft = readFileSync(new URL("../seat-number-draft.js", import.meta.url), "utf8");

function openTab(codes = [], storage = new Map()) {
  const state = { floor: "8", seats: codes.map(code => ({ code })) };
  const api = runInNewContext(normalization + draft + "\n({ suggestedSeatSuffix, rememberRegisteredNumber })", {
    state, floors: new Map([["8", { zones: ["8N", "8S"] }], ["9", { zones: ["9N", "9S"] }]]),
    seatPrefix: /^([1-9]\d*)[ -]*([NS])/,
    window: { sessionStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) } }
  });
  return { state, storage, suggest: api.suggestedSeatSuffix, remember: api.rememberRegisteredNumber };
}

test("a zone starts at the first unused positive number and follows the neighboring printed format", () => {
  const codes = ["８Ｎ－００１", "8N-002", "8N04", "8N-T", "8S1", "8S2", "8S3", "8S4"];
  for (const ordered of [codes, codes.toReversed()]) {
    const f = openTab(ordered);
    assert.equal(f.suggest("8N"), "-003");
    assert.equal(f.suggest("8S"), "5");
    assert.equal(f.suggest("9N"), "");
    assert.equal(f.storage.size, 0);
  }
  const sparse = openTab(["8N27", "8S-027"]);
  assert.equal(sparse.suggest("8N"), "1");
  assert.equal(sparse.suggest("8S"), "-001");
});

test("a confirmed manual jump retains its floor, zone, padding and hyphen after reload and skips occupied variants", () => {
  const codes = ["8N28", "8 N-0029", "8N-3-0"];
  const f = openTab(codes);
  f.remember("8", "8N-027", "8N");
  f.remember("8", "8S71", "8S");
  f.remember("8", "8N-ANNEX", "8N");
  assert.equal(f.suggest("8N"), "-031");
  assert.equal(openTab(codes, f.storage).suggest("8N"), "-031");
  assert.equal(f.suggest("8S"), "72");
  f.state.floor = "9";
  f.state.seats = [];
  assert.equal(f.suggest("9N"), "1");
  assert.equal(openTab().suggest("8N"), "1");
});

test("large suffixes keep exact precision, and reaching the 48-character limit leaves room for a manual number", () => {
  const f = openTab();
  f.remember("8", "8N9007199254740992", "8N");
  assert.equal(f.suggest("8N"), "9007199254740993");
  f.remember("8", "8N-" + "9".repeat(45), "8N");
  assert.equal(f.suggest("8N"), "");
});

test("damaged or unavailable tab storage leaves the floor usable and keeps a confirmed number in memory", () => {
  const corrupt = openTab(["8N1"], new Map([["seat-finder-v2:last-number:1:8:8N", "-nine"]]));
  assert.equal(corrupt.suggest("8N"), "2");
  const denied = () => { throw Error("Storage unavailable"); };
  const f = openTab([], { get: denied, set: denied });
  assert.equal(f.suggest("8N"), "1");
  f.remember("8", "8N009", "8N");
  assert.equal(f.suggest("8N"), "010");
});
