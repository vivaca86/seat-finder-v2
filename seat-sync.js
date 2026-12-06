const syncUI = Object.fromEntries([
  "open", "dialog", "close", "backup", "import-panel", "import-summary", "import", "connection", "message", "undo"
].map(name => [name, document.getElementById(`sync-${name}`)]));
const editorUI = Object.fromEntries([
  "open", "dialog", "close", "connection", "form", "password", "submit", "message"
].map(name => [name, document.getElementById(`editor-${name}`)]));

const seatSync = {
  store: null, canEdit: null, status: "starting", records: new Map(),
  undoRevisions: new Map(), stopUndo: null,
  legacy: null, unavailableSources: [], busy: false, unlocking: false, editorMessage: ""
};

function syncSearchMessage() {
  return seatSync.status === "starting" ? "공유 좌석 정보를 불러오는 중입니다." : "공유 저장에 연결할 수 없습니다.";
}

function acceptSharedFloor(floor, record) {
  if (!record) return;
  const current = seatSync.records.get(floor);
  if (!current || record.revision >= current.revision) seatSync.records.set(floor, record);
}

function seatDataToImport() {
  return (seatSync.legacy ?? []).filter(({ floor, importId }) => !seatSync.records.get(floor)?.imports?.includes(importId));
}

function hasSavedLayout(layout) {
  return Boolean(layout.seats.length || layout.customSpots.length || layout.removedSpotIds.length || layout.objects !== null || layout.groups?.length);
}

async function sha256Text(value) {
  const bytes = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
}

function layoutReceipt({ seats, customSpots, removedSpotIds, objects, groups }) {
  // Keep receipts compatible with earlier imports, which had no groups.
  const data = { seats, customSpots, removedSpotIds, objects };
  if (groups?.length) data.groups = groups;
  return sha256Text(JSON.stringify(data));
}

async function scanLegacySeatData() {
  const scan = {};
  seatSync.scan = scan;
  seatSync.legacy = null;
  seatSync.unavailableSources = [];
  renderSeatSync();
  const legacy = [];
  const unavailable = [];
  for (const floor of [...floors.keys()].sort(codeOrder.compare)) {
    try {
      const layout = readLocalSeatData(floor);
      if (hasSavedLayout(layout)) {
        const importId = await layoutReceipt(layout);
        legacy.push({ floor, layout, importId, label: "이 브라우저" });
      }
    } catch {
      unavailable.push(`${floor}층 브라우저 자료`);
    }
  }
  if (seatSync.scan !== scan) return;
  seatSync.legacy = legacy;
  seatSync.unavailableSources = unavailable;
  renderSeatSync();
}

function renderSeatSync() {
  const { canEdit, status, busy, legacy, unavailableSources } = seatSync;
  const pending = seatDataToImport();
  syncUI.open.hidden = !canEdit || state.mode !== "register";
  syncUI["import-panel"].hidden = !canEdit || !pending.length;
  syncUI["import-summary"].textContent = pending.map(({ floor, layout, label }) =>
    `${floor}층 ${layout.seats.length ? `${layout.seats.length}석` : "편집 도면"} · ${label}`).join(", ");
  syncUI.import.disabled = busy || state.busy || status !== "ready";
  syncUI.backup.disabled = !canEdit || busy || state.busy || status !== "ready";
  renderFloorRecovery();

  let connection = "";
  if (!legacy) connection = "이전할 자료를 확인하는 중입니다.";
  else if (unavailableSources.length) connection = `${unavailableSources.join(", ")}를 읽을 수 없습니다.`;
  else if (!pending.length && syncUI.message.hidden) connection = "이 브라우저에 이전할 자료가 없습니다.";
  else if (status !== "ready") connection = syncSearchMessage();
  showMessage(syncUI.connection, connection);
  renderEditorAccess();
  renderFloorUndo();
}

function currentUndoRevision() {
  const revision = seatSync.records.get(state.floor)?.revision;
  return revision && seatSync.undoRevisions.get(state.floor) === revision ? revision : null;
}

function renderFloorUndo() {
  syncUI.undo.hidden = state.mode !== "register" || !seatSync.canEdit || Boolean(state.photoEdit);
  syncUI.undo.disabled = syncUI.undo.hidden || seatSync.status !== "ready" || seatSync.busy || state.busy ||
    Boolean(state.draft || state.spotEdit || state.layoutEdit?.action || state.layoutEdit?.properties) ||
    currentUndoRevision() === null;
}

async function undoFloorChange(confirmation) {
  const floor = state.floor, revision = currentUndoRevision();
  if (confirmation && (confirmation.floor !== floor || confirmation.revision !== revision)) {
    showMessage(ui.spotMessage, "확인하는 동안 도면이 바뀌었습니다. 최신 변경을 다시 확인해 주세요.", "error");
    return;
  }
  if (syncUI.undo.disabled || revision === null) return;
  setBusy(true);
  try {
    const result = await seatSync.store.undoCloudFloor(floor, revision, emptySeatData(), Boolean(confirmation));
    if (result.error) {
      showMessage(ui.spotMessage, result.error, "error");
      return;
    }
    if (result.affected) {
      const dialog = document.getElementById("undo-dialog");
      document.getElementById("undo-impact").textContent =
        `${floor}층에서 되돌리면 등록 번호 ${result.affected.length}개가 바뀝니다.`;
      document.getElementById("undo-codes").textContent = result.affected.join(", ");
      dialog.returnValue = "";
      dialog.addEventListener("close", () => {
        if (dialog.returnValue === "undo") void undoFloorChange({ floor, revision });
      }, { once: true });
      dialog.showModal();
      return;
    }
    acceptSharedFloor(floor, result.record);
    if (seatSync.undoRevisions.get(floor) === revision) seatSync.undoRevisions.delete(floor);
    rewindBatchRegistration(revision);
    renderUpdatedSeatData();
    showMessage(ui.spotMessage, `${floor}층 마지막 변경을 되돌렸습니다.`, "success");
  } catch (error) {
    if (error.code === "permission-denied") setSeatEditor(false);
    showMessage(ui.spotMessage, "변경을 되돌릴 수 없습니다. 공유 저장 연결을 확인해 주세요.", "error");
  } finally {
    setBusy(false);
  }
}

async function downloadFloorBackup() {
  if (syncUI.backup.disabled) return;
  const exportedAt = new Date();
  // Capture every floor from the same in-memory snapshot before hashing or yielding.
  const rows = [...floors.keys()].sort(codeOrder.compare).map(floor => {
    const saved = seatSync.records.get(floor);
    const record = saved ? { layout: saved.layout, revision: saved.revision, imports: [...(saved.imports ?? [])] } : null;
    return { floor, record };
  });
  seatSync.busy = true;
  renderSeatSync();
  try {
    const entries = await Promise.all(rows.map(async ({ floor, record }) => {
      if (!record) return { floor, seatCount: 0, sha256: null, record: null };
      const layout = JSON.parse(record.layout);
      const sha256 = await sha256Text(record.layout);
      return { floor, seatCount: layout.seats.length, sha256, record };
    }));
    const data = { format: "seat-finder-v2-backup", version: 1, exportedAt: exportedAt.toISOString(), floors: entries };
    const file = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `seat-finder-${exportedAt.toISOString().replace(/[:.]/g, "-")}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    const seats = entries.reduce((total, entry) => total + entry.seatCount, 0);
    showMessage(syncUI.message, `전체 도면과 등록 좌석 ${seats}석의 백업 파일을 내려받습니다.`, "success");
  } catch {
    showMessage(syncUI.message, "전체 층 백업을 만들 수 없습니다. 공유 도면을 다시 불러온 뒤 시도해 주세요.", "error");
  } finally {
    seatSync.busy = false;
    renderSeatSync();
  }
}

function openSeatSync() {
  if (!seatSync.canEdit || syncUI.dialog.open) return;
  showMessage(syncUI.message, "");
  syncUI.dialog.showModal();
  openFloorRecovery();
  void scanLegacySeatData();
}

function renderEditorAccess() {
  const { canEdit, status, unlocking } = seatSync;
  editorUI.open.hidden = state.mode !== "register" || canEdit !== false;
  editorUI.form.hidden = canEdit !== false && !unlocking;
  editorUI.submit.disabled = unlocking || status !== "ready" || !editorPassword();

  let message = "";
  if (status !== "ready") message = syncSearchMessage();
  else if (canEdit === null || unlocking) message = "편집 권한을 확인하는 중입니다.";
  showMessage(editorUI.connection, message);
}

function editorKey(link) {
  return new URLSearchParams(link.hash.slice(1)).get("edit");
}

function takeEditorKeyFromAddress() {
  const link = new URL(window.location.href);
  const key = editorKey(link);
  if (key === null) return null;
  link.hash = "";
  history.replaceState(history.state, "", link);
  changeMode("register");
  return key;
}

async function enableSeatEditor(secret) {
  await seatSync.store.enableEditor(secret);
  if (seatSync.editorMessage) showMessage(ui.storageMessage, "");
  seatSync.editorMessage = "";
  setSeatEditor(true);
  if (state.mode === "register") showMessage(ui.spotMessage, "편집 연결 완료", "success");
}

async function connectEditorAddress(key) {
  if (key === null) return;
  try {
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) throw new Error("Invalid editor link");
    await enableSeatEditor(key);
  } catch {
    seatSync.editorMessage = "상단의 편집 비밀번호를 입력해 주세요.";
    showMessage(ui.storageMessage, seatSync.editorMessage, "error");
  }
}

function editorPassword() {
  return editorUI.password.value.normalize("NFKC").toUpperCase().replace(/[\s-]/g, "");
}

function clearEditorFormError() {
  editorUI.password.removeAttribute("aria-invalid");
  showMessage(editorUI.message, "");
}

async function submitEditorPassword(event) {
  event.preventDefault();
  const password = editorPassword();
  if (seatSync.unlocking || seatSync.status !== "ready" || !password) return;
  clearEditorFormError();
  seatSync.unlocking = true;
  renderEditorAccess();
  try {
    await enableSeatEditor(`password:${password}`);
  } catch (error) {
    if (editorUI.dialog.open) {
      const denied = error.code === "permission-denied";
      if (denied) editorUI.password.setAttribute("aria-invalid", "true");
      showMessage(editorUI.message, denied ? "비밀번호가 맞지 않습니다." : "편집 권한을 연결할 수 없습니다. 다시 시도해 주세요.", "error");
      editorUI.password.focus();
    }
  } finally {
    seatSync.unlocking = false;
    renderEditorAccess();
  }
}

function receiveSeatSync({ status, records }) {
  for (const [floor, record] of records) {
    const current = seatSync.records.get(floor);
    if (current && current.revision > record.revision) records.set(floor, current);
  }
  Object.assign(seatSync, { status, records });
  renderUpdatedSeatData();
  renderSeatSync();
  if (seatSync.editorMessage) showMessage(ui.storageMessage, seatSync.editorMessage, "error");
}

function setSeatEditor(canEdit) {
  seatSync.canEdit = canEdit;
  if (canEdit && editorUI.dialog.open) editorUI.dialog.close();
  if (canEdit && !seatSync.stopUndo) {
    seatSync.stopUndo = seatSync.store.watchFloorUndo(revisions => {
      seatSync.undoRevisions = revisions;
      renderFloorUndo();
    });
  } else if (!canEdit && seatSync.stopUndo) {
    seatSync.stopUndo();
    seatSync.stopUndo = null;
    seatSync.undoRevisions.clear();
  }
  renderRegister();
  renderSeatSync();
}

function sameSavedPosition(a, b) {
  return a.x === b.x && a.y === b.y && a.zone === b.zone && a.areaId === b.areaId;
}

function sameGroupMembers(a, b) {
  return ["parts", "spots"].every(key => a[key].length === b[key].length && a[key].every(id => b[key].includes(id)));
}

function mergeLegacySeatData(floor, local, saved) {
  const rosterError = seatRosterError(local.seats);
  if (rosterError) return { error: `${floor}층: ${rosterError}` };
  if (!saved) {
    const spots = new Map(allSeatSpots(local, floor).map(spot => [spot.id, spot]));
    const seats = local.seats.map(seat => {
      const point = spots.get(seat.spotId);
      return point && !seat.areaId && !sameSeatCoordinates(point, seat) ? { ...seat, x: point.x, y: point.y } : seat;
    });
    const layout = { ...local, seats };
    const defaults = seatLinks(emptySeatData(), floor).issues;
    for (const [key, error] of seatLinks(layout, floor, new Set()).issues) {
      if (!defaults.has(key)) return { error: `${floor}층: ${error}` };
    }
    return { layout };
  }
  const remote = validateSeatData(saved, floor);
  const conflict = { error: `${floor}층에 겹치는 좌석 번호나 도면 편집이 있습니다.` };
  if (local.objects !== null && remote.objects !== null &&
      JSON.stringify(local.objects) !== JSON.stringify(remote.objects)) return conflict;

  const customSpots = new Map(remote.customSpots.map(spot => [spot.id, spot]));
  for (const spot of local.customSpots) {
    const existing = customSpots.get(spot.id);
    if (existing) {
      if (!sameSavedPosition(existing, spot)) return conflict;
    } else {
      if ([...customSpots.values()].some(point => point.x === spot.x && point.y === spot.y)) return conflict;
      customSpots.set(spot.id, spot);
    }
  }

  const layout = {
    seats: [...remote.seats],
    customSpots: [...customSpots.values()],
    removedSpotIds: [...new Set([...remote.removedSpotIds, ...local.removedSpotIds])],
    objects: remote.objects ?? local.objects,
    groups: [...remote.groups]
  };
  for (const group of local.groups ?? []) {
    const existing = layout.groups.find(other => other.id === group.id);
    if (existing && !sameGroupMembers(existing, group)) return { error: `${floor}층 책상 묶음의 구성이 서로 다릅니다.` };
    if (!existing) layout.groups.push(group);
  }
  const normalized = normalizeDeskGroups(layout.groups, layout, floor);
  if (normalized.length !== layout.groups.length || !normalized.every((group, i) => sameGroupMembers(group, layout.groups[i]))) {
    return { error: `${floor}층 책상 묶음의 구성원이 겹치거나 삭제되어 자료를 합칠 수 없습니다.` };
  }

  const points = allSeatSpots(layout, floor);
  const localPoints = allSeatSpots(local, floor);
  const mergedSpots = new Map(points.map(spot => [spot.id, spot]));

  const byCode = new Map(remote.seats.map(seat => [codeKey(seat.code), seat]));
  const byId = new Map(remote.seats.map(seat => [seat.id, seat]));
  for (const seat of local.seats) {
    const key = codeKey(seat.code);
    const spotId = claimedSpotId(seat, localPoints);
    const existing = byCode.get(key);
    if (byId.has(seat.id) && byId.get(seat.id) !== existing) return conflict;
    if (existing) {
      if (existing.areaId !== seat.areaId || existing.zone !== seat.zone ||
          claimedSpotId(existing, points) !== spotId || (!spotId && !sameSavedPosition(existing, seat))) return conflict;
      continue;
    }
    const point = mergedSpots.get(spotId);
    if (spotId && !point) return { error: `${floor}층 ${seat.code} 번호에 연결된 좌석 점이 삭제되었습니다.` };
    if (!spotId && claimedSpotId(seat, points)) return { error: `${floor}층 ${seat.code} 번호가 다른 좌석 점과 겹칩니다.` };
    const keepLegacyClick = !seat.spotId && claimedSpotId(seat, points) === spotId &&
      sameSeatCoordinates(localPoints.find(spot => spot.id === spotId), point);
    layout.seats.push(point && !keepLegacyClick ? { ...seat, spotId, x: point.x, y: point.y } : seat);
  }
  const linkError = retainedSeatError(remote, layout, floor, true);
  if (linkError) return { error: `${floor}층: ${linkError}` };
  layout.seats.sort((a, b) => codeOrder.compare(a.code, b.code));
  return { layout };
}

async function importLegacySeatData() {
  if (!seatSync.canEdit || seatSync.status !== "ready" || seatSync.busy || state.busy) return;
  const pending = seatDataToImport();
  if (!pending.length) return;
  const imported = [];
  const failed = [];
  seatSync.busy = true;
  showMessage(syncUI.message, "기존 데이터를 옮기는 중입니다.");
  renderSeatSync();
  try {
    for (const { floor, layout, importId, previousImports = [] } of pending) {
      if (!seatSync.canEdit) return;
      try {
        const result = await seatSync.store.updateCloudFloor(floor,
          saved => mergeLegacySeatData(floor, layout, saved), [importId, ...previousImports]);
        if (result.error) {
          failed.push(result.error);
        } else {
          acceptSharedFloor(floor, result.record);
          imported.push(`${floor}층`);
        }
      } catch {
        failed.push(`${floor}층 데이터를 옮길 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.`);
      }
    }
    const message = [imported.length ? `${[...new Set(imported)].join(", ")} 데이터를 공유 저장으로 옮겼습니다.` : "", ...failed]
      .filter(Boolean).join(" ");
    showMessage(syncUI.message, message, failed.length ? "error" : "success");
    renderUpdatedSeatData();
  } finally {
    seatSync.busy = false;
    renderSeatSync();
  }
}

async function startSeatSync() {
  bindFloorRecovery();
  syncUI.open.addEventListener("click", () => openSeatSync());
  syncUI.close.addEventListener("click", () => syncUI.dialog.close());
  syncUI.import.addEventListener("click", importLegacySeatData);
  syncUI.backup.addEventListener("click", downloadFloorBackup);
  syncUI.undo.addEventListener("click", () => void undoFloorChange());
  editorUI.open.addEventListener("click", () => editorUI.dialog.showModal());
  editorUI.close.addEventListener("click", () => editorUI.dialog.close());
  editorUI.dialog.addEventListener("close", () => {
    editorUI.form.reset();
    clearEditorFormError();
    renderEditorAccess();
  });
  editorUI.form.addEventListener("submit", submitEditorPassword);
  editorUI.password.addEventListener("input", () => {
    clearEditorFormError();
    renderEditorAccess();
  });

  const editKey = takeEditorKeyFromAddress();
  renderSeatSync();
  try {
    seatSync.store = await import("./cloud-store.js?v=floor-recovery-1");
    seatSync.store.watchLayouts(receiveSeatSync);
    seatSync.store.watchEditor(setSeatEditor);
  } catch {
    setSeatEditor(false);
    receiveSeatSync({ status: "unavailable", records: new Map() });
    return;
  }
  window.addEventListener("hashchange", () => void connectEditorAddress(takeEditorKeyFromAddress()));
  await connectEditorAddress(takeEditorKeyFromAddress() ?? editKey);
}
