"use strict";

// Plain HTML keeps the bitmap available as a link without offering it as a chat thumbnail.
const mapFile = document.getElementById("map-file");
const mapImage = mapFile
  ? new Image(Number(mapFile.dataset.width), Number(mapFile.dataset.height))
  : document.querySelector("main img");
if (mapFile) {
  mapImage.alt = mapFile.dataset.alt;
  mapImage.draggable = false;
  mapImage.src = mapFile.href;
  mapFile.replaceWith(mapImage);
}
let scale = 1;
let drag;

function zoomAt(next, x, y) {
  next = Math.max(1, Math.min(5, next));
  if (scale === next) return;
  const before = mapImage.getBoundingClientRect();
  const fractionX = (x - before.left) / before.width;
  const fractionY = (y - before.top) / before.height;
  scale = next;
  mapImage.style.setProperty("--map-zoom", scale);
  mapImage.classList.toggle("enlarged", scale > 1);
  const after = mapImage.getBoundingClientRect();
  window.scrollBy(after.left + fractionX * after.width - x, after.top + fractionY * after.height - y);
}

mapImage.addEventListener("wheel", event => {
  if (event.ctrlKey || event.metaKey || !matchMedia("(pointer: fine)").matches) return;
  event.preventDefault();
  const step = event.deltaY < 0 ? 1.2 : 1 / 1.2;
  zoomAt(scale * step, event.clientX, event.clientY);
}, { passive: false });

// Leave touch events to the browser for native pinch zoom and one-finger pan.
mapImage.addEventListener("pointerdown", event => {
  if (event.pointerType !== "mouse" || event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY, left: scrollX, top: scrollY, moved: false };
  mapImage.setPointerCapture(event.pointerId);
});
mapImage.addEventListener("pointermove", event => {
  if (!drag || event.pointerType !== "mouse") return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  if (scale > 1) {
    mapImage.classList.add("dragging");
    window.scrollTo(drag.left - dx, drag.top - dy);
  }
});
mapImage.addEventListener("pointerup", event => {
  if (!drag || event.pointerType !== "mouse") return;
  if (!drag.moved) zoomAt(scale === 1 ? 2 : 1, event.clientX, event.clientY);
  mapImage.releasePointerCapture(event.pointerId);
  drag = null;
  mapImage.classList.remove("dragging");
});
mapImage.addEventListener("lostpointercapture", () => {
  drag = null;
  mapImage.classList.remove("dragging");
});
window.addEventListener("keydown", event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const next = { "+": scale * 1.25, "=": scale * 1.25, "-": scale / 1.25, "0": 1 }[event.key];
  if (next) {
    event.preventDefault();
    zoomAt(next, innerWidth / 2, innerHeight / 2);
  }
});
