// Shared by the page, the browser editor's ESM store and offline validation.
// Number spelling is significant: 6N1 and 6N01 remain different seats.
globalThis.SeatCodePolicy = Object.freeze({
  key(value) {
    return value.normalize("NFKC").toUpperCase().replace(/[\s\u2010-\u2015\u2212-]/g, "");
  },
  classify(floor, seat) {
    if (typeof seat?.code !== "string" || !this.key(seat.code)) return "invalid";
    const key = this.key(seat.code);
    if (/^\d+$/.test(key)) return "mismatch";
    const numeric = /^(\d+)([NS])\d+$/.exec(key);
    if (!numeric) return "legacy";
    return numeric[1] === String(floor) && seat.zone === numeric[1] + numeric[2] ? "numeric" : "mismatch";
  },
  error(floor, seat) {
    const kind = this.classify(floor, seat);
    if (kind === "invalid") return "비어 있는 좌석 번호를 확인하세요.";
    if (kind === "mismatch") return floor + "층 좌석 " + seat.code + "의 층 또는 구역이 다릅니다.";
    return "";
  }
});
