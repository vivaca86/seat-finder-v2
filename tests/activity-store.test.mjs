import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = (readFileSync(new URL("../public-lookup.js", import.meta.url), "utf8")
  .split("function singleKey")[0] + "\n" + readFileSync(new URL("../cloud-store.js", import.meta.url), "utf8"))
  .replace(/^import [^;]+;$/gm, "").replace(/^export /gm, "");

function storeFixture() {
  const apps = [], requests = [], saved = new Map();
  let authCalls = 0, nextPage, lastQuery;
  const deps = {
    firebaseConfig: { projectId: "demo-seat-activity" }, inMemoryPersistence: "memory",
    indexedDBLocalPersistence: "indexed-db",
    initializeApp: (_, name) => { apps.push(name); return { name }; },
    initializeAuth: (app, config) => ({ app, config, authStateReady: async () => {} }),
    signInAnonymously: async auth => {
      assert.equal(auth.app.name, "seat-finder-v2-reporter");
      assert.deepEqual(Array.from(auth.config.persistence), ["indexed-db", "memory"]);
      authCalls++;
      auth.currentUser = { getIdToken: async () => "reporter-token" };
      return { user: auth.currentUser };
    },
    getFirestore: app => app, collection: (_app, ...path) => path.join("/"),
    where: (field, op, values) => [field, op, Array.from(values)],
    orderBy: (...args) => args, startAfter: snapshot => snapshot, limit: size => size,
    query: (...parts) => parts,
    getDocsFromServer: async query => { lastQuery = query; return nextPage; },
    fetch: async (url, options) => {
      assert.ok(url.endsWith("/documents:commit"));
      assert.equal(options.headers.Authorization, "Bearer reporter-token");
      const { writes } = JSON.parse(options.body);
      requests.push(writes);
      if (writes.some(w => saved.has(w.update.name))) {
        return { ok: false, status: 409, json: async () => ({ error: { status: "ALREADY_EXISTS" } }) };
      }
      for (const write of writes) saved.set(write.update.name, write);
      return { ok: true };
    }
  };
  const api = runInNewContext(source + "\n({writeActivityEvents,listActivityPage,authorize:()=>{editorAttempt={verified:true}}})", deps);
  return { api, apps, requests, saved, authCalls: () => authCalls, query: () => lastQuery, setPage: page => { nextPage = page; } };
}

function event(kind, seat) {
  return { id: randomUUID(), at: Date.now(), kind, ...(seat ? { seat } : {}) };
}

test("reporter is lazy, reuses separate credentials and sends one create-only commit per ordinary batch", async () => {
  const f = storeFixture();
  await f.api.writeActivityEvents([]);
  assert.deepEqual(f.apps, ["seat-finder-v2"]);
  for (const invalid of [event("edit_open"), event("auth_success"), event("search", "not a seat"), event("auth_failure", "6S9")]) {
    await assert.rejects(f.api.writeActivityEvents([invalid]));
  }
  assert.equal(f.authCalls(), 0);
  const saved = [event("search", "7N1"), event("auth_failure")];
  await Promise.all([f.api.writeActivityEvents(saved), f.api.writeActivityEvents([event("search_miss", "8S90")])]);
  assert.equal(f.authCalls(), 1);
  assert.deepEqual(f.apps, ["seat-finder-v2", "seat-finder-v2-reporter"]);
  assert.equal(f.requests.length, 2);
  const [search, failure] = f.requests.find(writes => writes.length === 2);
  assert.deepEqual(search.currentDocument, { exists: false });
  assert.deepEqual(search.updateTransforms, [{ fieldPath: "receivedAt", setToServerValue: "REQUEST_TIME" }]);
  assert.deepEqual(Object.keys(search.update.fields).sort(), ["at", "kind", "seat"]);
  assert.deepEqual(Object.keys(failure.update.fields).sort(), ["at", "kind"]);
  assert.equal(f.saved.size, 3);
  // Rebatch a delivered event with a new event after a lost acknowledgement.
  await f.api.writeActivityEvents([saved[0], event("search", "9S12")]);
  assert.equal(f.saved.size, 4);
  assert.equal(f.saved.get(search.update.name), search);
});

test("editor requests only search and authentication results before paging through timestamp ties", async () => {
  const f = storeFixture();
  await assert.rejects(f.api.listActivityPage());
  assert.equal(f.query(), undefined);
  f.api.authorize();
  const docs = Array.from({ length: 31 }, (_, i) => ({ id: String(i), data: () => ({ kind: "auth_failure", at: 33, receivedAt: {} }) }));
  f.setPage({ docs, size: docs.length });
  const first = await f.api.listActivityPage();
  assert.equal(first.entries.length, 30);
  assert.equal(first.cursor, docs[29]);
  assert.deepEqual(Object.keys(first.entries[0]).sort(), ["at", "kind"]);
  assert.deepEqual(f.query(), [
    "sites/seat-finder/activity", ["kind", "in", ["search", "search_miss", "auth_success", "auth_failure"]],
    ["at", "desc"], 31
  ]);
  f.setPage({ docs: docs.slice(-1), size: 1 });
  const last = await f.api.listActivityPage(first.cursor);
  assert.equal(f.query()[3], docs[29]);
  assert.equal(last.entries.length, 1);
  assert.equal(last.cursor, null);
  assert.deepEqual(f.apps, ["seat-finder-v2"]);
});
