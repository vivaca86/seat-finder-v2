(() => {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!ios && navigator.userAgentData?.platform !== "Android" && !/Android/i.test(ua)) return;

  const button = document.getElementById("home-install");
  const reopen = document.getElementById("home-install-reopen");
  const ack = document.getElementById("home-install-ack");
  const ackNote = document.getElementById("home-install-ack-note");
  const help = document.getElementById("home-install-help");
  const steps = document.getElementById("home-install-steps");
  const standalone = window.matchMedia("(display-mode: standalone)");
  const manifest = new URL(document.querySelector('link[rel="manifest"]').href);
  const appId = new URL("./", manifest).href;
  let nativePrompt = null;
  let justInstalled = false;
  let installed = false;
  let lastCheck = 0;
  let canCheckInstall = typeof navigator.getInstalledRelatedApps === "function";
  let guideFromHeader = false;
  const hideKey = "seat-finder.home-install.hide-until.v1";
  const hideDuration = 30 * 24 * 60 * 60 * 1000;
  let hideUntil = 0;
  let memoryOnly = false;
  let expiryTimer;

  function saveHideUntil(value) {
    hideUntil = value;
    try {
      if (value) window.localStorage.setItem(hideKey, String(value));
      else window.localStorage.removeItem(hideKey);
      memoryOnly = false;
    } catch {
      memoryOnly = true;
    }
  }

  function readHideUntil() {
    if (memoryOnly) return;
    try {
      hideUntil = Number(window.localStorage.getItem(hideKey));
    } catch {
      // Keep this tab's preference while storage is unavailable.
    }
  }

  function render() {
    window.clearTimeout(expiryTimer);
    const remaining = hideUntil - Date.now();
    const suppressed = Number.isSafeInteger(hideUntil) && remaining > 0 && remaining <= hideDuration;
    if (suppressed) {
      // A 30-day interval exceeds the signed 32-bit limit for browser timers.
      expiryTimer = window.setTimeout(refreshPreference, Math.min(remaining, 2147483647));
    } else if (hideUntil !== 0) {
      saveHideUntil(0);
    }
    const unavailable = standalone.matches || navigator.standalone === true || installed || justInstalled;
    button.hidden = unavailable || suppressed;
    const hideReopen = unavailable || !suppressed;
    if (reopen.hidden !== hideReopen) {
      reopen.hidden = hideReopen;
      document.dispatchEvent(new Event("home-install-recoverychange"));
    }
    ack.hidden = ackNote.hidden = unavailable || !guideFromHeader || suppressed || canCheckInstall;
    if (unavailable && help.open) help.close();
  }

  function refreshPreference() {
    readHideUntil();
    render();
  }

  function confirmInstall() {
    justInstalled = true;
    nativePrompt = null;
    if (hideUntil) saveHideUntil(0);
    render();
  }

  function isThisApp(app) {
    if (app.platform !== "webapp") return false;
    try {
      if (app.url) return new URL(app.url, manifest).href === manifest.href;
      return Boolean(app.id) && new URL(app.id, manifest.origin).href === appId;
    } catch {
      return false;
    }
  }

  async function refreshInstalled() {
    const check = ++lastCheck;
    refreshPreference();
    if (standalone.matches || navigator.standalone || !navigator.getInstalledRelatedApps) return;
    try {
      const apps = await navigator.getInstalledRelatedApps();
      if (check !== lastCheck) return;
      const found = apps.some(isThisApp);
      canCheckInstall = true;
      if (found || installed) {
        // Once the browser has actually reported this app, a later absence can indicate removal.
        justInstalled = false;
        if (hideUntil) saveHideUntil(0);
      }
      installed = found;
    } catch {
      if (check !== lastCheck) return;
      canCheckInstall = false;
    }
    render();
  }

  function showHelp(fromHeader) {
    guideFromHeader = fromHeader;
    const embedded = /\bwv\b|KAKAOTALK|FBAN|FBAV|Instagram|NAVER\(inapp|Line\//i.test(ua);
    let instructions;
    if (ios) {
      instructions = ["공유 메뉴에서 ‘홈 화면에 추가’를 선택하세요.", "‘웹 앱으로 열기’가 보이면 켠 뒤 ‘추가’를 누르세요."];
      if (embedded) instructions.unshift("이 페이지를 Safari에서 여세요.");
    } else if (embedded) {
      instructions = ["메뉴에서 ‘외부 브라우저로 열기’를 눌러 Chrome에서 여세요.", "Chrome 메뉴에서 ‘홈 화면에 추가’ 또는 ‘설치 및 바로가기 만들기’를 선택하세요."];
    } else if (/SamsungBrowser/i.test(ua)) {
      instructions = ["삼성 인터넷 메뉴에서 ‘현재 페이지 추가’를 누르세요.", "‘홈 화면’을 선택한 뒤 ‘추가’를 누르세요."];
    } else if (/Chrome\//i.test(ua) && !/EdgA|OPR\//i.test(ua)) {
      instructions = ["Chrome 메뉴에서 ‘홈 화면에 추가’ 또는 ‘설치 및 바로가기 만들기’를 누르세요.", "‘설치’ 또는 ‘바로가기 만들기’를 선택해 완료하세요."];
    } else {
      instructions = ["브라우저 메뉴에서 ‘설치’ 또는 ‘홈 화면에 추가’를 누르세요.", "화면의 안내에 따라 홈 화면에 추가하세요."];
    }
    steps.replaceChildren(...instructions.map(text => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
    render();
    if (!help.open) help.showModal();
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    nativePrompt = event;
    ++lastCheck;
    if ((installed || justInstalled) && hideUntil) saveHideUntil(0);
    installed = false;
    justInstalled = false;
    render();
  });
  window.addEventListener("appinstalled", confirmInstall);
  async function requestInstall(event) {
    const trigger = event.currentTarget;
    if (trigger.hidden || trigger.disabled || document.body.dataset.mode === "register") return;
    const fromHeader = trigger === button;
    if (!nativePrompt) {
      showHelp(fromHeader);
      return;
    }
    const request = nativePrompt;
    nativePrompt = null;
    button.disabled = reopen.disabled = true;
    try {
      const result = await request.prompt();
      const choice = result ?? await request.userChoice;
      if (choice?.outcome === "accepted") confirmInstall();
    } catch {
      if (!trigger.hidden && document.body.dataset.mode !== "register") showHelp(fromHeader);
    } finally {
      button.disabled = reopen.disabled = false;
      render();
    }
  }
  button.addEventListener("click", requestInstall);
  reopen.addEventListener("click", requestInstall);
  ack.addEventListener("click", () => {
    if (!help.open || ack.hidden) return;
    help.close();
    saveHideUntil(Date.now() + hideDuration);
    render();
    const focusTarget = ["floor-toggle", "app-sheet-grip"].map(id => document.getElementById(id))
      .find(target => target && !target.disabled && target.getClientRects().length);
    focusTarget?.focus({ preventScroll: true });
  });
  window.addEventListener("storage", event => {
    if (event.key !== hideKey && event.key !== null) return;
    memoryOnly = false;
    refreshPreference();
  });
  standalone.addEventListener("change", refreshInstalled);
  window.addEventListener("pageshow", refreshInstalled);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshInstalled();
  });
  refreshInstalled();
})();
