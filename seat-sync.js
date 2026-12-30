const syncUI = Object.fromEntries([
  "open", "dialog", "close", "backup", "import-panel", "import-summary", "import", "connection", "message", "undo"
].map(name => [name, document.getElementById(`sync-${name}`)]));
const editorUI = Object.fromEntries([
  "dialog", "close", "connection", "form", "password", "submit", "message", "refresh", "draft-option", "draft-resume", "draft-label"
].map(name => [name, document.getElementById(`editor-${name}`)]));

const seatSync = {
  store: null, canEdit: false, epoch: 0, editorEntry: null, pendingPrivate: null,
  status: "starting", records: new Map(),
  undoRevisions: new Map(), stopUndo: null,
  legacy: null, unavailableSources: [], busy: false, unlocking: false
};

function syncSearchMessage() {
  return seatSync.status === "starting" ? "공유 좌석 정보를 불러오는 중입니다." : "공유 저장에 연결할 수 없습니다.";
}

function acceptSharedFloor(floor, record, epoch) {
  if (!record || !seatSync.canEdit || epoch !== seatSync.epoch || record.public) return;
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
  const pendingEdit = state.draft || state.spotEdit || state.photoEdit || state.layoutEdit?.action || state.layoutEdit?.properties;
  syncUI.undo.hidden = state.mode !== "register" || !seatSync.canEdit || Boolean(pendingEdit);
  syncUI.undo.disabled = syncUI.undo.hidden || seatSync.status !== "ready" || seatSync.busy || state.busy ||
    currentUndoRevision() === null;
}

async function undoFloorChange(confirmation) {
  const floor = state.floor, revision = currentUndoRevision();
  const epoch = seatSync.epoch;
  if (!seatSync.canEdit || (confirmation && confirmation.epoch !== epoch)) return;
  if (confirmation && (confirmation.floor !== floor || confirmation.revision !== revision)) {
    showMessage(ui.spotMessage, "확인하는 동안 도면이 바뀌었습니다. 최신 변경을 다시 확인해 주세요.", "error");
    return;
  }
  if (syncUI.undo.disabled || revision === null) return;
  setBusy(true);
  try {
    const result = await seatSync.store.undoCloudFloor(floor, revision, emptySeatData(), Boolean(confirmation));
    if (!seatSync.canEdit || epoch !== seatSync.epoch) return;
    if (result.error) {
      showMessage(ui.spotMessage, result.error, "error");
      return;
    }
    if (result.affected) {
      const dialog = document.getElementById("undo-dialog");
      let summary, details;
      if (result.sharedReview) {
        const before = validateSeatData(JSON.parse(result.sharedReview.before), floor);
        const after = validateSeatData(JSON.parse(result.sharedReview.after), floor);
        const nextSeats = new Map(after.seats.map(seat => [seat.id, seat]));
        const moved = before.seats.filter(seat => {
          const next = nextSeats.get(seat.id);
          return next && !seat.areaId && !next.areaId && !sameSeatCoordinates(seat, next);
        });
        summary = `${floor}층 v${revision}은 이번 편집에서 직접 저장한 버전이 아닙니다. 아래 변경을 되돌릴까요?`;
        details = recoveryImpact(before, after, floor);
        if (moved.length) details.push(`좌석 위치 복원 ${moved.length}개 · ${moved.map(seat => seat.code).join(", ")}`);
        if (!details.length) details.push("도면 요소와 등록 좌석은 같으며 이전 저장 기록을 복원합니다.");
      } else {
        summary = `${floor}층에서 되돌리면 등록 번호 ${result.affected.length}개가 바뀝니다.`;
        details = result.affected;
      }
      document.getElementById("undo-impact").textContent = summary;
      document.getElementById("undo-codes").replaceChildren(...details.map(line => element("li", "", line)));
      dialog.returnValue = "";
      dialog.addEventListener("close", () => {
        if (dialog.returnValue === "undo") void undoFloorChange({ floor, revision, epoch });
      }, { once: true });
      dialog.showModal();
      return;
    }
    acceptSharedFloor(floor, result.record, epoch);
    if (seatSync.undoRevisions.get(floor) === revision) seatSync.undoRevisions.delete(floor);
    rewindBatchRegistration(revision);
    renderUpdatedSeatData();
    showMessage(ui.spotMessage, `${floor}층 마지막 변경을 되돌렸습니다.`, "success");
  } catch (error) {
    if (!seatSync.canEdit || epoch !== seatSync.epoch) return;
    if (error.code === "permission-denied") setSeatEditor(false);
    showMessage(ui.spotMessage, "변경을 되돌릴 수 없습니다. 공유 저장 연결을 확인해 주세요.", "error");
  } finally {
    setBusy(false);
  }
}

async function downloadFloorBackup() {
  if (syncUI.backup.disabled || !seatSync.canEdit) return;
  const epoch = seatSync.epoch;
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
    if (!seatSync.canEdit || epoch !== seatSync.epoch) return;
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
  const { status, unlocking } = seatSync;
  const stale = Boolean(pendingSeatEdit?.outdated);
  editorUI.form.hidden = false;
  editorUI.password.disabled = stale;
  editorUI.submit.hidden = stale;
  editorUI.submit.disabled = stale || unlocking || status !== "ready" || !editorPassword();
  if (editorUI.refresh) editorUI.refresh.hidden = !stale && !pendingSeatEdit?.denied;

  let message = "";
  if (stale) message = "편집 화면이 업데이트되었습니다. 최신 화면에서 비밀번호를 입력해 주세요.";
  else if (status !== "ready") message = syncSearchMessage();
  else if (unlocking) message = "편집 비밀번호를 확인하는 중입니다.";
  showMessage(editorUI.connection, message);
}

function editorBundleVersion(doc, base) {
  const expected = new URL("seat-sync.js", base);
  for (const script of doc.scripts ?? []) {
    const src = script.getAttribute("src");
    if (!src) continue;
    const bundle = new URL(src, base);
    if (bundle.origin === expected.origin && bundle.pathname === expected.pathname) return bundle.href;
  }
  return null;
}

function checkEditorScreen(entry) {
  const base = new URL(window.location.href);
  const current = editorBundleVersion(document, base);
  if (!current || !/^https?:$/.test(base.protocol) || !navigator.onLine || entry.screenCheck || entry.outdated) return;
  const page = new URL("./", base);
  page.searchParams.set("_editor-version", crypto.randomUUID());
  const controller = new AbortController();
  entry.screenController = controller;
  const timer = setTimeout(() => controller.abort(), 1300);
  entry.screenCheck = (async () => {
    try {
      const response = await fetch(page, { cache: "no-store", mode: "same-origin", redirect: "error",
        credentials: "omit", signal: controller.signal });
      if (!response.ok) return;
      const html = new DOMParser().parseFromString(await response.text(), "text/html");
      const latest = editorBundleVersion(html, page);
      if (!latest || pendingSeatEdit !== entry || !editorUI.dialog.open) return;
      if (latest !== current) {
        entry.outdated = true;
        clearEditorFormError();
        renderEditorAccess();
        editorUI.refresh?.focus({ preventScroll: true });
      }
    } catch {
      // Version information is optional. The editor service still verifies the password.
    } finally {
      clearTimeout(timer);
      entry.screenCheck = null;
    }
  })();
}

function openFreshEditorScreen() {
  if (state.mode !== "find" || !editorUI.dialog.open || !pendingSeatEdit || state.busy) return;
  const url = new URL("./", window.location.href);
  url.searchParams.set("editor-upgrade", "2");
  url.searchParams.set("fresh", crypto.randomUUID());
  const selection = new URLSearchParams({ floor: pendingSeatEdit.floor });
  if (pendingSeatEdit.id) selection.set("seat", pendingSeatEdit.id);
  url.hash = selection.toString();
  window.location.assign(url);
}

function resumeFreshEditorScreen() {
  const url = new URL(window.location.href);
  if (url.searchParams.get("editor-upgrade") !== "2" || state.mode !== "find") return;
  const selection = new URLSearchParams(url.hash.slice(1));
  url.searchParams.delete("editor-upgrade");
  url.searchParams.delete("fresh");
  url.hash = "";
  history.replaceState(history.state, "", url);
  const floor = selection.get("floor");
  if (floors.has(floor)) setActiveFloor(floor);
  requestEditorEntry();
  if (pendingSeatEdit && floor === state.floor) pendingSeatEdit.id = selection.get("seat");
}

function clearLegacyEditorAddress() {
  const link = new URL(window.location.href);
  const fragment = new URLSearchParams(link.hash.slice(1));
  if (!fragment.has("edit")) return;
  fragment.delete("edit");
  link.hash = fragment.toString();
  history.replaceState(history.state, "", link);
}

function editorPassword() {
  return editorUI.password.value.normalize("NFKC").trim();
}

function clearEditorFormError() {
  editorUI.password.removeAttribute("aria-invalid");
  showMessage(editorUI.message, "");
}

async function submitEditorPassword(event) {
  event.preventDefault();
  const entry = pendingSeatEdit;
  const password = editorPassword();
  if (!entry || entry.outdated || !editorUI.dialog.open || state.mode !== "find" || seatSync.unlocking || seatSync.status !== "ready" || !password) return;
  clearEditorFormError();
  seatSync.unlocking = true;
  renderEditorAccess();
  try {
    if (entry.screenCheck) await entry.screenCheck;
    if (entry.outdated || pendingSeatEdit !== entry || !editorUI.dialog.open || state.mode !== "find") return;
    const store = seatSync.store;
    const active = () => store === seatSync.store && (pendingSeatEdit === entry || seatSync.editorEntry === entry);
    const verified = await store.enableEditor(`password:${password}`, "fresh-entry", {
      onReview(data) { if (active()) globalThis.loadPrivateReview?.(data); },
      onExpire() {
        if (!active()) return;
        if (seatSync.canEdit) window.dispatchEvent(new Event("seat-session-expired"));
        else cancelPendingEditorEntry();
      },
      confirm(message) { return active() && seatSync.canEdit && window.confirm(message); }
    });
    if (verified && pendingSeatEdit === entry) completeEditorEntry(entry);
  } catch (error) {
    if (error.grantDenied === true) globalThis.seatActivity?.record("auth_failure");
    if (pendingSeatEdit === entry && editorUI.dialog.open) {
      const denied = error.code === "permission-denied";
      if (denied) {
        entry.denied = !error.attemptInfo;
        editorUI.password.setAttribute("aria-invalid", "true");
        if (entry.denied) checkEditorScreen(entry);
      }
      const info = error.attemptInfo;
      let message;
      if (info?.count === 5) {
        const date = new Date(info.until).toLocaleString("ko-KR", {
          month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
        });
        message = "비밀번호를 5회 틀려 이 브라우저의 편집만 잠겼습니다. " + date +
          " 이후 다시 시도하거나 관리자에게 해제 번호 " + info.label + "를 알려 주세요.";
      } else if (info) {
        message = "비밀번호가 맞지 않습니다." + (info.count >= 3
          ? " " + (5 - info.count) + "회 더 틀리면 " + ["15분", "1시간", "24시간"][info.tier] + " 동안 편집이 잠깁니다." : "");
      }
      showMessage(editorUI.message, message ?? (denied ? "편집 권한을 확인하지 못했습니다. 비밀번호를 다시 입력하거나 최신 화면을 열어 주세요." :
        "편집 권한을 연결할 수 없습니다. 다시 시도해 주세요."), "error");
      editorUI.password.focus();
      editorUI.password.select?.();
    }
  } finally {
    if (pendingSeatEdit === entry) {
      seatSync.unlocking = false;
      renderEditorAccess();
    }
  }
}

function receiveSeatSync({ status, records, replace = false, receivedAt, privateView = false }) {
  if (privateView && !seatSync.canEdit) {
    // The first private snapshot arrives while the password dialog is still open.
    if (seatSync.unlocking) seatSync.pendingPrivate = { status, records, replace: true, privateView };
    return;
  }
  if (!privateView && receivedAt) seatSync.lastReceivedAt = receivedAt;
  if (!privateView && status === "ready") {
    if (!receivedAt && !replace) seatSync.lastReceivedAt = new Date();
    seatSync.waitingForServer = false;
  }
  const previous = seatSync.records;
  const next = new Map(records);
  if (!replace) for (const [floor, record] of previous) {
    const current = next.get(floor);
    if (current ? current.revision < record.revision : status !== "ready") next.set(floor, record);
  }
  Object.assign(seatSync, { status, records: next });
  renderUpdatedSeatData();
  renderSeatSync();
}

function setSeatEditor(canEdit) {
  if (seatSync.canEdit !== canEdit) seatSync.epoch++;
  seatSync.canEdit = canEdit;
  const epoch = seatSync.epoch;
  if (canEdit && seatSync.pendingPrivate) {
    const snapshot = seatSync.pendingPrivate;
    seatSync.pendingPrivate = null;
    receiveSeatSync(snapshot);
  }
  if (!canEdit) {
    seatSync.editorEntry = null;
    seatSync.pendingPrivate = null;
    seatSync.legacy = null;
    seatSync.scan = null;
    seatSync.unavailableSources = [];
    globalThis.loadPrivateReview?.(null);
    globalThis.seatActivity?.close();
    globalThis.seatReview?.close();
    document.getElementById("block-dialog")?.close?.();
    document.getElementById("block-list")?.replaceChildren?.();
    for (const id of ["undo-dialog", "group-dialog", "batch-dialog"]) {
      const dialog = document.getElementById(id);
      if (dialog?.open) dialog.close("cancel");
    }
    for (const id of ["undo-impact", "undo-codes", "group-impact", "recovery-impact", "recovery-summary",
      "recovery-history-items", "recovery-message", "registered-list", "batch-problem", "batch-next",
      "batch-message", "sync-message", "spot-review", "delete-question"]) {
      document.getElementById(id)?.replaceChildren?.();
    }
    for (const id of ["batch-list", "batch-number", "register-code"]) {
      const field = document.getElementById(id);
      if (field) field.value = "";
    }
    // Drop private data even if a subsequently disconnected store cannot publish.
    for (const [floor, data] of seatSync.records) if (!data.public) seatSync.records.delete(floor);
    seatSync.store?.disableEditor();
    if (typeof refreshSeatData === "function") refreshSeatData();
    if (syncUI.dialog.open) syncUI.dialog.close();
    if (state.mode === "register") changeMode("find");
  }
  if (canEdit && !seatSync.stopUndo) {
    seatSync.stopUndo = seatSync.store.watchFloorUndo(revisions => {
      if (epoch !== seatSync.epoch || !seatSync.canEdit) return;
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
  const rosterError = seatRosterError(local.seats, floor);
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
  const epoch = seatSync.epoch;
  const pending = seatDataToImport();
  if (!pending.length) return;
  const imported = [];
  const failed = [];
  seatSync.busy = true;
  showMessage(syncUI.message, "기존 데이터를 옮기는 중입니다.");
  renderSeatSync();
  try {
    for (const { floor, layout, importId, previousImports = [] } of pending) {
      if (!seatSync.canEdit || epoch !== seatSync.epoch) return;
      try {
        const result = await seatSync.store.updateCloudFloor(floor,
          saved => mergeLegacySeatData(floor, layout, saved), [importId, ...previousImports]);
        if (!seatSync.canEdit || epoch !== seatSync.epoch) return;
        if (result.error) {
          failed.push(result.error);
        } else {
          acceptSharedFloor(floor, result.record, epoch);
          imported.push(`${floor}층`);
        }
      } catch {
        if (!seatSync.canEdit || epoch !== seatSync.epoch) return;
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

function bindEditorAccess() {
  // Cached HTML can still load the current scripts.
  if (!editorUI.refresh) {
    const button = document.createElement("button");
    button.id = "editor-refresh";
    button.type = "button";
    button.className = "button button-outline";
    button.textContent = "최신 화면 열기";
    button.hidden = true;
    editorUI.submit.after(button);
    editorUI.refresh = button;
  }
  editorUI.refresh.addEventListener("click", openFreshEditorScreen);
  editorUI.close.addEventListener("click", () => {
    cancelPendingEditorEntry();
    editorUI.dialog.close();
  });
  editorUI.dialog.addEventListener("cancel", cancelPendingEditorEntry);
  editorUI.dialog.addEventListener("close", () => {
    if (editorUI.dialog.open) return;
    cancelPendingEditorEntry();
    editorUI.form.reset();
    clearEditorFormError();
    renderEditorAccess();
  });
  editorUI.form.addEventListener("submit", submitEditorPassword);
  editorUI.password.addEventListener("input", () => {
    clearEditorFormError();
    renderEditorAccess();
  });

  clearLegacyEditorAddress();
  resumeFreshEditorScreen();
  window.addEventListener("hashchange", clearLegacyEditorAddress);
  window.addEventListener("pagehide", event => {
    cancelPendingEditorEntry();
    if (editorUI.dialog.open) editorUI.dialog.close();
    if (seatSync.canEdit) setSeatEditor(false);
    if (event.persisted === false) {
      const subscription = floorSubscription;
      floorSubscription = null;
      subscription?.stop?.();
      clearTimeout(seatRetryTimer);
      recoveryFrame?.remove();
      recoveryFrame = null;
    }
  });
}

const seatStoreUrl = "./cloud-store.js?v=20261230";
let recoveryFrame = null;
let seatStoreLoadFailed = false, seatStoreConnecting = false;
let floorSubscription = null, seatRetryTimer = null, seatRetryDelay = 1000;

async function loadSeatStore() {
  if (!seatStoreLoadFailed) return import(seatStoreUrl);
  // An ESM document remembers a failed import, including failures in the SDK's static imports.
  // A same-origin frame gives the complete dependency graph a new module map without resetting the page.
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = "좌석 데이터 연결";
  const loaded = new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = reject; });
  frame.srcdoc = '<!doctype html><script>window.loadSeatModule = url => import(url);</script>';
  document.body.append(frame);
  try {
    await loaded;
    const store = await frame.contentWindow.loadSeatModule(new URL(seatStoreUrl, document.baseURI).href);
    recoveryFrame?.remove();
    recoveryFrame = frame;
    return store;
  } catch (error) {
    frame.remove();
    throw error;
  }
}

function scheduleSeatRetry() {
  if (seatRetryTimer !== null || !navigator.onLine) return;
  seatRetryTimer = setTimeout(connectSeatStore, seatRetryDelay);
  seatRetryDelay = Math.min(seatRetryDelay * 2, 30000);
}

async function connectSeatStore() {
  clearTimeout(seatRetryTimer);
  seatRetryTimer = null;
  if (floorSubscription || seatStoreConnecting) return;
  if (!navigator.onLine) {
    receiveSeatSync({ status: "offline", records: seatSync.records });
    return;
  }
  seatStoreConnecting = true;
  const subscription = {};
  try {
    seatSync.store ??= await loadSeatStore();
    floorSubscription = subscription;
    subscription.stop = seatSync.store.watchLayouts(snapshot => {
      if (floorSubscription !== subscription) return;
      if (snapshot.status === "unavailable") {
        floorSubscription = null;
        subscription.stop?.();
        scheduleSeatRetry();
      } else if (snapshot.status === "ready") seatRetryDelay = 1000;
      receiveSeatSync(snapshot);
    });
    // A test adapter or cached source can notify synchronously while subscribing.
    if (floorSubscription !== subscription) subscription.stop?.();
  } catch {
    floorSubscription = null;
    if (!seatSync.store) seatStoreLoadFailed = true;
    receiveSeatSync({ status: "unavailable", records: seatSync.records });
    scheduleSeatRetry();
  } finally {
    seatStoreConnecting = false;
  }
}

function startSeatSync() {
  document.getElementById("search-code")?.addEventListener("focus", () => seatSync.store?.prepareSearch?.(), { passive: true });
  bindFloorRecovery();
  bindEditorAccess();
  syncUI.open.addEventListener("click", () => openSeatSync());
  syncUI.close.addEventListener("click", () => syncUI.dialog.close());
  syncUI.import.addEventListener("click", importLegacySeatData);
  syncUI.backup.addEventListener("click", downloadFloorBackup);
  syncUI.undo.addEventListener("click", () => void undoFloorChange());
  renderSeatSync();
  void connectSeatStore();
}
