import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../seat-spots.js", import.meta.url), "utf8");
const remove = runInNewContext(source + "\napplySpotRemoval", { floorPlan: { seatZone: () => "6N" } });

test("deleting a chair detaches every linked desk and preserves other desks and registrations", () => {
  const spot = { id: "chair-a", x: 11, y: 20 };
  const otherSpot = { id: "chair-b", x: 55, y: 40 };
  const desk = { id: "desk-a", kind: "desk", x: 10, y: 20, rotation: 30, width: 80 };
  const second = { ...desk, id: "desk-a2", rotation: 90 };
  const otherDesk = { ...desk, id: "desk-b", spotId: otherSpot.id };
  const floor = { spots: [], plan: { objects: [] } };
  const seat = { id: "registration-a", code: "6N13", spotId: spot.id };
  const otherSeat = { id: "registration-b", code: "6N14", spotId: otherSpot.id };
  const layout = {
    customSpots: [spot, otherSpot], removedSpotIds: [], seats: [seat, otherSeat],
    objects: [{ ...desk, spotId: spot.id }, { ...second, spotId: spot.id }, otherDesk]
  };

  remove(layout, { spot, seats: [seat] }, floor);

  assert.deepEqual(structuredClone(layout), {
    customSpots: [otherSpot], removedSpotIds: [], seats: [otherSeat], objects: [desk, second, otherDesk]
  });
});

test("removing an overridden default chair persists across reloads without changing the default floor", () => {
  const spot = { id: "original", x: 30, y: 25 };
  const floor = { spots: [{ ...spot, x: 20 }], plan: { objects: [{ id: "desk", kind: "desk", x: 18, spotId: spot.id }] } };
  const layout = { customSpots: [spot], removedSpotIds: [], seats: [], objects: null };

  remove(layout, { spot, seats: [] }, floor);
  const saved = JSON.parse(JSON.stringify(layout));
  remove(saved, { spot, seats: [] }, floor);

  assert.deepEqual(saved.removedSpotIds, [spot.id]);
  assert.deepEqual(saved.customSpots, []);
  assert.deepEqual(saved.objects, [{ id: "desk", kind: "desk", x: 18 }]);
  assert.equal(floor.plan.objects[0].spotId, spot.id);
});

test("removing a legacy registration with no chair keeps the inherited floor layout", () => {
  const seat = { id: "legacy", code: "6N9", x: 15, y: 20 };
  const floor = { spots: [], plan: { objects: [] } };
  const layout = { customSpots: [], removedSpotIds: [], seats: [seat], objects: null };
  remove(layout, { spot: null, seats: [seat] }, floor);
  assert.deepEqual(layout, { customSpots: [], removedSpotIds: [], seats: [], objects: null });
});
