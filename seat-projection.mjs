/** The browser editor and the independent restore utility use the same deterministic projection. */
const root = "sites/seat-finder";
const order = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });
function keyFor(floor, type, value) {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(value)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  if (!encoded || encoded.length > 320) throw new Error("좌석 식별자를 확인해 주세요.");
  return root + "/answers/" + floor + "_" + type + "_" + encoded;
}

export function projectFloor(floor, record) {
  const result = new Map();
  if (!record) return result;
  const { seats, customSpots = [], removedSpotIds = [], objects = null } = JSON.parse(record.layout);
  const anonymous = seats.map(({ id, zone, x, y, spotId, areaId }) => ({ id, zone, x, y, spotId, areaId }))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const shapes = objects?.map((shape, i) => /[2-9][NS]\d+/i.test(shape.id) ? { ...shape, id: "shape-" + i } : shape) ?? null;
  result.set(root + "/guide/" + floor, {
    layout: JSON.stringify({ seats: anonymous, customSpots, removedSpotIds, objects: shapes, groups: [] }),
    revision: record.revision, total: seats.length
  });
  const codes = new Map();
  const scale = String(floor) === "4" ? 2373 / 2906 : 1;
  for (const seat of seats) {
    const key = seat.code.normalize("NFKC").toUpperCase().replace(/[\s\u2010-\u2015\u2212-]/g, "");
    const nearby = seats.filter(s => s.id !== seat.id && !s.areaId && !seat.areaId).map(s => ({
      seat: s, d: Math.hypot((seat.x - s.x) * scale, seat.y - s.y)
    })).sort((a, b) => a.d - b.d || order.compare(a.seat.code, b.seat.code)).slice(0, 3).map(v => v.seat);
    const entry = { payload: JSON.stringify({ seat, nearby }) };
    const idKey = keyFor(floor, "i", seat.id);
    if (codes.has(key) || result.has(idKey)) throw new Error("중복된 좌석을 확인해 주세요.");
    codes.set(key, seat);
    result.set(idKey, entry);
    result.set(keyFor(floor, "c", key), entry);
    result.set(keyFor(floor, "s", key), { payload: JSON.stringify({ seat }) });
  }
  for (const [code, other] of codes) {
    if (!/^[2-9][NS]\d+$/.test(code)) continue;
    const opposite = code[0] + (code[1] === "S" ? "N" : "S") + code.slice(2);
    if (!codes.has(opposite)) {
      result.set(keyFor(floor, "c", opposite), { payload: JSON.stringify({ seat: null, nearby: [], other }) });
    }
  }
  return result;
}

export function projectionChanges(floor, current, next) {
  const before = projectFloor(floor, current);
  const changed = new Map();
  for (const [key, value] of projectFloor(floor, next)) {
    if (JSON.stringify(before.get(key)) !== JSON.stringify(value)) changed.set(key, value);
    before.delete(key);
  }
  for (const key of before.keys()) changed.set(key, null);
  return changed;
}

export function countSeatChanges(current, next) {
  const byID = record => new Map((record ? JSON.parse(record.layout).seats : []).map(
    s => [s.id, JSON.stringify([s.code, s.zone, s.x, s.y, s.spotId])]
  ));
  const before = byID(current);
  const after = byID(next);
  return [...new Set([...before.keys(), ...after.keys()])].filter(k => before.get(k) !== after.get(k)).length;
}
