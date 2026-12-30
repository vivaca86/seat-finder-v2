import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import {
  inMemoryPersistence, initializeAuth, signInAnonymously, signOut
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import {
  collection, deleteDoc, doc, getDocFromServer, getDocsFromServer, getFirestore, limit, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, startAfter, where, writeBatch
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { planFloorRestore, planFloorUndo } from "./floor-history.js?v=shared-undo-1";

import { reader, lookupSeat as getSingleSeat } from "./public-lookup.js?v=20261230";
import { reserveAttempt, resetAttempts, activeBlocks, releaseBlock } from "./access-guard.js?v=20261230";
import { projectionChanges, countSeatChanges } from "./seat-projection.mjs?v=20261230";

export function prepareSearch() {
  void reader().catch(() => {});
}

export function lookupSeat(floor, key, current) {
  return getSingleSeat(floor, key, current);
}

const app = initializeApp(firebaseConfig, "seat-finder-v2");
const auth = initializeAuth(app, { persistence: inMemoryPersistence });
const database = getFirestore(app);
const sharedFloors = collection(database, "sites", "seat-finder", "floors");
const floorUndo = collection(database, "sites", "seat-finder", "undo");

let listener = null;
let guide = null;
function publish(snapshot, replace = false) {
  if (snapshot) listener?.({ ...snapshot, replace });
}

export function watchLayouts(notify) {
  listener = notify;
  const guides = collection(database, "sites", "seat-finder", "guide");
  const stop = onSnapshot(guides, { includeMetadataChanges: true }, snapshot => {
    if (snapshot.metadata.fromCache && !guide) return;
    guide = {
      status: snapshot.metadata.fromCache ? "offline" : "ready",
      receivedAt: snapshot.metadata.fromCache ? guide?.receivedAt : new Date(),
      records: new Map(snapshot.docs.map(entry => [entry.id, { ...entry.data(), imports: [], public: true }]))
    };
    if (!editorAttempt?.private) publish(guide);
  }, () => {
    // An editor uses another subscription. Preserve the failed status until
    // the viewer resumes and its normal reconnect loop takes over.
    guide = { status: "unavailable", records: guide?.records ?? new Map(), receivedAt: guide?.receivedAt };
    if (!editorAttempt?.private) publish(guide);
  });
  return () => {
    if (listener === notify) listener = null;
    stop();
  };
}

function openPrivateLayouts(attempt) {
  return new Promise((resolve, reject) => {
    attempt.cancel = () => resolve(false);
    attempt.stop = onSnapshot(sharedFloors, { includeMetadataChanges: true }, snapshot => {
      if (editorAttempt !== attempt) return;
      if (snapshot.metadata.fromCache && !attempt.private) return;
      const first = !attempt.private;
      attempt.private = true;
      publish({
        status: snapshot.metadata.fromCache ? "offline" : "ready",
        privateView: true,
        records: new Map(snapshot.docs.map(entry => [entry.id, entry.data()]))
      }, first);
      resolve(true);
    }, error => {
      if (editorAttempt !== attempt) return;
      if (attempt.private) attempt.onExpire();
      reject(error);
    });
  });
}

export async function listEditorBlocks() {
  if (!editorAttempt?.verified) throw new Error("Editor access required");
  return activeBlocks(database);
}

export async function unblockEditor(client, until) {
  if (!editorAttempt?.verified) throw new Error("Editor access required");
  return releaseBlock(database, client, until);
}

let editorAttempt = null;
let clearedUid = null;
let authQueue = Promise.resolve();
let legacyWatcher = false;
let redirectingEditor = false;

function refreshLegacyEditor() {
  if (redirectingEditor || !document.getElementById("editor-dialog")?.open) return;
  const page = new URL(window.location.href);
  if (!["https:", "http:"].includes(page.protocol) || page.searchParams.get("editor-upgrade") === "2" ||
      (!page.pathname.endsWith("/") && !page.pathname.endsWith("/index.html"))) return;
  const folder = new URL(".", page);
  folder.username = "";
  folder.password = "";
  const expected = new URL("seat-sync.js", folder);
  const sameApp = Array.from(document.scripts).some(script => {
    if (!script.src) return false;
    const src = new URL(script.src, page);
    return src.origin === expected.origin && src.pathname === expected.pathname &&
      (legacyWatcher || src.searchParams.get("v") === "editor-workspace-1");
  });
  if (!sameApp) return;
  redirectingEditor = true;
  folder.searchParams.set("editor-upgrade", "2");
  folder.searchParams.set("fresh", String(Date.now()));
  window.location.replace(folder.href);
}

// Pre-password-session pages subscribe to a stored grant, then treat any
// fulfilled enableEditor call as permission. They may browse until they edit.
export function watchEditor(notify) {
  legacyWatcher = true;
  notify(false);
  const dialog = document.getElementById("editor-dialog");
  if (!dialog) return () => {};
  const observer = new MutationObserver(refreshLegacyEditor);
  observer.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  refreshLegacyEditor();
  return () => observer.disconnect();
}

function queueAuth(operation) {
  const result = authQueue.then(operation);
  authQueue = result.catch(() => {});
  return result;
}

export function disableEditor() {
  const old = editorAttempt;
  editorAttempt = null;
  if (!old) return;
  old.stop?.();
  old.cancel?.();
  old.projections?.clear();
  if (old.timer) clearTimeout(old.timer);
  if (old.verified) old.onReview?.(null);
  if (old.private) publish(guide ?? { status: "starting", records: new Map() }, true);
  // Reuse a tab's anonymous account only when it has no server grant. An
  // outstanding write or an offline cleanup retires that identity instead.
  void queueAuth(async () => {
    if (!old.user || auth.currentUser?.uid !== old.user.uid) return;
    if (old.denied) {
      clearedUid = old.user.uid;
      return;
    }
    if (old.grant) {
      const removed = Promise.resolve().then(() => deleteDoc(old.grant)).then(() => true, () => false);
      const confirmed = navigator.onLine && await Promise.race([
        removed, new Promise(resolve => setTimeout(() => resolve(false), 1000))
      ]);
      if (confirmed && old.verified) {
        clearedUid = old.user.uid;
        return;
      }
    }
    clearedUid = null;
    await signOut(auth);
  }).catch(() => {});
}

export async function enableEditor(token, entryProtocol, hooks = {}) {
  if (legacyWatcher || entryProtocol !== "fresh-entry") {
    refreshLegacyEditor();
    throw Object.assign(new Error("Open the current editor to enter a password."), { code: "editor-update-required" });
  }
  disableEditor();
  // The module can live in a recovery iframe. Deliver sensitive notifications
  // to the original host, not to the hidden frame's unrelated global object.
  const attempt = {
    savedRevisions: new Map(), projections: new Map(),
    onExpire: hooks.onExpire ?? (() => globalThis.dispatchEvent(new Event("seat-session-expired"))),
    onReview: hooks.onReview ?? (data => globalThis.loadPrivateReview?.(data)),
    confirm: hooks.confirm ?? (message => window.confirm(message))
  };
  editorAttempt = attempt;
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    await queueAuth(async () => {
      await auth.authStateReady();
      if (editorAttempt !== attempt) return;
      if (auth.currentUser && auth.currentUser.uid === clearedUid) {
        attempt.user = auth.currentUser;
        clearedUid = null;
        return;
      }
      if (auth.currentUser) await signOut(auth);
      if (editorAttempt === attempt) attempt.user = (await signInAnonymously(auth)).user;
    });
    if (editorAttempt !== attempt) return false;
    const reservation = await reserveAttempt(attempt.user.uid, key);
    if (editorAttempt !== attempt) return false;
    const { client, nonce } = reservation;
    attempt.info = reservation.info;
    attempt.grant = doc(database, "seatFinderEditors", attempt.user.uid);
    await setDoc(attempt.grant, { key, issuedAt: serverTimestamp(), client, nonce });
    if (editorAttempt !== attempt) return false;
    attempt.verified = true;
    void recordVerifiedEntry().catch(() => {});
    const [, review] = await Promise.all([
      resetAttempts(database, client),
      getDocFromServer(doc(database, "sites", "seat-finder", "private", "review"))
    ]);
    if (editorAttempt !== attempt) return false;
    attempt.onReview(review.data());
    attempt.timer = setTimeout(() => {
      if (editorAttempt === attempt) attempt.onExpire();
    }, 12 * 3600000);
    return await openPrivateLayouts(attempt);
  } catch (error) {
    // The attempt started with either a brand-new or a confirmed cleared UID.
    attempt.denied = !attempt.verified && Boolean(attempt.grant) && error.code === "permission-denied";
    if (editorAttempt === attempt) disableEditor();
    if (attempt.denied) {
      throw Object.assign(new Error("Editor credential rejected", { cause: error }), { code: error.code, grantDenied: true, attemptInfo: attempt.info });
    }
    throw error;
  }
}

export function watchFloorUndo(notify) {
  return onSnapshot(floorUndo, snapshot => {
    notify(new Map(snapshot.docs.map(entry => [entry.id, entry.data().revision])));
  }, () => notify(new Map()));
}

const seatReview = collection(database, "sites", "seat-finder", "review-20261211");

export function watchSeatReview(notify, onError) {
  const session = editorAttempt;
  if (!session?.verified) {
    onError(new Error("Editor access required"));
    return () => {};
  }
  return onSnapshot(seatReview, { includeMetadataChanges: true }, snapshot => {
    if (editorAttempt !== session || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    notify(new Set(snapshot.docs.map(entry => entry.id)));
  }, error => {
    if (editorAttempt === session) onError(error);
  });
}

export async function acknowledgeSeatReview(id) {
  const session = editorAttempt;
  if (!session?.verified) throw new Error("Editor access required");
  if (typeof id !== "string" || !/^f[2-9]-(?:[ns][0-9]{1,3}|desk)$/.test(id)) throw new Error("Invalid review ID");
  if (!navigator.onLine) throw new Error("Review confirmation requires a connection");
  const ref = doc(seatReview, id);
  await runTransaction(database, async transaction => {
    if (editorAttempt !== session) throw new Error("Editor session ended");
    const existing = await transaction.get(ref);
    if (editorAttempt !== session) throw new Error("Editor session ended");
    if (!existing.exists()) transaction.set(ref, { checkedAt: serverTimestamp() });
  });
}

const activity = collection(database, "sites", "seat-finder", "activity");
const activityId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const activitySeat = /^[2-9][NS][0-9]{1,46}$/;
const activityPageSize = 30;

async function recordVerifiedEntry() {
  // Queue on this editor's connection before a quick exit can enqueue grant revocation.
  const batch = writeBatch(database);
  batch.set(doc(activity, crypto.randomUUID()), {
    kind: "auth_success", at: Date.now(), receivedAt: serverTimestamp()
  });
  await batch.commit();
}

async function activityUser() {
  return (await reader()).user;
}

export async function writeActivityEvents(events) {
  if (!events.length) return;
  if (events.length > 20) throw new Error("Too many activity events");
  const base = `projects/${firebaseConfig.projectId}/databases/(default)/documents`;
  const writes = events.map(({ id, kind, seat, at }) => {
    const search = kind === "search" || kind === "search_miss";
    if (!activityId.test(id) || !Number.isSafeInteger(at) ||
        (search ? !activitySeat.test(seat) : kind !== "auth_failure" || seat !== undefined)) {
      throw new Error("Invalid activity event");
    }
    const fields = { kind: { stringValue: kind }, at: { integerValue: String(at) } };
    if (search) fields.seat = { stringValue: seat };
    return {
      update: { name: `${base}/sites/seat-finder/activity/${id}`, fields },
      currentDocument: { exists: false },
      updateTransforms: [{ fieldPath: "receivedAt", setToServerValue: "REQUEST_TIME" }]
    };
  });
  const user = await activityUser();
  const headers = { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" };
  async function commit(batch) {
    const response = await fetch(`https://firestore.googleapis.com/v1/${base}:commit`, {
      method: "POST", headers, body: JSON.stringify({ writes: batch }), keepalive: true
    });
    if (response.ok) return;
    // A lost acknowledgement may mix earlier UUIDs with new ones. Recover without updating or reading any log.
    if (response.status !== 409 || (await response.json()).error?.status !== "ALREADY_EXISTS") {
      throw new Error("Activity delivery unavailable");
    }
    if (batch.length > 1) {
      const middle = Math.ceil(batch.length / 2);
      await Promise.all([commit(batch.slice(0, middle)), commit(batch.slice(middle))]);
    }
  }
  await commit(writes);
}

export async function listActivityPage(cursor = null) {
  if (!editorAttempt?.verified) throw new Error("Editor access required");
  const constraints = [
    where("kind", "in", ["search", "search_miss", "auth_success", "auth_failure"]),
    orderBy("at", "desc")
  ];
  if (cursor) constraints.push(startAfter(cursor));
  const page = await getDocsFromServer(query(activity, ...constraints, limit(activityPageSize + 1)));
  const visible = page.docs.slice(0, activityPageSize);
  const entries = visible.map(snapshot => {
    const { kind, at, seat } = snapshot.data();
    return seat === undefined ? { kind, at } : { kind, at, seat };
  });
  return { entries, cursor: page.size > activityPageSize ? visible.at(-1) : null };
}

const historyPageSize = 5;

export async function listCloudFloorHistory(floor, cursor = null) {
  const history = collection(doc(sharedFloors, floor), "history");
  const constraints = [orderBy("record.revision", "desc")];
  if (cursor !== null) {
    if (!Number.isSafeInteger(cursor) || cursor < 1) throw new Error("Invalid history cursor");
    constraints.push(startAfter(cursor));
  }
  const page = await getDocsFromServer(query(history, ...constraints, limit(historyPageSize + 1)));
  const entries = page.docs.slice(0, historyPageSize).map(snapshot => {
    const { record, archivedAt } = snapshot.data();
    return { ...record, archivedAt: archivedAt?.toDate().toISOString() ?? null };
  });
  return { entries, cursor: page.size > historyPageSize ? entries[entries.length - 1].revision : null };
}

async function writeFloorVersion(transaction, reference, current, result, { clearUndo = false, historySnapshot, approval } = {}) {
  const affected = countSeatChanges(current, result.record);
  if (approval && (approval.base !== (current?.revision ?? 0) || approval.layout !== result.record.layout)) {
    return { error: "확인 중 좌석 자료가 바뀌었습니다. 최신 변경을 다시 확인해 주세요.", stale: true };
  }
  if (affected >= 5 && !approval) {
    // No writes in this read-only pass. A transaction can retry automatically.
    return { review: { base: current?.revision ?? 0, layout: result.record.layout, affected } };
  }
  const changes = projectionChanges(reference.id, current, result.record, editorAttempt?.projections);
  if (current) {
    const history = doc(reference, "history", String(current.revision));
    // A concurrent edit can make the prefetched revision stale on any transaction attempt.
    const snapshot = historySnapshot?.id === history.id ? historySnapshot : await transaction.get(history);
    const archived = snapshot.data();
    if (!archived) {
      transaction.set(history, { record: current, archivedAt: serverTimestamp() });
    } else if (archived.record?.layout !== current.layout || archived.record.revision !== current.revision ||
        JSON.stringify(archived.record.imports) !== JSON.stringify(current.imports)) {
      return { error: "같은 버전의 보관 자료가 현재 층 자료와 달라 저장을 중단했습니다." };
    }
  }
  const undo = doc(floorUndo, reference.id);
  if (clearUndo) transaction.delete(undo);
  else transaction.set(undo, { layout: current?.layout ?? null, imports: current?.imports ?? [], revision: result.record.revision });
  transaction.set(reference, result.record);
  for (const [path, value] of changes) {
    const ref = doc(database, path);
    if (value) transaction.set(ref, value);
    else transaction.delete(ref);
  }
  return { ...result, committed: true };
}

async function commitFloorChange(floor, update, remember = true) {
  const session = editorAttempt;
  const run = approval => runTransaction(database, async tx => {
    if (session !== editorAttempt) throw new Error("Editor session ended");
    const value = await update(tx, approval);
    if (session !== editorAttempt) throw new Error("Editor session ended");
    return value;
  });
  let result = await run();
  if (session !== editorAttempt) throw new Error("Editor session ended");
  if (result.review) {
    const { review } = result;
    if (!session?.verified || !session.confirm(floor + "층 좌석 " + review.affected +
        "개의 번호나 위치가 바뀌거나 좌석이 추가·삭제됩니다. 변경 전 자료는 복구 기록에 남습니다. 계속할까요?")) {
      return { error: "좌석 변경을 취소했습니다." };
    }
    result = await run(review);
    if (session !== editorAttempt) throw new Error("Editor session ended");
  }
  if (remember && result.committed && session?.verified && editorAttempt === session) {
    const revision = result.record.revision;
    if (revision > (session.savedRevisions.get(floor) ?? 0)) session.savedRevisions.set(floor, revision);
  }
  return result;
}

export function updateCloudFloor(floor, update, importIds = [], visibleRevision) {
  const reference = doc(sharedFloors, floor);
  return commitFloorChange(floor, async (transaction, approval) => {
    const [floorSnapshot, historySnapshot] = await Promise.all([
      transaction.get(reference),
      Number.isSafeInteger(visibleRevision) && visibleRevision > 0
        ? transaction.get(doc(reference, "history", String(visibleRevision))) : undefined
    ]);
    const existing = floorSnapshot.data();
    const imports = existing?.imports ?? [];
    if (importIds.length && imports.includes(importIds[0])) return { record: existing };
    const result = update(existing ? JSON.parse(existing.layout) : null, existing?.revision ?? 0);
    if (result.error) return result;
    const record = {
      layout: JSON.stringify(result.layout),
      imports: [...new Set([...imports, ...importIds])],
      revision: (existing?.revision ?? 0) + 1
    };
    if (existing && !importIds.length && record.layout === existing.layout) return { ...result, record: existing };
    return writeFloorVersion(transaction, reference, existing, { ...result, record }, { historySnapshot, approval });
  });
}

export function undoCloudFloor(floor, revision, emptyLayout, confirmed = false) {
  const reference = doc(sharedFloors, floor);
  const undo = doc(floorUndo, floor);
  return commitFloorChange(floor, async (transaction, approval) => {
    const [current, previous] = await Promise.all([transaction.get(reference), transaction.get(undo)]);
    const existing = current.data();
    const ownChange = editorAttempt?.savedRevisions.get(floor) === revision;
    const result = planFloorUndo(existing, previous.data(), revision, emptyLayout, confirmed, ownChange);
    if (!result.record) return result;
    return writeFloorVersion(transaction, reference, existing, result, { clearUndo: true, approval });
  }, false);
}

export function restoreCloudFloor(floor, expectedRevision, source, validate) {
  const reference = doc(sharedFloors, floor);
  return commitFloorChange(floor, async (transaction, approval) => {
    const current = (await transaction.get(reference)).data();
    const result = planFloorRestore(floor, current, expectedRevision, source, validate);
    if (!result.record || result.unchanged) return result;
    return writeFloorVersion(transaction, reference, current, result, { approval });
  });
}
