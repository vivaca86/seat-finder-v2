import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const sources = ["workstations.js", "floor-objects.js", "desk-groups.js", "layout-editor.js"].map(name =>
  readFileSync(new URL(`../${name}`, import.meta.url), "utf8")).join("\n");

function fixture(mobile = true) {
  const desk = { kind: "desk", id: "desk", shape: "joined-workstation", spotId: "chair", x: 64, y: 80, width: 22, height: 13, rotation: 114 };
  const spot = { id: "chair", x: 72, y: 81 };
  const other = { ...desk, id: "adjacent", spotId: "other-chair", x: 40 };
  const state = { objects: [desk, other], customSpots: [spot, { id: "other-chair", x: 46, y: 82 }], seats: [],
    layoutEdit: { selected: [{ kind: "seat", id: spot.id }] } };
  const api = runInNewContext(sources + "\n({ layoutPainting, outlineMobileLayoutItem })", {
    document: { getElementById: () => null }, state, seatSync: { canEdit: true },
    mobileLayoutScreen: { matches: mobile }, allSeatSpots: layout => layout.customSpots,
    mapView: { plan: { seatPart: s => ({ ...s, kind: "seat", width: 6, height: 5, rotation: 0 }) } }
  });
  return { state, desk, ...api };
}

test("mobile outlines exactly the desk and linked chair from either single selection", () => {
  const { state, desk, layoutPainting } = fixture();
  const ids = () => Array.from(layoutPainting(null).mobileScope, item => item.ref.id).sort();
  assert.deepEqual(ids(), ["chair", "desk"]);
  state.layoutEdit.selected = [{ kind: "desk", id: desk.id }];
  assert.deepEqual(ids(), ["chair", "desk"]);
  state.layoutEdit.selected = [{ kind: "desk", id: desk.id }, { kind: "seat", id: "chair" }];
  assert.deepEqual(ids(), ["chair", "desk"]);
  state.layoutEdit.selected.push({ kind: "desk", id: "adjacent" });
  assert.deepEqual(ids(), ["adjacent", "chair", "desk", "other-chair"]);
  state.layoutEdit.selected = [{ kind: "seat", id: "chair" }];
  state.layoutEdit.action = "remove";
  state.layoutEdit.review = { deskIds: [desk.id] };
  assert.deepEqual(ids(), ["chair"]);
});

test("preview uses the proposed items and destinations including new chairs and rear panels", () => {
  const { state, desk, layoutPainting } = fixture();
  const items = [{ object: { ...desk, id: undefined, spotId: "new", x: 96 } },
    { object: { kind: "seat", x: 95, y: 81 }, newSpotId: "new" }];
  state.layoutEdit.action = "add";
  assert.equal(layoutPainting(null).mobileScope.length, 0);
  let drawn = layoutPainting({ items });
  assert.equal(drawn.mobileScope, items);
  assert.deepEqual(Array.from(drawn.selection), items.map(i => i.object));
  const panel = { kind: "cabinet", x: 70, y: 75, width: 5, height: 12 };
  drawn = layoutPainting({ items: [{ object: panel }], mateId: desk.id });
  assert.deepEqual(Array.from(drawn.selection), [panel]);
  state.layoutEdit.action = "move";
  assert.equal(layoutPainting({ items, error: "blocked" }).mobileScope, items);
});

test("desktop selection and find-mode floor rendering retain their previous scope", () => {
  const { layoutPainting } = fixture(false);
  assert.equal(layoutPainting(null).mobileScope, null);
  assert.deepEqual(Array.from(layoutPainting(null).selection, p => p.kind), ["seat"]);
  const mobile = fixture();
  mobile.state.layoutEdit = null;
  assert.equal(mobile.layoutPainting(null).mobileScope, null);
  assert.equal(mobile.layoutPainting(null).selection.length, 0);
});

test("physical chair outline follows the linked desk frame and keeps a visible screen-pixel stroke", () => {
  const { desk, outlineMobileLayoutItem } = fixture();
  const calls = [];
  const ctx = new Proxy({}, { get(target, key) {
    return target[key] ?? ((...args) => calls.push([key, ...args]));
  }, set(target, key, value) { calls.push([key, value]); target[key] = value; return true; } });
  outlineMobileLayoutItem(ctx, { kind: "seat", x: 78, y: 64, rotation: 0 }, desk, .6);
  assert.deepEqual(calls[1], ["translate", 78, 64]);
  assert.deepEqual(calls[2], ["rotate", desk.rotation * Math.PI / 180]);
  assert.equal(calls.filter(c => c[0] === "stroke").length, 2);
  assert.ok(calls.some(c => c[0] === "roundRect"));
  assert.ok(calls.findLast(c => c[0] === "lineWidth")[1] * .6 >= 1.5);
});
