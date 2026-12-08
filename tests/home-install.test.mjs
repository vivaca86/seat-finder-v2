import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../home-install.js", import.meta.url), "utf8");
const manifest = "https://example.test/seat-finder-v2/manifest.webmanifest";
const android = "Mozilla/5.0 (Linux; Android 14) Chrome/135.0 Mobile Safari/537.36";
const settle = () => new Promise(resolve => setImmediate(resolve));

function browser(options = {}) {
  const window = new EventTarget();
  const display = Object.assign(new EventTarget(), { matches: Boolean(options.display) });
  window.matchMedia = () => display;
  const button = Object.assign(new EventTarget(), { hidden: true, disabled: false });
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  const steps = { replaceChildren(...nodes) { this.text = nodes.map(node => node.textContent).join(" "); } };
  const nodes = { "home-install": button, "home-install-help": dialog, "home-install-steps": steps };
  const document = Object.assign(new EventTarget(), {
    getElementById: id => nodes[id], querySelector: () => ({ href: manifest }), createElement: () => ({})
  });
  const navigator = { userAgent: android, ...options };
  runInNewContext(script, { window, document, navigator, URL });
  return {
    button, dialog, steps, window, display, navigator, document,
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
