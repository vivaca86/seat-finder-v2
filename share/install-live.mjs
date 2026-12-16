import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const shareDir = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(shareDir);

async function viewerScript() {
  const html = await readFile(path.join(shareDir, "render.html"), "utf8");
  const sources = [...html.matchAll(/<script src="([^"]+)"/g)]
    .map(([, src]) => path.resolve(shareDir, src));
  sources.push(path.join(shareDir, "viewer.js"), path.join(shareDir, "live-map.js"));
  const snippets = await Promise.all(sources.map(source => {
    const relative = path.relative(repo, source);
    if (relative.startsWith("..") || path.isAbsolute(relative) || !relative.endsWith(".js")) throw new Error("Invalid renderer asset");
    return readFile(source, "utf8");
  }));
  // The same renderer order as render.html without an iframe or a script waterfall.
  return '(() => {\n"use strict";\n' + snippets.join("\n;\n") + "\n})();\n";
}

export async function installLiveFallback(output) {
  const live = path.join(output, "live");
  await mkdir(live);
  await mkdir(path.join(output, "assets"));
  for (const name of ["public-lookup.js", "firebase-config.js"]) {
    await copyFile(path.join(repo, name), path.join(live, name));
  }
  async function publish(ext, bytes) {
    const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 20);
    const location = "/assets/viewer-" + digest + "." + ext;
    await writeFile(path.join(output, location), bytes);
    return location;
  }
  return {
    js: await publish("js", await viewerScript()),
    css: await publish("css", await readFile(path.join(shareDir, "viewer.css")))
  };
}
