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

test("S07 · nearest three preserve the stable full sort, floor scale, room exclusion and number spelling", () => {
  const order = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
  for (const floor of ["4","6"]) {
    const seats = ["01","1","2","3","10","12","101","방"].map((suffix,i) => ({
      id:"test-" + i, code:floor + "N" + suffix, zone:floor + "N",
      ...(i === 7 ? {areaId:"room"} : {x:[1,-1,0,0,0,2,-2][i],y:[0,0,1,-1,0,0,0][i]})
    }));
    for (const group of [seats, seats.toReversed(), seats.slice(2)]) {
      const projection = projectFloor(floor, record(group));
      const scale = floor === "4" ? 2373 / 2906 : 1;
      for (const seat of group) {
        const distance = s => Math.hypot((seat.x-s.x)*scale, seat.y-s.y);
        const expected = group.filter(s => s !== seat && !s.areaId && !seat.areaId)
          .sort((a,b) => distance(a) - distance(b) || order.compare(a.code,b.code)).slice(0,3);
        const lookup = "sites/seat-finder/answers/" + floor + "_c_" + Buffer.from(seat.code).toString("base64url");
        assert.deepEqual(JSON.parse(projection.get(lookup).payload), { seat, nearby:expected });
      }
    }
  }
});

test("S07 · failed or superseded writes do not poison cached projections with the same revision", () => {
  const cache = new Map();
  const a = record(rows), b = record(rows.slice(2),2);
  const c = record(rows.toReversed(),2), d = record([{...rows[0],x:7}, ...rows.slice(1)],3);
  for (const [from,to] of [[a,b],[c,d],[d,b],[b,a],[a,record([])]]) {
    assert.deepEqual(projectionChanges("4",from,to,cache), projectionChanges("4",from,to));
  }
  assert.equal(cache.size,1);
});

test("S04 · an existing mismatch can be corrected but not newly published", () => {
  const invalid = record([{ ...rows[0], code:"6N10" }]);
  const valid = record([rows[0]],2);
  const changes = projectionChanges("4", invalid, valid);
  assert.equal(changes.get(path("c","6N10")),null);
  assert.ok(changes.get(path("c","4N1")));
  assert.throws(() => projectionChanges("4",valid,invalid), /구역/);
});
