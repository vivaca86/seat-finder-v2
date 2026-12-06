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
