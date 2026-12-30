import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { inspectBackup } from "../tools/check-projection.mjs";

function fixture(code = "6N03") {
  const layout = JSON.stringify({seats:[
    {id:"seat-a",code,zone:"6N",x:30,y:10},
    {id:"seat-b",code:"6N3",zone:"6N",x:31,y:10},
    {id:"room",code:"6N회의실",zone:"6N",areaId:"test-room"}
  ]});
  const saved = {floor:"6",record:{revision:2,layout},seatCount:3,
    sha256:createHash("sha256").update(layout).digest("hex")};
  return {format:"seat-finder-v2-backup",version:1,
    floors:Array.from({length:8},(_,i)=>i===4?saved:{floor:String(i+2),record:null,seatCount:0,sha256:null})};
}
test("S03/S04 · local projection audit lists only counts and identifies legacy records",()=>{
  const result=inspectBackup(fixture());
  assert.deepEqual(result[4],{floor:"6",revision:2,seats:3,legacy:1,answers:11});
  assert.doesNotMatch(JSON.stringify(result),/6N|회의실|seat-a/);
  for (const bad of ["9N3","6S3","6N3"]) assert.throws(()=>inspectBackup(fixture(bad)));
  const damaged=fixture();
  damaged.floors[4].record.layout+=" ";
  assert.throws(()=>inspectBackup(damaged));
});
