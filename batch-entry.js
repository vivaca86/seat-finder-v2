const batchUI = Object.fromEntries([
  "open", "dialog", "close", "form", "list", "problem", "tools", "next", "progress", "zone", "skip", "stop", "message",
  "sequence-mode", "list-mode", "sequence-fields", "list-fields", "start-zone", "start-number", "number"
].map(name => [name, document.getElementById(`batch-${name}`)]));

const batchDraftKey = "seat-finder-v2:batch-draft:1";

function batchHasNext(batch) {
  return batch && (batch.mode === "sequence" || batch.index < batch.list.length);
}

function readBatchDraft() {
  try {
    const draft = JSON.parse(window.sessionStorage.getItem(batchDraftKey));
    const floor = floors.get(draft?.floor);
    if (!floor || !Number.isSafeInteger(draft.index) || draft.index < 0 ||
        !Number.isSafeInteger(draft.saved) || draft.saved < 0 || draft.saved > draft.index) return null;
    if (draft.mode === "sequence") {
      if (!floor.zones.includes(draft.zone) || typeof draft.nextCode !== "string" || draft.nextCode.length > 48 ||
          draft.last && (!floor.zones.includes(draft.last.zone) || typeof draft.last.nextCode !== "string" ||
            !/^\d{1,48}$/.test(draft.last.nextCode))) return null;
    } else if (draft.mode != null || !Array.isArray(draft.list) || draft.index >= draft.list.length ||
        !draft.list.every(value => typeof value === "string" && value.length > 0 && value.length <= 48) ||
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
  if (!batchHasNext(state.batch)) return;
  event.preventDefault();
  event.returnValue = true;
}

function clearBatchDraft() {
  window.removeEventListener("beforeunload", warnBatchExit);
  try { window.sessionStorage.removeItem(batchDraftKey); } catch { /* Storage may be disabled. */ }
}

function rememberBatchDraft(batch) {
  if (!batchHasNext(batch)) return clearBatchDraft();
  try {
    window.sessionStorage.setItem(batchDraftKey, JSON.stringify(batch));
    window.removeEventListener("beforeunload", warnBatchExit);
  } catch {
    window.addEventListener("beforeunload", warnBatchExit);
  }
}

function advanceBatch(batch, revision, registration) {
  if (registration) rememberRegisteredNumber(batch.floor, registration.code, registration.zone);
  batch.last = revision ? { index: batch.index, revision } : null;
  if (batch.mode === "sequence") {
    const { code, zone } = registration;
    const suffix = code.startsWith(zone) ? code.slice(zone.length) : "";
    batch.zone = zone;
    batch.nextCode = "";
    if (/^\d+$/.test(suffix)) {
      if (batch.last) Object.assign(batch.last, { nextCode: suffix, zone });
      const next = (BigInt(suffix) + 1n).toString().padStart(suffix.length, "0");
      if (zone.length + next.length <= 48) batch.nextCode = next;
    }
  }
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
  const committed = batch.pendingId && state.seats.find(seat => seat.id === batch.pendingId);
  if (committed) advanceBatch(batch, null, committed);
  openBatch(batch);
  if (batchHasNext(batch)) showMessage(batchUI.message, "남은 번호부터 연속 등록을 이어갑니다.");
}

function openBatch(batch) {
  state.batch = batch;
  const options = floors.get(state.floor).zones.map(zone => new Option(zone, zone));
  if (batch.mode !== "sequence") options.unshift(new Option("도면 구역 기준", ""));
  batchUI.zone.replaceChildren(...options);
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
  const sequence = batch.mode === "sequence";
  const active = batchHasNext(batch);
  batchUI.next.textContent = sequence ? "다음 번호" : active ? `다음 번호 ${batch.list[batch.index]}` : `${batch.saved}석 등록 완료`;
  batchUI.progress.textContent = sequence ? `${batch.saved}석 등록` : active ? `${batch.index + 1} / ${batch.list.length}` : "";
  batchUI.number.hidden = !sequence;
  batchUI.number.disabled = state.busy;
  if (sequence) {
    if (batchUI.number.value !== batch.nextCode) batchUI.number.value = batch.nextCode;
    batchUI.zone.value = batch.zone;
  }
  batchUI.zone.hidden = !active;
  batchUI.skip.hidden = sequence || !active;
  batchUI.zone.disabled = state.busy;
  batchUI.skip.disabled = state.busy;
  batchUI.stop.disabled = state.busy;
}

function startBatchEntry(event) {
  event.preventDefault();
  if (batchUI.open.disabled || hasActiveEditorTool()) return;
  const batch = { floor: state.floor, index: 0, saved: 0, last: null, pendingId: null, zone: "" };
  if (batchUI["sequence-mode"].checked) {
    const number = codeText(batchUI["start-number"].value);
    const zone = batchUI["start-zone"].value;
    const { error } = sequenceSeatCode(number, zone);
    if (error) return showMessage(batchUI.problem, error, "error");
    Object.assign(batch, { mode: "sequence", nextCode: number, zone });
  } else {
    const list = batchUI.list.value.split(/[\r\n,;\t]+/).map(codeText).filter(Boolean);
    const error = batchListError(list);
    if (error) return showMessage(batchUI.problem, error, "error");
    batch.list = list;
  }
  rememberBatchDraft(batch);
  batchUI.dialog.close();
  openBatch(batch);
}

function sequenceSeatCode(number, zone) {
  return /^\d+$/.test(number) ? checkedCode(number, zone) : { error: "좌석 번호의 숫자만 입력하세요." };
}

function batchListError(list) {
  const zones = floors.get(state.floor).zones;
  const codes = new Set(state.seats.map(seat => codeKey(seat.code)));
  if (!list.length) return "등록할 번호를 입력해 주세요.";
  for (const value of list) {
    const { code, error } = checkedCode(value, zones[0]);
    if (error) return `${value} · ${error}`;
    if (seatPrefix.test(value)) {
      const key = codeKey(code);
      if (codes.has(key)) {
        return `${code} 번호가 이미 등록됐거나 목록에 두 번 있습니다.`;
      }
      codes.add(key);
    }
  }
}

async function registerBatchSpot(spot) {
  const batch = state.batch;
  if (!batchHasNext(batch) || state.busy || !seatSync.canEdit) return;
  const sequence = batch.mode === "sequence";
  const value = sequence ? codeText(batch.nextCode) : batch.list[batch.index];
  const { code, zone, error } = sequence ? sequenceSeatCode(value, batch.zone) : checkedCode(value, batch.zone || spot.zone);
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
      const committed = layout.seats.find(seat => seat.id === id);
      if (committed) return { alreadyRegistered: true, registration: committed };
      return storeSeatNumber(layout, draft, code, zone, id);
    });
    if (result.error) {
      showMessage(batchUI.message, result.error, "error");
      return;
    }
    const registration = result.registration ?? { code, zone };
    advanceBatch(batch, result.alreadyRegistered ? null : result.record.revision, registration);
    showMessage(batchUI.message, result.alreadyRegistered ? `이전에 저장한 ${registration.code} 확인 · 다음 의자를 선택하세요.` : `${code} 등록`, "success");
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
  if (batch.mode === "sequence") {
    batch.nextCode = batch.last.nextCode;
    batch.zone = batch.last.zone;
  }
  batch.saved--;
  batch.last = null;
  batch.pendingId = null;
  rememberBatchDraft(batch);
  showMessage(batchUI.message, "");
}

function bindBatchEntry() {
  const selectMode = () => {
    const sequence = batchUI["sequence-mode"].checked;
    batchUI["sequence-fields"].hidden = !sequence;
    batchUI["start-number"].disabled = !sequence;
    batchUI["list-fields"].hidden = sequence;
    batchUI.list.disabled = sequence;
    showMessage(batchUI.problem, "");
  };
  batchUI.open.addEventListener("click", () => {
    batchUI.form.reset();
    batchUI["start-zone"].replaceChildren(...floors.get(state.floor).zones.map(zone => new Option(zone, zone)));
    selectMode();
    batchUI.dialog.showModal();
  });
  for (const mode of ["sequence-mode", "list-mode"]) batchUI[mode].addEventListener("change", selectMode);
  batchUI["start-number"].addEventListener("input", () => showMessage(batchUI.problem, ""));
  batchUI.close.addEventListener("click", () => batchUI.dialog.close());
  batchUI.form.addEventListener("submit", startBatchEntry);
  batchUI.list.addEventListener("input", () => showMessage(batchUI.problem, ""));
  batchUI.number.addEventListener("focus", event => event.target.select());
  batchUI.number.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    ui.canvas.focus({ preventScroll: true });
  });
  batchUI.number.addEventListener("input", () => {
    if (state.batch?.mode !== "sequence" || state.busy) return;
    state.batch.nextCode = batchUI.number.value;
    rememberBatchDraft(state.batch);
    showMessage(batchUI.message, "");
  });
  batchUI.zone.addEventListener("change", () => {
    if (!state.batch || state.busy) return;
    state.batch.zone = batchUI.zone.value;
    rememberBatchDraft(state.batch);
  });
  batchUI.skip.addEventListener("click", () => {
    const batch = state.batch;
    if (state.busy || batch?.mode === "sequence" || !batchHasNext(batch)) return;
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
