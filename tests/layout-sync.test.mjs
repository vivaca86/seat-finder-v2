import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const editor = read("layout-editor.js"), sync = read("seat-sync.js");
const slice = (source, first, end) => source.slice(source.indexOf(first), source.indexOf(end, source.indexOf(first)));
const source = [read("desk-groups.js"), slice(sync, "function sameGroupMembers", "function mergeLegacySeatData"),
  slice(editor, "function layoutSelectionGroups", "function layoutItems")].join("\n");

function fixture() {
  const refs = [{ id: "A", kind: "desk" }, { id: "B", kind: "desk" }, { id: "a", kind: "seat" }, { id: "b", kind: "seat" }];
  const group = { id: "bank", parts: ["A", "B"], spots: ["a", "b"] };
  const edit = { individual: false };
  const state = { floor: "8", groups: [group], layoutEdit: edit, refs };
  const seatSync = { records: new Map([["8", { revision: 225 }]]) };
  const api = runInNewContext(source + "\n({rememberLayoutSelection,reconcileLayoutSelection})", {
    state, seatSync, selectedLayoutItems: (s, selected) => selected.filter(ref => s.refs.includes(ref))
  });
  api.rememberLayoutSelection(edit, refs);
  return { state, refs, edit, group, bump: r => seatSync.records.set("8", { revision: r }), ...api };
}

test("a regrouped bank immediately drops its old selection, including before moving and during rotation or drag", () => {
  for (const draft of [{}, { action: "move", dragging: true }, { properties: { groupId: "bank", rotation: 30 } }]) {
    const f = fixture();
    Object.assign(f.edit, draft, { baseRevision: 225 });
    f.state.groups = [{ id: "bank", parts: ["B"], spots: ["b"] }];
    f.bump(226);
    assert.match(f.reconcileLayoutSelection(f.edit), /묶음 구성이 변경/);
    assert.equal(f.edit.selected.length, 0);
    assert.equal(f.edit.action, null);
    assert.equal(f.edit.properties, false);
    assert.equal(f.edit.dragging, false);
    assert.equal(f.reconcileLayoutSelection(f.edit), "");
  }
});

test("a reviewed individual selection survives an unrelated edit, but its stale preview cannot be applied", () => {
  const f = fixture();
  f.edit.individual = true;
  f.rememberLayoutSelection(f.edit, f.refs.slice(0, 1));
  f.edit.properties = { rotation: 30 };
  f.edit.baseRevision = 225;
  f.bump(226);
  assert.match(f.reconcileLayoutSelection(f.edit), /미리보기를 닫았습니다/);
  assert.equal(f.edit.properties, false);
  assert.equal(f.edit.selected[0].id, "A");
  f.state.refs = f.refs.slice(1);
  f.bump(227);
  assert.match(f.reconcileLayoutSelection(f.edit), /요소가 삭제/);
  assert.equal(f.edit.selected.length, 0);
});

test("group membership order and metadata-only refreshes do not invalidate selection; a pending save defers reconciliation", () => {
  const f = fixture();
  f.edit.properties = { groupId: "bank", rotation: 30 };
  f.edit.baseRevision = 225;
  assert.equal(f.reconcileLayoutSelection(f.edit), "");
  assert.equal(f.edit.properties.rotation, 30);
  f.edit.saving = true;
  f.state.groups = [{ id: "bank", parts: ["B", "A"], spots: ["b", "a"] }];
  f.bump(226);
  assert.equal(f.reconcileLayoutSelection(f.edit), "");
  assert.equal(f.edit.properties.rotation, 30);
  f.edit.saving = false;
  f.edit.properties = false;
  assert.equal(f.reconcileLayoutSelection(f.edit), "");
  assert.equal(f.edit.selected.length, 4);
});

test("canceling a rear top restores its original selection only while that floor version is current", () => {
  for (const peerChanged of [false, true]) {
    const desk = { kind: "desk", id: "A" }, state = { floor: "8", groups: [] };
    const edit = state.layoutEdit = { selected: [desk], individual: true, action: null };
    const records = new Map([["8", { revision: 42 }]]);
    const { start, cancel } = runInNewContext(source + "\n" +
      slice(editor, "function startLayoutAction", "function openLayoutProperties") +
      "\n({start:startLayoutAction,cancel:cancelLayoutAction})", {
      state, seatSync: { records }, worktopModes: { "worktop-end": {} }, ui: { canvas: { focus() {} } },
      selectedLayoutItems: () => [{ ref: desk, object: desk }], layoutSnapDistance: () => 3,
      deskUnlinkNotice: () => "", presentLayoutChange() {}, previewWorktopOnDesk() {}
    });
    start("add", "worktop-end");
    assert.equal(edit.selected.length, 0);
    if (peerChanged) records.set("8", { revision: 43 });
    cancel();
    assert.equal(edit.action, null);
    assert.deepEqual(Array.from(edit.selected), peerChanged ? [] : [desk]);
  }
});
