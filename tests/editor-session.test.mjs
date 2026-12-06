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

function storeFixture() {
  const auth = { currentUser: null, authStateReady: async () => {} };
  const grants = [], removed = [];
  const behavior = { write: async () => {}, remove: async () => {} };
  let nextUid = 0;
  const memory = {};
  const api = runInNewContext(storeSource + "\n({enableEditor,disableEditor,settled:()=>authQueue})", {
    firebaseConfig: {}, initializeApp: () => ({}), getFirestore: () => ({}), collection: () => ({}),
    inMemoryPersistence: memory, initializeAuth: (_, options) => {
      assert.equal(options.persistence, memory); return auth;
    },
    signInAnonymously: async () => ({ user: (auth.currentUser = { uid: String(++nextUid) }) }),
    signOut: async () => { auth.currentUser = null; },
    doc: (_db, collection, uid) => ({ collection, uid }), serverTimestamp: () => "server-time",
    setDoc: async (ref, grant) => { grants.push({ uid: ref.uid, grant }); await behavior.write(); },
    deleteDoc: async ref => { removed.push(ref.uid); await behavior.remove(); },
    crypto: webcrypto, TextEncoder, navigator: { onLine: true }, setTimeout
  });
  return { api, auth, grants, removed, behavior };
}

test("every entry submits its supplied credential; a cleared anonymous identity can be reused", async () => {
  const { api, auth, grants, removed, behavior } = storeFixture();
  assert.equal(await api.enableEditor("fixture-alpha"), true);
  api.disableEditor();
  await api.settled();
  assert.deepEqual(removed, ["1"]);
  assert.equal(auth.currentUser.uid, "1");
  behavior.write = async () => { throw Object.assign(new Error("denied"), { code: "permission-denied" }); };
  await assert.rejects(api.enableEditor("fixture-incorrect"));
  await api.settled();
  behavior.write = async () => {};
  assert.equal(await api.enableEditor("fixture-alpha"), true);
  assert.deepEqual(grants.map(g => g.uid), ["1", "1", "1"]);
  assert.notEqual(grants[0].grant.key, grants[1].grant.key);
  assert.equal(grants[2].grant.issuedAt, "server-time");
  assert.deepEqual(Object.keys(grants[2].grant).sort(), ["issuedAt", "key"]);
});

test("cancelled in-flight submissions and a failed revoke cannot restore the old identity", async () => {
  const { api, auth, grants, behavior } = storeFixture();
  const started = deferred(), finish = deferred();
  behavior.write = async () => { started.resolve(); await finish.promise; };
  const stale = api.enableEditor("fixture");
  await started.promise;
  api.disableEditor();
  await api.settled();
  assert.equal(auth.currentUser, null);
  behavior.write = async () => {};
  assert.equal(await api.enableEditor("fixture"), true);
  finish.resolve();
  assert.equal(await stale, false);
  assert.deepEqual(grants.map(g => g.uid), ["1", "2"]);
  behavior.remove = async () => { throw new Error("offline"); };
  api.disableEditor();
  await api.settled();
  assert.equal(auth.currentUser, null);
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

function uiFixture() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  const win = new Control();
  win.location = { href: "https://example.invalid/#edit=retired-test-link" };
  const state = { floor: "8", mode: "find", selectedId: "chosen", seats: [{ id: "chosen" }] }, opened = [];
  const attempts = [];
  const store = {
    disableEditor() {}, watchFloorUndo: () => () => {},
    enableEditor(input) { const result = deferred(); attempts.push({ input, ...result }); return result.promise; }
  };
  const api = runInNewContext(uiSource + `
    renderSeatSync = () => {};
    deskForRegistration = () => null;
    seatSync.status = "ready";
    seatSync.store = store;
    bindEditorAccess();
    ({state:seatSync,request:requestEditorEntry,submit:()=>submitEditorPassword({preventDefault(){}})})
  `, {
    document: { getElementById: get }, window: win, history: { replaceState: (_, __, url) => { win.location.href = url.href; } },
    URL, URLSearchParams, state, store, ui: { mode: get("switch-mode") }, renderRegister() {}, showMessage() {},
    deskForRegistration: () => null, hasActiveEditorTool: () => false, editSeat: seat => opened.push(seat.id),
    changeMode: mode => { state.mode = mode; }
  });
  return { api, get, win, state, opened, attempts };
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
