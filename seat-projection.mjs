/** The browser editor and the independent restore utility use the same deterministic projection. */
import "./seat-code-policy.js";

const root = "sites/seat-finder";
const order = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

// A new private field must never become public implicitly, even on a nested shape.
const pointFields = ["id", "zone", "x", "y"];
const geometryFields = [...pointFields, "spotId", "areaId"];
const answerFields = [...geometryFields, "code"];
const shapeFields = ["id", "kind", "x", "y", "width", "height", "rotation", "shape", "spotId",
  "label", "labelOffset", "worktopShear", "endSpan", "endDivider", "curve", "light", "highlight"];
function fields(row, allowed) {
  const result = {};
  for (const field of allowed) {
    const value = row[field];
    if (typeof value === "string" || typeof value === "boolean" || Number.isFinite(value)) result[field] = value;
  }
  return result;
}
function publicShape(row, index) {
  const shape = fields(row, shapeFields);
  if (/[2-9][NS]\d+/i.test(shape.id)) shape.id = "shape-" + index;
  for (const [name, size] of [["monitorPose", 3], ["deskEnds", 2]]) {
    const a = row[name];
    if (Array.isArray(a) && a.length === size && a.every(Number.isFinite)) shape[name] = a.slice();
  }
  return shape;
}

// Preserve the old stable sort (including numeric collation and ties), without
// allocating and sorting the entire candidate list for each seat.
function nearestThree(seats, seat, scale) {
  if (seat.areaId) return [];
  const best = [];
  for (const other of seats) {
    if (other.id === seat.id || other.areaId) continue;
    const dx = (seat.x - other.x) * scale, dy = seat.y - other.y;
    if (best.length === 3 && (Math.abs(dx) > best[2].d || Math.abs(dy) > best[2].d)) continue;
    const d = Math.hypot(dx, dy);
    let position = best.length;
    while (position) {
      const old = best[position - 1];
      if (d > old.d || (d === old.d && order.compare(other.code, old.seat.code) >= 0)) break;
      position--;
    }
    if (position === 3) continue;
    best.splice(position, 0, { seat: other, d });
    if (best.length > 3) best.pop();
  }
  return best.map(v => v.seat);
}
function keyFor(floor, type, value) {
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(value)))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  if (!encoded || encoded.length > 320) throw new Error("좌석 식별자를 확인해 주세요.");
  return root + "/answers/" + floor + "_" + type + "_" + encoded;
}

export function projectFloor(floor, record) {
  return buildProjection(floor, record, true);
}

function buildProjection(floor, record, validate) {
  const result = new Map();
  if (!record) return result;
  const { seats: raw, customSpots: points = [], removedSpotIds: removed = [], objects = null } = JSON.parse(record.layout);
  const seats = raw.map(row => {
    const error = SeatCodePolicy.error(floor, row);
    if (validate && error) throw new Error(error);
    return fields(row, answerFields);
  });
  const customSpots = points.map(row => fields(row, pointFields));
  const removedSpotIds = removed.filter(value => typeof value === "string");
  const anonymous = seats.map(row => fields(row, geometryFields))
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const shapes = objects?.map(publicShape) ?? null;
  result.set(root + "/guide/" + floor, {
    layout: JSON.stringify({ seats: anonymous, customSpots, removedSpotIds, objects: shapes, groups: [] }),
    revision: record.revision, total: seats.length
  });
  const codes = new Map();
  const scale = String(floor) === "4" ? 2373 / 2906 : 1;
  for (const seat of seats) {
    const key = SeatCodePolicy.key(seat.code);
    const nearby = nearestThree(seats, seat, scale);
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

export function projectionChanges(floor, current, next, cache) {
  // Session-bound and optional. A retry may have the same revision with a
  // different layout, so reusing a projection requires both to match exactly.
  const prior = cache?.get(floor);
  // Permit correction of a malformed historic numeric code. Only the old
  // comparison set can contain it, never the replacement public record.
  const before = prior && current && prior.revision === current.revision && prior.layout === current.layout
    ? prior.projection : buildProjection(floor, current, false);
  const after = projectFloor(floor, next);
  const changed = new Map();
  for (const [key, value] of after) {
    if (JSON.stringify(before.get(key)) !== JSON.stringify(value)) changed.set(key, value);
  }
  for (const key of before.keys()) if (!after.has(key)) changed.set(key, null);
  if (next) cache?.set(floor, {revision:next.revision, layout:next.layout, projection:after});
  else cache?.delete(floor);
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
