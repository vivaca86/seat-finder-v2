(() => {
  const get = name => document.getElementById("block-" + name);
  const dialog = get("dialog"), list = get("list"), status = get("status");
  let generation = 0;
  const time = new Intl.DateTimeFormat("ko-KR", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
  });
  async function refresh(target) {
    if (!seatSync.canEdit || !dialog.open) return;
    const id = ++generation;
    get("refresh").disabled = true;
    list.replaceChildren();
    status.textContent = target ? "해제 중…" : "차단 목록을 확인하고 있습니다.";
    try {
      if (target) await seatSync.store.unblockEditor(target.client, target.until);
      const items = await seatSync.store.listEditorBlocks();
      if (generation !== id || !seatSync.canEdit || !dialog.open) return;
      status.textContent = items.length ? "현재 " + items.length + "건" : "현재 차단된 브라우저가 없습니다.";
      for (const item of items) {
        const row = document.createElement("div");
        const label = document.createElement("strong");
        label.textContent = item.label;
        const date = document.createElement("span");
        date.textContent = time.format(item.until);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button button-outline";
        button.textContent = "해제";
        button.setAttribute("aria-label", item.label + " 차단 해제");
        button.onclick = () => {
          if (confirm(item.label + "의 편집 차단을 해제할까요? 편집할 때 비밀번호는 다시 입력해야 합니다.")) void refresh(item);
        };
        row.append(label, date, button);
        list.append(row);
      }
    } catch {
      if (generation === id) status.textContent = "차단 상태를 확인하지 못했습니다. 새로고침해 주세요.";
    } finally {
      if (generation === id) get("refresh").disabled = false;
    }
  }
  get("open").onclick = () => {
    if (seatSync.canEdit) { dialog.showModal(); void refresh(); }
  };
  get("refresh").onclick = () => void refresh();
  get("close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { generation++; list.replaceChildren(); status.textContent = ""; });
  window.addEventListener("seat-session-expired", () => {
    if (!seatSync.canEdit) return;
    setSeatEditor(false);
    showMessage(ui.storageMessage, "편집 권한이 만료되었습니다. 다시 편집하려면 비밀번호를 입력하세요.", "error");
  });
})();
