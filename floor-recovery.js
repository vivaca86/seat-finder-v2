const recoveryUI = Object.fromEntries([
  "title", "history", "upload", "file", "history-items", "more", "preview", "review", "summary", "impact", "apply", "message"
].map(key => [key, document.getElementById(`recovery-${key}`)]));
let floorRecovery = null;

function recoveryLayout(raw, floor) {
  const data = validateSeatData(raw, floor);
  if (raw.groups?.length && (raw.groups.length !== data.groups.length ||
      !raw.groups.every((group, index) => sameGroupMembers(group, data.groups[index])))) {
    throw new Error("책상 묶음에 없는 구성원이나 중복된 구성원이 있습니다.");
  }
  const roster = seatRosterError(data.seats, floor);
  if (roster) throw new Error(roster);
  return data;
}

function recoveryProtection(current, source, floor) {
  try {
    const before = current ? recoveryLayout(current, floor) : emptySeatData();
    return retainedSeatError(before, recoveryLayout(source, floor), floor, true);
  } catch {
    return "층 도면이나 등록 좌석의 형식을 확인할 수 없습니다.";
  }
}

async function readFloorBackup(file, floor) {
  const backup = JSON.parse(await file.text());
  if (backup?.format !== "seat-finder-v2-backup" || backup.version !== 1 || !Array.isArray(backup.floors)) {
    throw new Error("자리 찾기의 전체 층 백업 JSON 파일을 선택하세요.");
  }
  const entries = new Map();
  for (const entry of backup.floors) {
    if (!entry || !floors.has(entry.floor) || entries.has(entry.floor)) throw new Error("층 번호가 잘못되었거나 중복됩니다.");
    entries.set(entry.floor, entry);
  }
  if (entries.size !== floors.size) throw new Error("전체 층 백업에 필요한 층 자료가 빠져 있습니다.");
  for (const [number, entry] of entries) {
    const record = entry.record;
    if (record === null && entry.seatCount === 0 && entry.sha256 === null) continue;
    if (!record || !Number.isSafeInteger(record.revision) || record.revision < 1 ||
        !Array.isArray(record.imports) || !record.imports.every(id => typeof id === "string") ||
        typeof record.layout !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256) ||
        !Number.isSafeInteger(entry.seatCount) || entry.seatCount < 0) throw new Error(`${number}층 백업 기록이 불완전합니다.`);
    if (await sha256Text(record.layout) !== entry.sha256) throw new Error(`${number}층 백업의 검증값이 일치하지 않습니다.`);
    try {
      const checked = recoveryLayout(JSON.parse(record.layout), number);
      if (checked.seats.length !== entry.seatCount) throw new Error();
    } catch {
      throw new Error(`${number}층 백업의 도면이나 등록 좌석 수가 올바르지 않습니다.`);
    }
  }
  const record = entries.get(floor).record;
  if (!record) throw new Error(`이 백업에 ${floor}층의 저장된 도면이 없습니다.`);
  return record;
}

function recoverySameItem(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && recoverySameItem(a[key], b[key]));
}

function recoveryChanges(before, after, equal = recoverySameItem) {
  const old = new Map(before.map(item => [item.id, item])), next = new Map(after.map(item => [item.id, item]));
  return { added: after.filter(item => !old.has(item.id)), removed: before.filter(item => !next.has(item.id)),
    changed: after.filter(item => old.has(item.id) && !equal(old.get(item.id), item)) };
}

function recoveryImpact(before, after, floor) {
  const notes = [];
  const seats = recoveryChanges(before.seats, after.seats, sameSeatRecord);
  const previous = new Map(before.seats.map(s => [s.id, s]));
  for (const [key, title] of [["added", "추가"], ["removed", "삭제"], ["changed", "변경"]]) {
    const codes = seats[key].map(seat => {
      const old = previous.get(seat.id);
      return old && old.code !== seat.code ? `${old.code} → ${seat.code}` : seat.code;
    });
    if (codes.length) notes.push(`등록 좌석 ${title} ${codes.length}개 · ${codes.join(", ")}`);
  }
  const furniture = floors.get(floor).plan.objects;
  for (const [title, changes] of [
    ["도면 요소", recoveryChanges(before.objects ?? furniture, after.objects ?? furniture)],
    ["좌석 점", recoveryChanges(allSeatSpots(before, floor), allSeatSpots(after, floor))],
    ["책상 묶음", recoveryChanges(before.groups, after.groups, sameGroupMembers)]
  ]) {
    const counts = [[changes.added, "추가"], [changes.removed, "삭제"], [changes.changed, "변경"]]
      .filter(([items]) => items.length).map(([items, name]) => `${name} ${items.length}개`);
    if (counts.length) notes.push(`${title} · ${counts.join(", ")}`);
  }
  return notes;
}

function openFloorRecovery() {
  floorRecovery = { floor: state.floor, cursor: null, reading: false, preview: null, request: 0, saving: false };
  recoveryUI.title.textContent = `${state.floor}층 복구`;
  recoveryUI.history.textContent = "변경 기록 보기";
  recoveryUI["history-items"].replaceChildren();
  recoveryUI.file.value = "";
  showMessage(recoveryUI.message, "");
  renderFloorRecovery();
}

function renderFloorRecovery() {
  const session = floorRecovery;
  if (!session) return;
  const disabled = !seatSync.canEdit || seatSync.status !== "ready" || seatSync.busy || state.busy || session.floor !== state.floor;
  recoveryUI.history.disabled = disabled || session.reading;
  recoveryUI.more.disabled = disabled || session.reading;
  recoveryUI.more.hidden = session.cursor === null;
  recoveryUI.upload.disabled = disabled;
  syncUI.close.disabled = session.saving;
  const preview = session.preview;
  recoveryUI.preview.hidden = !preview;
  const stale = preview && preview.base !== (seatSync.records.get(session.floor)?.revision ?? 0);
  recoveryUI.apply.disabled = disabled || !preview || Boolean(preview.blocked) || stale;
  if (stale && !session.saving) showMessage(recoveryUI.message, "현재 층의 버전이 바뀌었습니다. 복구할 기록이나 파일을 다시 선택하세요.", "error");
}

function showRecoveryPreview(session, record, label, button = null) {
  if (floorRecovery !== session || session.floor !== state.floor || !seatSync.canEdit || session.saving) return;
  const { floor } = session;
  const current = seatSync.records.get(floor), raw = JSON.parse(record.layout);
  const before = current ? recoveryLayout(JSON.parse(current.layout), floor) : emptySeatData();
  const after = recoveryLayout(raw, floor), base = current?.revision ?? 0;
  const blocked = retainedSeatError(before, after, floor, true);
  const details = recoveryImpact(before, after, floor);
  const imports = new Set(current?.imports ?? []);
  const newReceipts = new Set(record.imports.filter(id => !imports.has(id))).size;
  if (newReceipts) details.push(`데이터 이전 이력 ${newReceipts}건 추가`);
  session.preview = { record, base, blocked };
  for (const row of recoveryUI["history-items"].children) row.setAttribute("aria-pressed", String(row === button));
  recoveryUI.summary.textContent = `${floor}층 현재 v${base} (등록 ${before.seats.length}석) → ${label} v${record.revision} (등록 ${after.seats.length}석)`;
  recoveryUI.impact.replaceChildren(...(details.length ? details : ["도면과 등록 좌석에 차이가 없습니다."]).map(line => element("li", "", line)));
  recoveryUI.apply.textContent = `확인 후 ${floor}층에 적용`;
  showMessage(recoveryUI.message, blocked, "error");
  renderFloorRecovery();
  recoveryUI.review.focus();
}

async function loadRecoveryHistory(more) {
  const session = floorRecovery;
  if (!session || session.reading || (more ? recoveryUI.more.disabled : recoveryUI.history.disabled)) return;
  session.reading = true;
  renderFloorRecovery();
  showMessage(recoveryUI.message, "변경 기록을 불러오고 있습니다.");
  try {
    const page = await seatSync.store.listCloudFloorHistory(session.floor, more ? session.cursor : null);
    if (floorRecovery !== session) return;
    if (!more) recoveryUI["history-items"].replaceChildren();
    for (const record of page.entries) {
      const count = JSON.parse(record.layout).seats.length;
      const date = record.archivedAt && new Date(record.archivedAt).toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });
      const button = element("button", "", `v${record.revision} · 등록 ${count}석${date ? " · " + date : ""}`);
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        if (session.saving || state.busy || seatSync.busy) return;
        session.request++;
        try { showRecoveryPreview(session, record, "변경 기록", button); }
        catch { session.preview = null; renderFloorRecovery(); showMessage(recoveryUI.message, "이 기록의 층 도면을 확인할 수 없습니다.", "error"); }
      });
      recoveryUI["history-items"].append(button);
    }
    session.cursor = page.cursor;
    recoveryUI.history.textContent = "변경 기록 새로고침";
    showMessage(recoveryUI.message, !page.entries.length && !more ? "이 층에 저장된 이전 버전이 없습니다." : session.preview?.blocked ?? "");
  } catch {
    if (floorRecovery === session) showMessage(recoveryUI.message, "변경 기록을 불러올 수 없습니다. 연결을 확인하고 다시 시도하세요.", "error");
  } finally {
    if (floorRecovery === session) { session.reading = false; renderFloorRecovery(); }
  }
}

async function selectRecoveryFile() {
  const session = floorRecovery, [file] = recoveryUI.file.files;
  recoveryUI.file.value = "";
  if (!file || !session || recoveryUI.upload.disabled) return;
  const request = ++session.request;
  session.preview = null;
  renderFloorRecovery();
  showMessage(recoveryUI.message, "전체 층 백업 파일을 확인하고 있습니다.");
  try {
    const record = await readFloorBackup(file, session.floor);
    if (floorRecovery === session && request === session.request) showRecoveryPreview(session, record, file.name);
  } catch (error) {
    if (floorRecovery === session && request === session.request) {
      showMessage(recoveryUI.message, error instanceof SyntaxError ? "백업 JSON 파일을 읽을 수 없습니다." : error.message, "error");
    }
  }
}

async function applyFloorRecovery() {
  const session = floorRecovery, preview = session?.preview;
  const epoch = seatSync.epoch;
  if (!preview || recoveryUI.apply.disabled || !seatSync.canEdit || session.saving) return;
  session.saving = true;
  setBusy(true);
  try {
    const result = await seatSync.store.restoreCloudFloor(session.floor, preview.base, preview.record, recoveryProtection);
    if (epoch !== seatSync.epoch || !seatSync.canEdit || session !== floorRecovery) return;
    if (result.error) {
      showMessage(recoveryUI.message, result.error, "error");
      return;
    }
    acceptSharedFloor(session.floor, result.record, epoch);
    session.preview = null;
    // A restore archives the version it replaced, so the previous page cursor is obsolete.
    session.cursor = null;
    recoveryUI["history-items"].replaceChildren();
    renderUpdatedSeatData();
    const outcome = result.unchanged ? "이미 같은 도면입니다." : `${session.floor}층에 적용했습니다.`;
    showMessage(recoveryUI.message, `${outcome} 현재 버전은 v${result.record.revision}입니다.`, "success");
  } catch (error) {
    if (epoch !== seatSync.epoch || !seatSync.canEdit || session !== floorRecovery) return;
    if (error.code === "permission-denied") setSeatEditor(false);
    showMessage(recoveryUI.message, "복구를 적용할 수 없습니다. 편집 권한과 연결 상태를 확인하세요.", "error");
  } finally {
    session.saving = false;
    setBusy(false);
    renderFloorRecovery();
  }
}

function bindFloorRecovery() {
  recoveryUI.history.addEventListener("click", () => void loadRecoveryHistory(false));
  recoveryUI.more.addEventListener("click", () => void loadRecoveryHistory(true));
  recoveryUI.upload.addEventListener("click", () => recoveryUI.file.click());
  recoveryUI.file.addEventListener("change", selectRecoveryFile);
  recoveryUI.apply.addEventListener("click", applyFloorRecovery);
  syncUI.dialog.addEventListener("cancel", event => { if (floorRecovery?.saving) event.preventDefault(); });
  syncUI.dialog.addEventListener("close", () => { floorRecovery = null; });
}
