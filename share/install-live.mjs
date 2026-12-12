import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const shareDir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(shareDir);

export async function installLiveFallback(output, { css, js }) {
  const live = path.join(output, "live");
  const renderer = await readFile(path.join(shareDir, "render.html"), "utf8");
  const sources = [...renderer.matchAll(/<script src="([^"]+)"/g)]
    .map(([, src]) => path.resolve(shareDir, src));
  // Reuse the same renderer and load order for newly shared seats and the static previews.
  const renderFiles = [path.join(shareDir, "render.html"), ...sources];
  for (const source of renderFiles) {
    const relative = path.relative(repo, source);
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Invalid renderer asset");
    const dest = path.join(live, relative);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(source, dest);
  }
  await copyFile(path.join(shareDir, "live-map.js"), path.join(live, "map.js"));
  await writeFile(path.join(live, "seat.html"), `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, noarchive"><title>좌석 위치보기</title>
<meta property="og:title" content="좌석 위치보기"><meta property="og:type" content="website">
<link rel="stylesheet" href="${css}"><script src="${js}" defer></script>
<script src="/live/map.js" defer></script></head><body>
<main aria-busy="true"><img hidden style="display:none" alt="좌석 위치" draggable="false">
<p role="status">좌석 지도를 불러오는 중입니다.</p></main></body></html>\n`);
}
