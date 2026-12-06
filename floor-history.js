export function planFloorUndo(current, previous, revision, emptyLayout, confirmed = false) {
  if (current?.revision !== revision || previous?.revision !== revision) {
    return { error: "이 층의 편집 내용이 바뀌었습니다. 도면을 확인한 뒤 다시 시도하세요." };
  }
  const layout = previous.layout ?? JSON.stringify(emptyLayout);
  if (!confirmed) {
    const oldCodes = new Map(JSON.parse(layout).seats.map(seat => [seat.id, seat.code]));
    const affected = JSON.parse(current.layout).seats.flatMap(seat => {
      const code = oldCodes.get(seat.id);
      if (code === seat.code) return [];
      return [code === undefined ? `${seat.code} 삭제` : `${seat.code} → ${code}`];
    });
    if (affected.length) return { affected };
  }
  return { record: { layout, imports: previous.imports, revision: revision + 1 } };
}
