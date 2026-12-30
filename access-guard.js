import { collection, deleteDoc, doc, getDocsFromServer, query, runTransaction, serverTimestamp, where }
  from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { reader } from "./public-lookup.js?v=20261230";

const waits = [15, 60, 1440];
function info(client, { count, tier, at }) {
  const duration = waits[tier] * 60000;
  const until = count === 5 ? (at?.toMillis() ?? Date.now()) + duration : 0;
  return { client, label: client.slice(-6), count, tier, until };
}

export async function reserveAttempt(editor, key) {
  const { user, db } = await reader();
  const client = user.uid;
  const nonce = crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key + ":" + nonce));
  const proof = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
  const ref = doc(db, "seatFinderAttempts", client);
  let previous;
  try {
    return await runTransaction(db, async tx => {
      const old = (await tx.get(ref)).data();
      previous = old && info(client, old);
      // Only server time decides whether an existing block has elapsed.
      const count = old?.count === 5 ? 1 : (old?.count ?? 0) + 1;
      const tier = old?.count === 5 ? Math.min(old.tier + 1, 2) : old?.tier ?? 0;
      tx.set(ref, { count, tier, proof, editor, at: serverTimestamp() });
      return { client, nonce, info: info(client, { count, tier }) };
    });
  } catch (error) {
    if (previous?.count === 5 && error.code === "permission-denied") {
      throw Object.assign(new Error("편집 접근이 잠겼습니다."), { code: "blocked", attemptInfo: previous });
    }
    throw error;
  }
}

export function resetAttempts(db, client) {
  return deleteDoc(doc(db, "seatFinderAttempts", client));
}

export async function activeBlocks(db) {
  const entries = await getDocsFromServer(query(collection(db, "seatFinderAttempts"), where("count", "==", 5)));
  return entries.docs.map(entry => info(entry.id, entry.data())).filter(item => item.until > Date.now())
    .sort((a, b) => a.until - b.until);
}

export function releaseBlock(db, client, until) {
  const ref = doc(db, "seatFinderAttempts", client);
  return runTransaction(db, async tx => {
    const data = (await tx.get(ref)).data();
    if (data && info(client, data).until === until) tx.delete(ref);
  });
}
