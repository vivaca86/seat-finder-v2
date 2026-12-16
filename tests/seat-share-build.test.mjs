import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Script } from "node:vm";
import { build, checkOrigin, loadFloors, readFloors, shareHtml } from "../share/build.mjs";

const records = () => Array.from({ length: 8 }, (_, n) => ({
  floor: String(n + 2), revision: n, layout: '{"seats":[]}'
}));

test("sharing resolves the same normalized code and preserves leading zeroes", () => {
  assert.equal(SeatSharePath.path(" ５ ｎ-０６１ "), "/s/5N061");
  assert.notEqual(SeatSharePath.path("5N061"), SeatSharePath.path("5N61"));
  const code = "5S가/나?#";
  const slug = SeatSharePath.path(code).slice(3);
  assert.match(slug, /^~[\w-]+$/);
  assert.equal(Buffer.from(slug.slice(1), "base64url").toString("utf8"), code);
});

test("incomplete or ambiguous floor data cannot become a share release", () => {
  const incomplete = records().slice(1);
  assert.throws(() => readFloors(incomplete), /누락/);
  const duplicate = records();
  duplicate[0].layout = '{"seats":[{"code":"2N1"},{"code":"2N-1"}]}';
  assert.throws(() => readFloors(duplicate), /중복/);
  const otherFloor = records();
  otherFloor[1].layout = '{"seats":[{"code":"9N1"}]}';
  assert.throws(() => readFloors(otherFloor), /일치/);
  const invalidBackup = records();
  invalidBackup[0].sha256 = "invalid";
  assert.throws(() => readFloors(invalidBackup), /체크섬/);
  const valid = records();
  valid[0].layout = '{"seats":[{"code":"2N01","x":5,"y":8}]}';
  valid[0].sha256 = createHash("sha256").update(valid[0].layout).digest("hex");
  const [floor] = readFloors(valid);
  assert.deepEqual(floor.keys, ["2N01"]);
  assert.deepEqual(floor.raw.seats[0], { code: "2N01", x: 5, y: 8 });
});

test("only a local snapshot can be used for release checks", async () => {
  await assert.rejects(loadFloors(), /--snapshot/);
});

test("a verified snapshot produces generic shells, never a roster or static numbered images", async () => {
  const temporary = await mkdtemp(path.join(tmpdir(), "seat-share-test-"));
  const snapshot = path.join(temporary, "backup.json");
  const out = path.join(temporary, "public");
  try {
    const floors = records().map(({ floor, layout, revision }) => {
      if (floor === "2") layout = '{"seats":[{"code":"2N888","id":"private-spot-test"}]}';
      return { floor, record: { layout, revision }, seatCount: JSON.parse(layout).seats.length,
        sha256: createHash("sha256").update(layout).digest("hex") };
    });
    await writeFile(snapshot, JSON.stringify({ format: "seat-finder-v2-backup", version: 1, floors }));
    await build({ origin: "https://seat.example", out, snapshot });
    assert.deepEqual((await readdir(out)).sort(), ["404.html", "assets", "live", "robots.txt", "s"]);
    assert.deepEqual((await readdir(path.join(out, "live"))).sort(), ["firebase-config.js", "public-lookup.js", "seat.html"]);
    const previews = await readdir(path.join(out, "s"));
    assert.equal(previews.length, 8 * 2 * 120);
    assert.ok(previews.includes("3N1.html"));
    assert.ok(!previews.includes("2N888.html"));
    const assets = await readdir(path.join(out, "assets"));
    assert.deepEqual(assets.map(file => path.extname(file)).sort(), [".css", ".js"]);
    const renderer = await readFile(path.join(out, "assets", assets.find(name => name.endsWith(".js"))), "utf8");
    assert.doesNotThrow(() => new Script(renderer));
    assert.doesNotMatch(renderer, /private-spot-test|2N888|seatReviewCatalog/);
    assert.match(renderer, /\/live\/public-lookup\.js/);
  } finally {
    if (path.dirname(temporary) === tmpdir() && path.basename(temporary).startsWith("seat-share-test-")) {
      await rm(temporary, { recursive: true, force: true });
    }
  }
});

test("the compact preview has an escaped seat title but no public bitmap or roster metadata", () => {
  const origin = checkOrigin("https://seat.example/");
  const code = '5N2"<A>';
  const html = shareHtml({ origin, code, css: "/assets/v.css", js: "/assets/v.js" });
  assert.doesNotMatch(html, /og:(?:image|description)|<img\b|\/maps\/|\.png|seat-map-revision|[?&]r=/);
  const title = "5N2&quot;&lt;A&gt; 좌석 위치보기";
  assert.ok(html.includes('<meta property="og:title" content="' + title + '">'));
  assert.ok(html.includes("<title>" + title + "</title>"));
  const sharedUrl = origin + SeatSharePath.path(code);
  assert.ok(html.includes('<link rel="canonical" href="' + sharedUrl + '">'));
  assert.ok(html.includes('<meta property="og:url" content="' + sharedUrl + '">'));
  assert.ok(html.includes('src="/assets/v.js"'));
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale=1/);
  assert.throws(() => checkOrigin("https://seat.example/editor"), /원점/);
  assert.throws(() => checkOrigin("http://seat.example"), /원점/);
  const fallback = shareHtml({ origin, css: "/assets/v.css", js: "/assets/v.js" });
  assert.match(fallback, /<title>좌석 위치보기<\/title>/);
  assert.doesNotMatch(fallback, /undefined|canonical|og:url/);
});
