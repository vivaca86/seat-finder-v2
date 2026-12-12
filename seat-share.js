const seatShare = (() => {
  const button = document.getElementById("copy-seat-link");
  const label = button.querySelector("span");
  const status = document.getElementById("seat-share-status");
  const manual = document.getElementById("seat-share-manual");
  const address = document.getElementById("seat-share-address");
  const shareOrigin = "https://seat-location-map.web.app";
  let code = "";
  let floorVersion = null;
  let selectedUrl = "";
  let revision = 0;
  let resetTimer;

  function setSeat(seat, version) {
    const next = seat?.code ?? "";
    const nextVersion = next && Number.isSafeInteger(version) && version > 0 ? version : null;
    if (next === code && nextVersion === floorVersion) return;
    code = next;
    floorVersion = nextVersion;
    revision++;
    clearTimeout(resetTimer);
    selectedUrl = "";
    if (code) {
      try {
        const link = new URL(SeatSharePath.path(code), shareOrigin);
        if (floorVersion !== null) link.searchParams.set("v", floorVersion);
        selectedUrl = link.href;
      } catch {
        // Older imported registrations can lack a routable floor or zone prefix.
      }
    }
    button.hidden = !selectedUrl;
    button.setAttribute("aria-label", code ? code + " 위치 링크 복사" : "위치 링크 복사");
    label.textContent = "위치 링크 복사";
    status.textContent = "";
    manual.hidden = true;
    address.value = "";
  }

  function copyWithSelection(url) {
    const previous = document.activeElement;
    const selection = previous?.selectionStart != null
      ? [previous.selectionStart, previous.selectionEnd, previous.selectionDirection] : null;
    address.value = url;
    manual.hidden = false;
    address.focus({ preventScroll: true });
    address.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      // Browsers that block both clipboard APIs leave the selected URL available.
    }
    if (copied) {
      manual.hidden = true;
      previous?.focus({ preventScroll: true });
      if (selection) previous.setSelectionRange(...selection);
    }
    return copied;
  }

  button.addEventListener("click", async () => {
    if (!selectedUrl) return;
    const current = ++revision;
    clearTimeout(resetTimer);
    label.textContent = "위치 링크 복사";
    status.textContent = "";
    const url = selectedUrl;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch {
      // Some in-app browsers only allow copying selected text.
    }
    if (current !== revision) return;
    if (!copied) copied = copyWithSelection(url);
    if (!copied) {
      status.textContent = "자동 복사를 사용할 수 없습니다. 아래 링크를 직접 복사해 주세요.";
      return;
    }
    manual.hidden = true;
    label.textContent = "복사했어요";
    status.textContent = code + " 위치 링크를 복사했습니다.";
    resetTimer = setTimeout(() => { label.textContent = "위치 링크 복사"; }, 2200);
  });
  address.addEventListener("click", () => address.select());
  return { setSeat };
})();
