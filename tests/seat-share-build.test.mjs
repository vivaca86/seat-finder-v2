import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { checkOrigin, readFloors, shareHtml } from "../share/build.mjs";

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

test("Kakao HTML declares the same standalone bitmap as its only displayed image", () => {
  const origin = checkOrigin("https://seat.example/");
  const image = "/maps/a.png";
  const html = shareHtml({ origin, code: '5N2"<A>', image, width: 1600, height: 1600, css: "/assets/v.css", js: "/assets/v.js", revision: 151 });
  assert.match(html, /<meta property="og:image" content="https:\/\/seat.example\/maps\/a.png">/);
  assert.match(html, /<img src="\/maps\/a.png"/);
  assert.match(html, /<meta name="seat-map-revision" content="151">/);
  assert.match(html, /<meta property="og:image:width" content="1600">/);
  assert.match(html, /<img [^>]*width="1600" height="1600"/);
  const sharedUrl = SeatSharePath.url(origin, '5N2"<A>', 151).replaceAll("&", "&amp;");
  assert.ok(html.includes(`<link rel="canonical" href="${sharedUrl}">`));
  assert.ok(html.includes(`<meta property="og:url" content="${sharedUrl}">`));
  assert.match(html, /<title>5N2&quot;&lt;A&gt; 좌석 위치<\/title>/);
  assert.equal(html.match(/<img\s/g).length, 1);
  assert.doesNotMatch(html, /user-scalable=no|maximum-scale=1/);
  assert.throws(() => checkOrigin("https://seat.example/editor"), /원점/);
  assert.throws(() => checkOrigin("http://seat.example"), /원점/);
});
