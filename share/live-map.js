"use strict";

(async () => {
  const revisionTag = document.querySelector('meta[name="seat-map-revision"]');
  const params = new URLSearchParams(location.search);
  // Previously shared links use v for the same floor revision.
  const sharedRevision = Number(params.get("r") ?? params.get("v"));
  if (revisionTag && !(sharedRevision > Number(revisionTag.content))) return;

  const main = document.querySelector("main");
  const image = main.querySelector("img");
  const message = main.querySelector('[role="status"]') || document.createElement("p");
  const slug = /^\/s\/([A-Za-z0-9_~-]+)\/?$/.exec(location.pathname)?.[1];
  const frame = document.createElement("iframe");
  function showMessage(value) {
    image.hidden = true;
    image.style.display = "none";
    message.setAttribute("role", "status");
    message.textContent = value;
    main.append(message);
  }
  try {
    let code = slug || "";
    if (code.startsWith("~")) {
      const binary = atob(code.slice(1).replace(/-/g, "+").replace(/_/g, "/"));
      code = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
    }
    if (!/^[2-9][NS].+$/u.test(code) || code.length > 100) {
      showMessage("좌석 번호와 공유 주소를 확인해 주세요.");
      return;
    }
    main.setAttribute("aria-busy", "true");
    showMessage("좌석 지도를 불러오는 중입니다.");
    const endpoint = "https://firestore.googleapis.com/v1/projects/vivaca-seat-finder-v2/databases/(default)/documents/sites/seat-finder/floors/";
    const response = await fetch(endpoint + code[0] + "?mask.fieldPaths=layout&mask.fieldPaths=revision", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load floor");
    const { fields } = await response.json();
    const layout = JSON.parse(fields.layout.stringValue);
    frame.hidden = true;
    frame.title = "지도 이미지 생성";
    const ready = new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = reject;
    });
    frame.src = "/live/share/render.html";
    document.body.append(frame);
    await ready;
    const renderer = frame.contentWindow;
    const keys = renderer.prepareShareFloor(code[0], layout);
    if (!keys.includes(code)) {
      showMessage("현재 이 번호로 등록된 좌석이 없습니다.");
      return;
    }
    const canvas = renderer.renderShareSeat(code);
    const bitmap = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!bitmap) throw new Error("Could not encode map");
    image.src = URL.createObjectURL(bitmap);
    await image.decode();
    image.alt = code + " 좌석 위치";
    document.title = code + " 좌석 위치보기";
    image.hidden = false;
    image.style.removeProperty("display");
    message.remove();
  } catch {
    showMessage("좌석 지도를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.");
  } finally {
    frame.remove();
    main.removeAttribute("aria-busy");
  }
})();
