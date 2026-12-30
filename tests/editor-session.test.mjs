import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { planFloorUndo, planFloorRestore } from "../floor-history.js";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const storeSource = read("cloud-store.js").replace(/^import [^;]+;$/gm, "").replace(/^export /gm, "");
const uiSource = ["batch-entry.js", "seat-number-draft.js", "seat-inspector.js", "seat-sync.js"].map(read).join("\n");
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function storeFixture(browser = {}) {
  const auth = { currentUser: null, authStateReady: async () => {} };
  const grants = [], removed = [];
  const behavior = { write: async () => {}, remove: async () => {} };
  let nextUid = 0;
  const memory = {};
  const api = runInNewContext(storeSource + "\n({enableEditor,disableEditor,watchEditor,updateCloudFloor,undoCloudFloor,restoreCloudFloor,settled:()=>authQueue})", {
    reserveAttempt: async () => ({client:"mock-client", nonce:webcrypto.randomUUID(), info:{count:1,tier:0}}),
    getDocFromServer: async () => ({data:()=>({})}), resetAttempts: async () => {},
    clearTimeout, onSnapshot: (ref, options, cb) => {
      cb({ metadata: { fromCache: false }, docs: [] });
      return () => {};
    },
    countSeatChanges: () => 0, projectionChanges: () => new Map(),
    firebaseConfig: {}, initializeApp: () => ({}), getFirestore: () => ({}), collection: () => ({}),
    inMemoryPersistence: memory, initializeAuth: (_, options) => {
      assert.equal(options.persistence, memory); return auth;
    },
    signInAnonymously: async () => ({ user: (auth.currentUser = { uid: String(++nextUid) }) }),
    signOut: async () => { auth.currentUser = null; },
    doc: (_db, collection, uid) => ({ collection, uid }), serverTimestamp: () => "server-time",
    setDoc: async (ref, grant) => { grants.push({ uid: ref.uid, grant }); await behavior.write(); },
    deleteDoc: async ref => { removed.push(ref.uid); await behavior.remove(); },
    crypto: webcrypto, TextEncoder, navigator: { onLine: true },
    setTimeout: (callback, delay) => setTimeout(callback, delay).unref(), URL, ...browser
  });
  return { api, auth, grants, removed, behavior };
}

test("only this editor session's committed writes receive quick undo across no-ops, failures and re-entry", async () => {
  const records = new Map(), empty = { seats: [], objects: [] };
  const floorsPath = "sites/seat-finder/floors/6";
  const floorUndoPath = "sites/seat-finder/undo/6";
  const ref = (parent, ...parts) => ({ id: parts.at(-1), path: [...(parent?.path ? [parent.path] : []), ...parts].join("/") });
  const tx = { get: async r => ({ data: () => records.get(r.path) }), set: (r, v) => records.set(r.path, v), delete: r => records.delete(r.path) };
  let failCommit = false;
  const { api } = storeFixture({ collection: ref, doc: ref, planFloorUndo, planFloorRestore, runTransaction: async (_, operation) => {
    const result = await operation(failCommit ? { ...tx, set() {}, delete() {} } : tx);
    if (failCommit) throw Error("Offline");
    return result;
  } });
  await api.enableEditor("fixture", "fresh-entry");
  const layout = { ...empty, objects: [{ id: "table" }] };
  const saved = await api.updateCloudFloor("6", () => ({ layout }));
  assert.equal(saved.record.revision, 1);
  const ownUndo = await api.undoCloudFloor("6", 1, empty);
  assert.equal(ownUndo.record.revision, 2);

  const external = { layout: JSON.stringify(layout), revision: 3, imports: ["import-a"] };
  records.set(floorsPath, external);
  records.set(floorUndoPath, { ...ownUndo.record, revision: 3 });
  await api.updateCloudFloor("6", l => ({ layout: l }));
  await api.updateCloudFloor("6", () => assert.fail("already imported"), ["import-a"]);
  await api.restoreCloudFloor("6", 3, external, () => "");
  assert.ok((await api.undoCloudFloor("6", 3, empty)).sharedReview);
  assert.equal(records.get(floorsPath), external);

  failCommit = true;
  await assert.rejects(api.updateCloudFloor("6", () => ({ layout: empty })), /Offline/);
  failCommit = false;
  const next = { ...external, revision: 4, layout: JSON.stringify(empty) };
  records.set(floorsPath, next);
  records.set(floorUndoPath, { ...external, revision: 4 });
  assert.ok((await api.undoCloudFloor("6", 4, empty)).sharedReview);
  await api.restoreCloudFloor("6", 4, external, () => "");
  api.disableEditor();
  await api.settled();
  await api.enableEditor("fixture", "fresh-entry");
  assert.ok((await api.undoCloudFloor("6", 5, empty)).sharedReview);
  assert.equal(records.get(floorsPath).revision, 5);
});

test("S07 · bulk approval is outside the transaction, survives SDK retries and rejects a newer revision", async () => {
  for (const action of ["approve","cancel","concurrent"]) {
    let version = 1, prompts = 0, inTransaction = false, writes = 0, passes = 0;
    const ref = (_base, ...parts) => ({id:parts.at(-1)});
    const tx = {
      async get(r) {
        return {id:r.id, data:()=>r.id==="6" ? {layout:'{"seats":[]}',imports:[],revision:version} : null};
      },
      set(){ writes++; }
    };
    const {api} = storeFixture({ collection:ref, doc:ref, countSeatChanges:()=>5,
      runTransaction:async (_,operation)=>{
        passes++;
        inTransaction = true;
        try {
          await operation({...tx,set(){}});
          return await operation(tx);
        } finally { inTransaction = false; }
      }
    });
    await api.enableEditor("fixture","fresh-entry", {confirm:()=>{
      assert.equal(inTransaction,false);
      assert.equal(writes,0);
      prompts++;
      if (action === "concurrent") version++;
      return action !== "cancel";
    }});
    const result = await api.updateCloudFloor("6",()=>({layout:{seats:[1,2,3,4,5]}}));
    assert.equal(prompts,1);
    assert.equal(passes,action==="cancel"?1:2);
    if (action==="approve") {
      assert.equal(result.committed,true);
      assert.ok(writes>0);
    } else {
      assert.ok(result.error);
      assert.equal(writes,0);
      if (action==="concurrent") assert.equal(result.stale,true);
    }
  }
});

test("every entry submits its supplied credential; a cleared anonymous identity can be reused", async () => {
  const { api, auth, grants, removed, behavior } = storeFixture();
  assert.equal(await api.enableEditor("fixture-alpha", "fresh-entry"), true);
  api.disableEditor();
  await api.settled();
  assert.deepEqual(removed, ["1"]);
  assert.equal(auth.currentUser.uid, "1");
  behavior.write = async () => { throw Object.assign(new Error("denied"), { code: "permission-denied" }); };
  await assert.rejects(api.enableEditor("fixture-incorrect", "fresh-entry"));
  await api.settled();
  behavior.write = async () => {};
  assert.equal(await api.enableEditor("fixture-alpha", "fresh-entry"), true);
  assert.deepEqual(grants.map(g => g.uid), ["1", "1", "1"]);
  assert.notEqual(grants[0].grant.key, grants[1].grant.key);
  assert.equal(grants[2].grant.issuedAt, "server-time");
  assert.deepEqual(Object.keys(grants[2].grant).sort(), ["client", "issuedAt", "key", "nonce"]);
});

test("parallel save reads archive the actual transaction revision, including after another editor saves", async () => {
  for (const [revision, conflictingArchive] of [[3, false], [4, false], [4, true]]) {
    const ready = deferred(), reads = [], writes = new Map();
    const current = { layout: JSON.stringify({ seats: ["existing"] }), revision, imports: [] };
    const ref = (parent, ...parts) => ({ id: parts.at(-1), path: [parent?.path, ...parts].filter(Boolean).join("/") });
    const floor = "sites/seat-finder/floors/6";
    const tx = {
      async get(r) {
        reads.push(r.path);
        if (r.path === floor) {
          await ready.promise;
          return { id: r.id, data: () => current };
        }
        const mismatched = r.path === floor + "/history/4" && conflictingArchive;
        return { id: r.id, data: () => mismatched ? { record: { ...current, layout: "{}" } } : undefined };
      },
      set(r, value) { writes.set(r.path, value); }
    };
    const { api } = storeFixture({ collection: ref, doc: ref, runTransaction: (_, work) => work(tx) });
    const pending = api.updateCloudFloor("6", layout => ({ layout: { seats: [...layout.seats, "new"] } }), [], 3);
    assert.deepEqual(reads, [floor, floor + "/history/3"]);
    ready.resolve();
    const result = await pending;
    if (revision === 4) assert.equal(reads.at(-1), floor + "/history/4");
    else assert.equal(reads.length, 2);
    if (conflictingArchive) {
      assert.ok(result.error);
      assert.equal(writes.size, 0);
    } else {
      assert.equal(writes.get(floor + "/history/" + revision).record, current);
      assert.equal(writes.get("sites/seat-finder/undo/6").layout, current.layout);
      assert.equal(writes.get(floor).revision, revision + 1);
      assert.deepEqual(JSON.parse(result.record.layout).seats, ["existing", "new"]);
    }
  }
});

test("cancelled in-flight submissions and a failed revoke cannot restore the old identity", async () => {
  const { api, auth, grants, behavior } = storeFixture();
  const started = deferred(), finish = deferred();
  behavior.write = async () => { started.resolve(); await finish.promise; };
  const stale = api.enableEditor("fixture", "fresh-entry");
  await started.promise;
  api.disableEditor();
  await api.settled();
  assert.equal(auth.currentUser, null);
  behavior.write = async () => {};
  assert.equal(await api.enableEditor("fixture", "fresh-entry"), true);
  finish.resolve();
  assert.equal(await stale, false);
  assert.deepEqual(grants.map(g => g.uid), ["1", "2"]);
  behavior.remove = async () => { throw new Error("offline"); };
  api.disableEditor();
  await api.settled();
  assert.equal(auth.currentUser, null);
});

test("legacy pages browse locked and an open editor upgrades the same app without retaining its URL parameters", async () => {
  const dialog = { open: false }, visits = [], access = [];
  const location = { href: "https://example.invalid/floor/index.html?seat=chosen#edit=obsolete", replace: url => visits.push(url) };
  let mutated;
  class Observer {
    constructor(callback) { mutated = callback; }
    observe() {}
    disconnect() {}
  }
  const { api, auth, grants } = storeFixture({
    window: { location }, MutationObserver: Observer, document: {
      scripts: [{ src: "https://example.invalid/floor/seat-sync.js?v=lobby-guide-1" }], getElementById: () => dialog
    }
  });
  api.watchEditor(value => access.push(value));
  assert.deepEqual(access, [false]);
  await assert.rejects(api.enableEditor("obsolete-link"), { code: "editor-update-required" });
  assert.equal(visits.length, 0);
  dialog.open = true;
  mutated();
  await assert.rejects(api.enableEditor("unused-input"), { code: "editor-update-required" });
  assert.equal(visits.length, 1);
  const destination = new URL(visits[0]);
  assert.equal(destination.origin + destination.pathname, "https://example.invalid/floor/");
  assert.equal(destination.hash, "");
  assert.deepEqual([...destination.searchParams.keys()], ["editor-upgrade", "fresh"]);
  assert.equal(destination.searchParams.get("editor-upgrade"), "2");
  assert.equal(auth.currentUser, null);
  assert.equal(grants.length, 0);
});

test("mixed previous password UI never submits a grant or loops back to the upgrade page", async () => {
  const visits = [], location = { href: "https://example.invalid/app/?editor-upgrade=2", replace: url => visits.push(url) };
  const script = { src: "https://example.invalid/app/seat-sync.js?v=editor-workspace-1" };
  const { api, grants } = storeFixture({ window: { location }, document: { scripts: [script], getElementById: () => ({ open: true }) } });
  await assert.rejects(api.enableEditor("unused-input"));
  location.href = "https://example.invalid/elsewhere/";
  await assert.rejects(api.enableEditor("unused-input"));
  location.href = "https://example.invalid/app/";
  script.src = "https://different.invalid/app/seat-sync.js?v=editor-workspace-1";
  await assert.rejects(api.enableEditor("unused-input"));
  assert.equal(visits.length, 0);
  script.src = "https://example.invalid/app/seat-sync.js?v=editor-workspace-1";
  await assert.rejects(api.enableEditor("unused-input"));
  assert.equal(visits.length, 1);
  assert.equal(grants.length, 0);
});

class Control extends EventTarget {
  value = "";
  open = false;
  reset() {}
  focus() {}
  setAttribute() {}
  removeAttribute() {}
  replaceChildren() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event("close")); }
}

function uiFixture({ fetch, href, selectedId = "chosen", storage = new Map(), seatActivity } = {}) {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  const win = new Control();
  win.sessionStorage = { getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) };
  const visits = [];
  win.location = { href: href ?? "https://example.invalid/#edit=retired-test-link", assign: url => visits.push(url.href) };
  const state = { floor: "8", mode: "find", selectedId, seats: [{ id: "chosen" }] }, opened = [];
  const attempts = [];
  const store = {
    disableEditor() {}, watchFloorUndo: () => () => {},
    enableEditor(input) { const result = deferred(); attempts.push({ input, ...result }); return result.promise; }
  };
  const tag = src => ({ getAttribute: () => src });
  class Parser { parseFromString(src) { return { scripts: [tag(src)] }; } }
  const api = runInNewContext(uiSource + `
    renderSeatSync = () => {};
    deskForRegistration = () => null;
    seatSync.status = "ready";
    seatSync.store = store;
    bindEditorAccess();
    ({state:seatSync,request:requestEditorEntry,submit:()=>submitEditorPassword({preventDefault(){}})})
  `, {
    document: { getElementById: get, scripts: fetch ? [tag("seat-sync.js?v=current")] : [] },
    window: win, history: { replaceState: (_, __, url) => { win.location.href = url.href; } },
    fetch, crypto: webcrypto, navigator: { onLine: true }, setTimeout, clearTimeout, AbortController, DOMParser: Parser,
    floors: new Map(["6", "8"].map(floor => [floor, { zones: [floor + "N", floor + "S"] }])), setActiveFloor: floor => { state.floor = floor; },
    URL, URLSearchParams, state, store, seatActivity, ui: { mode: get("switch-mode"), canvas: get("floor-map"), editorMore: get("editor-more") },
    Option: class {}, renderRegister() {}, renderPins() {}, showMessage() {},
    allSeatSpots: () => [{ id: "p", x: 1, y: 2 }], claimedSpotId: seat => seat.spotId,
    sameSeatCoordinates: (a, b) => a.x === b.x && a.y === b.y, mapView: { focus() {} },
    selectDraft: (draft, value) => { state.draft = draft; get("register").value = value; },
    deskForRegistration: () => null, hasActiveEditorTool: () => false, editSeat: seat => opened.push(seat.id),
    changeMode: mode => { state.mode = mode; }
  });
  return { api, get, win, state, opened, attempts, visits };
}

test("activity reports actual grant denials even after closing, without recording opening the form, passwords or connection errors", async () => {
  const entries = [];
  let closures = 0;
  const f = uiFixture({ seatActivity: { record: (...args) => entries.push(args), close: () => closures++ } });
  f.api.request(); // Automatic upgrade-resume.
  f.get("editor-close").dispatchEvent(new Event("click"));
  f.api.request();
  f.api.request();
  f.get("editor-password").value = "a fixture password";
  const denied = f.api.submit();
  f.get("editor-close").dispatchEvent(new Event("click"));
  f.attempts[0].reject(Object.assign(new Error("denied"), { code: "permission-denied", grantDenied: true }));
  await denied;
  f.api.request();
  f.get("editor-password").value = "another fixture password";
  const offline = f.api.submit();
  f.attempts[1].reject(Object.assign(new Error("provider disallowed this client"), { code: "permission-denied" }));
  await offline;
  const success = f.api.submit();
  f.attempts[2].resolve(true);
  await success;
  assert.equal(f.state.mode, "register");
  f.win.dispatchEvent(new Event("pagehide"));
  assert.equal(closures, 1);
  assert.deepEqual(entries, [["auth_failure"]]); // The successful grant is recorded by the store.
});

test("a reload or ordinary editor login never selects a deferred task; an explicit check resumes the latest number or list", async () => {
  for (const latest of ["number", "list"]) {
    const number = { floor: "6", zone: "6N", pickedSpot: true, spotId: "p", x: 1, y: 2,
      value: "-027", savedAt: latest === "number" ? 2 : 1 };
    const list = { floor: "6", zone: "6S", list: ["21", "23"], index: 1, saved: 1,
      last: null, pendingId: null, savedAt: latest === "list" ? 2 : 1 };
    const storage = new Map([["seat-finder-v2:number-draft:1", JSON.stringify(number)],
      ["seat-finder-v2:batch-draft:1", JSON.stringify(list)]]);
    for (const resume of [false, true]) {
      const f = uiFixture({ storage, selectedId: null });
      assert.equal(f.state.mode, "find");
      assert.equal(f.state.selectedId, null);
      assert.equal(f.attempts.length, 0);
      f.api.request();
      assert.equal(f.get("editor-draft-option").hidden, false);
      assert.equal(f.get("editor-draft-resume").checked, false);
      assert.match(f.get("editor-draft-label").textContent, latest === "number" ? /미저장 번호/ : /목록/);
      f.get("editor-draft-resume").checked = resume;
      f.get("editor-password").value = "fixture";
      const submit = f.api.submit();
      f.attempts[0].resolve(true);
      await submit;
      assert.equal(f.state.mode, "register");
      assert.deepEqual(f.opened, []);
      assert.equal(f.state.floor, resume ? "6" : "8");
      assert.equal(f.state.draft?.spotId, resume && latest === "number" ? "p" : undefined);
      assert.equal(f.state.batch?.index, resume && latest === "list" ? 1 : undefined);
      assert.equal(storage.size, 2);
    }
  }
});

test("the seat shortcut requires a live dialog submission and a late success cannot open another request", async () => {
  const { api, get, win, state, opened, attempts } = uiFixture();
  assert.equal(new URL(win.location.href).hash, "");
  assert.equal(attempts.length, 0);
  api.state.canEdit = true; // A stale UI flag still cannot skip the prompt.
  api.request();
  assert.equal(api.state.canEdit, false);
  get("editor-password").value = "  １２-３  ";
  const previous = api.submit();
  assert.equal(attempts[0].input, "password:12-3");
  get("editor-close").dispatchEvent(new Event("click"));
  api.request();
  get("editor-password").value = "fixture";
  const current = api.submit();
  attempts[0].resolve(true);
  await previous;
  assert.equal(api.state.canEdit, false);
  assert.equal(state.mode, "find");
  assert.equal(api.state.unlocking, true);
  attempts[1].resolve(true);
  await current;
  assert.equal(state.mode, "register");
  assert.deepEqual(opened, ["chosen"]);
  win.dispatchEvent(new Event("pagehide"));
  assert.equal(api.state.canEdit, false);
  assert.equal(state.mode, "find");
  api.request();
  assert.equal(get("editor-dialog").open, true);
});

test("a newer same-app bundle offers an explicit refresh without sending the PIN", async () => {
  const response = deferred(), requests = [];
  const { api, get, attempts, visits } = uiFixture({ fetch: (url, options) => {
    requests.push({ url, options });
    return response.promise;
  } });
  api.request();
  get("editor-password").value = "fixture";
  const submitted = api.submit();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.cache, "no-store");
  assert.equal(requests[0].url.origin, "https://example.invalid");
  assert.ok(requests[0].url.searchParams.has("_editor-version"));
  response.resolve({ ok: true, text: async () => "seat-sync.js?v=next" });
  await submitted;
  assert.equal(get("editor-refresh").hidden, false);
  assert.equal(get("editor-submit").hidden, true);
  assert.equal(visits.length, 0);
  assert.equal(attempts.length, 0);
  get("editor-refresh").dispatchEvent(new Event("click"));
  const destination = new URL(visits[0]);
  assert.equal(destination.searchParams.get("editor-upgrade"), "2");
  assert.equal(destination.hash, "#floor=8&seat=chosen");
  assert.ok(!destination.href.includes("fixture"));
});

test("a cancelled version probe cannot change the next dialog, and unavailable checks allow normal verification", async () => {
  const pending = deferred(), signals = [];
  const { api, get, attempts } = uiFixture({ fetch: (_url, options) => {
    signals.push(options.signal);
    return signals.length === 1 ? pending.promise : Promise.reject(Error("offline"));
  } });
  api.request();
  get("editor-close").dispatchEvent(new Event("click"));
  assert.equal(signals[0].aborted, true);
  api.request();
  get("editor-password").value = "fixture";
  const submitted = api.submit();
  pending.resolve({ ok: true, text: async () => "seat-sync.js?v=next" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts.length, 1);
  attempts[0].reject(Object.assign(Error("denied"), { code: "permission-denied" }));
  await submitted;
  assert.equal(get("editor-refresh").hidden, false);
  assert.equal(get("editor-submit").hidden, false);
});

test("an explicitly refreshed editor reopens once at its selected seat and still requires a password", async () => {
  const { api, get, win, attempts, opened } = uiFixture({
    href: "https://example.invalid/?editor-upgrade=2&fresh=unique#floor=8&seat=chosen"
  });
  assert.equal(win.location.href, "https://example.invalid/");
  assert.equal(get("editor-dialog").open, true);
  assert.equal(attempts.length, 0);
  get("editor-password").value = "fixture";
  const submitted = api.submit();
  attempts[0].resolve(true);
  await submitted;
  assert.deepEqual(opened, ["chosen"]);
});
