import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source = readFileSync(new URL("../floor-objects.js", import.meta.url), "utf8");
const { FloorParts, objectFloor, paintFloorLabel, commonSpaceInk } = runInNewContext(source +
  "\n({ FloorParts, objectFloor, paintFloorLabel, commonSpaceInk })", { deskProfiles: {} });

test("room styling follows restored furniture IDs without depending on array order or new saved fields", () => {
  const template = new FloorParts();
  template.room("booth", 20, 20, 27, 32);
  template.room("service", 200, 200, 60, 80);
  const restored = JSON.parse(JSON.stringify(template.items)).reverse();
  const initial = JSON.stringify(restored);
  const plan = objectFloor({ frame: { x: 0, y: 0, width: 620, height: 620 },
    objects: template.items, roomUses: template.roomUses });
  const fills = [];
  const ctx = { save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, beginPath() {},
    rect() {}, clip() {}, fillRect() {}, strokeRect() {}, roundRect() {}, stroke() {},
    fill() { fills.push(this.fillStyle); } };
  plan.draw(ctx, [], restored);
  assert.deepEqual(fills, [commonSpaceInk.service, commonSpaceInk.booth]);
  assert.equal(JSON.stringify(restored), initial);
  assert.ok(restored.every(object => !Object.hasOwn(object, "roomUse")));
});

test("the hall name fits between lift banks at phone fit and zoom with the floor turned 90 degrees", () => {
  const hall = { label: "엘리베이터 홀", x: 0, y: 0, width: 100, height: 28, rotation: 0 };
  for (const zoom of [.6, 2.5, 4]) {
    const lines = [];
    const ctx = { save() {}, restore() {}, translate() {}, rotate() {}, setTransform() {},
      getTransform: () => ({ a: 0, b: zoom, c: -zoom, d: 0, e: 0, f: 0 }),
      measureText: text => ({ width: [...text].length * 100 }),
      fillText(text, x, y) {
        const size = Number(this.font.match(/([\d.]+)px/)[1]);
        assert.ok(Math.abs(x) + text.length * size / 2 <= hall.height / 2);
        assert.ok(Math.abs(y) + size / 2 <= hall.width / 2);
        lines.push(text);
      } };
    paintFloorLabel(ctx, hall, zoom);
    assert.ok(lines.length);
    assert.match(lines.join(""), /^(승강기|엘리베이터)\s?홀$/);
  }
});
