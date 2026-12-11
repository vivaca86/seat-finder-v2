import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const source = read("cloud-store.js").replace(/^import [^;]+;$/gm, "").replace(/^export /gm, "");
const path = "sites/seat-finder/review-20261211";

function fixture() {
  const records = new Map();
  const navigator = { onLine: true };
  const state = { subscription: null, writes: 0, beforeGet: () => {}, beforeCommit: () => {} };
  const api = runInNewContext(source + `
    ({ watchSeatReview, acknowledgeSeatReview, enter: () => { editorAttempt = { verified: true }; }, disableEditor })
  `, {
    firebaseConfig: {}, inMemoryPersistence: {}, initializeApp: () => ({}), initializeAuth: () => ({}),
    getFirestore: () => ({}), collection: (_, ...parts) => parts.join("/"), doc: (ref, id) => ref + "/" + id,
    navigator, serverTimestamp: () => "server-time",
    onSnapshot(ref, options, notify, error) {
      assert.equal(ref, path);
      assert.equal(options.includeMetadataChanges, true);
      state.subscription = { notify, error };
      return () => { state.subscription = null; };
    },
    async runTransaction(_, operation) {
      const pending = new Map();
      await operation({
        async get(ref) {
          assert.ok(ref.startsWith(path + "/"));
          await state.beforeGet();
          return { exists: () => records.has(ref) };
        },
        set(ref, value) { pending.set(ref, value); }
      });
      await state.beforeCommit();
      for (const [ref, value] of pending) {
        records.set(ref, value);
        state.writes++;
      }
    }
  });
  return { api, state, records, navigator };
}

test("review marks use server-confirmed snapshots and editor sessions only", async () => {
  const { api, state } = fixture();
  const errors = [], delivered = [];
  const notify = ids => delivered.push([...ids]), onError = e => errors.push(e.message);
  api.watchSeatReview(notify, onError)();
  assert.deepEqual(errors, ["Editor access required"]);
  assert.equal(state.subscription, null);
  api.enter();
  const stop = api.watchSeatReview(notify, onError);
  const { notify: snapshot, error } = state.subscription;
  const emit = (ids, fromCache = false, hasPendingWrites = false) =>
    snapshot({ docs: ids.map(id => ({ id })), metadata: { fromCache, hasPendingWrites } });
  emit(["f5-desk"], true);
  emit([]);
  emit(["f2-n63"], false, true);
  emit(["f2-n63"]);
  emit(["f2-n63", "f2-n64"]);
  assert.deepEqual(delivered, [[], ["f2-n63"], ["f2-n63", "f2-n64"]]);
  error(new Error("permission-denied"));
  assert.equal(errors.at(-1), "permission-denied");
  api.disableEditor();
  emit(["f5-desk"]);
  error(new Error("old session"));
  assert.equal(delivered.length, 3);
  assert.equal(errors.length, 2);
  stop();
  assert.equal(state.subscription, null);
});

test("a successful confirmation is immutable across retries and a failed commit remains unconfirmed", async () => {
  const { api, state, records, navigator } = fixture();
  await assert.rejects(api.acknowledgeSeatReview("f5-desk"), /access/);
  api.enter();
  await assert.rejects(api.acknowledgeSeatReview("f5-desk/nested/path"), /Invalid/);
  navigator.onLine = false;
  await assert.rejects(api.acknowledgeSeatReview("f5-desk"), /connection/);
  navigator.onLine = true;
  state.beforeCommit = () => { throw Error("commit rejected"); };
  await assert.rejects(api.acknowledgeSeatReview("f5-desk"), /commit rejected/);
  assert.equal(records.size, 0);
  state.beforeCommit = () => {};
  await api.acknowledgeSeatReview("f5-desk");
  const first = records.get(path + "/f5-desk");
  assert.deepEqual({ ...first }, { checkedAt: "server-time" });
  await api.acknowledgeSeatReview("f5-desk");
  assert.equal(state.writes, 1);
  assert.equal(records.get(path + "/f5-desk"), first);
  state.beforeGet = () => api.disableEditor();
  await assert.rejects(api.acknowledgeSeatReview("f8-n98"), /session ended/);
  assert.equal(state.writes, 1);
});

test("Firestore review document IDs exactly cover the audit catalog", () => {
  const ids = runInNewContext(read("review-catalog.js") + "\nseatReviewCatalog.map(issue => issue.id)");
  const allowed = read("firestore.rules").match(/function isReviewIssue\(\)\s*\{([\s\S]*?)\}/)[1];
  const ruleIds = [...allowed.matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(ruleIds.sort(), Array.from(ids).sort());
});
