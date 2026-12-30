(() => {
  "use strict";
  const seatCode = /^[2-9][NS][0-9]{1,46}$/;
  const outcomes = new Map([
    ["search", "성공"], ["search_miss", "실패"],
    ["auth_success", "성공"], ["auth_failure", "실패"]
  ]);
  const pending = [];
  const maxPending = 80;
  const batchSize = 20;
  // Local counts only. Do not persist or duplicate search numbers here.
  let unconfirmed = 0;
  function updateDelivery() {
    const label = document.getElementById("activity-delivery");
    if (!label) return;
    label.hidden = !unconfirmed;
    label.textContent = unconfirmed ? "이 탭에서 전송 확인을 받지 못한 기록 " + unconfirmed + "건" : "";
  }
  let timer, sending;
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  function scheduleFlush() {
    if (!timer && !sending && pending.length && navigator.onLine !== false) {
      timer = setTimeout(flush, 1000);
    }
  }

  async function writeBatch(events) {
    // Retain the same event IDs across retries. No seat operation awaits this work.
    for (const pause of [0, 2000, 8000]) {
      if (pause) await delay(pause);
      try {
        await seatSync.store.writeActivityEvents(events);
        return;
      } catch {
        // Logging is best effort, including during a network or storage outage.
      }
    }
    unconfirmed += events.length;
    updateDelivery();
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (sending || !pending.length || navigator.onLine === false) return sending;
    const events = pending.splice(0, batchSize);
    sending = Promise.resolve().then(() => writeBatch(events)).finally(() => {
      sending = null;
      scheduleFlush();
    });
    return sending;
  }

  function record(kind, seat) {
    const searching = kind === "search" || kind === "search_miss";
    if (searching) {
      if (typeof seat !== "string" || !seatCode.test(seat)) return;
    } else if (kind !== "auth_failure" || seat !== undefined) return;
    const id = globalThis.crypto?.randomUUID?.();
    if (!id) return;
    const event = { id, kind, at: Date.now() };
    if (searching) event.seat = seat;
    if (pending.length === maxPending) {
      pending.shift();
      unconfirmed++;
      updateDelivery();
    }
    pending.push(event);
    scheduleFlush();
  }

  window.addEventListener("online", scheduleFlush);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

  const ui = Object.fromEntries(["open", "dialog", "list", "status", "refresh", "more", "close"]
    .map(key => [key, document.getElementById("activity-" + key)]));
  let session = null;
  let dateFormat;
  const canView = () => state.mode === "register" && seatSync.canEdit;

  function row(entry) {
    const date = new Date(entry.at);
    const outcome = outcomes.get(entry.kind);
    if (!outcome || !Number.isFinite(entry.at) || !Number.isFinite(date.getTime())) return null;
    const isSearch = entry.kind === "search" || entry.kind === "search_miss";
    if (isSearch && !seatCode.test(entry.seat)) return null;
    dateFormat ??= new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    });
    const item = document.createElement("li");
    item.dataset.kind = entry.kind;
    const time = document.createElement("time");
    time.dateTime = date.toISOString();
    time.textContent = dateFormat.format(date);
    const target = document.createElement("strong");
    target.textContent = isSearch ? entry.seat : "편집 접근";
    const result = document.createElement("span");
    result.textContent = outcome;
    item.append(time, " - ", target, " - ", result);
    return item;
  }

  function clearViewer() {
    session = null;
    ui.list.replaceChildren();
    ui.status.textContent = "";
    ui.more.hidden = true;
  }

  function close() {
    if (ui.dialog.open) ui.dialog.close();
    if (session) clearViewer();
  }

  async function readPage(older) {
    const active = session;
    if (!canView()) return close();
    if (!active || active.loading || (older && !active.cursor)) return;
    const current = () => session === active && ui.dialog.open && canView();
    active.loading = true;
    ui.refresh.disabled = ui.more.disabled = true;
    ui.status.textContent = "기록을 불러오는 중입니다.";
    try {
      if (!older) {
        // Give this tab's most recent actions a chance to arrive without blocking the reader offline.
        const recent = flush();
        if (recent) await Promise.race([recent, delay(800)]);
      }
      if (!current()) return;
      const page = await seatSync.store.listActivityPage(older ? active.cursor : null);
      if (!current()) return;
      const items = page.entries.map(row).filter(Boolean);
      ui.list.replaceChildren(...items);
      ui.list.scrollTop = 0;
      active.cursor = page.cursor;
      ui.more.hidden = !active.cursor;
      ui.status.textContent = items.length ? "" : (older ? "더 이전 기록이 없습니다." : "아직 기록이 없습니다.");
    } catch (error) {
      if (!current()) return;
      if (error?.code === "permission-denied" || error?.code === "unauthenticated") {
        ui.list.replaceChildren();
        active.cursor = null;
        ui.more.hidden = true;
        ui.status.textContent = "활동 로그를 조회할 권한을 확인할 수 없습니다.";
      } else {
        ui.status.textContent = "기록을 불러오지 못했습니다. 다시 시도해 주세요.";
      }
    } finally {
      if (session === active) {
        if (!canView()) close();
        else {
          active.loading = false;
          ui.refresh.disabled = ui.more.disabled = false;
        }
      }
    }
  }

  ui.open.addEventListener("click", () => {
    if (!canView() || ui.dialog.open) return;
    clearViewer();
    session = { loading: false, cursor: null };
    updateDelivery();
    ui.dialog.showModal();
    void readPage(false);
  });
  ui.refresh.addEventListener("click", () => { void readPage(false); });
  ui.more.addEventListener("click", () => { void readPage(true); });
  ui.close.addEventListener("click", close);
  ui.dialog.addEventListener("close", () => { if (!ui.dialog.open) clearViewer(); });
  globalThis.seatActivity = { record, close };
})();
