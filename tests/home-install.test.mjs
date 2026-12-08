import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../home-install.js", import.meta.url), "utf8");
const manifest = "https://example.test/seat-finder-v2/manifest.webmanifest";
const android = "Mozilla/5.0 (Linux; Android 14) Chrome/135.0 Mobile Safari/537.36";
const settle = () => new Promise(resolve => setImmediate(resolve));
const day = 24 * 60 * 60 * 1000;
const hideKey = "seat-finder.home-install.hide-until.v1";

function browser(options = {}) {
  const window = new EventTarget();
  const stored = options.storage ?? new Map();
  window.localStorage = {
    getItem: key => stored.get(key) ?? null,
    setItem(key, value) { if (options.blockWrites) throw new Error("storage denied"); stored.set(key, value); },
    removeItem: key => stored.delete(key)
  };
  let now = options.now ?? 1800000000000;
  let timerId = 0;
  const timers = new Map();
  window.setTimeout = (callback, delay) => {
    assert.ok(delay > 0 && delay <= 2147483647);
    timers.set(++timerId, { callback, due: now + delay });
    return timerId;
  };
  window.clearTimeout = id => timers.delete(id);
  function advance(ms) {
    const target = now + ms;
    while (timers.size) {
      assert.equal(timers.size, 1);
      const [id, { due, callback }] = timers.entries().next().value;
      if (due > target) break;
      now = due;
      timers.delete(id);
      callback();
    }
    now = target;
  }
  const display = Object.assign(new EventTarget(), { matches: Boolean(options.display) });
  window.matchMedia = () => display;
  const button = Object.assign(new EventTarget(), { hidden: true, disabled: false });
  const ack = Object.assign(new EventTarget(), { hidden: true });
  const ackNote = { hidden: true };
  const reopen = Object.assign(new EventTarget(), { hidden: true, disabled: false });
  const floor = { getClientRects: () => [{}], focus(options) { this.focused = options.preventScroll; } };
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const steps = { replaceChildren(...nodes) { this.text = nodes.map(node => node.textContent).join(" "); } };
  const nodes = { "home-install": button, "home-install-help": dialog, "home-install-steps": steps,
    "home-install-ack": ack, "home-install-ack-note": ackNote, "home-install-reopen": reopen, "floor-toggle": floor };
  const document = Object.assign(new EventTarget(), {
    getElementById: id => nodes[id], querySelector: () => ({ href: manifest }), createElement: () => ({}),
    body: { dataset: { mode: "find" } }
  });
  const navigator = { userAgent: android, ...options };
  runInNewContext(script, { window, document, navigator, URL, Event, Date: class extends Date { static now() { return now; } } });
  return {
    button, dialog, steps, window, display, navigator, document, ack, ackNote, reopen, stored, advance, floor,
    click: () => button.dispatchEvent(new Event("click")),
    native(prompt, userChoice) {
      const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt, userChoice });
      window.dispatchEvent(event);
      return event;
    }
  };
}

test("the home action is mobile-platform only and hidden when launched as an app", () => {
  for (const options of [
    { userAgent: "Windows NT 10.0", maxTouchPoints: 10 }, { platform: "MacIntel", userAgent: "Macintosh" },
    { display: true }, { userAgent: "iPhone", standalone: true }
  ]) assert.equal(browser(options).button.hidden, true);
  for (const options of [
    {}, { userAgent: "iPhone" }, { platform: "MacIntel", userAgent: "Macintosh", maxTouchPoints: 5 },
    { userAgent: "Linux", userAgentData: { platform: "Android" } }
  ]) assert.equal(browser(options).button.hidden, false);
  const b = browser();
  b.display.matches = true;
  b.display.dispatchEvent(new Event("change"));
  assert.equal(b.button.hidden, true);
});

test("each prompt runs once; dismissing does not claim installation or immediately open help", async () => {
  const b = browser();
  let calls = 0;
  const event = b.native(async () => { ++calls; }, Promise.resolve({ outcome: "dismissed" }));
  assert.equal(event.defaultPrevented, true);
  b.click();
  b.click();
  await settle();
  assert.equal(calls, 1);
  assert.equal(b.button.hidden, false);
  assert.equal(b.dialog.open, false);
  b.click();
  assert.equal(b.dialog.open, true);
  b.dialog.close();
  b.native(async () => ({ outcome: "accepted" }));
  b.click();
  await settle();
  assert.equal(b.button.hidden, true);
});

test("manual instructions use the active browser, leave the action available and close on installation", async () => {
  for (const [options, text] of [
    [{ userAgent: android + " SamsungBrowser/28.0" }, /현재 페이지 추가/],
    [{ userAgent: "iPhone Safari" }, /공유/],
    [{ userAgent: "iPhone KAKAOTALK" }, /Safari/],
    [{ userAgent: android + " wv" }, /외부 브라우저/],
    [{}, /Chrome/],
    [{ userAgent: "Android Firefox" }, /브라우저 메뉴/]
  ]) {
    const b = browser(options);
    b.click();
    assert.match(b.steps.text, text);
    assert.equal(b.dialog.open, true);
    assert.equal(b.button.hidden, false);
    b.window.dispatchEvent(new Event("appinstalled"));
    assert.equal(b.dialog.open, false);
    assert.equal(b.button.hidden, true);
  }
  const b = browser();
  b.native(async () => { throw new Error("prompt unavailable"); });
  b.click();
  await settle();
  assert.equal(b.dialog.open, true);
  assert.equal(b.button.hidden, false);
});

test("only this web app matches, including after a stale detection response or uninstall", async () => {
  let finishFirst;
  const b = browser({ getInstalledRelatedApps: () => new Promise(resolve => { finishFirst = resolve; }) });
  const own = { platform: "webapp", url: manifest };
  b.navigator.getInstalledRelatedApps = async () => [
    { platform: "play", url: manifest }, { platform: "webapp", url: "/other/manifest.webmanifest" },
    { platform: "webapp", id: "/" }, { platform: "webapp", url: "https://[" }
  ];
  b.window.dispatchEvent(new Event("pageshow"));
  await settle();
  finishFirst([own]);
  await settle();
  assert.equal(b.button.hidden, false);
  for (const related of [own, { platform: "webapp", id: "/seat-finder-v2/" }]) {
    b.navigator.getInstalledRelatedApps = async () => [related];
    b.window.dispatchEvent(new Event("pageshow"));
    await settle();
    assert.equal(b.button.hidden, true);
  }
  b.navigator.getInstalledRelatedApps = async () => [];
  b.document.visibilityState = "visible";
  b.document.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.equal(b.button.hidden, false);
});

test("only acknowledging a manual guide hides its header for 30 days; reopening never renews it", () => {
  const b = browser({ userAgent: "iPhone" });
  const changed = [];
  b.document.addEventListener("home-install-recoverychange", () => changed.push(b.reopen.hidden));
  b.click();
  assert.equal(b.ack.hidden, false);
  assert.equal(b.ackNote.hidden, false);
  b.dialog.close();
  assert.equal(b.stored.size, 0);
  b.click();
  b.ack.dispatchEvent(new Event("click"));
  assert.equal(b.dialog.open, false);
  assert.equal(b.floor.focused, true);
  assert.equal(b.stored.get(hideKey), String(1800000000000 + 30 * day));
  assert.deepEqual([b.button.hidden, b.reopen.hidden, b.ack.hidden, b.ackNote.hidden], [true, false, true, true]);
  b.advance(27 * day);
  b.reopen.dispatchEvent(new Event("click"));
  assert.equal(b.dialog.open, true);
  assert.equal(b.ack.hidden, true);
  assert.equal(b.ackNote.hidden, true);
  b.advance(3 * day);
  assert.equal(b.dialog.open, true);
  b.dialog.close();
  assert.equal(b.button.hidden, false);
  assert.equal(b.reopen.hidden, true);
  assert.equal(b.stored.has(hideKey), false);
  assert.deepEqual(changed, [false, true]);
});

test("the manual preference survives reload, syncs tabs and falls back to tab memory if storage writes fail", () => {
  const first = browser();
  const second = browser({ storage: first.stored });
  first.stored.set("seat-record", "untouched");
  first.click();
  first.ack.dispatchEvent(new Event("click"));
  second.window.dispatchEvent(Object.assign(new Event("storage"), { key: "other" }));
  assert.equal(second.button.hidden, false);
  second.window.dispatchEvent(Object.assign(new Event("storage"), { key: hideKey }));
  assert.equal(second.reopen.hidden, false);
  assert.equal(browser({ storage: first.stored }).reopen.hidden, false);
  first.stored.delete(hideKey);
  second.document.visibilityState = "visible";
  second.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(second.reopen.hidden, true);
  assert.equal(first.stored.get("seat-record"), "untouched");
  for (const bad of ["NaN", "-7", "1000", String(1800000000000 + 31 * day)]) {
    first.stored.set(hideKey, bad);
    assert.equal(browser({ storage: first.stored }).button.hidden, false);
  }
  const privateTab = browser({ blockWrites: true });
  privateTab.click();
  privateTab.ack.dispatchEvent(new Event("click"));
  privateTab.window.dispatchEvent(new Event("pageshow"));
  assert.equal(privateTab.reopen.hidden, false);
  privateTab.advance(30 * day);
  assert.equal(privateTab.reopen.hidden, true);
});

test("reliable absence, query rejection and a confirmed removal keep detection separate from manual preference", async () => {
  const b = browser({ getInstalledRelatedApps: async () => [] });
  await settle();
  b.click();
  assert.equal(b.ack.hidden, true);
  b.navigator.getInstalledRelatedApps = async () => { throw new Error("restricted"); };
  b.window.dispatchEvent(new Event("pageshow"));
  await settle();
  assert.equal(b.ack.hidden, false);
  assert.equal(b.ackNote.hidden, false);
  b.ack.dispatchEvent(new Event("click"));
  b.navigator.getInstalledRelatedApps = async () => [];
  b.window.dispatchEvent(new Event("pageshow"));
  await settle();
  assert.equal(b.reopen.hidden, false);
  let prompts = 0;
  b.native(async () => { ++prompts; return { outcome: "dismissed" }; });
  b.reopen.dispatchEvent(new Event("click"));
  await settle();
  assert.equal(prompts, 1);
  assert.equal(b.dialog.open, false);
  assert.equal(b.reopen.hidden, false);
  b.document.body.dataset.mode = "register";
  b.reopen.dispatchEvent(new Event("click"));
  assert.equal(b.dialog.open, false);
  b.document.body.dataset.mode = "find";
  b.display.matches = true;
  b.display.dispatchEvent(new Event("change"));
  assert.equal(b.reopen.hidden, true);
  b.display.matches = false;
  b.navigator.getInstalledRelatedApps = async () => [{ platform: "webapp", url: manifest }];
  b.display.dispatchEvent(new Event("change"));
  await settle();
  assert.deepEqual([b.button.hidden, b.reopen.hidden, b.stored.has(hideKey)], [true, true, false]);
  b.navigator.getInstalledRelatedApps = async () => [];
  b.window.dispatchEvent(new Event("pageshow"));
  await settle();
  assert.deepEqual([b.button.hidden, b.reopen.hidden], [false, true]);
});
