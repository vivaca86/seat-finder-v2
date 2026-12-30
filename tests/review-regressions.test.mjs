// Synthetic regression tests. Only local sources and in-memory browser / database stubs are used.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { projectFloor } from "../seat-projection.mjs";
import { planFloorRestore } from "../floor-history.js";

const root = new URL("../", import.meta.url);
const source = name => readFileSync(new URL(name, root), "utf8");
const app = source("app.js");
const sync = source("seat-sync.js");
const tick = () => new Promise(resolve => setImmediate(resolve));

function section(text, from, to) {
  const a = text.indexOf(from);
  const b = text.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, "시험용 함수 범위 확인 필요 " + from);
  return text.slice(a, b);
}

// 기존 테스트의 가상 UI와 검색 처리 함수를 재사용한다. 실제 DOM과 SDK는 불러오지 않는다.
function publicFixture() {
  const fixture = section(source("tests/public-search.test.mjs"), "const app = source(", 'test("public layout');
  return runInNewContext(fixture + "\nfixture()", { source, runInNewContext, assert, URL });
}

async function delayedPrivateSave(reenter = false) {
  const ui = publicFixture();
  ui.SeatCodePolicy = globalThis.SeatCodePolicy;
  ui.seatSync.epoch = 10;
  const save = runInNewContext([
    section(app, "function seatRosterError(", "function seatLinks("),
    section(sync, "function acceptSharedFloor(", "function seatDataToImport("),
    section(app, "async function updateSeatData(", "function element("),
    "updateSeatData"
  ].join("\n"), ui);
  const wait = Promise.withResolvers();
  ui.seatSync.records.clear(); // 처음 등록하는 층이라 공개 도면도 없다.
  ui.seatSync.canEdit = true;
  ui.state.mode = "register";
  let inFlight = false;
  ui.seatSync.store.updateCloudFloor = async (floor, update) => {
    const { layout } = update(null, 0);
    inFlight = true;
    await wait.promise;
    return { record: { revision: 1, imports: [], layout: JSON.stringify(layout) } };
  };
  const pending = save(layout => { layout.seats.push(...ui.rows); });
  assert.ok(inFlight);
  // 만료 뒤의 상태를 주입한다. 실제 로그인이나 SDK 처리 시간은 시험하지 않는다.
  ui.seatSync.canEdit = false;
  ui.state.mode = "find";
  ui.seatSync.epoch++;
  if (reenter) {
    ui.state.mode = "register";
    ui.seatSync.canEdit = true;
    ui.seatSync.epoch++;
  }
  wait.resolve();
  await pending;
  ui.renderUpdatedSeatData();
  const count = ui.numbers().length;
  return [count === 0, "편집 종료 후 조회 상태에 남은 번호 " + count + "개 (기대 0개)"];
}

function guideFailure() {
  const callbacks = new Map();
  const events = [];
  const store = source("cloud-store.js").replace(/^import [^;]+;$/gm, "").replace(/^export /gm, "");
  const api = runInNewContext(store + `
    ({watchLayouts, disableEditor, enter: () => {editorAttempt = {private:true,verified:true}}})
  `, {
    firebaseConfig: {}, inMemoryPersistence: {}, initializeApp: () => ({}), initializeAuth: () => ({}),
    getFirestore: () => ({}), collection: (_, ...parts) => parts.at(-1),
    onSnapshot(ref, options, success, error) {
      callbacks.set(ref, { success, error });
      return () => {};
    }
  });
  let firstReceipt;
  api.watchLayouts(snapshot => {
    events.push([snapshot.status, snapshot.records.get("6")?.revision]);
    if (events.length === 1) firstReceipt = snapshot.receivedAt;
    else if (snapshot.status === "unavailable") assert.equal(snapshot.receivedAt, firstReceipt);
  });
  callbacks.get("guide").success({ metadata: { fromCache: false }, docs: [{ id: "6", data: () => ({ revision: 7 }) }] });
  assert.equal(events.at(-1)[0], "ready");
  api.enter();
  callbacks.get("guide").error(new Error("가상 구독 종료"));
  api.disableEditor();
  const display = events.map(([status, revision]) => status + " v" + (revision ?? "-")).join(" → ");
  const ended = events.at(-1);
  callbacks.get("guide").success({ metadata: { fromCache: false }, docs: [{ id: "6", data: () => ({ revision: 8 }) }] });
  assert.deepEqual(events.at(-1), ["ready", 8]);
  return [ended[0] === "unavailable" && ended[1] === 7, "편집 중 공개 구독 종료 후 " + display + " (새 응답 전 ready 금지)"];
}

function demoLayout(code) {
  return {
    seats: [{ id: "synthetic-seat", zone: "6N", code, x: 40, y: 50 }],
    customSpots: [{ id: "synthetic-chair", zone: "6N", x: 70, y: 90 }],
    removedSpotIds: [], objects: null, groups: []
  };
}

function extraFields() {
  const layout = demoLayout("6N901");
  layout.seats[0].privateNote = "DEMO-SEAT-NOTE";
  layout.customSpots[0].privateNote = "DEMO-SPOT-NOTE";
  layout.objects = [{ id:"shape-test", kind:"desk", x:1, y:2, width:10, height:20,
    rotation:0, monitorPose:[0, 1, 2], deskEnds:[0, 1], privateNote:{ note:"DEMO-SPOT-NOTE" } }];
  layout.seats.push({id:"neighbor",zone:"6N",code:"6N902",x:20,y:80,extra:{ memo:"DEMO-SEAT-NOTE" }});
  const published = projectFloor("6", { layout: JSON.stringify(layout), revision: 1 });
  const guide = JSON.parse(published.get("sites/seat-finder/guide/6").layout);
  assert.deepEqual(guide.objects[0].monitorPose, [0,1,2]);
  assert.deepEqual(guide.objects[0].deskEnds, [0,1]);
  assert.equal(guide.customSpots[0].x, 70);
  assert.equal(guide.seats[0].code, undefined);
  const hits = { guide: 0, answers: 0 };
  for (const [path, value] of published) {
    if (/DEMO-(?:SEAT|SPOT)-NOTE/.test(JSON.stringify(value))) {
      hits[path.includes("/guide/") ? "guide" : "answers"]++;
    }
  }
  return [hits.guide + hits.answers === 0,
    "추가 메모가 복사된 문서 " + JSON.stringify(hits) + " (기대 모두 0건)"];
}

function wrongFloor() {
  const protect = runInNewContext([
    section(app, "function codeText(", "function readLocalSeatData("),
    section(source("floor-recovery.js"), "function recoveryLayout(", "async function readFloorBackup("),
    "recoveryProtection"
  ].join("\n"), {
    SeatCodePolicy: globalThis.SeatCodePolicy,
    floors: new Map([["6", { zones: ["6N", "6S"], plan: { objects: [] }, spots: [] }]]),
    validDeskGroup: () => true, normalizeDeskGroups: () => [], nearestSeatSpot: () => null,
    codeOrder: new Intl.Collator("ko", { numeric: true }), seatPrefix: /^([1-9]\d*)[ -]*([NS])/
  });
  const restore = code => planFloorRestore("6", null, 0, {
    layout: JSON.stringify(demoLayout(code)), imports: [], revision: 2
  }, protect);
  assert.ok(restore("6N901").record, "정상 대조군 복구 실패");
  assert.ok(restore("6S901").error, "구역 불일치");
  assert.ok(restore("901").error, "층·구역 없는 숫자 번호");
  assert.ok(restore("6N01").record, "선행 0");
  assert.ok(restore("6N회의실").record, "기존 문자 번호");
  assert.throws(() => projectFloor("6", { revision:1, layout:JSON.stringify(demoLayout("6S901")) }), /구역/);
  const accepted = Boolean(restore("8N901").record);
  return [!accepted, "6층 복구 검증에서 8층 번호 " + (accepted ? "수락" : "거절") + " (기대 거절)"];
}

async function delayedTyping() {
  const ui = publicFixture();
  const first = Promise.withResolvers();
  const calls = [];
  const queue = section(source("public-lookup.js"), "let tail =", "export async function loadShareMap(")
    .replace(/^export /gm, "");
  ui.seatSync.store.lookupSeat = runInNewContext(queue + "\nlookupSeat", {
    navigator: {}, singleKey: (_floor, _type, key) => key,
    async fetchAnswer(key) {
      calls.push(key);
      if (calls.length === 1) await first.promise;
      return { seat: ui.rows.find(row => row.code === key), nearby: [] };
    }
  });
  for (const digits of ["0", "00", "007"]) {
    ui.type(digits);
    ui.settle(); // 가상 타이머로 매 입력의 180ms 미리보기 대기를 끝낸다.
    await tick();
  }
  ui.submit();
  await tick();
  assert.equal(calls[0], "8N0");
  first.resolve();
  await tick();
  assert.equal(ui.state.selectedId, ui.rows[0].id, "최종 입력 선택 실패");
  return [calls.join(",") === "8N0,8N007",
    "첫 조회가 느릴 때 실제 대기열에서 모의 조회로 넘긴 값 " + calls.join(" → ") + " (중간 8N00 생략 기대)"];
}


for (const [name, run] of [
  ["S01 · 편집 만료 후 빈 층의 지연 저장", delayedPrivateSave],
  ["S01 · 재로그인 뒤 이전 편집자의 지연 저장", () => delayedPrivateSave(true)],
  ["S02 · 편집 중 구독 종료와 공개 지도 수신 시각", guideFailure],
  ["S03 · 공개 좌석·주변·공유·도형의 추가 필드 제거", extraFields],
  ["S04 · 층·구역 검증과 기존 문자 번호 유지", wrongFloor],
  ["S06 · 지연 조회 중간값 취소와 Enter 재사용", delayedTyping]
]) test(name, async () => {
  const [ok, detail] = await run();
  assert.ok(ok, detail);
});

test("S06 · clearing a preview while waiting on a browser lock consumes no ticket", async () => {
  const ui = publicFixture();
  const request = section(source("public-lookup.js"), "let tail =", "export async function loadShareMap(")
    .replace(/^export /gm, "");
  const gate = Promise.withResolvers();
  let locked = false, lookups = 0;
  ui.seatSync.store.lookupSeat = runInNewContext(request + "\nlookupSeat", {
    navigator: {locks:{ request: async (_,work)=>{locked = true; await gate.promise; return work();} }},
    singleKey:(_f,_type,key)=>key, fetchAnswer:async()=>{lookups++; return null;}
  });
  ui.type("007");
  ui.settle();
  await tick();
  assert.ok(locked);
  ui.clearFindSearch();
  gate.resolve();
  await tick();
  assert.equal(lookups,0);
  assert.equal(ui.state.selectedId,null);
});

test("S08 · old share links use the latest matching geometry, never an older location or a deleted seat", async () => {
  const js = source("public-lookup.js");
  const original = {id:"example",code:"6N901",zone:"6N",spotId:"chair-1",x:20,y:30};
  let geometry = {...original}, response = {seat:{...original}};
  const load = runInNewContext(js.slice(js.indexOf("export async function loadShareMap(")).replace("export ","") +
    "\nloadShareMap", {
    reader:async()=>({db:{}}), doc:()=>({}), singleKey:(_f,_type,value)=>value,
    requestAnswer:async()=>response, getDocFromServer:async()=>({
      exists:()=>true,data:()=>({revision:7,layout:JSON.stringify({seats:[geometry]})})
    })
  });
  assert.equal((await load(original.code)).layout.seats[0].x,20);
  geometry={...original,x:40};
  await assert.rejects(load(original.code), /변경/);
  response={seat:{...geometry}};
  assert.equal((await load(original.code)).layout.seats[0].x,40);
  geometry.spotId="chair-2";
  await assert.rejects(load(original.code), /변경/);
  response=null;
  assert.equal(await load(original.code),null);
});
