// Exact quarter turns keep inverse hit tests on the same side of a shared desk edge.
function turnMapVector(x, y, turns) {
  switch ((turns % 4 + 4) % 4) {
    case 1: return { x: -y, y: x };
    case 2: return { x: -x, y: -y };
    case 3: return { x: y, y: -x };
    default: return { x, y };
  }
}

function floorViewMatrix(turns, sx, sy, center, origin) {
  const x = turnMapVector(sx, 0, turns), y = turnMapVector(0, sy, turns);
  return { a: x.x, b: x.y, c: y.x, d: y.y,
    e: origin.x - x.x * center.x - y.x * center.y, f: origin.y - x.y * center.x - y.y * center.y };
}

function projectMapPoint(m, p) {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

function unprojectMapPoint(m, p) {
  const dx = p.x - m.e, dy = p.y - m.f, det = m.a * m.d - m.b * m.c;
  return { x: (m.d * dx - m.c * dy) / det, y: (m.a * dy - m.b * dx) / det };
}

function walkingArrowPath(samples, width) {
  const arrows = new Path2D(), end = samples.at(-1);
  if (end.length < 42) return arrows;
  const count = Math.max(1, Math.round((end.length - 25) / 98));
  const pointAt = distance => {
    const index = samples.findIndex(p => p.length >= distance);
    const a = samples[index - 1], b = samples[index];
    const t = (distance - a.length) / (b.length - a.length);
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  let last = samples[0];
  for (let i = 1; i <= count; i++) {
    const ideal = end.length * i / (count + 1);
    for (const offset of [0, -6, 6, -12, 12]) {
      const d = ideal + offset;
      if (d < 15 || end.length - d < 15) continue;
      const before = pointAt(d - 11), p = pointAt(d), after = pointAt(d + 11);
      const ax = p.x - before.x, ay = p.y - before.y, bx = after.x - p.x, by = after.y - p.y;
      // Leave bends and closely returning aisles clear; each arrow sits inside a straight stretch.
      if (ax * bx + ay * by < .975 * 121 || Math.hypot(p.x - last.x, p.y - last.y) < 16 ||
          Math.hypot(p.x - end.x, p.y - end.y) < 12) continue;
      const length = Math.hypot(ax + bx, ay + by), dx = (ax + bx) / length, dy = (ay + by) / length;
      const wing = (width - 1.7) / 2, tail = width * .68, tip = width * .83;
      arrows.moveTo(p.x + tip * dx, p.y + tip * dy);
      arrows.lineTo(p.x - tail * dx - wing * dy, p.y - tail * dy + wing * dx);
      arrows.lineTo(p.x - .3 * dx, p.y - .3 * dy);
      arrows.lineTo(p.x - tail * dx + wing * dy, p.y - tail * dy - wing * dx);
      arrows.closePath();
      last = p;
      break;
    }
  }
  return arrows;
}

class MapView {
  constructor(stage, markerLayer, { plan, pick, selectRegion, zoomChange, zoomTarget, beginPartDrag, hoverPart, worktopHover, ambiguousTouch }) {
    this.canvas = stage.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.areaLabel = stage.querySelector(".map-area-label");
    this.northArrow = stage.querySelector(".map-north > span");
    this.mapTools = stage.querySelector(".map-tools");
    this.miniMap = document.getElementById("app-mini-map");
    this.rotationHandle = stage.querySelector(".map-rotation-handle");
    this.markerLayer = markerLayer;
    this.markers = new Map();
    this.seatPoints = [];
    this.seatTargets = [];
    this.pick = pick;
    this.beginPartDrag = beginPartDrag;
    this.hoverPart = hoverPart;
    this.worktopHover = worktopHover;
    this.ambiguousTouch = ambiguousTouch;
    this.selectRegion = selectRegion;
    this.zoomChange = zoomChange;
    this.zoomTarget = zoomTarget;
    this.pointers = new Map();
    this.plan = plan;
    this.orientNorth();
    this.minZoom = 1;
    this.maxZoom = 12;
    this.fit();
    const resize = new ResizeObserver(() => {
      this.fitMeasurement = null;
      this.checkGestureFrame?.();
      this.requestDraw();
    });
    resize.observe(this.canvas);
    if (this.mapTools) resize.observe(this.mapTools);
    this.bindControls();
  }

  get width() { return this.canvas.clientWidth; }
  get height() { return this.canvas.clientHeight; }

  scaleFor(bounds, padding) {
    const projectedWidth = bounds.width * this.plan.horizontalScale;
    const sideways = this.plan.viewTurns % 2 === 1;
    return Math.max(.01, Math.min((this.width - padding) / (sideways ? bounds.height : projectedWidth),
      (this.height - padding) / (sideways ? projectedWidth : bounds.height)));
  }

  get fitScale() {
    const width = this.width, height = this.height;
    const known = this.fitMeasurement;
    if (known?.plan === this.plan && known.width === width && known.height === height) return known.scale;
    const frame = this.plan.frame;
    let scale = this.scaleFor(frame, width < 500 ? 24 : 44);
    if (width && height && this.mapTools?.offsetWidth) {
      const canvas = this.canvas.getBoundingClientRect(), controls = this.mapTools.getBoundingClientRect();
      const sideways = this.plan.viewTurns % 2 === 1;
      const w = sideways ? frame.height : frame.width * this.plan.horizontalScale;
      const h = sideways ? frame.width * this.plan.horizontalScale : frame.height;
      // Keep the floor centered and use whichever gap beside or above the controls is larger.
      const beside = 2 * (controls.left - canvas.left - width / 2 - 3) / w;
      const above = 2 * (controls.top - canvas.top - height / 2 - 3) / h;
      scale = Math.min(scale, Math.max(scale * .86, beside, above));
    }
    this.fitMeasurement = { plan: this.plan, width, height, scale };
    return scale;
  }

  get scale() { return this.fitScale * this.zoom; }

  get scaleX() { return this.scale * this.plan.horizontalScale; }

  get boardScale() { return this.plan.frame.height * this.scale / boardSize; }
  get seatTargetRadius() { return Math.max(3.2, Math.min(8, this.boardScale * 3.2)); }

  seatTargetAt(point, radius = this.seatTargetRadius + 1) {
    return nearestSeatSpot(this.seatTargets, point, radius / this.scale, this.plan.horizontalScale);
  }

  touchSeatAt(point) {
    if (!this.pickTouchSeats) return null;
    const radius = this.showSeatTargets ? 10 : this.seatTargetRadius + 1;
    const scale = this.scale, scaleX = scale * this.plan.horizontalScale;
    const distance = seat => Math.hypot((seat.x - point.x) * scaleX, (seat.y - point.y) * scale);
    const spot = this.seatTargetAt(point, radius);
    let hit = spot ? { kind: "spot", point: spot } : null;
    let best = spot ? distance(spot) : Infinity;
    for (const marker of this.markers.values()) {
      if (marker.point.draft || marker.node.hidden) continue;
      const pixels = distance(marker.point);
      if (pixels > best || pixels > Math.max(radius, marker.node.offsetWidth / 2)) continue;
      best = pixels;
      hit = { kind: "registered", point: marker.point };
    }
    return hit;
  }

  pickTouchTap({ floorPoint, hit }, end) {
    const last = this.touchSeatAt(end);
    if (last && (!hit || last.kind !== hit.kind || last.point.id !== hit.point.id)) {
      if (hit) this.ambiguousTouch?.();
      return;
    }
    if (!hit) {
      this.pick(floorPoint, "touch");
      return;
    }
    const current = this.touchSeatAt(floorPoint);
    if (!current || current.kind !== hit.kind || current.point.id !== hit.point.id ||
        current.point.x !== hit.point.x || current.point.y !== hit.point.y) return;
    if (hit.kind === "registered") this.selectMarker(hit.point.id, "touch");
    else this.pick(current.point, "touch");
  }

  setPlan(plan) {
    this.plan = plan;
    this.orientNorth();
    this.parts = undefined;
    this.fit();
  }

  orientNorth() {
    if (this.northArrow) this.northArrow.style.transform = `rotate(${this.plan.viewTurns * 90}deg)`;
  }

  setSeatLayout(points, targets, showTargets = true, pickTouchSeats = true) {
    this.seatPoints = points;
    this.seatTargets = targets;
    this.showSeatTargets = showTargets;
    this.pickTouchSeats = pickTouchSeats;
    if (!targets.length) this.canvas.classList.remove("is-spot-hovered");
    this.requestDraw();
  }

  setFloorParts(parts, selection, preview, rotationPart, joinedEdges = [], availableEdges = null, mobileScope = null) {
    this.parts = parts;
    this.partSelection = selection;
    this.partPreview = preview;
    this.rotationPart = rotationPart;
    this.joinedEdges = joinedEdges;
    this.availableEdges = availableEdges;
    if (!availableEdges && this.hoverCanvas) {
      this.clearWorktopHover();
      this.hoverCanvas.remove();
      this.hoverCanvas = null;
    }
    this.mobileScope = mobileScope;
    if (!rotationPart) this.rotationHandle.hidden = true;
    this.requestDraw();
  }

  guideAt(point, padding, target, edges = this.availableEdges) {
    if (!edges?.length) return null;
    // Prefer the painted line at a shared vertex without stealing a tap on a closer, blocked side.
    const raw = target ? Math.min(...deskGeometry(target).joints.map(seam => distanceToDeskJoint(point, seam))) : Infinity;
    let distance = Math.min(padding, raw + 1 / this.boardScale);
    let closest;
    for (const edge of edges) {
      const gap = distanceToDeskJoint(point, edge.seam);
      if (gap > distance) continue;
      if (gap === distance && closest && edge.targetId !== target?.id) continue;
      closest = edge;
      distance = gap;
    }
    return closest ? { targetId: closest.targetId, point: midpointOf(...closest.seam) } : null;
  }

  setPhotoReference(photo) {
    this.photoReference = photo;
    this.requestDraw();
  }

  setRegionSelecting(enabled) {
    this.regionSelecting = enabled;
    this.canvas.classList.toggle("is-selecting-region", enabled);
    this.markerLayer.classList.toggle("is-selecting-region", enabled);
    if (!enabled && this.regionDrag) {
      this.regionDrag = null;
      this.moved = true;
      this.requestDraw();
    }
  }

  moveTo(point, zoom) {
    this.pendingView = null;
    this.buttonZoomSeat = null;
    const { x, y, width, height } = this.plan.frame;
    this.center = {
      x: Math.max(x, Math.min(x + width, point.x)),
      y: Math.max(y, Math.min(y + height, point.y))
    };
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    this.zoomChange(this.zoom, this.minZoom, this.maxZoom, this.isFloorOverview);
    this.requestDraw();
  }

  fit() {
    const { x, y, width, height } = this.plan.frame;
    this.moveTo({ x: x + width / 2, y: y + height / 2 }, this.minZoom);
  }

  get isFloorOverview() {
    const { x, y, width, height } = this.plan.frame;
    return this.zoom === this.minZoom && this.center.x === x + width / 2 && this.center.y === y + height / 2;
  }

  focus(point) {
    this.moveTo(point, Math.max(this.zoom, this.width < 540 ? 4.1 : 3.2));
  }

  focusSeatDetail(point) {
    this.frameWorkspaces(point, this.width < 620 ? 2.8 : 3.4);
  }

  revealSeat(point) {
    const { width, height } = this;
    if (!width || !height || this.isFloorOverview) return;
    const { x, y } = this.toScreen(point);
    const insetX = Math.min(44, width / 2), insetY = Math.min(54, height / 2);
    const dx = Math.max(insetX, Math.min(width - insetX, x)) - x;
    const dy = Math.max(insetY, Math.min(height - insetY, y)) - y;
    if (dx || dy) this.pan(dx, dy);
  }

  frameWorkspaces(point, boardPixels) {
    if (!this.width || !this.height) {
      this.pendingView = { point, boardPixels };
      this.requestDraw();
      return;
    }
    const frame = this.plan.frame;
    const zoom = Math.max(1, Math.min(this.maxZoom, boardPixels * boardSize / (this.fitScale * frame.height)));
    const scale = this.fitScale * zoom;
    const keepFloorVisible = (coordinate, start, size, visible) => {
      const margin = Math.min(size / 2, visible * .36);
      return Math.max(start + margin, Math.min(start + size - margin, coordinate));
    };
    const sideways = this.plan.viewTurns % 2 === 1;
    this.moveTo({
      x: keepFloorVisible(point.x, frame.x, frame.width, (sideways ? this.height : this.width) / (scale * this.plan.horizontalScale)),
      y: keepFloorVisible(point.y, frame.y, frame.height, (sideways ? this.width : this.height) / scale)
    }, zoom);
  }

  focusBounds(bounds) {
    const padding = this.width < 500 ? 34 : 82;
    this.moveTo({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }, this.scaleFor(bounds, padding) / this.fitScale);
  }

  setLandmarkArea(area) {
    this.landmarkArea = area;
    this.areaLabel.textContent = area?.label ?? "";
    this.requestDraw();
  }

  screenProjection(scale = this.scale) {
    return floorViewMatrix(this.plan.viewTurns, scale * this.plan.horizontalScale, scale, this.center,
      { x: this.width / 2, y: this.height / 2 });
  }

  toScreen(point) { return projectMapPoint(this.screenProjection(), point); }

  toFloor(point) { return unprojectMapPoint(this.screenProjection(), point); }

  visibleBoard() {
    const a = this.plan.toBoard(this.toFloor({ x: 0, y: 0 }));
    const b = this.plan.toBoard(this.toFloor({ x: this.width, y: this.height }));
    return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
      right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
  }

  screenPoint(event, rect = this.canvas.getBoundingClientRect()) {
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  insideScreen({ x, y }) {
    return {
      x: Math.max(0, Math.min(this.width, x)),
      y: Math.max(0, Math.min(this.height, y))
    };
  }

  pan(dx, dy) {
    this.moveTo(this.toFloor({ x: this.width / 2 - dx, y: this.height / 2 - dy }), this.zoom);
  }

  zoomByStep(factor) {
    const seat = this.zoomTarget?.();
    if (!seat || (!this.isFloorOverview && this.buttonZoomSeat !== seat.id)) {
      this.zoomAt(factor);
      return;
    }
    if (this.zoom * factor <= this.minZoom) {
      this.fit();
      return;
    }
    this.zoomAt(factor, this.toScreen(seat));
    this.buttonZoomSeat = seat.id;
  }

  zoomAt(factor, anchor = { x: this.width / 2, y: this.height / 2 }) {
    this.zoomToAt(this.zoom * factor, anchor, this.toFloor(anchor));
  }

  zoomToAt(value, anchor, target) {
    const zoom = Math.max(this.minZoom, Math.min(this.maxZoom, value));
    if (zoom === this.zoom) return;
    const pointAtZoom = unprojectMapPoint(this.screenProjection(this.fitScale * zoom), anchor);
    this.moveTo({
      x: this.center.x + target.x - pointAtZoom.x,
      y: this.center.y + target.y - pointAtZoom.y
    }, zoom);
  }

  bindControls() {
    this.markerLayer.addEventListener("focusin", event => {
      const marker = this.markers.get(event.target.dataset.seatId);
      if (marker) this.setKeyboardMarker(marker);
    });
    this.markerLayer.addEventListener("keydown", event => {
      if (event.altKey || event.metaKey || event.ctrlKey || !event.key.startsWith("Arrow")) return;
      const marker = this.markers.get(event.target.dataset.seatId);
      if (!marker?.screen) return;
      event.preventDefault();
      this.adjacentMarker(marker, event.key)?.node.focus({ preventScroll: true });
    });
    const stage = this.canvas.parentElement;
    const isMapSurface = node => node === this.canvas || node === stage || node === this.rotationHandle || this.markerLayer.contains(node);
    stage.addEventListener("wheel", event => {
      if (!isMapSurface(event.target)) return;
      event.preventDefault();
      if (this.pointers.size || !event.deltaY) return;
      if (this.worktopPointer) this.worktopPointer = { clientX: event.clientX, clientY: event.clientY };
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1);
      this.zoomAt(Math.exp(-pixels * 0.0016), this.screenPoint(event));
    }, { passive: false });

    let touchStart = null, suppressTouchClick = false;
    let frame = null;
    const cancelEdits = () => {
      const { partDrag, rotationDrag } = this;
      this.partDrag = this.rotationDrag = this.regionDrag = null;
      this.moved = true;
      touchStart = null;
      this.canvas.classList.remove("is-panning");
      partDrag?.cancel();
      rotationDrag?.cancel();
      this.requestDraw();
    };
    const viewportSize = () => [window.innerWidth, window.innerHeight, window.visualViewport?.width,
      window.visualViewport?.height, window.screen?.orientation?.angle];
    this.checkGestureFrame = () => {
      if (!frame || !this.pointers.size) return false;
      const rect = this.canvas.getBoundingClientRect();
      // A rotation grip uses a fixed client-space pivot, even if its own feedback wraps.
      const rectChanged = !this.rotationDrag && ["left", "top", "width", "height"].some(key => frame.rect[key] !== rect[key]);
      const cameraChanged = (!this.moved || this.partDrag || this.regionDrag) &&
        (frame.zoom !== this.zoom || frame.x !== this.center.x || frame.y !== this.center.y ||
          (!this.rotationDrag && frame.scale !== this.scale));
      if (frame.plan !== this.plan || rectChanged || cameraChanged || viewportSize().some((value, i) => value !== frame.viewport[i])) {
        frame = null;
        cancelEdits();
      }
      return Boolean(frame);
    };
    const applyPinch = pinch => {
      if (!pinch.pending || frame?.pinch !== pinch || !this.checkGestureFrame()) return;
      pinch.pending = false;
      const [a, b] = this.pointers.values();
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      this.zoomToAt(pinch.zoom * distance / pinch.distance, pinch.anchor, pinch.target);
    };
    window.addEventListener("resize", this.checkGestureFrame);
    window.addEventListener("blur", () => this.clearWorktopHover());
    window.visualViewport?.addEventListener("resize", this.checkGestureFrame);
    window.screen?.orientation?.addEventListener("change", this.checkGestureFrame);
    document.addEventListener("pointerdown", event => {
      this.clearWorktopHover();
      suppressTouchClick = event.pointerType === "touch" && event.button === 0 && isMapSurface(event.target);
      if (event.pointerType === "touch" && this.pointers.size && !isMapSurface(event.target)) {
        frame = null;
        cancelEdits();
        suppressTouchClick = true;
      }
    }, true);
    // Selection can open a form under the finger before the compatibility click arrives.
    document.addEventListener("click", event => {
      if (!suppressTouchClick || !event.detail) return;
      suppressTouchClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    stage.addEventListener("pointerdown", event => {
      touchStart = null;
      if (event.button !== 0) return;
      const onGrip = event.target === this.rotationHandle;
      if (!onGrip && event.target !== this.canvas && (event.pointerType !== "touch" || !isMapSurface(event.target))) return;
      const point = this.screenPoint(event);
      if (this.pointers.size === 0) {
        if (event.pointerType === "touch" && !event.isPrimary) return;
        frame = { rect: this.canvas.getBoundingClientRect(), viewport: viewportSize(), plan: this.plan, pointerType: event.pointerType,
          zoom: this.zoom, x: this.center.x, y: this.center.y, scale: this.scale };
        this.downPoint = point;
        this.moved = false;
        if (onGrip) {
          this.rotationDrag = this.beginRotationDrag?.(event);
          if (!this.rotationDrag) return;
          event.preventDefault();
        } else if (event.pointerType === "touch") {
          const floorPoint = this.toFloor(point);
          touchStart = { floorPoint, hit: this.touchSeatAt(floorPoint) };
        }
        if (!onGrip && this.regionSelecting) {
          event.preventDefault();
          const start = this.insideScreen(point);
          this.regionDrag = { start, end: start };
        }
      } else if (this.checkGestureFrame()) {
        cancelEdits();
        if (this.pointers.size === 1 && frame.pointerType === "touch" && event.pointerType === "touch") {
          // Restoring a grip can change the toolbar height. Anchor against the restored canvas.
          frame.rect = this.canvas.getBoundingClientRect();
          const first = this.pointers.values().next().value;
          const anchor = this.screenPoint({ clientX: (first.clientX + event.clientX) / 2,
            clientY: (first.clientY + event.clientY) / 2 }, frame.rect);
          frame.pinch = { anchor, target: this.toFloor(anchor), zoom: this.zoom,
            distance: Math.max(1, Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY)) };
        } else frame = null;
      }
      this.pointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
      this.canvas.setPointerCapture(event.pointerId);
    });

    this.canvas.addEventListener("pointermove", event => {
      const contact = this.pointers.get(event.pointerId);
      const rect = this.canvas.getBoundingClientRect();
      const next = this.screenPoint(event, rect);
      if (!contact) {
        if (event.pointerType === "mouse" && !event.buttons && !this.pointers.size) {
          this.trackWorktopHover(event);
          const point = this.toFloor(next);
          this.canvas.classList.toggle("is-spot-hovered", Boolean(this.seatTargetAt(point)));
          this.canvas.classList.toggle("is-desk-grabbable", Boolean(this.hoverPart(point)));
        } else this.clearWorktopHover();
        return;
      }
      if (!this.checkGestureFrame()) return;
      this.pointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
      if (frame.pinch) {
        // Sample both fingers together so parallel movement does not flash an intermediate zoom.
        const pinch = frame.pinch;
        if (!pinch.pending) {
          pinch.pending = true;
          requestAnimationFrame(() => applyPinch(pinch));
        }
        return;
      }
      if (this.rotationDrag) {
        this.rotationDrag.move(event);
        return;
      }
      if (this.regionDrag) {
        this.regionDrag.end = this.insideScreen(next);
        this.moved ||= Math.hypot(next.x - this.downPoint.x, next.y - this.downPoint.y) > 5;
        this.requestDraw();
        return;
      }
      const previous = this.screenPoint(contact, rect);
      if (this.partDrag) {
        this.partDrag.move(this.toFloor(next));
      } else if (this.moved) {
        this.pan(next.x - previous.x, next.y - previous.y);
      } else {
        const dx = next.x - this.downPoint.x, dy = next.y - this.downPoint.y;
        const dragThreshold = event.pointerType === "touch" ? 10 : 5;
        if (Math.hypot(dx, dy) <= dragThreshold) return;
        this.moved = true;
        this.partDrag = this.beginPartDrag(this.toFloor(this.downPoint), event.pointerType);
        if (this.partDrag) this.partDrag.move(this.toFloor(next));
        else this.pan(dx, dy);
      }
      this.canvas.classList.toggle("is-panning", this.moved);
    });
    this.canvas.addEventListener("pointerleave", () => {
      this.clearWorktopHover();
      this.canvas.classList.remove("is-spot-hovered", "is-desk-grabbable");
      if (!this.pointers.size) this.hoverPart(null);
    });

    const finishPointer = event => {
      if (event.type !== "pointerup") this.clearWorktopHover();
      if (!this.pointers.has(event.pointerId)) return;
      const valid = this.checkGestureFrame();
      if (valid && frame.pinch) {
        if (event.type === "pointerup") applyPinch(frame.pinch);
        // The remaining finger belongs to this pinch until lifted; it cannot start a drag or tap.
        frame = null;
      }
      this.pointers.delete(event.pointerId);
      if (this.pointers.size > 0 || !valid) return;
      frame = null;
      this.canvas.classList.remove("is-panning");
      if (this.rotationDrag) {
        const drag = this.rotationDrag;
        this.rotationDrag = null;
        if (event.type === "pointerup") drag.move(event);
        else drag.cancel();
        return;
      }
      if (this.partDrag) {
        const drag = this.partDrag;
        this.partDrag = null;
        const end = this.screenPoint(event);
        if (event.type === "pointerup" && end.x >= 0 && end.x <= this.width && end.y >= 0 && end.y <= this.height) drag.finish(this.toFloor(end));
        else drag.cancel();
        return;
      }
      const region = this.regionDrag;
      if (region) {
        this.regionDrag = null;
        this.requestDraw();
        if (event.type === "pointerup" && this.moved) {
          this.selectRegion(this.toFloor(region.start), this.toFloor(this.insideScreen(this.screenPoint(event))));
          return;
        }
      }
      if (event.type === "pointerup" && !this.moved) {
        const end = this.screenPoint(event);
        const point = this.toFloor(end);
        if (event.pointerType !== "touch") {
          this.pick(point, event.pointerType);
        }
        else if (touchStart && Math.hypot(end.x - this.downPoint.x, end.y - this.downPoint.y) <= 10) {
          this.pickTouchTap(touchStart, point);
        }
      }
    };
    for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
      this.canvas.addEventListener(eventName, finishPointer);
    }
    this.canvas.addEventListener("keydown", event => {
      const step = event.shiftKey ? 8 : 64;
      switch (event.key) {
        case "Escape":
          if (!this.partDrag && !this.rotationDrag && !this.regionDrag) return;
          frame = null;
          cancelEdits();
          break;
        case "ArrowUp": this.pan(0, step); break;
        case "ArrowDown": this.pan(0, -step); break;
        case "ArrowLeft": this.pan(step, 0); break;
        case "ArrowRight": this.pan(-step, 0); break;
        case "+": case "=": this.zoomByStep(1.35); break;
        case "-": this.zoomByStep(1 / 1.35); break;
        case "0": this.fit(); break;
        case "Enter": this.pick(this.center, "keyboard"); break;
        default: return;
      }
      event.preventDefault();
    });
  }

  setMarkers(seats, activeId, draft, select, recentId = null) {
    this.selectMarker = select;
    if (this.keyboardActiveId !== activeId && !this.markerLayer.contains(document.activeElement)) {
      this.setKeyboardMarker(null);
    }
    this.keyboardActiveId = activeId;
    this.activePoint = draft ?? seats.find(seat => seat.id === activeId);
    // Older registrations may only store the chair's floor coordinate.
    this.activeSpotId = this.activePoint?.spotId ?? (this.activePoint?.id && !this.activePoint.removal ?
      claimedSpotId(this.activePoint, this.seatPoints) : null);
    const points = seats.filter(seat => seat.id !== draft?.id).map(seat => ({ ...seat, active: seat.id === activeId }));
    if (draft) points.push({ ...draft, id: "draft", draft: true, code: draft.label ?? `${draft.zone} 위치 선택` });
    const remaining = new Set(this.markers.keys());

    for (const point of points) {
      remaining.delete(point.id);
      let marker = this.markers.get(point.id);
      if (!marker) {
        const node = document.createElement(point.draft ? "span" : "button");
        if (point.draft) {
          node.setAttribute("aria-hidden", "true");
        } else {
          node.type = "button";
          node.dataset.seatId = point.id;
          node.tabIndex = -1;
          node.addEventListener("click", event => this.selectMarker(point.id, event.detail ? event.pointerType || "mouse" : "keyboard"));
        }
        const label = document.createElement("span");
        label.className = "marker-label";
        label.setAttribute("aria-hidden", "true");
        node.append(label);
        this.markerLayer.append(node);
        marker = { node, label };
        this.markers.set(point.id, marker);
      }
      marker.point = point;
      const recent = !point.draft && point.id === recentId;
      marker.node.className = `map-marker${point.active ? " is-active" : ""}${point.draft ? " is-draft" : ""}`;
      marker.node.classList.toggle("is-removal", Boolean(point.removal));
      marker.node.classList.toggle("is-recent", recent);
      if (!point.draft) {
        marker.node.setAttribute("aria-label", recent ? `${point.code} 방금 등록한 좌석` : `${point.code} 좌석`);
        marker.node.title = point.code;
      }
      marker.label.textContent = recent ? `✓ ${point.code}` : point.code;
      marker.label.hidden = !(point.active || point.draft || recent);
    }

    for (const id of remaining) {
      this.markers.get(id).node.remove();
      this.markers.delete(id);
    }
    this.requestDraw();
  }

  drawSeatTargets() {
    if (!this.showSeatTargets || !this.seatTargets.length) return;
    const { ctx, scale } = this;
    const radius = this.seatTargetRadius / scale;
    const radiusX = radius / this.plan.horizontalScale;
    ctx.save();
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#576b8c";
    ctx.lineWidth = 1.6 / scale;
    const covered = this.activePoint?.removal ? this.activePoint.id : this.activeSpotId;
    for (const spot of this.seatTargets) {
      if (spot.id === covered) continue;
      ctx.beginPath();
      ctx.ellipse(spot.x, spot.y, radiusX, radius, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  drawSelectionRegion(ratio) {
    if (!this.regionDrag || !this.moved) return;
    const { ctx, regionDrag: { start, end } } = this;
    const x = Math.min(start.x, end.x), y = Math.min(start.y, end.y);
    const w = Math.abs(end.x - start.x), h = Math.abs(end.y - start.y);
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = "#284ee820";
    ctx.strokeStyle = planInk.edit;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  drawRotationHandle(ratio) {
    const { rotationPart, rotationHandle, ctx, width, height } = this;
    if (!rotationPart) return;
    const center = this.toScreen(this.plan.fromBoard(rotationPart));
    rotationHandle.hidden = center.x < 0 || center.x > width || center.y < 0 || center.y > height;
    if (rotationHandle.hidden) return;
    const angle = rotationPart.rotation * Math.PI / 180;
    const direction = turnMapVector(Math.sin(angle) * this.scaleX * this.plan.frame.width / boardSize,
      -Math.cos(angle) * this.boardScale, this.plan.viewTurns);
    const length = Math.hypot(direction.x, direction.y);
    const reach = Math.max(44, rotationPart.height * this.boardScale / 2 + 23);
    const inset = rotationHandle.offsetWidth / 2 + 3;
    const handlePoint = sign => ({
      x: Math.max(inset, Math.min(width - inset, center.x + direction.x / length * reach * sign)),
      y: Math.max(inset, Math.min(height - inset, center.y + direction.y / length * reach * sign))
    });
    let { x, y } = handlePoint(1);
    if (Math.hypot(x - center.x, y - center.y) < 26) ({ x, y } = handlePoint(-1));
    rotationHandle.style.left = `${x}px`;
    rotationHandle.style.top = `${y}px`;

    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.beginPath();
    ctx.strokeStyle = planInk.edit;
    ctx.lineWidth = 1.5;
    ctx.moveTo(center.x, center.y);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.restore();
  }

  setKeyboardMarker(marker) {
    if (this.keyboardMarker === marker) return;
    if (this.keyboardMarker) this.keyboardMarker.node.tabIndex = -1;
    this.keyboardMarker = marker;
    if (marker) marker.node.tabIndex = 0;
  }

  adjacentMarker(from, key) {
    const horizontal = key === "ArrowLeft" || key === "ArrowRight";
    const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
    let closest = null, best = Infinity;
    for (const marker of this.markers.values()) {
      if (marker.point.draft || marker.node.hidden || !marker.screen) continue;
      const dx = marker.screen.x - from.screen.x, dy = marker.screen.y - from.screen.y;
      const along = sign * (horizontal ? dx : dy), across = Math.abs(horizontal ? dy : dx);
      if (along <= .01) continue;
      const distance = Math.hypot(along, across) + 2 * across;
      if (distance < best) { closest = marker; best = distance; }
    }
    return closest;
  }

  positionOnScreen(node, { x, y }, width, height) {
    node.hidden = x < 0 || y < 0 || x > width || y > height;
    if (node.hidden) return;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.classList.toggle("label-below", y < 52);
  }

  positionMarkers(projection, width, height) {
    let first = null, active = null, current = null;
    for (const marker of this.markers.values()) {
      marker.screen = projectMapPoint(projection, marker.point);
      this.positionOnScreen(marker.node, marker.screen, width, height);
      if (marker.node.hidden || marker.point.draft) continue;
      first ??= marker;
      if (marker.point.active) active = marker;
      if (marker === this.keyboardMarker) current = marker;
    }
    this.setKeyboardMarker(current ?? active ?? first);
  }

  requestDraw() {
    if (this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => {
      this.drawQueued = false;
      this.draw();
      this.drawWorktopHover();
    });
  }

  clearWorktopHover() {
    this.worktopPointer = null;
    if (this.hoverCanvas) this.hoverCanvas.hidden = true;
  }

  trackWorktopHover(event) {
    if (!this.worktopHover || !this.availableEdges) return;
    this.worktopPointer = { clientX: event.clientX, clientY: event.clientY };
    if (this.hoverQueued || this.drawQueued) return;
    this.hoverQueued = true;
    requestAnimationFrame(() => {
      this.hoverQueued = false;
      if (!this.drawQueued) this.drawWorktopHover();
    });
  }

  drawWorktopHover() {
    const pointer = this.worktopPointer;
    if (!pointer) return;
    if (document.elementFromPoint(pointer.clientX, pointer.clientY) !== this.canvas) {
      this.clearWorktopHover();
      return;
    }
    // Reproject the last mouse location after a camera or sheet change, even when the mouse stays still.
    const screen = this.screenPoint(pointer);
    const hover = this.worktopHover(this.toFloor(screen));
    if (!hover) {
      if (this.hoverCanvas) this.hoverCanvas.hidden = true;
      return;
    }
    if (!this.hoverCanvas) {
      this.hoverCanvas = document.createElement("canvas");
      this.hoverCanvas.className = "worktop-hover";
      this.hoverCanvas.setAttribute("aria-hidden", "true");
      this.canvas.after(this.hoverCanvas);
    }
    const layer = this.hoverCanvas, ctx = layer.getContext("2d");
    if (layer.width !== this.canvas.width) layer.width = this.canvas.width;
    if (layer.height !== this.canvas.height) layer.height = this.canvas.height;
    layer.hidden = false;
    ctx.resetTransform();
    ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.save();
    ctx.scale(layer.width / this.width, layer.height / this.height);
    const projection = this.screenProjection();
    const project = point => projectMapPoint(projection, this.plan.fromBoard(point));
    const { object, valid, seams = [] } = hover;
    const origin = project(object);
    const right = project({ x: object.x + 1, y: object.y });
    const down = project({ x: object.x, y: object.y + 1 });
    ctx.save();
    ctx.transform(right.x - origin.x, right.y - origin.y, down.x - origin.x, down.y - origin.y, origin.x, origin.y);
    ctx.rotate(object.rotation * Math.PI / 180);
    useProfileFrame(ctx, profileFrame(object));
    const dividerFrame = Number.isFinite(object.endDivider) && ctx.getTransform();
    outlineWorktop(ctx, object.shape);
    ctx.restore();
    // Stroke in screen pixels so the same worktop remains legible at whole-floor and detail zoom.
    ctx.lineJoin = "round";
    ctx.fillStyle = valid ? "#375fd14d" : "#56677f2e";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.setLineDash(valid ? [] : [4, 3]);
    ctx.strokeStyle = valid ? planInk.joined : "#596882";
    ctx.lineWidth = 2;
    ctx.stroke();
    if (dividerFrame) {
      ctx.save();
      ctx.setTransform(dividerFrame);
      const x = object.endDivider - .5;
      ctx.beginPath();
      ctx.moveTo(x, -.5);
      ctx.lineTo(x, .5);
      ctx.restore();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (valid && seams.length) {
      ctx.beginPath();
      for (const seam of seams) {
        const [a, b] = seam.map(project);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    const label = valid ? "클릭하여 추가" : "붙일 수 없음";
    ctx.font = "600 12px system-ui, sans-serif";
    const labelWidth = Math.ceil(ctx.measureText(label).width) + 16;
    const x = screen.x + labelWidth + 14 <= this.width ? screen.x + 14 : Math.max(2, screen.x - labelWidth - 14);
    const y = screen.y + 38 <= this.height ? screen.y + 14 : Math.max(2, screen.y - 38);
    ctx.beginPath();
    ctx.roundRect(x, y, labelWidth, 24, 5);
    ctx.fillStyle = valid ? "#243e95" : "#495568";
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 8, y + 12);
    ctx.restore();
  }

  drawWorkstationEdges(ratio, projection) {
    const { ctx, plan } = this;
    const project = p => projectMapPoint(projection, plan.fromBoard(p));
    const line = seam => {
      const [a, b] = seam.map(project);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    };
    const stroke = (color, pixels) => {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = pixels + 2;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = pixels;
      ctx.stroke();
    };
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const { seam } of this.availableEdges) {
      if (!this.joinedEdges.includes(seam)) line(seam);
    }
    stroke(planInk.guide, 3);
    if (this.joinedEdges.length) {
      ctx.beginPath();
      for (const seam of this.joinedEdges) line(seam);
      stroke(planInk.joined, 4);
      for (const p of this.joinedEdges.flat().map(project)) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.75, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.75;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  walkingRouteGraphic(projection) {
    const path = this.walkingRoute, stroke = this.walkingStroke;
    const previous = this.routeGraphic;
    if (previous?.path === path && previous.stroke === stroke && previous.plan === this.plan && previous.scale === this.scale) return previous;
    if (!path?.length) return null;
    const origin = this.plan.fromBoard(path[0]);
    const localPoint = (x, y) => {
      const p = this.plan.fromBoard({ x, y });
      return { x: projection.a * (p.x - origin.x) + projection.c * (p.y - origin.y),
        y: projection.b * (p.x - origin.x) + projection.d * (p.y - origin.y) };
    };
    const line = new Path2D(), samples = [{ x: 0, y: 0, length: 0 }];
    line.moveTo(0, 0);
    const append = point => {
      const last = samples.at(-1), length = Math.hypot(point.x - last.x, point.y - last.y);
      if (length) samples.push({ ...point, length: last.length + length });
    };
    for (const command of (stroke?.length ? stroke : path).slice(1)) {
      const end = localPoint(command.x, command.y);
      if (command.op === "Q") {
        const start = samples.at(-1), control = localPoint(command.cx, command.cy);
        line.quadraticCurveTo(control.x, control.y, end.x, end.y);
        // Sampling is only for arrow placement; the painted curve uses the verified Bézier itself.
        const length = Math.hypot(control.x - start.x, control.y - start.y) + Math.hypot(end.x - control.x, end.y - control.y);
        const n = Math.max(2, Math.ceil(length / 3));
        for (let k = 1; k <= n; k++) {
          const t = k / n, u = 1 - t;
          append({
            x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
            y: u * u * start.y + 2 * u * t * control.y + t * t * end.y
          });
        }
      } else {
        line.lineTo(end.x, end.y);
        append(end);
      }
    }
    const width = Math.min(6.5, 4.15 + 1.05 * this.boardScale);
    const arrows = walkingArrowPath(samples, width);
    this.routeGraphic = { plan: this.plan, scale: this.scale, path, stroke, origin, line, arrows, width,
      labelAbove: samples.length > 1 && samples[1].y > Math.abs(samples[1].x) * .5 };
    return this.routeGraphic;
  }

  drawWalkingRoute(ratio, projection) {
    const graphic = this.walkingRouteGraphic(projection);
    if (!graphic) return;
    const { ctx } = this, { line, arrows, width } = graphic;
    const start = projectMapPoint(projection, graphic.origin);
    ctx.save();
    ctx.setTransform(ratio, 0, 0, ratio, start.x * ratio, start.y * ratio);
    ctx.lineJoin = ctx.lineCap = "round";
    for (const [color, track] of [
      ["#ffffff", width + 2.6], ["#1749a3", width + .9], ["#3274e5", width - .9]
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = track;
      ctx.stroke(line);
    }
    ctx.fillStyle = "#e4f4ff";
    ctx.fill(arrows);

    if (start.x >= 0 && start.y >= 0 && start.x <= this.width && start.y <= this.height) {
      ctx.font = '650 11px system-ui, sans-serif';
      const label = "엘리베이터 홀 출발", w = Math.ceil(ctx.measureText(label).width) + 14;
      const top = start.y + 28 > this.height || (graphic.labelAbove && start.y >= 29) ? -28 : 8;
      const left = Math.max(3 - start.x, Math.min(this.width - start.x - w - 3, -w / 2));
      ctx.strokeStyle = "#849dcb";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, top < 0 ? top + 20 : top);
      ctx.stroke();
      ctx.beginPath();
      ctx.roundRect(left, top, w, 20, 6);
      ctx.fillStyle = "#f9fcff";
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#23447c";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, left + w / 2, top + 10);
      ctx.beginPath();
      ctx.arc(0, 0, width * .65 + .5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#1749a3";
      ctx.stroke();
    }
    ctx.restore();
  }

  drawMiniMap(ratio) {
    const mini = this.miniMap;
    if (!mini || !mini.clientWidth || !mini.clientHeight) return;
    const w = Math.round(mini.clientWidth * ratio), h = Math.round(mini.clientHeight * ratio);
    if (mini.width !== w) mini.width = w;
    if (mini.height !== h) mini.height = h;
    const aspect = this.plan.horizontalScale * this.plan.frame.width / this.plan.frame.height;
    const sideways = this.plan.viewTurns % 2 === 1;
    const pixels = Math.min((w - 8 * ratio) / (sideways ? 1 : aspect), (h - 6 * ratio) / (sideways ? aspect : 1)) / boardSize;
    if (pixels <= 0) return;
    const projection = floorViewMatrix(this.plan.viewTurns, pixels * aspect, pixels, { x: boardSize / 2, y: boardSize / 2 }, { x: w / 2, y: h / 2 });
    const parts = this.parts ?? this.plan.objects;
    let base = this.miniBase;
    if (!base || base.parts !== parts || base.plan !== this.plan || base.image.width !== w || base.image.height !== h) {
      const image = document.createElement("canvas");
      image.width = w;
      image.height = h;
      const ctx = image.getContext("2d");
      ctx.fillStyle = "#edf0f6";
      ctx.fillRect(0, 0, w, h);
      ctx.setTransform(projection);
      ctx.fillStyle = planInk.floor;
      ctx.fillRect(boardInset, boardInset, boardSize - 2 * boardInset, boardSize - 2 * boardInset);
      for (const part of parts) {
        if (!["wall", "room", "opening", "desk"].includes(part.kind)) continue;
        ctx.save();
        ctx.translate(part.x, part.y);
        ctx.rotate(part.rotation * Math.PI / 180);
        if (Object.hasOwn(deskProfiles, part.shape)) {
          useProfileFrame(ctx, profileFrame(part));
          outlineWorktop(ctx, part.shape);
        } else {
          partPath(ctx, part);
        }
        ctx.fillStyle = part.kind === "desk" ? "#acbbcf" : "#ccd5e1";
        ctx.fill();
        ctx.restore();
      }
      this.miniBase = base = { parts, plan: this.plan, image };
    }
    const ctx = mini.getContext("2d");
    ctx.resetTransform();
    ctx.drawImage(base.image, 0, 0);
    ctx.setTransform(projection);
    const view = this.visibleBoard();
    const clamp = v => Math.max(0, Math.min(boardSize, v));
    ctx.beginPath();
    ctx.rect(clamp(view.left), clamp(view.top), clamp(view.right) - clamp(view.left), clamp(view.bottom) - clamp(view.top));
    paintPart(ctx, "#284ee812", "#7d96da", .7 * ratio / pixels);
    if (this.rotationPart) {
      ctx.beginPath();
      ctx.arc(this.rotationPart.x, this.rotationPart.y, 3.25 * ratio / pixels, 0, 2 * Math.PI);
      paintPart(ctx, planInk.edit, "#fff", ratio / pixels);
    } else if (this.activeSpotId) {
      const spot = this.seatPoints.find(point => point.id === this.activeSpotId);
      if (!spot) return;
      const chair = this.plan.seatPart(spot);
      const desk = parts.find(part => part.kind === "desk" && part.spotId === spot.id);
      if (desk) paintFloorPart(ctx, desk, true);
      if (desk?.shape === "joined-workstation") paintWorkstationChair(ctx, chair, desk, true);
      else paintFloorPart(ctx, chair, true);
    }
  }

  draw() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = this.width;
    const height = this.height;
    if (!width || !height) return;
    if (this.pendingView) this.frameWorkspaces(this.pendingView.point, this.pendingView.boardPixels);
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    const { ctx, scale } = this;
    ctx.resetTransform();
    ctx.fillStyle = planInk.outside;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
    ctx.save();
    const projection = this.screenProjection(scale);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.transform(projection.a, projection.b, projection.c, projection.d, projection.e, projection.f);
    this.positionMarkers(projection, width, height);
    this.plan.draw(ctx, this.seatPoints, this.parts, this.partSelection, this.partPreview,
      { activeSpotId: this.activeSpotId, boardScale: this.boardScale, viewport: this.visibleBoard(),
        mobileScope: this.mobileScope, guidingFromHall: Boolean(this.walkingRoute) });
    if (this.joinedEdges?.length && !this.availableEdges) {
      ctx.beginPath();
      for (const seam of this.joinedEdges) {
        const [a, b] = seam.map(point => this.plan.fromBoard(point));
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.strokeStyle = planInk.joined;
      ctx.lineWidth = 3 / scale;
      ctx.stroke();
    }
    if (this.landmarkArea) this.plan.drawLandmarkArea(ctx, this.landmarkArea);
    this.drawSeatTargets();
    ctx.restore();
    if (this.walkingRoute) this.drawWalkingRoute(ratio, projection);
    if (this.availableEdges) this.drawWorkstationEdges(ratio, projection);
    this.drawSelectionRegion(ratio);
    this.drawRotationHandle(ratio);
    if (this.photoReference) {
      ctx.save();
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawPhotoReference(ctx, this.photoReference, point => this.toScreen(point));
      ctx.restore();
    }
    this.areaLabel.hidden = !this.landmarkArea;
    if (this.landmarkArea) {
      const bounds = this.landmarkArea.bounds;
      const a = projectMapPoint(projection, bounds);
      const b = projectMapPoint(projection, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
      this.positionOnScreen(this.areaLabel, { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) }, width, height);
    }
    this.drawMiniMap(ratio);
  }
}
