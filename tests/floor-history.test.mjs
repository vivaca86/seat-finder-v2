import assert from "node:assert/strict";
import test from "node:test";
import { planFloorUndo } from "../floor-history.js";

const empty = { seats: [], objects: null };
const seat = { id: "seat-a", spotId: "chair-1", code: "6N1", x: 10, y: 20 };
const record = seats => ({ layout: JSON.stringify({ ...empty, seats }), imports: ["receipt"], revision: 8 });

test("undoing a first import lists every affected code before returning a writable record", () => {
  const current = record([seat, { ...seat, id: "seat-b", code: "6N2" }]);
  const previous = { layout: null, imports: [], revision: 8 };
  assert.deepEqual(planFloorUndo(current, previous, 8, empty), { affected: ["6N1 삭제", "6N2 삭제"] });
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, true).record,
    { layout: JSON.stringify(empty), imports: [], revision: 9 });
});

test("a confirmed rename restores exact prior data only for the reviewed revision", () => {
  const current = record([{ ...seat, code: "6N3" }]), previous = record([seat]);
  assert.deepEqual(planFloorUndo(current, previous, 8, empty), { affected: ["6N3 → 6N1"] });
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, true).record, { ...previous, revision: 9 });
  assert.ok(planFloorUndo({ ...current, revision: 9 }, previous, 8, empty, true).error);
  assert.ok(planFloorUndo(current, undefined, 8, empty, true).error);
});

test("undoing a move or recovering a deleted number preserves the original roster and links", () => {
  const previous = record([seat]);
  for (const current of [record([{ ...seat, x: 30 }]), record([])]) {
    assert.deepEqual(planFloorUndo(current, previous, 8, empty).record, { ...previous, revision: 9 });
  }
});
