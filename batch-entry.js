const batchUI = Object.fromEntries([
  "open", "dialog", "close", "form", "list", "problem", "tools", "next", "progress", "zone", "skip", "stop", "message"
].map(name => [name, document.getElementById(`batch-${name}`)]));

const batchDraftKey = "seat-finder-v2:batch-draft:1";

function readBatchDraft() {
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(batchDraftKey));
    const floor = floors.get(draft?.floor);
    if (!floor || !Array.isArray(draft.list) || !draft.list.every(value =>
        typeof value === "string" && value.length > 0 && value.length <= 48)) return null;
    if (!Number.isSafeInteger(draft.index) || draft.index < 0 || draft.index >= draft.list.length ||
        !Number.isSafeInteger(draft.saved) || draft.saved < 0 || draft.saved > draft.index ||
        (draft.zone !== "" && !floor.zones.includes(draft.zone))) return null;
    if (draft.pendingId !== null && (typeof draft.pendingId !== "string" ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(draft.pendingId))) return null;
    if (draft.last !== null && (!Number.isSafeInteger(draft.last?.revision) || draft.last.revision < 1 ||
        !Number.isSafeInteger(draft.last.index) || draft.last.index < 0 || draft.last.index >= draft.index)) return null;
    return draft;
  } catch {
    return null;
  }
}

function warnBatchExit(event) {
  if (!state.batch?.list[state.batch.index]) return;
  event.preventDefault();
  event.returnValue = true;
}

function clearBatchDraft() {
  window.removeEventListener("beforeunload", warnBatchExit);
  try { window.sessionStorage.removeItem(batchDraftKey); } catch { /* Storage may be disabled. */ }
}

function rememberBatchDraft(batch) {
  if (batch.index >= batch.list.length) return clearBatchDraft();
  try {
    window.sessionStorage.setItem(batchDraftKey, JSON.stringify(batch));
    window.removeEventListener("beforeunload", warnBatchExit);
  } catch {
    window.addEventListener("beforeunload", warnBatchExit);
  }
}

function advanceBatch(batch, revision) {
  batch.last = revision ? { index: batch.index, revision } : null;
  batch.pendingId = null;
  batch.index++;
  batch.saved++;
  rememberBatchDraft(batch);
}

function resumeBatchDraft(batch) {
  if (!seatSync.canEdit || state.mode !== "find") return;
  setActiveFloor(batch.floor);
  changeMode("register");
  // The transaction may have committed just before the tab reloaded.
  if (batch.pendingId && state.seats.some(seat => seat.id === batch.pendingId)) advanceBatch(batch);
  openBatch(batch);
  if (batch.index < batch.list.length) showMessage(batchUI.message, "남은 번호부터 연속 등록을 이어갑니다.");
}

function openBatch(batch) {
  state.batch = batch;
  batchUI.zone.replaceChildren(new Option("도면 구역 기준", ""), ...floors.get(state.floor).zones.map(zone => new Option(zone, zone)));
  batchUI.zone.value = batch.zone;
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  showMessage(batchUI.message, "");
  renderRegister();
  renderPins();
  ui.canvas.focus({ preventScroll: true });
}

function renderBatchEntry() {
  const batch = state.batch;
  batchUI.open.hidden = state.mode !== "register" || !seatSync.canEdit || hasActiveEditorTool();
  batchUI.open.disabled = state.busy || seatSync.status !== "ready";
  batchUI.tools.hidden = !batch;
  if (!batch) return;
  const next = batch.list[batch.index];
  batchUI.next.textContent = next ? `다음 번호 ${next}` : `${batch.saved}석 등록 완료`;
  batchUI.progress.textContent = next ? `${batch.index + 1} / ${batch.list.length}` : "";
  batchUI.zone.hidden = !next;
  batchUI.skip.hidden = !next;
  batchUI.zone.disabled = state.busy;
  batchUI.skip.disabled = state.busy;
  batchUI.stop.disabled = state.busy;
}

function startBatchEntry(event) {
  event.preventDefault();
  if (batchUI.open.disabled || hasActiveEditorTool()) return;
  const list = batchUI.list.value.split(/[\r\n,;\t]+/).map(codeText).filter(Boolean);
  const zones = floors.get(state.floor).zones;
  const codes = new Set(state.seats.map(seat => codeKey(seat.code)));
  if (!list.length) {
    showMessage(batchUI.problem, "등록할 번호를 입력해 주세요.", "error");
    return;
  }
  for (const value of list) {
    const { code, error } = checkedCode(value, zones[0]);
    if (error) {
      showMessage(batchUI.problem, `${value} · ${error}`, "error");
      return;
    }
    if (seatPrefix.test(value)) {
      const key = codeKey(code);
      if (codes.has(key)) {
        showMessage(batchUI.problem, `${code} 번호가 이미 등록됐거나 목록에 두 번 있습니다.`, "error");
        return;
      }
      codes.add(key);
    }
  }
  const batch = { floor: state.floor, list, index: 0, saved: 0, last: null, pendingId: null, zone: "" };
  rememberBatchDraft(batch);
  batchUI.dialog.close();
  openBatch(batch);
}

async function registerBatchSpot(spot) {
  const batch = state.batch;
  const value = batch?.list[batch.index];
  if (!value || state.busy || !seatSync.canEdit) return;
  const { code, zone, error } = checkedCode(value, batchUI.zone.value || spot.zone);
  if (error) {
    showMessage(batchUI.message, error, "error");
    return;
  }
  const id = batch.pendingId ?? crypto.randomUUID();
  batch.pendingId = id;
  rememberBatchDraft(batch);
  const draft = { id: null, spotId: spot.id, x: spot.x, y: spot.y };
  setBusy(true);
  try {
    const result = await updateSeatData(layout => {
      if (layout.seats.some(seat => seat.id === id)) return { alreadyRegistered: true };
      return storeSeatNumber(layout, draft, code, zone, id);
    });
    if (result.error) {
      showMessage(batchUI.message, result.error, "error");
      return;
    }
    advanceBatch(batch, result.alreadyRegistered ? null : result.record.revision);
    showMessage(batchUI.message, result.alreadyRegistered ? "이미 저장된 번호를 확인했습니다." : `${code} 등록`, "success");
    renderRegistered();
    renderPins();
  } catch {
    showMessage(batchUI.message, "저장에 연결할 수 없습니다. 같은 좌석을 다시 선택해 주세요.", "error");
  } finally {
    setBusy(false);
  }
}

function rewindBatchRegistration(revision) {
  const batch = state.batch;
  if (batch?.last?.revision !== revision) return;
  batch.index = batch.last.index;
  batch.saved--;
  batch.last = null;
  batch.pendingId = null;
  rememberBatchDraft(batch);
  showMessage(batchUI.message, "");
}

function bindBatchEntry() {
  batchUI.open.addEventListener("click", () => {
    batchUI.form.reset();
    showMessage(batchUI.problem, "");
    batchUI.dialog.showModal();
  });
  batchUI.close.addEventListener("click", () => batchUI.dialog.close());
  batchUI.form.addEventListener("submit", startBatchEntry);
  batchUI.list.addEventListener("input", () => showMessage(batchUI.problem, ""));
  batchUI.zone.addEventListener("change", () => {
    if (!state.batch || state.busy) return;
    state.batch.zone = batchUI.zone.value;
    rememberBatchDraft(state.batch);
  });
  batchUI.skip.addEventListener("click", () => {
    const batch = state.batch;
    if (state.busy || !batch?.list[batch.index]) return;
    batch.index++;
    batch.pendingId = null;
    rememberBatchDraft(batch);
    showMessage(batchUI.message, "");
    renderBatchEntry();
  });
  batchUI.stop.addEventListener("click", () => {
    if (state.busy) return;
    clearBatchDraft();
    state.batch = null;
    renderRegister();
    renderPins();
    ui.canvas.focus({ preventScroll: true });
  });
}
