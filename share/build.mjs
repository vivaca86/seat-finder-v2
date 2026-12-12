import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile, writeFile, readdir, mkdir, mkdtemp, rmdir, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import "../seat-share-path.js";

const shareDir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(shareDir);
const floorIds = ["2", "3", "4", "5", "6", "7", "8", "9"];
const liveUrl = "https://firestore.googleapis.com/v1/projects/vivaca-seat-finder-v2/databases/(default)/documents/sites/seat-finder/floors";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const run = promisify(execFile);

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
  if (snapshot) {
    const data = JSON.parse(await readFile(snapshot, "utf8"));
    if (data.format !== "seat-finder-v2-backup" || data.version !== 1) throw new Error("지원하지 않는 백업 형식입니다.");
    return readFloors(data.floors.map(({ floor, record, seatCount, sha256 }) => {
      if (typeof sha256 !== "string" || !Number.isInteger(seatCount)) throw new Error(`${floor}층 백업 정보가 없습니다.`);
      return { floor, layout: record.layout, revision: record.revision, seatCount, sha256 };
    }));
  }
  const records = [];
  const url = new URL(liveUrl);
  url.searchParams.set("pageSize", "100");
  url.searchParams.append("mask.fieldPaths", "layout");
  url.searchParams.append("mask.fieldPaths", "revision");
  do {
    const response = await fetch(url, { signal: AbortSignal.timeout(45_000) });
    if (!response.ok) throw new Error("좌석 데이터 읽기 실패: HTTP " + response.status);
    const data = await response.json();
    for (const doc of data.documents ?? []) {
      records.push({ floor: doc.name.split("/").at(-1), layout: doc.fields?.layout?.stringValue, revision: Number(doc.fields?.revision?.integerValue) });
    }
    if (!data.nextPageToken) break;
    url.searchParams.set("pageToken", data.nextPageToken);
  } while (true);
  return readFloors(records);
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

export function shareHtml({ origin, code, image, width, height, css, js, revision }) {
  const title = escape(code) + " 좌석 위치";
  const alt = escape(code) + " 좌석이 표시된 " + escape(code[0]) + "층 전체 지도";
  const canonical = escape(SeatSharePath.url(origin, code, revision));
  const source = escape(origin + image);
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="canonical" href="${canonical}">
<meta name="robots" content="noindex, noarchive">
<meta name="seat-map-revision" content="${escape(revision)}">
<meta property="og:type" content="website"><meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${title}"><meta property="og:url" content="${canonical}">
<meta property="og:description" content="${alt}">
<meta property="og:image" content="${source}"><meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${width}"><meta property="og:image:height" content="${height}"><meta property="og:image:alt" content="${alt}">
<link rel="stylesheet" href="${escape(css)}"><script defer src="${escape(js)}"></script><script defer src="/live/map.js"></script>
</head><body><main><img src="${escape(image)}" width="${width}" height="${height}" alt="${alt}" draggable="false"></main></body></html>
`;
}

// The renderer only consumes the checkout's HTML and map JavaScript on loopback.
async function startRendererServer() {
  const server = createServer(async (req, res) => {
    try {
      const name = new URL(req.url, "http://localhost").pathname.slice(1);
      if (req.method !== "GET" || !/^(?:[\w-]+\.js|assets\/[\w-]+\.js|share\/render\.(?:html|js))$/.test(name)) {
        res.writeHead(404).end();
        return;
      }
      const bytes = await readFile(path.join(repo, name));
      res.writeHead(200, { "content-type": name.endsWith(".html") ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8" }).end(bytes);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

async function writeViewerAsset(output, extension) {
  const bytes = await readFile(path.join(shareDir, "viewer." + extension));
  const asset = "/assets/viewer-" + hash(bytes).slice(0, 20) + "." + extension;
  await writeFile(path.join(output, asset), bytes);
  return asset;
}

// A renderer process can disappear under memory pressure without settling evaluate().
async function withDeadline(job) {
  let timer;
  try {
    return await Promise.race([job, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("지도 렌더러 시간 초과")), 30_000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function renderBatch({ chromium, url, floor, batch, origin, css, js, output }) {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--disable-accelerated-2d-canvas"]
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    await page.goto(url + "/share/render.html");
    const rendered = await withDeadline(page.evaluate(async ({ number, raw }) => await window.prepareShareFloor(number, raw), { number: floor.floor, raw: floor.raw }));
    const roster = new Set(rendered);
    if (rendered.length !== floor.keys.length || floor.keys.some(key => !roster.has(key))) {
      throw new Error(`${floor.floor}층 지도와 원본 좌석 목록이 다릅니다.`);
    }
    const pending = [];
    for (const code of batch) {
      const base64 = await withDeadline(page.evaluate(async code => {
        const canvas = await window.renderShareSeat(code);
        return canvas.toDataURL("image/png").split(",")[1];
      }, code));
      const source = path.join(output, "maps", SeatSharePath.path(code).slice(3) + ".tmp");
      await writeFile(source, Buffer.from(base64, "base64"), { flag: "wx" });
      pending.push({ code, source });
    }
    const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
    await run(python, [path.join(shareDir, "pack-png.py"), ...pending.map(item => item.source)]);
    for (const { code, source } of pending) {
      const bitmap = await readFile(source);
      const image = "/maps/" + hash(bitmap) + ".png";
      // Read dimensions from the final PNG's IHDR so the preview and HTML match its actual pixels.
      const width = bitmap.readUInt32BE(16);
      const height = bitmap.readUInt32BE(20);
      const html = shareHtml({ origin, code, image, width, height, css, js, revision: floor.revision });
      await Promise.all([
        rename(source, path.join(output, image)),
        writeFile(path.join(output, SeatSharePath.path(code) + ".html"), html, { flag: "wx" })
      ]);
    }
  } finally {
    await browser.close();
  }
}

async function renderAll(floors, origin, output) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");
  await Promise.all(["assets", "maps", "s"].map(dir => mkdir(path.join(output, dir))));
  const [css, js] = await Promise.all(["css", "js"].map(ext => writeViewerAsset(output, ext)));
  const { server, url } = await startRendererServer();
  try {
    for (const floor of floors) {
      // Recycle raster surfaces, browser caches, and protocol buffers on constrained hosts.
      const batchSize = 40;
      for (let start = 0; start < floor.keys.length; start += batchSize) {
        const batch = floor.keys.slice(start, start + batchSize);
        await renderBatch({ chromium, url, floor, batch, origin, css, js, output });
      }
      console.log(`${floor.floor}층 공유 지도 ${floor.keys.length}장 생성`);
    }
  } finally {
    server.close();
  }
  const { installLiveFallback } = await import("./install-live.mjs");
  await installLiveFallback(output, { css, js, origin });
  await writeFile(path.join(output, "robots.txt"), "User-agent: *\nDisallow:\n");
  await writeFile(path.join(output, "404.html"), '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>좌석을 찾을 수 없습니다</title><p>공유된 좌석을 찾을 수 없습니다. 좌석 번호와 주소를 확인해 주세요.</p></html>\n');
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
  const floors = await loadFloors(snapshot);
  await mkdir(path.dirname(out), { recursive: true });
  const stage = await mkdtemp(path.join(path.dirname(out), ".share-build-"));
  try {
    await renderAll(floors, origin, stage);
    if (existing) await rmdir(out);
    await rename(stage, out);
  } catch (error) {
    // Stage is an exclusive temporary directory created under the destination's parent.
    await rm(stage, { recursive: true, force: true });
    throw error;
  }
  console.log(`${floors.reduce((sum, floor) => sum + floor.keys.length, 0)}석 공유 사이트 생성 완료: ${out}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { origin: { type: "string" }, out: { type: "string" }, snapshot: { type: "string" } } });
  await build(values);
}
