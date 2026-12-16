import test from "node:test";
import assert from "node:assert/strict";
import { countSeatChanges, projectFloor, projectionChanges } from "../seat-projection.mjs";

const record = (seats, revision = 1) => ({
  layout: JSON.stringify({
    seats, customSpots: [], removedSpotIds: [], objects: [{ id: "end-4N2", kind: "worktop-end" }], groups: []
  }),
  imports: ["not-public"], revision
});
const row = n => ({ id: "uuid-" + (10 - n), code: "4N" + n, zone: "4N", x: n * n, y: 2, spotId: "chair-" + n });
const rows = [1,2,3,4,5,6].map(row);
const path = (type, key) => "sites/seat-finder/answers/4_" + type + "_" + Buffer.from(key).toString("base64url");
const answer = (map, type, key) => JSON.parse(map.get(path(type, key)).payload);

test("anonymous guide omits all numbers and imports, preserves locations independently of roster order", () => {
  const source = record(rows);
  const map = projectFloor("4", source);
  const guide = map.get("sites/seat-finder/guide/4");
  assert.doesNotMatch(JSON.stringify(guide), /4N\d|not-public/);
  assert.deepEqual(projectFloor("4", record(rows.toReversed())).get("sites/seat-finder/guide/4"), guide);
  for (const {code, ...geometry} of rows) {
    assert.deepEqual(JSON.parse(guide.layout).seats.find(s => s.id === geometry.id), geometry);
  }
  assert.deepEqual(source, record(rows));
});
test("share returns one record, search and chair click return the same three nearest neighbors", () => {
  const map = projectFloor("4", record(rows));
  const one = answer(map,"c","4N1");
  assert.deepEqual(one, {seat:rows[0], nearby:rows.slice(1,4)});
  assert.deepEqual(answer(map,"i",rows[0].id), one);
  assert.deepEqual(answer(map,"s","4N1"), {seat:rows[0]});
  assert.deepEqual(answer(map,"c","4S1"), {seat:null,nearby:[],other:rows[0]});
  assert(!map.has(path("s","4S1")));
});
test("rename, move, delete, then undo regenerate matching entries with no stale numbers", () => {
  const a = record(rows);
  const b = record([{...rows[0], code:"4N17"}, {...rows[1],x:20}, ...rows.slice(3)], 2);
  assert.equal(countSeatChanges(a,b),3);
  assert.equal(countSeatChanges(a,record([])),6);
  for (const [current,next] of [[a,b],[b,a],[a,record([])],[undefined,a]]) {
    const map = projectFloor("4",current);
    for (const [key, value] of projectionChanges("4",current,next)) {
      if (value) map.set(key,value);
      else map.delete(key);
    }
    assert.deepEqual(map,projectFloor("4",next));
  }
  assert.throws(()=>projectFloor("4",record([...rows,rows[0]])), /중복/);
});
