"use strict";

globalThis.SeatSharePath = Object.freeze({
  key(code) {
    return code.normalize("NFKC").trim().toUpperCase().replace(/[\s\u2010-\u2015\u2212-]/g, "");
  },
  path(code) {
    const key = this.key(code);
    if (!/^[2-9][NS].+$/u.test(key)) throw new Error("잘못된 좌석 번호입니다.");
    if (/^[A-Z0-9]+$/.test(key)) return "/s/" + key;
    const bytes = new TextEncoder().encode(key);
    const escaped = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return "/s/~" + escaped;
  },
  url(origin, code, floorRevision) {
    const url = new URL(this.path(code), origin);
    url.searchParams.set("r", Number.isSafeInteger(floorRevision) && floorRevision > 0 ? floorRevision : 0);
    return url.href;
  }
});
