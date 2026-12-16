"use strict";

// Older r= and v= links resolve through the same protected lookup. Query
// parameters cannot force a request for an older map or bypass the check.
function sharedSeatCode(path) {
  const match = /^\/s\/([A-Za-z0-9_~-]{1,260})\/?$/.exec(path);
  if (!match) return "";
  let code = match[1];
  if (code.startsWith("~")) {
    try {
      const binary = atob(code.slice(1).replace(/-/g, "+").replace(/_/g, "/"));
      code = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
    } catch {
      return "";
    }
  }
  code = SeatSharePath.key(code);
  return /^[2-9][NS].+$/u.test(code) && code.length <= 100 && !/[\u0000-\u001f\u007f]/.test(code) ? code : "";
}

async function showSharedSeat(path, getMap) {
  const main = document.querySelector("main");
  const message = main.querySelector('[role="status"]');
  const code = sharedSeatCode(path);
  try {
    if (!code) {
      message.textContent = "좌석 번호와 공유 주소를 확인해 주세요.";
      return;
    }
    const map = await getMap(code);
    if (!map?.layout?.seats?.length) {
      message.textContent = "현재 이 번호로 등록된 좌석이 없습니다.";
      return;
    }
    const { floor, layout } = map;
    if (String(floor) !== code[0] || layout.seats.length !== 1 || SeatSharePath.key(layout.seats[0].code) !== code) {
      throw new Error("공유 좌석이 요청한 번호와 다릅니다.");
    }
    prepareShareFloor(floor, layout);
    const canvas = renderShareSeat(code);
    const bitmap = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!bitmap) throw new Error("Could not encode map");
    mapImage.src = URL.createObjectURL(bitmap);
    await mapImage.decode();
    mapImage.alt = code + " 좌석 위치";
    document.title = code + " 좌석 위치보기";
    message.replaceWith(mapImage);
  } catch (error) {
    message.textContent = ["rate-limited", "resource-exhausted"].includes(error?.code)
      ? "조회가 많습니다. 잠시 후 공유 링크를 다시 열어 주세요."
      : "좌석 지도를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.";
  } finally {
    main.removeAttribute("aria-busy");
  }
}

showSharedSeat(location.pathname, async code => {
  const { loadShareMap } = await import("/live/public-lookup.js");
  return loadShareMap(code);
});
