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

test("joining and detaching a workstation still moves its linked chair", () => {
  const layout = fixture();
  layout.groups.push({ id: "first", parts: ["a"], spots: ["chair-a"] },
    { id: "second", parts: ["b", "return"], spots: ["chair-b"] });
  join(layout, "b", "a");
  assert.deepEqual(structuredClone(layout.groups), [
    { id: "first", parts: ["a", "b"], spots: ["chair-a", "chair-b"] },
    { id: "second", parts: ["return"], spots: [] }
  ]);
  join(layout, "b");
  assert.deepEqual(structuredClone(layout.groups[0]), { id: "first", parts: ["a"], spots: ["chair-a"] });
});
