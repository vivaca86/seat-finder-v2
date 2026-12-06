import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const app = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const normalization = app.slice(app.indexOf("function codeText("), app.indexOf("function checkedCode("));
const draft = readFileSync(new URL("../seat-number-draft.js", import.meta.url), "utf8");

function openTab(codes = [], storage = new Map()) {
  const state = { floor: "8", seats: codes.map(code => ({ code })) };
  const plan = { toBoard: ({ x, y }) => ({ x, y }) };
  const api = runInNewContext(normalization + draft + "\n({ suggestedSeatSuffix, rememberRegisteredNumber })", {
    state, floors: new Map([["8", { zones: ["8N", "8S"], plan }], ["9", { zones: ["9N", "9S"], plan }]]),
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

const openChair = { id: "empty", x: 0, y: 0, zone: "8N" };
const numbered = (code, x, y) => ({ code, x, y, zone: code.slice(0, 2), spotId: code });

test("a chair on a numbered island uses the local gap and printed style even across a corner", () => {
  const f = openTab();
  f.remember("8", "8N9000", "8N");
  f.state.seats = [numbered("8N-064", -10, 0), numbered("8N-066", 5, 8.66),
    numbered("8N300", -3, 0), numbered("8N302", 3, 0),
    numbered("8S600", 0, -2), numbered("8S602", 0, 2)];
  f.state.groups = [{ id: "island", spots: ["empty", "8N-064", "8N-066"] },
    { id: "opposite", spots: ["8N300", "8N302"] }];
  assert.equal(f.suggest("8N", openChair), "-065");
  // Filling a different island cannot change the caller's saved proposal.
  assert.equal(f.suggest("8N"), "9001");
});

test("row direction works both ways and beats a pair across the aisle in the same group", () => {
  const f = openTab();
  for (const [values, expected] of [[[40, 41], "42"], [[41, 40], "39"]]) {
    f.state.seats = [numbered("8N" + values[0], -24, 0), numbered("8N" + values[1], -12, 0),
      numbered("8N900", -9, 7), numbered("8N902", 6, 7)];
    f.state.groups = [{ id: "bank", spots: ["empty", ...f.state.seats.map(s => s.spotId)] }];
    assert.equal(f.suggest("8N", openChair), expected);
  }
});

test("a new group can continue a clearly aligned neighboring row but cannot borrow from a parallel row", () => {
  const f = openTab();
  f.remember("8", "8N700", "8N");
  f.state.seats = [numbered("8N30", -24, 0), numbered("8N31", -12, 0)];
  f.state.groups = [{ id: "new", spots: ["empty"] }, { id: "existing", spots: ["8N30", "8N31"] }];
  assert.equal(f.suggest("8N", openChair), "32");
  assert.equal(f.suggest("8N", { ...openChair, y: 9 }), "701");
  assert.equal(f.suggest("8N", { ...openChair, x: 200 }), "701");
  f.state.groups[1].spots.pop();
  f.state.groups.push({ id: "third", spots: ["8N31"] });
  assert.equal(f.suggest("8N", openChair), "701");
});

test("at a turn a nearby local range can supply an unused number when its immediate neighbors are occupied", () => {
  const f = openTab();
  f.remember("8", "8N9000", "8N");
  f.state.seats = [numbered("8N42", -8, -7), numbered("8N43", 7, -8),
    numbered("8N40", 150, 150), numbered("8N41", 165, 150), numbered("8N044", 180, 150)];
  f.state.groups = [{ id: "bank", spots: ["empty", "8N42", "8N43"] }];
  assert.equal(f.suggest("8N", openChair), "45");
});
