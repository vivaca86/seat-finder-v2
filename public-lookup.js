import { initializeApp } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-app.js";
import {
  indexedDBLocalPersistence, inMemoryPersistence, initializeAuth, signInAnonymously
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import {
  doc, getDocFromServer, getFirestore, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

let account, signingIn;
export async function reader() {
  if (!account) {
    const app = initializeApp(firebaseConfig, "seat-finder-v2-reporter");
    const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, inMemoryPersistence] });
    account = { auth, db: getFirestore(app) };
  }
  const { auth, db } = account;
  await auth.authStateReady();
  if (!auth.currentUser) {
    signingIn ??= signInAnonymously(auth).finally(() => { signingIn = null; });
    await signingIn;
  }
  return { db, user: auth.currentUser };
}

function singleKey(floor, type, value) {
  if (!/^[2-9]$/.test(floor) || typeof value !== "string" || !value || value.length > 240) return null;
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(value)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return encoded.length <= 320 ? floor + "_" + type + "_" + encoded : null;
}

function limited() {
  return Object.assign(new Error("잠시 후 다시 검색해 주세요."), { code: "resource-exhausted" });
}

// A short-lived server-validated ticket covers exactly one answer, including misses.
async function fetchAnswer(key, current) {
  const { user, db } = await reader();
  if (!current()) return null;
  const ticket = doc(db, "seatFinderLookups", user.uid);
  const answer = doc(db, "sites", "seat-finder", "answers", key);
  for (let retry = 0; retry < 2; retry++) {
    try {
      await runTransaction(db, async tx => {
        const prior = (await tx.get(ticket)).data();
        const data = { at: serverTimestamp(), key };
        for (const [name, ms, cap] of [["minute", 60000, 36], ["hour", 3600000, 180]]) {
          const field = name + "Count";
          const elapsed = prior && Date.now() - prior[name].toMillis();
          const reset = !prior || (retry ? prior[field] >= cap : elapsed >= ms);
          data[name] = reset ? data.at : prior[name];
          data[field] = reset ? 1 : prior[field] + 1;
        }
        tx.set(ticket, data);
      });
      const result = await getDocFromServer(answer);
      return result.exists() ? JSON.parse(result.data().payload) : null;
    } catch (error) {
      if (error.code !== "permission-denied") throw error;
      if (retry) throw limited();
    }
  }
}

let tail = Promise.resolve();
function requestAnswer(key, current = () => true) {
  if (!key) return Promise.resolve(null);
  // Both queues may wait on another tab or a slow transaction. Only the most
  // recent still-visible preview may consume a ticket after either wait.
  const fetchIfCurrent = () => current() ? fetchAnswer(key, current) : null;
  const work = () => !current() ? null : navigator.locks
    ? navigator.locks.request("seat-lookup", fetchIfCurrent) : fetchIfCurrent();
  const result = tail.then(work);
  tail = result.catch(() => {});
  return result;
}

export async function lookupSeat(floor, { id, code }, current) {
  const key = id ? singleKey(floor, "i", id) : singleKey(floor, "c", code);
  return (await requestAnswer(key, current)) ?? { seat: null, nearby: [] };
}

export async function loadShareMap(code) {
  if (!/^[2-9][NS].{1,46}$/u.test(code)) return null;
  const floor = code[0];
  const { db } = await reader();
  const [map, result] = await Promise.all([
    getDocFromServer(doc(db, "sites", "seat-finder", "guide", floor)),
    requestAnswer(singleKey(floor, "s", code))
  ]);
  if (!map.exists() || !result?.seat) return null;
  const { revision, layout } = map.data();
  const data = JSON.parse(layout);
  if (!data.seats.some(s => ["id", "zone", "x", "y", "spotId", "areaId"].every(field => s[field] === result.seat[field]))) {
    throw new Error("지도가 변경됐습니다. 다시 열어 주세요.");
  }
  return { floor, revision, layout: { ...data, seats: [result.seat] } };
}
