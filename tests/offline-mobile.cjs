// Optional Chromium smoke test. All requests are intercepted before page creation.
// Requires the playwright package and Chromium (or PW_CHROMIUM set to its executable).
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..");
const origin = "https://seat-test.invalid";
const contentType = { ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css",
  ".html":"text/html", ".svg":"image/svg+xml", ".webmanifest":"application/json", ".png":"image/png" };

const fakeSdk = `
export const initializeApp = () => ({}), getFirestore = () => ({});
export const inMemoryPersistence = {}, indexedDBLocalPersistence = {};
export const initializeAuth = () => ({ authStateReady: async () => {}, currentUser:null });
export const signInAnonymously = async auth => ({
  user: auth.currentUser = {uid: "local-only", getIdToken: async () => "offline-fixture"}
});
export const signOut = async auth => { auth.currentUser = null; };
const ref = (base,...parts) => ({ id:parts.at(-1), path:[base?.path,...parts].filter(Boolean).join("/") });
export const collection=ref, doc=ref;
const s={id:"sample-seat",code:"6N901",zone:"6N",x:220,y:230};
const layout=seats=>JSON.stringify({ seats,customSpots:[],removedSpotIds:[],objects:null,groups:[] });
const record={layout:layout([s]),revision:1,imports:[]};
const {code,...geometry}=s;
const guide={layout:layout([geometry]),revision:1,total:1};
const row={id:"f6-n901",code:"6N901",floor:"6",editKind:"seat",reason:"샘플 검수",seatId:s.id,
  deskId:"sample-desk",spotId:null,x:s.x,y:s.y};
export const getDocFromServer=async r=>({exists:()=>true, data:()=>r.id==="review"?[row]:
  {payload:JSON.stringify({seat:s,nearby:[]})}});
export const getDocsFromServer=async ()=>({docs:[],size:0});
export const limit=()=>{}, orderBy=()=>{}, query=()=>{}, startAfter=()=>{}, where=()=>{};
export const setDoc=async()=>{}, deleteDoc=async()=>{}, serverTimestamp=()=>0;
export const writeBatch=()=>({set(){},commit:async()=>{}});
export const runTransaction=async (_,work)=>work({set(){},get:async r=>({data:()=>
  r.path.includes("/undo/")?{layout:layout([]),revision:1,imports:[]}:
  r.path.includes("/floors/")?record:undefined})});
export function onSnapshot(ref,opts,next,fail) {
  if (typeof opts==="function") next=opts;
  const data=ref.id==="guide"?guide:ref.id==="floors"?record:ref.id==="undo"?{revision:1}:null;
  let enabled=true;
  queueMicrotask(()=>{ if(enabled) next({metadata:{fromCache:false,hasPendingWrites:false},
    docs:data?[{id:"6",data:()=>data}]:[]}) });
  return ()=>{enabled=false};
}
`;
const guard = `
export const reserveAttempt=async()=>({client:"local",nonce:"test",info:{count:1,tier:0}});
export const resetAttempts=async()=>{}, activeBlocks=async()=>[], releaseBlock=async()=>{};
`;
async function main() {
  const browser = await chromium.launch({headless:true, executablePath:process.env.PW_CHROMIUM || undefined});
  try {
    const context = await browser.newContext({ viewport:{width:360,height:740}, hasTouch:true, isMobile:true,
      locale:"ko-KR", serviceWorkers:"block" });
    const unhandled = [], errors = [];
    let storeLoads = 0;
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      const script = body => route.fulfill({contentType:"text/javascript",headers:{"Access-Control-Allow-Origin":"*"},body});
      if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) return script(fakeSdk);
      if (url.hostname === "firestore.googleapis.com") return route.fulfill({json:{}});
      if (url.origin !== origin) { unhandled.push(url.hostname); return route.abort(); }
      if (url.pathname === "/cloud-store.js" && ++storeLoads===1) return route.fulfill({status:503,body:"offline"});
      if (url.pathname === "/firebase-config.js") return script("export const firebaseConfig={projectId:'synthetic'}");
      if (url.pathname === "/access-guard.js") return script(guard);
      const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const type = contentType[path.extname(name)];
      if (!type || !/^(assets\/)?[a-zA-Z0-9._-]+$/.test(name)) return route.abort();
      return route.fulfill({contentType:type,body:await fs.readFile(path.join(root,name))});
    });
    await context.addInitScript(() => {
      const original = window.setTimeout.bind(window);
      window.setTimeout = (cb, ms, ...args) => {
        if (ms === 12*3600000) window.expireFixture = cb;
        return original(cb, ms, ...args);
      };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7000);
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(origin + "/");
    await page.waitForFunction(()=>seatSync.status==="ready");
    assert.equal(storeLoads,2);
    assert.equal(page.frames().length,2);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const login = async () => {
      await page.locator("#switch-mode").click();
      await page.locator("#editor-password").fill("0000");
      await page.locator("#editor-submit").click();
      await page.waitForFunction(()=>document.body.dataset.mode==="register");
    };
    await login();
    await page.locator("#editor-more > summary").click();
    await page.locator("#seat-review-open").click();
    await page.locator("#seat-review-target").waitFor({state:"visible"});
    assert.ok((await page.locator("#seat-review-count").textContent()).includes("1곳"));
    await page.locator("#seat-review-close").click();
    await page.locator("#sync-undo").click();
    await page.locator("#undo-dialog").waitFor({state:"visible"});
    assert.ok((await page.locator("#undo-codes").textContent()).includes("6N901"));
    await page.frames()[1].evaluate(()=>window.expireFixture());
    await page.waitForFunction(()=>document.body.dataset.mode==="find" && !seatSync.canEdit);
    assert.equal(await page.locator("dialog[open]").count(),0);
    assert.equal(await page.locator("#undo-codes").textContent(),"");
    assert.equal(await page.evaluate(()=>state.seats.some(s=>s.code)||privateReviewReady),false);
    await login();
    await page.locator("#switch-mode").click();
    await page.locator("#search-code").fill("901");
    await page.locator("#search-code").press("Enter");
    await page.waitForFunction(()=>document.querySelector("#app-seat-title").textContent==="6N901");
    await page.locator("#clear-search").click();
    assert.equal(await page.evaluate(()=>state.seats.some(s=>s.code)),false);
    assert.deepEqual(unhandled,[]);
    assert.deepEqual(errors,[]);
    console.log("PASS · 360×740 · 최초 로드 실패 → 재연결 → 검수 → 되돌리기 창 만료 → 재진입 → 조회 → 초기화");
    await context.close();
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
