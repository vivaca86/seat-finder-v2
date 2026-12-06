import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../desk-groups.js", import.meta.url), "utf8");
const join = runInNewContext(source + "\njoinWorkstationGroup", {
  activeFloorParts: layout => layout.objects,
  allSeatSpots: layout => layout.customSpots,
  crypto: { randomUUID: () => "new" }
});

function fixture() {
  return {
    objects: [
      { kind: "desk", id: "a", spotId: "chair-a" },
      { kind: "desk", id: "b", spotId: "chair-b" },
      { kind: "cabinet", id: "return" }
    ],
    customSpots: [{ id: "chair-a" }, { id: "chair-b" }],
    seats: [{ id: "registration", code: "8N72", spotId: "chair-a" }],
    groups: []
  };
}

test("detaching one desk removes only its linked chair from the same group and preserves both registrations and geometry", () => {
  const layout = fixture();
  layout.groups.push({ id: "bank", parts: ["a", "b", "return"], spots: ["chair-a", "chair-b"] });
  const expected = structuredClone(layout);
  expected.groups[0] = { id: "bank", parts: ["b", "return"], spots: ["chair-b"] };
  const detach = runInNewContext(source + "\ndetachSelectedDesk");
  const ref = { kind: "desk", id: "a" };
  assert.deepEqual(structuredClone(detach(layout, [{ object: layout.objects[0], ref }])), { selected: [ref] });
  assert.deepEqual(structuredClone(layout), expected);
});

test("full ungroup describes all members and rejects a newer revision before or after confirmation", async () => {
  const editor = readFileSync(new URL("../layout-editor.js", import.meta.url), "utf8");
  const selectionCode = editor.slice(editor.indexOf("function layoutSelectionGroups"), editor.indexOf("function layoutItems"));
  const code = [source, selectionCode, editor.slice(editor.indexOf("async function saveLayoutChange"), editor.indexOf("function bindLayoutEditor"))].join("\n");
  const layout = fixture();
  layout.groups = [{ id: "bank", parts: ["a", "b", "return"], spots: ["chair-a", "chair-b"] }];
  const ref = { kind: "desk", id: "a" }, selection = [{ ref, object: layout.objects[0] }];
  const records = new Map([["8", { revision: 10 }]]);
  const state = { floor: "8", groups: layout.groups, layoutEdit: { selected: [ref] } };
  let transactions = 0, problem, serverRevision = 10, close, lastResult;
  const nodes = { "group-title": {}, "group-impact": {}, "group-confirm": {},
    "group-dialog": { addEventListener(_, listener) { close = listener; }, showModal() {} } };
  const { requestGroupChange, saveLayoutChange } = runInNewContext(code + "\n({requestGroupChange,saveLayoutChange})", {
    state, seatSync: { canEdit: true, records }, layoutUI: { ungroup: {}, group: {}, detach: {} },
    byId: id => nodes[id], selectedLayoutItems: () => selection, setBusy() {}, renderRegistered() {}, refreshSeatData() {},
    presentLayoutChange(message) { problem = message; },
    updateSeatData: async update => { transactions++; lastResult = update(layout, serverRevision); return lastResult; }
  });
  requestGroupChange("ungroup");
  assert.match(nodes["group-impact"].textContent, /묶음 1개.*도면 요소 3개와 좌석 점 2개/);
  nodes["group-dialog"].returnValue = "cancel";
  close();
  assert.equal(transactions, 0);

  requestGroupChange("ungroup");
  records.set("8", { revision: 11 });
  nodes["group-dialog"].returnValue = "apply";
  close();
  assert.match(problem, /변경/);
  assert.equal(transactions, 0);

  serverRevision = 12;
  const expected = structuredClone(layout.groups);
  for (const action of ["group", "detach", "ungroup"]) {
    await saveLayoutChange(action, { revision: 11, id: "new" });
    assert.match(lastResult.error, /묶음이 변경/);
    assert.deepEqual(layout.groups, expected);
  }
});

test("adding a rear worktop to a bank only appends the furniture ID", () => {
  const layout = fixture();
  layout.groups.push({ id: "bank", parts: ["a", "b"], spots: ["chair-b"] });
  const expected = structuredClone(layout);
  expected.groups[0].parts.push("return");
  join(layout, "return", "a");
  assert.deepEqual(structuredClone(layout), expected);
});

test("a rear worktop on a standalone desk groups with its existing chair", () => {
  const layout = fixture();
  const expected = structuredClone(layout);
  expected.groups.push({ id: "manual-bank-new", parts: ["a", "return"], spots: ["chair-a"] });
  join(layout, "return", "a");
  assert.deepEqual(structuredClone(layout), expected);
});

test("a spanning end worktop groups both ungrouped desks and their linked chairs once", () => {
  const layout = fixture(), expected = structuredClone(layout);
  expected.groups.push({ id: "manual-bank-new", parts: ["a", "b", "return"], spots: ["chair-a", "chair-b"] });
  join(layout, "return", "a", ["a", "b"]);
  join(layout, "return", "a", ["a", "b"]);
  assert.deepEqual(structuredClone(layout), expected);
});

test("a spanning end worktop appends the ungrouped desk to the existing bank on either side", () => {
  for (const grouped of ["a", "b"]) {
    const layout = fixture(), standalone = grouped === "a" ? "b" : "a";
    layout.groups.push({ id: "bank", parts: [grouped], spots: ["chair-" + grouped] });
    const expected = structuredClone(layout);
    expected.groups[0].parts.push(standalone, "return");
    expected.groups[0].spots.push("chair-" + standalone);
    join(layout, "return", "a", ["a", "b"]);
    assert.deepEqual(structuredClone(layout), expected);
  }
});

test("a spanning end worktop only appends itself to the clicked bank when both banks already exist", () => {
  for (const clicked of ["a", "b"]) {
    const layout = fixture();
    layout.groups.push({ id: "first", parts: ["a"], spots: ["chair-a"] },
      { id: "second", parts: ["b"], spots: ["chair-b"] });
    const expected = structuredClone(layout);
    expected.groups.find(group => group.parts.includes(clicked)).parts.push("return");
    join(layout, "return", clicked, ["b", "a"]);
    assert.deepEqual(structuredClone(layout), expected);
  }
});

test("a spanning end worktop preserves an existing bank's chair choices", () => {
  const layout = fixture();
  layout.groups.push({ id: "bank", parts: ["a", "b"], spots: ["chair-a"] });
  const expected = structuredClone(layout);
  expected.groups[0].parts.push("return");
  join(layout, "return", "a", ["a", "b"]);
  assert.deepEqual(structuredClone(layout), expected);
});

test("a workstation and chair keep their bank until an actual join transfers both to another bank", () => {
  const layout = fixture();
  layout.groups.push({ id: "first", parts: ["a"], spots: ["chair-a"] },
    { id: "second", parts: ["b", "return"], spots: ["chair-b"] });
  const original = structuredClone(layout.groups);
  join(layout, "b");
  join(layout, "b", "missing-target");
  assert.deepEqual(structuredClone(layout.groups), original);
  join(layout, "b", "a");
  assert.deepEqual(structuredClone(layout.groups), [
    { id: "first", parts: ["a", "b"], spots: ["chair-a", "chair-b"] },
    { id: "second", parts: ["return"], spots: [] }
  ]);
});
