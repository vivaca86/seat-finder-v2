import assert from "node:assert/strict";
import test from "node:test";
import { planFloorRestore, planFloorUndo } from "../floor-history.js";

const empty = { seats: [], objects: null };
const seat = { id: "seat-a", spotId: "chair-1", code: "6N1", x: 10, y: 20 };
const record = seats => ({ layout: JSON.stringify({ ...empty, seats }), imports: ["receipt"], revision: 8 });

test("undoing a first import lists every affected code before returning a writable record", () => {
  const current = record([seat, { ...seat, id: "seat-b", code: "6N2" }]);
  const previous = { layout: null, imports: [], revision: 8 };
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, false, true), { affected: ["6N1 삭제", "6N2 삭제"] });
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, true).record,
    { layout: JSON.stringify(empty), imports: [], revision: 9 });
});

test("a confirmed rename restores exact prior data only for the reviewed revision", () => {
  const current = record([{ ...seat, code: "6N3" }]), previous = record([seat]);
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, false, true), { affected: ["6N3 → 6N1"] });
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, true).record, { ...previous, revision: 9 });
  assert.ok(planFloorUndo({ ...current, revision: 9 }, previous, 8, empty, true).error);
  assert.ok(planFloorUndo(current, undefined, 8, empty, true).error);
});

test("undoing a move or recovering a deleted number preserves the original roster and links", () => {
  const previous = record([seat]);
  for (const current of [record([{ ...seat, x: 30 }]), record([])]) {
    assert.deepEqual(planFloorUndo(current, previous, 8, empty, false, true).record, { ...previous, revision: 9 });
  }
});

test("undo requires review when a retained number would move to another chair", () => {
  const current = record([seat]), previous = record([{ ...seat, spotId: "chair-2" }]);
  assert.deepEqual(planFloorUndo(current, previous, 8, empty, false, true), { affected: ["6N1 좌석 연결 변경"] });
  assert.equal(planFloorUndo(current, previous, 8, empty, true).record.layout, previous.layout);
});

test("an unknown change always returns both versions for review and cannot overwrite a newer change", () => {
  const before = record([{ ...seat, x: 100 }]), previous = record([seat]);
  const preview = planFloorUndo(before, previous, 8, empty);
  assert.deepEqual(preview, { affected: [], sharedReview: { before: before.layout, after: previous.layout } });
  assert.ok(planFloorUndo({ ...before, revision: 9 }, previous, 8, empty, true).error);
  assert.equal(planFloorUndo(before, previous, 8, empty, true).record.layout, previous.layout);
  assert.ok(planFloorUndo(record([]), { ...record([]), layout: null }, 8, empty).sharedReview);
});

test("restore keeps all current numbers and links, including on a transaction retry", () => {
  const current = record([seat]), valid = () => "";
  for (const rows of [[], [{ ...seat, id: "another" }], [{ ...seat, code: "6N2" }], [{ ...seat, spotId: "chair-2" }]]) {
    assert.ok(planFloorRestore("6", current, 8, record(rows), valid).error);
  }
  assert.ok(planFloorRestore("6", { ...current, revision: 9 }, 8, current, valid).error);
  assert.ok(planFloorRestore("6", current, 8, current).error);
  assert.ok(planFloorRestore("6", current, 8, current, () => undefined).error);
  assert.deepEqual(planFloorRestore("6", current, 8, current, () => "좌석 점이 없습니다."), { error: "좌석 점이 없습니다." });
  const duplicate = record([seat, { ...seat, code: "6N2" }]);
  assert.ok(planFloorRestore("6", current, 8, duplicate, valid).error);
});

test("restoring uses the verified layout, retains migration receipts and advances only the live revision", () => {
  const current = record([seat]);
  const source = { ...record([seat, { ...seat, id: "b", code: "6N2", spotId: "chair-2" }]), revision: 4, imports: ["older"] };
  const restored = planFloorRestore("6", current, 8, source, (before, after, floor) => {
    assert.equal(before.seats.length, 1);
    assert.equal(after.seats.length, 2);
    assert.equal(floor, "6");
    return "";
  });
  assert.deepEqual(restored, { record: { layout: source.layout, imports: ["receipt", "older"], revision: 9 } });
  assert.deepEqual(planFloorRestore("6", current, 8, current, () => ""), { record: current, unchanged: true });
  assert.deepEqual(planFloorRestore("6", null, 0, source, before => {
    assert.equal(before, null);
    return "";
  }), { record: { layout: source.layout, imports: source.imports, revision: 1 } });
});
