import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../layout-editor.js", import.meta.url), "utf8");

function toolbarFixture(maxTouchPoints = 0) {
  const toolbar = new EventTarget();
  const registerForm = new EventTarget();
  const summary = new EventTarget();
  const quickGroup = new EventTarget();
  quickGroup.closest = () => quickGroup;
  quickGroup.contains = node => node === quickGroup;
  const controls = { "layout-toolbar": toolbar, "layout-quick-group": quickGroup };
  const documentEvents = {};
  const button = { closest: () => button, contains: node => node === button };
  summary.contains = node => node === summary;
  let hit = button;
  const isTouch = runInNewContext(source + "\nbindMapToolbarTouchButtons(); touchRotationClick", {
    document: {
      getElementById: id => controls[id] ?? null,
      querySelector: selector => selector === "#editor-more > summary" ? summary : null,
      addEventListener: (type, handler) => { documentEvents[type] = handler; },
      elementFromPoint: () => hit
    },
    ui: { registerForm }, photoUI: { tools: new EventTarget() }, performance: { now: () => 10 },
    matchMedia: () => ({ matches: true }), navigator: { maxTouchPoints }
  });
  const pointer = (type, pointerType, extras = {}, surface = toolbar, target = surface === toolbar ? button : surface) => {
    const event = Object.assign(new Event(type), {
      pointerType, pointerId: 1, isPrimary: true, button: 0, clientX: 30, clientY: 40, ...extras
    });
    hit = target;
    Object.defineProperty(event, "target", { value: hit });
    if (type === "pointerdown") documentEvents.pointerdown(event);
    surface.dispatchEvent(event);
  };
  return { button, summary, quickGroup, registerForm, isTouch, pointer, documentEvents };
}

test("after panning, one tap saves or cancels the seat form once even when the native click targets the other button", () => {
  const { registerForm, pointer, documentEvents } = toolbarFixture();
  const activations = [];
  function control(name) {
    return { closest() { return this; }, contains(node) { return node === this; }, click() { activations.push(name); } };
  }
  const save = control("save"), cancel = control("cancel");
  for (const [button, afterReflow] of [[save, cancel], [cancel, save]]) {
    documentEvents.pointerdown({}); // Preceding gesture on the map.
    pointer("pointerdown", "touch", {}, registerForm, button);
    pointer("pointerup", "touch", {}, registerForm, button);
    let prevented = false;
    documentEvents.click({ isTrusted: true, detail: 1, target: afterReflow,
      preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
    if (!prevented) afterReflow.click();
  }
  assert.deepEqual(activations, ["save", "cancel"]);
  const input = { closest: () => null };
  pointer("pointerdown", "touch", {}, registerForm, input);
  pointer("pointerup", "touch", {}, registerForm, input);
  documentEvents.click({ isTrusted: true, detail: 1, target: input,
    preventDefault() { assert.fail("a tap on the number field must keep its native activation"); } });
});

test("a touch on the mobile selection header groups once even when the shortcut disappears on save", () => {
  const { quickGroup, pointer, documentEvents } = toolbarFixture();
  let saves = 0;
  quickGroup.click = () => { saves++; quickGroup.disabled = true; };
  pointer("pointerdown", "touch", {}, quickGroup);
  pointer("pointerup", "touch", {}, quickGroup);
  let suppressed = false;
  documentEvents.click({ isTrusted: true, detail: 1, preventDefault() { suppressed = true; }, stopImmediatePropagation() {} });
  assert.equal(saves, 1);
  assert.equal(suppressed, true);
});

test("a forwarded touch or pen identifies only its button while clicking, even when WebKit reports no touch points", () => {
  const { button, isTouch, pointer, documentEvents } = toolbarFixture();
  const activations = [];
  const synthetic = { isTrusted: false, currentTarget: button };
  button.click = () => {
    activations.push(isTouch(synthetic));
    assert.equal(isTouch({ ...synthetic, currentTarget: {} }), false);
  };
  for (const type of ["touch", "pen"]) {
    pointer("pointerdown", type);
    pointer("pointerup", type);
    let prevented = false, stopped = false;
    // WebKit can retarget to another control 15 px away after the toolbar reflows.
    documentEvents.click({ isTrusted: true, detail: 1, pointerType: "mouse", target: {}, clientX: 30, clientY: 25,
      preventDefault() { prevented = true; }, stopImmediatePropagation() { stopped = true; } });
    assert.equal(prevented && stopped, true);
    assert.equal(isTouch(synthetic), false);
  }
  assert.deepEqual(activations, [true, true]);
  pointer("pointerdown", "touch");
  pointer("pointerup", "touch");
  pointer("pointerdown", "mouse");
  documentEvents.click({ isTrusted: true, detail: 1, pointerType: "mouse", clientX: 30, clientY: 40,
    preventDefault() { assert.fail("a fresh mouse press must reach its control"); } });
});

test("keyboard, mouse and unrelated programmatic clicks on a hybrid device keep their ordinary rotation", () => {
  const { button, isTouch, pointer } = toolbarFixture(5);
  button.click = () => assert.fail("only a completed primary touch or pen tap should forward");
  for (const pointerType of ["mouse", "", undefined]) {
    assert.equal(isTouch({ isTrusted: true, detail: 0, currentTarget: button, pointerType }), false);
  }
  assert.equal(isTouch({ isTrusted: false, currentTarget: button }), false);
  for (const pointerType of ["touch", "pen"]) {
    assert.equal(isTouch({ isTrusted: true, pointerType, currentTarget: button }), true);
  }
  pointer("pointerdown", "mouse"); pointer("pointerup", "mouse");
  pointer("pointerdown", "pen", { button: 2 }); pointer("pointerup", "pen");
  pointer("pointerdown", "touch"); pointer("pointercancel", "touch"); pointer("pointerup", "touch");
  pointer("pointerdown", "touch"); pointer("pointerup", "touch", { clientX: 60 });
});

test("the editor tools summary opens on the first tap after a drag and ignores the matching native click", () => {
  const { summary, pointer, documentEvents } = toolbarFixture();
  let open = false;
  summary.click = () => { open = !open; };
  const nativeClick = detail => {
    let prevented = false;
    documentEvents.click({ isTrusted: true, detail, clientX: 30, clientY: 40,
      preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
    if (!prevented) summary.click();
  };
  // The map's preceding drag does not provide a matching toolbar tap.
  documentEvents.pointerdown({});
  pointer("pointerdown", "touch", {}, summary);
  pointer("pointerup", "touch", {}, summary);
  assert.equal(open, true);
  nativeClick(1);
  assert.equal(open, true);
  nativeClick(0);
  assert.equal(open, false);
});
