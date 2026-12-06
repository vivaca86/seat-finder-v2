import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = ["floor-objects.js", "desk-groups.js", "layout-editor.js"]
  .map(file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8")).join("\n");
const state = { groups: [{ id: "bank", parts: ["desk", "end"], spots: ["chair"] }] };
const hint = runInNewContext(source + "\nmobileLayoutHint", { state, document: { getElementById: () => null } });
const item = (kind, id) => ({ ref: { kind, id }, object: { kind, id } });
const desk = item("desk", "desk"), end = item("cabinet", "end"), chair = item("seat", "chair");
chair.seats = { spot: { id: "chair" }, seats: [{ code: "8N49" }] };
const summary = (selected, items, changes = {}, preview = null) =>
  structuredClone(hint({ selected: selected.map(i => i.ref), ...changes }, items, preview));

test("mobile cabinet or desk placement names the new item even before the first map tap", () => {
  assert.equal(hint(null, [], null), null);
  assert.equal(summary([], []), null);
  assert.deepEqual(summary([], [], { action: "add", adding: "desk" }),
    { subject: "새 책상", detail: "의자 1개 함께 추가", kind: "desk" });
  assert.deepEqual(summary([], [], { action: "add", adding: "seat" }),
    { subject: "새 좌석", detail: "놓을 위치 선택", kind: "seat" });
  assert.equal(summary([], [end], { action: "add", adding: "cabinet", rearShape: "desk-end-double" },
    { object: end.object, mateIds: ["a", "b"] }).subject, "끝 상판 · 두 칸 연결");
  assert.equal(summary([], [], { action: "add", adding: "cabinet", rearShape: "worktop-end" }).detail, "붙일 책상 뒷변 선택");
  assert.deepEqual(summary([], [end], { action: "add", adding: "table" }, { items: [end] }),
    { subject: "새 테이블", detail: "선택한 위치에 추가", kind: "item" });
});

test("the chosen chair or desk keeps its seat number and only names items in the actual move or rotation", () => {
  assert.deepEqual(summary([chair], [desk, chair], { action: "move" }),
    { subject: "8N49", detail: "책상과 의자 함께 이동", kind: "seat" });
  assert.deepEqual(summary([desk], [desk, chair], { properties: { quick: true } }),
    { subject: "8N49", detail: "책상과 의자 함께 회전", kind: "desk" });
  assert.equal(summary([chair], [chair], { action: "move" }).detail, "의자만 이동");
  assert.equal(summary([desk], [desk], { action: "move" }).detail, "책상만 이동");
  assert.equal(summary([desk], [desk, chair], { edgeFit: {}, action: "move" }).detail, "책상과 의자 함께 모서리 맞춤");
  assert.equal(summary([end], [end]).detail, "단독 선택");
  assert.deepEqual(summary([chair], [chair], { action: "remove", review: { seats: [{ code: "8N49" }], deskIds: ["desk"] } }),
    { subject: "8N49", detail: "의자·번호 삭제 · 책상 연결 해제", kind: "seat" });
  assert.equal(summary([chair], [chair], { action: "remove", review: { seats: [], deskIds: ["desk"] } }).detail, "의자 삭제 · 책상 연결 해제");
});

test("group counts match the affected items, including a linked chair that was absent from the selected group", () => {
  const group = [desk, end, chair], items = [...group, item("seat", "second")];
  assert.deepEqual(summary(group, items, { properties: { groupId: "bank" } }),
    { subject: "책상 묶음", detail: "가구 2개 · 의자 2개 회전", kind: "group" });
  const mixed = [desk, item("wall", "wall")];
  assert.deepEqual(summary([desk, end], [desk, end, chair]),
    { subject: "2개 선택", detail: "가구 2개", kind: "group" });
  const active = summary(mixed, [...mixed, chair], { action: "move" });
  assert.deepEqual(active, { subject: "여러 요소", detail: "가구 1개 · 의자 1개 · 시설 1개 이동", kind: "group" });
  assert.deepEqual(summary(mixed, [...mixed, chair], { action: "move" }, { error: "occupied" }), active);
});
