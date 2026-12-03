const syncUI = Object.fromEntries([
  "open", "dialog", "close", "import-panel", "import-summary", "import", "connection", "message", "undo"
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
  return Boolean(layout.seats.length || layout.customSpots.length || layout.removedSpotIds.length || layout.objects !== null);
}

async function layoutReceipt(layout) {
  const { seats, customSpots, removedSpotIds, objects } = layout;
  const bytes = new TextEncoder().encode(JSON.stringify({ seats, customSpots, removedSpotIds, objects }));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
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

  let connection = "";
  if (!legacy) connection = "이전할 자료를 확인하는 중입니다.";
  else if (unavailableSources.length) connection = `${unavailableSources.join(", ")}를 읽을 수 없습니다.`;
  else if (!pending.length && syncUI.message.hidden) connection = "이전할 좌석 또는 도면 자료가 없습니다.";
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

async function undoFloorChange() {
  if (syncUI.undo.disabled) return;
  const floor = state.floor;
  const revision = currentUndoRevision();
  if (revision === null) return;
  setBusy(true);
  try {
    const result = await seatSync.store.undoCloudFloor(floor, revision, emptySeatData());
    if (result.error) {
      showMessage(ui.spotMessage, result.error, "error");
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

function openSeatSync() {
  if (!seatSync.canEdit || syncUI.dialog.open) return;
  showMessage(syncUI.message, "");
  syncUI.dialog.showModal();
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

function mergeLegacySeatData(floor, local, saved) {
  if (!saved) return { layout: local };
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
    groups: remote.groups
  };
  const points = allSeatSpots(layout, floor);
  const ids = new Set(points.map(spot => spot.id));
  const originalIds = new Set([...allSeatSpots(local, floor), ...allSeatSpots(remote, floor)].map(spot => spot.id));
  if ([...remote.seats, ...local.seats].some(seat => originalIds.has(seat.spotId) && !ids.has(seat.spotId))) return conflict;

  const byCode = new Map(remote.seats.map(seat => [codeKey(seat.code), seat]));
  const byId = new Set(remote.seats.map(seat => seat.id));
  const occupied = new Set(remote.seats.map(seat => claimedSpotId(seat, points)).filter(Boolean));
  for (const seat of local.seats) {
    const key = codeKey(seat.code);
    const existing = byCode.get(key);
    if (existing) {
      if (!sameSavedPosition(existing, seat)) return conflict;
      continue;
    }
    const spotId = claimedSpotId(seat, points);
    if (byId.has(seat.id) || occupied.has(spotId)) return conflict;
    byId.add(seat.id);
    byCode.set(key, seat);
    if (spotId) occupied.add(spotId);
    layout.seats.push(seat);
  }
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
  syncUI.open.addEventListener("click", () => openSeatSync());
  syncUI.close.addEventListener("click", () => syncUI.dialog.close());
  syncUI.import.addEventListener("click", importLegacySeatData);
  syncUI.undo.addEventListener("click", undoFloorChange);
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
    seatSync.store = await import("./cloud-store.js?v=2");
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
