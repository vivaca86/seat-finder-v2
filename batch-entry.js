const batchUI = Object.fromEntries([
  "open", "dialog", "close", "form", "list", "problem", "tools", "next", "progress", "zone", "skip", "stop", "message"
].map(name => [name, document.getElementById(`batch-${name}`)]));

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
  state.batch = { list, index: 0, saved: 0, last: null };
  batchUI.zone.replaceChildren(new Option("도면 구역 기준", ""), ...zones.map(zone => new Option(zone, zone)));
  batchUI.dialog.close();
  showMessage(ui.registerMessage, "");
  showMessage(ui.spotMessage, "");
  showMessage(batchUI.message, "");
  renderRegister();
  renderPins();
  ui.canvas.focus({ preventScroll: true });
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
  const id = crypto.randomUUID();
  const draft = { id: null, spotId: spot.id, x: spot.x, y: spot.y };
  setBusy(true);
  try {
    const result = await updateSeatData(layout => storeSeatNumber(layout, draft, code, zone, id));
    if (result.error) {
      showMessage(batchUI.message, result.error, "error");
      return;
    }
    batch.last = { index: batch.index, revision: result.record.revision };
    batch.index++;
    batch.saved++;
    showMessage(batchUI.message, `${code} 등록`, "success");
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
  batchUI.skip.addEventListener("click", () => {
    const batch = state.batch;
    if (state.busy || !batch?.list[batch.index]) return;
    batch.index++;
    showMessage(batchUI.message, "");
    renderBatchEntry();
  });
  batchUI.stop.addEventListener("click", () => {
    if (state.busy) return;
    state.batch = null;
    renderRegister();
    renderPins();
    ui.canvas.focus({ preventScroll: true });
  });
}
