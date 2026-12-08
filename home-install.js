(() => {
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!ios && navigator.userAgentData?.platform !== "Android" && !/Android/i.test(ua)) return;

  const button = document.getElementById("home-install");
  const help = document.getElementById("home-install-help");
  const steps = document.getElementById("home-install-steps");
  const standalone = window.matchMedia("(display-mode: standalone)");
  const manifest = new URL(document.querySelector('link[rel="manifest"]').href);
  const appId = new URL("./", manifest).href;
  let nativePrompt = null;
  let justInstalled = false;
  let installed = false;
  let lastCheck = 0;

  function render() {
    button.hidden = standalone.matches || navigator.standalone === true || installed || justInstalled;
    if (button.hidden && help.open) help.close();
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
    render();
    if (standalone.matches || navigator.standalone || !navigator.getInstalledRelatedApps) return;
    try {
      const apps = await navigator.getInstalledRelatedApps();
      if (check !== lastCheck) return;
      installed = apps.some(isThisApp);
      render();
    } catch {
      // Browsers that restrict installation queries can still offer manual installation.
    }
  }

  function showHelp() {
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
    if (!help.open) help.showModal();
  }

  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    nativePrompt = event;
    ++lastCheck;
    installed = justInstalled = false;
    render();
  });
  window.addEventListener("appinstalled", () => {
    justInstalled = true;
    nativePrompt = null;
    render();
  });
  button.addEventListener("click", async () => {
    if (button.hidden || button.disabled) return;
    if (!nativePrompt) {
      showHelp();
      return;
    }
    const request = nativePrompt;
    nativePrompt = null;
    button.disabled = true;
    try {
      const result = await request.prompt();
      const choice = result ?? await request.userChoice;
      if (choice?.outcome === "accepted") justInstalled = true;
    } catch {
      if (!button.hidden) showHelp();
    } finally {
      button.disabled = false;
      render();
    }
  });
  standalone.addEventListener("change", refreshInstalled);
  window.addEventListener("pageshow", refreshInstalled);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshInstalled();
  });
  refreshInstalled();
})();
