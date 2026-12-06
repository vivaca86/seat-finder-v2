import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const storeSource = read("cloud-store.js").replace(/^import [^;]+;$/gm, "").replace(/^export /gm, "");
const uiSource = read("seat-inspector.js") + "\n" + read("seat-sync.js");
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
  const api = runInNewContext(storeSource + "\n({enableEditor,disableEditor,watchEditor,settled:()=>authQueue})", {
    firebaseConfig: {}, initializeApp: () => ({}), getFirestore: () => ({}), collection: () => ({}),
    inMemoryPersistence: memory, initializeAuth: (_, options) => {
      assert.equal(options.persistence, memory); return auth;
    },
    signInAnonymously: async () => ({ user: (auth.currentUser = { uid: String(++nextUid) }) }),
    signOut: async () => { auth.currentUser = null; },
    doc: (_db, collection, uid) => ({ collection, uid }), serverTimestamp: () => "server-time",
    setDoc: async (ref, grant) => { grants.push({ uid: ref.uid, grant }); await behavior.write(); },
    deleteDoc: async ref => { removed.push(ref.uid); await behavior.remove(); },
    crypto: webcrypto, TextEncoder, navigator: { onLine: true }, setTimeout, URL, ...browser
  });
  return { api, auth, grants, removed, behavior };
}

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
  assert.deepEqual(Object.keys(grants[2].grant).sort(), ["issuedAt", "key"]);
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
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event("close")); }
}

function uiFixture({ fetch, href } = {}) {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  const win = new Control();
  const visits = [];
  win.location = { href: href ?? "https://example.invalid/#edit=retired-test-link", assign: url => visits.push(url.href) };
  const state = { floor: "8", mode: "find", selectedId: "chosen", seats: [{ id: "chosen" }] }, opened = [];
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
    floors: new Set(["6", "8"]), setActiveFloor: floor => { state.floor = floor; },
    URL, URLSearchParams, state, store, ui: { mode: get("switch-mode") }, renderRegister() {}, showMessage() {},
    deskForRegistration: () => null, hasActiveEditorTool: () => false, editSeat: seat => opened.push(seat.id),
    changeMode: mode => { state.mode = mode; }
  });
  return { api, get, win, state, opened, attempts, visits };
}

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
