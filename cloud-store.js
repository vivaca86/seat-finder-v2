import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import {
  browserLocalPersistence, indexedDBLocalPersistence, initializeAuth, onAuthStateChanged, signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import {
  collection, doc, getDocsFromServer, getFirestore, limit, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, startAfter
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { planFloorRestore, planFloorUndo } from "./floor-history.js?v=history-1";

const persistence = [indexedDBLocalPersistence, browserLocalPersistence];
const app = initializeApp(firebaseConfig, "seat-finder-v2");
const auth = initializeAuth(app, { persistence });
const database = getFirestore(app);
const sharedFloors = collection(database, "sites", "seat-finder", "floors");
const floorUndo = collection(database, "sites", "seat-finder", "undo");

export function watchLayouts(notify) {
  let loaded = false;
  let records = new Map();
  return onSnapshot(sharedFloors, { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.fromCache) loaded = true;
    if (loaded) records = new Map(snapshot.docs.map(entry => [entry.id, entry.data()]));
    const status = snapshot.metadata.fromCache ? (loaded || !navigator.onLine ? "offline" : "starting") : "ready";
    notify({ status, records });
  }, () => notify({ status: "unavailable", records }));
}

export function watchEditor(notify) {
  let stop = null;
  return onAuthStateChanged(auth, user => {
    stop?.();
    stop = null;
    notify(user ? null : false);
    if (!user) {
      return;
    }
    const reference = doc(database, "seatFinderEditors", user.uid);
    stop = onSnapshot(reference, { includeMetadataChanges: true }, snapshot => {
      if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) notify(snapshot.exists());
    }, () => notify(false));
  }, () => notify(false));
}

export async function enableEditor(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const key = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  await setDoc(doc(database, "seatFinderEditors", user.uid), { key });
}

export function watchFloorUndo(notify) {
  return onSnapshot(floorUndo, snapshot => {
    notify(new Map(snapshot.docs.map(entry => [entry.id, entry.data().revision])));
  }, () => notify(new Map()));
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

async function writeFloorVersion(transaction, reference, current, result, clearUndo = false) {
  if (current) {
    const history = doc(reference, "history", String(current.revision));
    const archived = (await transaction.get(history)).data();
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
  return result;
}

export function updateCloudFloor(floor, update, importIds = []) {
  const reference = doc(sharedFloors, floor);
  return runTransaction(database, async transaction => {
    const existing = (await transaction.get(reference)).data();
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
    return writeFloorVersion(transaction, reference, existing, { ...result, record });
  });
}

export function undoCloudFloor(floor, revision, emptyLayout, confirmed = false) {
  const reference = doc(sharedFloors, floor);
  const undo = doc(floorUndo, floor);
  return runTransaction(database, async transaction => {
    const [current, previous] = await Promise.all([transaction.get(reference), transaction.get(undo)]);
    const existing = current.data();
    const result = planFloorUndo(existing, previous.data(), revision, emptyLayout, confirmed);
    if (!result.record) return result;
    return writeFloorVersion(transaction, reference, existing, result, true);
  });
}

export function restoreCloudFloor(floor, expectedRevision, source, validate) {
  const reference = doc(sharedFloors, floor);
  return runTransaction(database, async transaction => {
    const current = (await transaction.get(reference)).data();
    const result = planFloorRestore(floor, current, expectedRevision, source, validate);
    if (!result.record || result.unchanged) return result;
    return writeFloorVersion(transaction, reference, current, result);
  });
}
