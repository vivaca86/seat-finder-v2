// A review session reads acknowledgements only while an editor has the panel open.
globalThis.seatReview = (() => {
  const view = Object.fromEntries(["open", "panel", "close", "count", "target", "detail", "reason",
    "edit", "ack", "message", "retry"].map(name => [name, document.getElementById("seat-review-" + name)]));
  let session = null;

  function close() {
    const previous = session;
    if (!previous) return;
    session = null;
    clearTimeout(previous.waitTimer);
    previous.stop?.();
    view.panel.hidden = true;
    view.open.hidden = false;
    view.target.replaceChildren();
    view.reason.textContent = "";
    view.count.textContent = "";
    view.message.textContent = "";
    mapView.setReviewMarkers([]);
  }

  function open() {
    if (state.mode !== "register" || !seatSync.canEdit || !seatSync.store) return;
    close();
    const current = { confirmed: new Set(), ready: false, floor: state.floor, selected: null,
      saving: null, notice: "", failed: false, waiting: false, choices: null };
    session = current;
    ui.editorMore.open = false;
    view.panel.hidden = false;
    view.open.hidden = true;
    if (!privateReviewReady) {
      current.failed = true;
      current.notice = "검수 목록을 불러오지 못했습니다. 편집에 다시 들어와 주세요.";
      sync();
      return;
    }
    current.waitTimer = setTimeout(() => {
      if (session === current && !current.ready) {
        current.waiting = true;
        sync();
      }
    }, 12000);
    sync();
    current.stop = seatSync.store.watchSeatReview(ids => {
      if (session !== current) return;
      clearTimeout(current.waitTimer);
      current.ready = true;
      current.waiting = false;
      for (const id of ids) current.confirmed.add(id);
      sync();
    }, () => {
      if (session !== current) return;
      clearTimeout(current.waitTimer);
      current.failed = true;
      current.notice = "검수 상태를 불러오지 못했습니다. 연결 후 다시 시도해 주세요.";
      sync();
    });
  }

  function editingTarget() {
    return state.busy || state.draft || state.confirming || state.batch || state.photoEdit || state.spotEdit ||
      state.layoutEdit?.action || state.layoutEdit?.properties || state.layoutEdit?.region;
  }

  function updateChoices(issues, locations) {
    const options = issues.map(issue => {
      const label = locations.get(issue.id)?.label;
      return [issue, label && label !== issue.code ? issue.code + " → " + label : issue.code];
    });
    const signature = JSON.stringify(options.map(([issue, label]) => [issue.id, label]));
    if (session.choices === signature) return;
    session.choices = signature;
    const groups = new Map();
    for (const [issue, label] of options) {
      if (!groups.has(issue.floor)) {
        const group = document.createElement("optgroup");
        group.label = issue.floor + "층";
        groups.set(issue.floor, group);
      }
      groups.get(issue.floor).append(new Option(label, issue.id));
    }
    view.target.replaceChildren(new Option("검수할 위치 선택", ""), ...groups.values());
  }

  function sync() {
    const current = session;
    if (!current) return;
    if (state.mode !== "register" || !seatSync.canEdit) return close();
    if (current.floor !== state.floor || current.confirmed.has(current.selected)) {
      current.floor = state.floor;
      current.selected = null;
      current.notice = "";
    }
    const ready = current.ready && !current.failed;
    const pending = ready ? seatReviewCatalog.filter(issue => !current.confirmed.has(issue.id)) : [];
    const here = pending.filter(issue => issue.floor === state.floor);
    const plan = floors.get(state.floor).plan;
    const locations = new Map(here.map(issue => [issue.id, resolveSeatReview(issue, state, plan)]));
    const selected = here.find(issue => issue.id === current.selected);
    const location = locations.get(current.selected);
    const locked = Boolean(editingTarget());
    mapView.setReviewMarkers(here.map(issue => {
      const point = locations.get(issue.id);
      return { id: issue.id, x: point.x, y: point.y, label: point.label + " 검수", selected: issue === selected };
    }), pickMarker, !locked && !current.saving);
    view.count.textContent = !ready ? (current.failed ? "연결을 확인해 주세요." : "검수 상태를 불러오는 중…") :
      !pending.length ? "모든 검수 위치를 확인했습니다." :
      state.floor + "층 " + here.length + "곳 · 전체 " + pending.length + "곳 남음";
    view.target.hidden = !pending.length;
    view.target.disabled = locked || Boolean(current.saving);
    updateChoices(pending, locations);
    view.target.value = selected?.id ?? "";
    view.detail.hidden = !selected;
    if (selected) {
      view.reason.textContent = selected.reason;
      view.edit.hidden = !(location.seat || location.desk || location.spot);
      view.edit.textContent = wantsDesk(selected, location) ? "책상 수정" : "좌석 수정";
      view.edit.disabled = view.ack.disabled = locked || Boolean(current.saving) || seatSync.status !== "ready";
      view.ack.textContent = current.saving === selected.id ? "확인 중…" : "이상 없음";
    }
    const notice = current.notice || (!navigator.onLine ? "인터넷에 연결한 후 검수 상태를 확인해 주세요." :
      selected && locked ? "편집을 마치면 이 위치의 검수를 완료할 수 있습니다." : "");
    view.message.textContent = notice;
    view.message.hidden = !notice;
    view.retry.hidden = !privateReviewReady || (!current.failed && !current.waiting);
  }

  function pick(id, focus) {
    const current = session;
    if (!current?.ready || current.failed || current.saving || editingTarget() || current.confirmed.has(id)) return;
    const issue = seatReviewCatalog.find(item => item.id === id);
    if (issue && issue.floor !== state.floor) {
      if (!setActiveFloor(issue.floor)) return;
      renderRegister();
      renderRegistered();
      renderPins();
    }
    current.selected = issue?.id ?? null;
    current.notice = "";
    sync();
    if (focus && issue) mapView.focusSeatDetail(resolveSeatReview(issue, state, mapView.plan));
  }

  function pickMarker(id) {
    pick(id, mapView.isFloorOverview);
    view.panel.scrollIntoView?.({ block: "nearest" });
  }

  function wantsDesk(issue, location) {
    return location.desk && (issue.editKind === "desk" || (!location.seat && !location.spot));
  }

  function edit() {
    const issue = seatReviewCatalog.find(item => item.id === session?.selected && item.floor === state.floor);
    if (!issue || view.edit.disabled || editingTarget()) return;
    const location = resolveSeatReview(issue, state, mapView.plan);
    if (wantsDesk(issue, location)) {
      if (!state.layoutEdit) switchEditorWorkspace(true);
      if (state.layoutEdit) chooseLayoutRefs([{ kind: "desk", id: location.desk.id }]);
    } else {
      if (state.layoutEdit) switchEditorWorkspace(false);
      const input = smallScreen.matches ? "touch" : "review";
      if (location.seat) editSeat(location.seat, input);
      else if (location.spot) {
        const { id: spotId, x, y, zone } = location.spot;
        const suffix = suggestedSeatSuffix(zone, location.spot);
        selectDraft({ id: null, pickedSpot: true, spotId, x, y, zone, autoSuggestedSuffix: suffix }, suffix, input);
      }
    }
  }

  async function acknowledge() {
    const current = session;
    const id = current?.selected;
    if (!id || current.saving || !current.ready || current.failed || view.ack.disabled || editingTarget()) return;
    current.saving = id;
    current.notice = "";
    sync();
    try {
      await seatSync.store.acknowledgeSeatReview(id);
      if (session !== current) return;
      current.confirmed.add(id);
    } catch {
      if (session !== current) return;
      current.notice = "확인 결과를 저장하지 못했습니다. 연결을 확인하고 다시 눌러 주세요.";
    } finally {
      if (session === current) {
        current.saving = null;
        sync();
        if (current.confirmed.has(id)) (view.target.hidden ? view.close : view.target).focus({ preventScroll: true });
      }
    }
  }

  view.open.addEventListener("click", () => {
    open();
    if (session) {
      view.panel.scrollIntoView?.({ block: "nearest" });
      view.close.focus({ preventScroll: true });
    }
  });
  view.close.addEventListener("click", () => { close(); ui.editorMore.querySelector("summary").focus({ preventScroll: true }); });
  view.retry.addEventListener("click", open);
  view.target.addEventListener("change", () => pick(view.target.value, true));
  view.edit.addEventListener("click", edit);
  view.ack.addEventListener("click", acknowledge);
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);
  return { sync, close };
})();
