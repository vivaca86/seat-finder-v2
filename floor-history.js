export function planFloorUndo(current, previous, revision, emptyLayout, confirmed = false, ownChange = false) {
  if (current?.revision !== revision || previous?.revision !== revision) {
    return { error: "이 층의 편집 내용이 바뀌었습니다. 도면을 확인한 뒤 다시 시도하세요." };
  }
  const layout = previous.layout ?? JSON.stringify(emptyLayout);
  if (!confirmed && !ownChange) {
    return { sharedReview: { before: current.layout, after: layout }, affected: [] };
  }
  if (!confirmed) {
    const oldSeats = new Map(JSON.parse(layout).seats.map(seat => [seat.id, seat]));
    const affected = JSON.parse(current.layout).seats.flatMap(seat => {
      const old = oldSeats.get(seat.id);
      if (!old) return [`${seat.code} 삭제`];
      if (old.code !== seat.code) return [`${seat.code} → ${old.code}`];
      if (old.zone !== seat.zone || old.areaId !== seat.areaId || old.spotId !== seat.spotId) return [`${seat.code} 좌석 연결 변경`];
      return [];
    });
    if (affected.length) return { affected };
  }
  return { record: { layout, imports: previous.imports, revision: revision + 1 } };
}

export function planFloorRestore(floor, current, expectedRevision, source, validate) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision !== (current?.revision ?? 0)) {
    return { error: "복원을 준비한 뒤 층 자료가 변경되었습니다. 최신 자료를 확인해 주세요." };
  }
  if (!source || !Number.isSafeInteger(source.revision) || source.revision < 1 ||
      typeof source.layout !== "string" || !Array.isArray(source.imports) ||
      !source.imports.every(value => typeof value === "string") || typeof validate !== "function") {
    return { error: "복원할 버전 정보 또는 검증 자료가 올바르지 않습니다." };
  }
  let error;
  try {
    const before = current ? JSON.parse(current.layout) : null;
    const after = JSON.parse(source.layout);
    if (!Array.isArray(after.seats)) throw new Error("Invalid roster");
    const seats = new Map(after.seats.map(seat => [seat.id, seat]));
    if (seats.size !== after.seats.length) return { error: "복원 자료의 등록 좌석 ID가 중복됩니다." };
    for (const seat of before?.seats ?? []) {
      const next = seats.get(seat.id);
      if (!next || next.code !== seat.code || next.zone !== seat.zone || next.areaId !== seat.areaId ||
          (seat.spotId && next.spotId !== seat.spotId)) {
        return { error: `복원하면 현재 등록된 ${seat.code} 번호 또는 좌석 연결이 바뀝니다.` };
      }
    }
    // The floor-specific validator also checks implicit chair links in older records.
    error = validate(before, after, floor);
  } catch {
    return { error: "복원 자료의 도면 형식이나 좌석 연결을 확인할 수 없습니다." };
  }
  if (typeof error !== "string" || error) return { error: typeof error === "string" ? error : "복원 자료를 검증할 수 없습니다." };
  const imports = [...new Set([...(current?.imports ?? []), ...source.imports])];
  if (current?.layout === source.layout && imports.length === current.imports.length &&
      imports.every((value, i) => value === current.imports[i])) return { record: current, unchanged: true };
  return { record: { layout: source.layout, imports, revision: expectedRevision + 1 } };
}
