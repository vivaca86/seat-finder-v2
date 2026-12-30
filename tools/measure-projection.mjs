// Deterministic synthetic benchmark. No network or production files.
import { projectionChanges } from "../seat-projection.mjs";
import assert from "node:assert/strict";

function floor(count, revision) {
  return { revision, layout:JSON.stringify({ seats:Array.from({length:count},(_,i)=>({
    id:"s" + i, code:"6N" + (i+1), zone:"6N",
    x:(i%20) * 20 + Number(i===0 && revision===2), y:Math.floor(i/20)*20
  })) }) };
}

function median(run) {
  run();
  const samples = Array.from({length:7},()=>{
    const start = performance.now();
    run();
    return performance.now()-start;
  });
  return samples.sort((a,b)=>a-b)[3].toFixed(1);
}
for (const count of [50,150,300,500]) {
  const a = floor(count,1), b = floor(count,2);
  const baseline = projectionChanges("6",a,b);
  const memo = new Map();
  projectionChanges("6",b,a,memo);
  assert.deepEqual(projectionChanges("6",a,b,memo),baseline);
  const cold = median(()=>projectionChanges("6",a,b));
  let alternate = false;
  const warm = median(()=>{
    const first = alternate ? a : b, second = alternate ? b : a;
    alternate = !alternate;
    projectionChanges("6",first,second,memo);
  });
  console.log(count + "석 · 변경 문서 " + baseline.size + "개 · 캐시 없음 " + cold + " ms · 이전 도면 재사용 " + warm + " ms");
}
