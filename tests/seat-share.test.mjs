import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../seat-share.js", import.meta.url), "utf8");
const route = readFileSync(new URL("../seat-share-path.js", import.meta.url), "utf8");

function fixture({ writeText, legacyCopy = false } = {}) {
  const document = { activeElement: null, execCommand: command => command === "copy" && legacyCopy };
  const elements = new Map();
  function element(id) {
    if (elements.has(id)) return elements.get(id);
    const target = {
      hidden: true, value: "", textContent: "",
      querySelector: selector => element(id + selector),
      setAttribute(name, value) { this[name] = value; },
      addEventListener(event, handler) { this[event] = handler; },
      focus() { document.activeElement = this; },
      select() { this.selected = true; },
      setSelectionRange(start, end, direction) {
        Object.assign(this, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
      }
    };
    elements.set(id, target);
    return target;
  }
  document.getElementById = element;
  const share = runInNewContext(route + "\n" + source + "\nseatShare", {
    document, URL, TextEncoder, btoa, navigator: { clipboard: { writeText } }, setTimeout() {}, clearTimeout() {}
  });
  return { share, document, element, button: element("copy-seat-link"), status: element("seat-share-status") };
}

test("copy uses the selected saved number and retains leading zeros", async () => {
  const writes = [];
  const { share, button, status } = fixture({ writeText: async url => writes.push(url) });
  await button.click();
  assert.deepEqual(writes, []);
  share.setSeat({ code: "8N007" });
  assert.equal(button.hidden, false);
  await button.click();
  assert.deepEqual(writes, ["https://seat-location-map.web.app/s/8N007?r=0"]);
  assert.match(status.textContent, /8N007.*복사했습니다/);
  share.setSeat({ code: "8N007" }, 12);
  await button.click();
  assert.equal(writes.at(-1), "https://seat-location-map.web.app/s/8N007?r=12");
  share.setSeat(null);
  assert.equal(button.hidden, true);
  assert.equal(status.textContent, "");
  share.setSeat({ code: "legacy" }, 20);
  assert.equal(button.hidden, true);
  await button.click();
  assert.equal(writes.length, 2);
});

test("a rejected clipboard permission falls back and restores the search field and its caret", async () => {
  const { share, element, document, button, status } = fixture({
    writeText: async () => { throw Error("permission"); }, legacyCopy: true
  });
  const search = element("search-code");
  search.focus();
  search.setSelectionRange(1, 3, "backward");
  share.setSeat({ code: "5N61" });
  await button.click();
  assert.equal(document.activeElement, search);
  assert.deepEqual([search.selectionStart, search.selectionEnd, search.selectionDirection], [1, 3, "backward"]);
  assert.equal(element("seat-share-manual").hidden, true);
  assert.match(status.textContent, /5N61.*복사했습니다/);
});

test("blocked clipboard exposes the exact link for manual copying and clears it on reselection", async () => {
  const { share, button, status, element } = fixture();
  share.setSeat({ code: "5N61" }, 20);
  await button.click();
  assert.equal(element("seat-share-address").value, "https://seat-location-map.web.app/s/5N61?r=20");
  assert.equal(element("seat-share-address").selected, true);
  assert.equal(element("seat-share-manual").hidden, false);
  assert.doesNotMatch(status.textContent, /복사했습니다/);
  share.setSeat({ code: "5N62" });
  assert.equal(element("seat-share-manual").hidden, true);
  assert.equal(element("seat-share-address").value, "");
});

test("a delayed clipboard rejection cannot act on a newly selected seat", async () => {
  let reject;
  const { share, button, status, element } = fixture({ writeText: () => new Promise((_, fail) => { reject = fail; }) });
  share.setSeat({ code: "5N61" });
  const pending = button.click();
  share.setSeat({ code: "5N62" });
  reject(Error("permission"));
  await pending;
  assert.equal(element("seat-share-manual").hidden, true);
  assert.equal(status.textContent, "");
  assert.match(button["aria-label"], /5N62/);
});

async function openSharedLink(href, lookup = code => ({ floor: code[0], layout: { seats: [{ code }] } })) {
  const viewer = readFileSync(new URL("../share/live-map.js", import.meta.url), "utf8");
  const location = new URL(href, "https://seat.example");
  const reads = [], rendered = [];
  const message = { replaceWith(image) { this.image = image; } };
  const main = { querySelector: () => message, removeAttribute(name) { this.removed = name; } };
  const document = { querySelector: () => main };
  const show = runInNewContext(route + "\n" + viewer.split("showSharedSeat(location.pathname,")[0] + "\nshowSharedSeat", {
    atob, TextDecoder, location, document, URL: { createObjectURL: () => "blob:map" },
    mapImage: { decode() {} }, prepareShareFloor() {},
    renderShareSeat(code) {
      rendered.push(code);
      return { toBlob(callback) { callback({}); } };
    }
  });
  await show(location.pathname, async code => {
    reads.push(code);
    return lookup(code);
  });
  assert.equal(main.removed, "aria-busy");
  return { reads, rendered, message, document };
}

test("previous revisions and encoded links each resolve exactly one seat from the protected lookup", async () => {
  for (const suffix of ["?r=0", "?r=21", "?view=full&v=19", "?v=21", "", "/"]) {
    const { reads, rendered, message, document } = await openSharedLink("/s/5N061" + suffix);
    assert.deepEqual(reads, ["5N061"]);
    assert.deepEqual(rendered, ["5N061"]);
    assert.equal(message.image.alt, "5N061 좌석 위치");
    assert.equal(document.title, "5N061 좌석 위치보기");
  }
  const code = "5S가/나?#";
  const { reads, rendered } = await openSharedLink("/s/~" + Buffer.from(code).toString("base64url"));
  assert.deepEqual(reads, [code]);
  assert.deepEqual(rendered, [code]);
});

test("invalid routes, mismatches and missing or extra seats never produce an image", async () => {
  for (const bad of ["/s/invalid", "/s/5N", "/s/5N61/bad", "/s/~_"]) {
    const { reads, rendered } = await openSharedLink(bad);
    assert.deepEqual(reads, []);
    assert.deepEqual(rendered, []);
  }
  for (const result of [null, { floor: "5", layout: { seats: [] } },
    { floor: "4", layout: { seats: [{ code: "5N61" }] } },
    { floor: "5", layout: { seats: [{ code: "5N62" }] } },
    { floor: "5", layout: { seats: [{ code: "5N61" }, { code: "5N62" }] } }]) {
    const { reads, rendered, message } = await openSharedLink("/s/5N61", () => result);
    assert.deepEqual(reads, ["5N61"]);
    assert.deepEqual(rendered, []);
    assert.ok(message.textContent);
  }
});

test("quota errors never fall back to an old image or retry a lookup", async () => {
  for (const code of ["rate-limited", "resource-exhausted"]) {
    const { reads, rendered, message } = await openSharedLink("/s/5N61?v=91", () => {
      throw Object.assign(new Error("quota"), { code });
    });
    assert.deepEqual(reads, ["5N61"]);
    assert.deepEqual(rendered, []);
    assert.match(message.textContent, /조회가 많습니다/);
  }
});
