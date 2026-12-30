import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, mkdir, mkdtemp, rmdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { installLiveFallback } from "./install-live.mjs";
import "../seat-share-path.js";
import "../seat-code-policy.js";

const floorIds = ["2", "3", "4", "5", "6", "7", "8", "9"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

export function readFloors(records) {
  const floors = new Map();
  for (const record of records) {
    const { floor, layout, revision, sha256, seatCount } = record;
    if (floors.has(floor) || !floorIds.includes(floor) || typeof layout !== "string" || !Number.isSafeInteger(revision) || revision < 0) {
      throw new Error(`잘못되거나 중복된 층 기록: ${floor}`);
    }
    if (sha256 !== undefined && sha256 !== hash(layout)) throw new Error(`${floor}층 백업 체크섬이 다릅니다.`);
    const raw = JSON.parse(layout);
    if (!Array.isArray(raw.seats) || (seatCount !== undefined && seatCount !== raw.seats.length)) {
      throw new Error(`${floor}층 좌석 개수를 확인할 수 없습니다.`);
    }
    const keys = raw.seats.map(seat => {
      if (typeof seat?.code !== "string") throw new Error(`${floor}층에 좌석 번호가 없습니다.`);
      const key = SeatSharePath.key(seat.code);
      if (!key.startsWith(floor)) throw new Error(`${floor}층과 좌석 번호가 일치하지 않습니다: ${key}`);
      if (seat.zone !== undefined && SeatCodePolicy.error(floor, seat)) {
        throw new Error(floor + "층 좌석의 층 또는 구역이 일치하지 않습니다.");
      }
      SeatSharePath.path(key);
      return key;
    });
    if (new Set(keys).size !== keys.length) throw new Error(`${floor}층에 중복된 좌석 번호가 있습니다.`);
    floors.set(floor, { floor, raw, keys, revision });
  }
  const missing = floorIds.filter(id => !floors.has(id));
  if (missing.length) throw new Error("누락된 층: " + missing.join(", "));
  return floorIds.map(id => floors.get(id));
}

export async function loadFloors(snapshot) {
  if (!snapshot) throw new Error("좌석 검증에는 --snapshot 백업 파일이 필요합니다.");
  const data = JSON.parse(await readFile(snapshot, "utf8"));
  if (data.format !== "seat-finder-v2-backup" || data.version !== 1) throw new Error("지원하지 않는 백업 형식입니다.");
  return readFloors(data.floors.map(({ floor, record, seatCount, sha256 }) => {
    if (typeof sha256 !== "string" || !Number.isInteger(seatCount)) throw new Error(`${floor}층 백업 정보가 없습니다.`);
    return { floor, layout: record.layout, revision: record.revision, seatCount, sha256 };
  }));
}

export function checkOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.href !== url.origin + "/") {
    throw new Error("--origin에는 공유 사이트의 HTTPS 원점 주소를 입력하세요.");
  }
  return url.origin;
}

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);

export function shareHtml({ origin, code, css, js }) {
  const title = (code ? escape(code) + " " : "") + "좌석 위치보기";
  const canonical = code && escape(origin + SeatSharePath.path(code));
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="robots" content="noindex, noarchive">
<meta property="og:type" content="website"><meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${title}">
${canonical ? `<link rel="canonical" href="${canonical}"><meta property="og:url" content="${canonical}">` : ""}
<link rel="stylesheet" href="${escape(css)}"><script defer src="${escape(js)}"></script>
</head><body><main aria-busy="true"><p role="status">좌석 지도를 불러오는 중입니다.</p></main></body></html>
`;
}

// Kakao's link preview reads HTML without executing JS. Give every code in a
// fixed range the same title template, including vacant floors and missing codes.
// No route, response header or content in this output depends on the roster.
async function buildShells(origin, output) {
  const assets = await installLiveFallback(output);
  const shell = code => shareHtml({ origin, code, ...assets });
  await writeFile(path.join(output, "live/seat.html"), shell());
  await mkdir(path.join(output, "s"));
  for (const floor of floorIds) {
    for (const side of ["N", "S"]) {
      for (let first = 1; first <= 120; first += 20) {
        await Promise.all(Array.from({ length: 20 }, (_, i) => {
          const code = floor + side + (first + i);
          return writeFile(path.join(output, "s", code + ".html"), shell(code), { flag: "wx" });
        }));
      }
    }
  }
  await writeFile(path.join(output, "robots.txt"), "User-agent: *\nDisallow:\n");
  await writeFile(path.join(output, "404.html"), '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>좌석 위치보기</title><p>공유된 좌석 위치 링크를 다시 열어 주세요.</p></html>\n');
}

export async function build({ origin, out, snapshot }) {
  origin = checkOrigin(origin);
  if (!out) throw new Error("--out 출력 폴더를 지정하세요.");
  out = path.resolve(out);
  const existing = await readdir(out).catch(error => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (existing?.length) throw new Error("--out에는 새 폴더 또는 빈 폴더를 지정하세요.");
  if (snapshot) {
    const floors = await loadFloors(snapshot);
    console.log(`로컬 백업 ${floors.reduce((sum, floor) => sum + floor.keys.length, 0)}석 검증 완료`);
  }
  const parent = path.dirname(out);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(path.join(parent, ".share-build-"));
  try {
    await buildShells(origin, stage);
    if (existing) await rmdir(out);
    await rename(stage, out);
  } catch (error) {
    if (path.dirname(stage) === parent && /^\.share-build-[A-Za-z0-9]{6}$/.test(path.basename(stage))) {
      await rm(stage, { recursive: true, force: true });
    }
    throw error;
  }
  console.log(`공유 사이트 생성 완료: ${out}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { origin: { type: "string" }, out: { type: "string" }, snapshot: { type: "string" } } });
  await build(values);
}
