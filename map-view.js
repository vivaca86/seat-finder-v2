class MapView {
  constructor(stage, markerLayer, { plan, pick, selectRegion, zoomChange, beginPartDrag, hoverPart, ambiguousTouch }) {
    this.canvas = stage.querySelector("canvas");
    this.ctx = this.canvas.getContext("2d");
    this.areaLabel = stage.querySelector(".map-area-label");
    this.miniMap = document.getElementById("app-mini-map");
    this.rotationHandle = stage.querySelector(".map-rotation-handle");
    this.markerLayer = markerLayer;
    this.markers = new Map();
    this.seatPoints = [];
    this.seatTargets = [];
    this.numberLabels = [];
    this.pick = pick;
    this.beginPartDrag = beginPartDrag;
    this.hoverPart = hoverPart;
    this.ambiguousTouch = ambiguousTouch;
    this.selectRegion = selectRegion;
    this.zoomChange = zoomChange;
    this.pointers = new Map();
    this.plan = plan;
    this.minZoom = 1;
    this.maxZoom = 12;
    this.fit();
    new ResizeObserver(() => this.requestDraw()).observe(this.canvas);
    this.bindControls();
  }

  get width() { return this.canvas.clientWidth; }
  get height() { return this.canvas.clientHeight; }

  scaleFor(bounds, padding) {
    const projectedWidth = bounds.width * this.plan.horizontalScale;
    return Math.max(0.01, Math.min((this.width - padding) / projectedWidth, (this.height - padding) / bounds.height));
  }

  get fitScale() {
    return this.scaleFor(this.plan.frame, this.width < 500 ? 24 : 44);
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
    const numbered = this.numberAt(point);
    if (numbered) return { kind: "registered", point: numbered };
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
    if (hit.kind === "registered") this.selectMarker(hit.point.id);
    else this.pick(current.point, "touch");
  }

  numberAt(point) {
    if (!this.numberLabels?.length) return null;
    const p = this.plan.toBoard(point);
    return this.numberLabels.find(label =>
      Math.abs(label.x - p.x) <= label.w / 2 && Math.abs(label.y - p.y) <= label.h / 2)?.seat;
  }

  setPlan(plan) {
    this.plan = plan;
    this.numberLabels = [];
    this.parts = undefined;
    this.fit();
  }

  setSeatLayout(points, targets, showTargets = true, labels = [], pickTouchSeats = true) {
    this.seatPoints = points;
    this.seatLabels = labels;
    this.numberLabels = [];
    this.seatTargets = targets;
    this.showSeatTargets = showTargets;
    this.pickTouchSeats = pickTouchSeats;
    if (!targets.length) this.canvas.classList.remove("is-spot-hovered");
    this.requestDraw();
  }

  setFloorParts(parts, selection, preview, rotationPart, seam, availableEdges = null) {
    this.parts = parts;
    this.partSelection = selection;
    this.partPreview = preview;
    this.rotationPart = rotationPart;
    this.seam = seam;
    this.availableEdges = availableEdges;
    if (!rotationPart) this.rotationHandle.hidden = true;
    this.requestDraw();
  }

  guideAt(point, padding, target) {
    if (!this.availableEdges?.length) return null;
    // Prefer the painted line at a shared vertex without stealing a tap on a closer, blocked side.
    const raw = target ? Math.min(...deskGeometry(target).joints.map(seam => distanceToDeskJoint(point, seam))) : Infinity;
    let distance = Math.min(padding, raw + 1 / this.boardScale);
    let closest;
    for (const edge of this.availableEdges) {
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
    const { x, y, width, height } = this.plan.frame;
    this.center = {
      x: Math.max(x, Math.min(x + width, point.x)),
      y: Math.max(y, Math.min(y + height, point.y))
    };
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
    this.zoomChange(this.zoom, this.minZoom, this.maxZoom);
    this.requestDraw();
  }

  fit() {
    const { x, y, width, height } = this.plan.frame;
    this.moveTo({ x: x + width / 2, y: y + height / 2 }, this.minZoom);
  }

  focus(point) {
    this.moveTo(point, Math.max(this.zoom, this.width < 540 ? 4.1 : 3.2));
  }

  showSearchSeat(point) {
    this.frameWorkspaces(point, this.width < 620 ? 2.8 : 3.4);
  }

  showFloorWorkspaces() {
    const desks = (this.parts ?? this.plan.objects).filter(part => part.kind === "desk");
    if (!desks.length) { this.fit(); return; }
    const preferred = { x: boardSize * .19, y: boardSize * .21 };
    const distance = part => Math.hypot(part.x - preferred.x, part.y - preferred.y);
    const desk = desks.reduce((nearest, part) => distance(part) < distance(nearest) ? part : nearest);
    this.frameWorkspaces(this.plan.fromBoard(desk), this.width < 620 ? 2.25 : 2.65);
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
    this.moveTo({
      x: keepFloorVisible(point.x, frame.x, frame.width, this.width / (scale * this.plan.horizontalScale)),
      y: keepFloorVisible(point.y, frame.y, frame.height, this.height / scale)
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

  toScreen({ x, y }) {
    return { x: this.width / 2 + (x - this.center.x) * this.scaleX, y: this.height / 2 + (y - this.center.y) * this.scale };
  }

  toFloor({ x, y }) {
    return { x: this.center.x + (x - this.width / 2) / this.scaleX, y: this.center.y + (y - this.height / 2) / this.scale };
  }

  screenPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  insideScreen({ x, y }) {
    return {
      x: Math.max(0, Math.min(this.width, x)),
      y: Math.max(0, Math.min(this.height, y))
    };
  }

  pan(dx, dy) {
    this.moveTo({ x: this.center.x - dx / this.scaleX, y: this.center.y - dy / this.scale }, this.zoom);
  }

  zoomAt(factor, anchor = { x: this.width / 2, y: this.height / 2 }, destination = anchor) {
    const target = this.toFloor(anchor);
    const zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const scale = this.fitScale * zoom;
    this.moveTo({
      x: target.x - (destination.x - this.width / 2) / (scale * this.plan.horizontalScale),
      y: target.y - (destination.y - this.height / 2) / scale
    }, zoom);
  }

  bindControls() {
    this.canvas.addEventListener("wheel", event => {
      event.preventDefault();
      if (this.regionDrag || this.partDrag) return;
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      this.zoomAt(Math.exp(-pixels * 0.0016), this.screenPoint(event));
    }, { passive: false });

    const stage = this.canvas.parentElement;
    const isMapSurface = node => node === this.canvas || node === stage || this.markerLayer.contains(node);
    let touchStart = null, suppressTouchClick = false;
    document.addEventListener("pointerdown", event => {
      suppressTouchClick = event.pointerType === "touch" && event.button === 0 && isMapSurface(event.target);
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
      if (event.target !== this.canvas && (event.pointerType !== "touch" || !isMapSurface(event.target))) return;
      const point = this.screenPoint(event);
      if (this.pointers.size === 0) {
        this.downPoint = point;
        this.moved = false;
        if (event.pointerType === "touch") {
          const floorPoint = this.toFloor(point);
          touchStart = { floorPoint, hit: this.touchSeatAt(floorPoint) };
        }
        if (this.regionSelecting) {
          event.preventDefault();
          const start = this.insideScreen(point);
          this.regionDrag = { start, end: start };
        }
      } else {
        this.moved = true;
        this.regionDrag = null;
        this.partDrag?.cancel();
        this.partDrag = null;
        this.requestDraw();
      }
      this.pointers.set(event.pointerId, point);
      this.canvas.setPointerCapture(event.pointerId);
    });

    this.canvas.addEventListener("pointermove", event => {
      const previous = this.pointers.get(event.pointerId);
      const next = this.screenPoint(event);
      if (!previous) {
        if (event.pointerType === "mouse") {
          const point = this.toFloor(next);
          this.canvas.classList.toggle("is-spot-hovered", Boolean(this.seatTargetAt(point)));
          this.canvas.classList.toggle("is-desk-grabbable", Boolean(this.hoverPart(point)));
        }
        return;
      }
      this.pointers.set(event.pointerId, next);
      if (this.regionDrag) {
        this.regionDrag.end = this.insideScreen(next);
        this.moved ||= Math.hypot(next.x - this.downPoint.x, next.y - this.downPoint.y) > 5;
        this.requestDraw();
        return;
      }
      const second = Array.from(this.pointers.entries()).find(([id]) => id !== event.pointerId)?.[1];
      if (second) {
        const oldMid = { x: (previous.x + second.x) / 2, y: (previous.y + second.y) / 2 };
        const newMid = { x: (next.x + second.x) / 2, y: (next.y + second.y) / 2 };
        const before = Math.hypot(previous.x - second.x, previous.y - second.y);
        const after = Math.hypot(next.x - second.x, next.y - second.y);
        this.zoomAt(after / Math.max(1, before), oldMid, newMid);
      } else if (this.partDrag) {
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
      this.canvas.classList.remove("is-spot-hovered", "is-desk-grabbable");
      if (!this.pointers.size) this.hoverPart(null);
    });

    const finishPointer = event => {
      if (!this.pointers.delete(event.pointerId)) return;
      if (this.pointers.size > 0) return;
      this.canvas.classList.remove("is-panning");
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
          const numbered = this.numberAt(point);
          if (numbered) this.selectMarker(numbered.id);
          else this.pick(point, event.pointerType);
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
          if (!this.partDrag) return;
          this.partDrag.cancel();
          this.partDrag = null;
          this.moved = true;
          break;
        case "ArrowUp": this.pan(0, step); break;
        case "ArrowDown": this.pan(0, -step); break;
        case "ArrowLeft": this.pan(step, 0); break;
        case "ArrowRight": this.pan(-step, 0); break;
        case "+": case "=": this.zoomAt(1.35); break;
        case "-": this.zoomAt(1 / 1.35); break;
        case "0": this.fit(); break;
        case "Enter": this.pick(this.center, "keyboard"); break;
        default: return;
      }
      event.preventDefault();
    });
  }

  setMarkers(seats, activeId, draft, select) {
    this.selectMarker = select;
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
          node.addEventListener("click", () => this.selectMarker(point.id));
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
      marker.node.className = `map-marker${point.active ? " is-active" : ""}${point.draft ? " is-draft" : ""}`;
      marker.node.classList.toggle("is-removal", Boolean(point.removal));
      if (!point.draft) {
        marker.node.setAttribute("aria-label", `${point.code} 좌석`);
        marker.node.title = point.code;
      }
      marker.label.textContent = point.code;
      marker.label.hidden = !(point.active || point.draft);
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
    for (const spot of this.seatTargets) {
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
    const reach = Math.max(44, rotationPart.height * this.boardScale / 2 + 23);
    const inset = rotationHandle.offsetWidth / 2 + 3;
    const handlePoint = direction => ({
      x: Math.max(inset, Math.min(width - inset, center.x + Math.sin(angle) * reach * direction)),
      y: Math.max(inset, Math.min(height - inset, center.y - Math.cos(angle) * reach * direction))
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

  position(node, point, forceHidden = false) {
    const { x, y } = this.toScreen(point);
    node.hidden = forceHidden || x < 0 || y < 0 || x > this.width || y > this.height;
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.classList.toggle("label-below", y < 52);
  }

  requestDraw() {
    if (this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => {
      this.drawQueued = false;
      this.draw();
    });
  }

  drawWorkstationEdges(ratio, width, height, scaleX, scale) {
    const { ctx, center, plan } = this;
    const frame = plan.frame;
    const left = width / 2 + (frame.x - center.x) * scaleX, top = height / 2 + (frame.y - center.y) * scale;
    const sx = frame.width * scaleX / boardSize, sy = frame.height * scale / boardSize;
    const line = ([a, b]) => {
      ctx.moveTo(left + a.x * sx, top + a.y * sy);
      ctx.lineTo(left + b.x * sx, top + b.y * sy);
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
      if (seam !== this.seam) line(seam);
    }
    stroke(planInk.guide, 3);
    if (this.seam) {
      ctx.beginPath();
      line(this.seam);
      stroke(planInk.joined, 4);
      for (const p of this.seam) {
        ctx.beginPath();
        ctx.arc(left + p.x * sx, top + p.y * sy, 2.75, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.75;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  drawMiniMap(ratio) {
    const mini = this.miniMap;
    if (!mini || !mini.clientWidth || !mini.clientHeight) return;
    const w = Math.round(mini.clientWidth * ratio), h = Math.round(mini.clientHeight * ratio);
    if (mini.width !== w) mini.width = w;
    if (mini.height !== h) mini.height = h;
    const pixels = Math.min(w - 8 * ratio, h - 6 * ratio) / boardSize;
    if (pixels <= 0) return;
    const dx = (w - boardSize * pixels) / 2, dy = (h - boardSize * pixels) / 2;
    const parts = this.parts ?? this.plan.objects;
    let base = this.miniBase;
    if (!base || base.parts !== parts || base.image.width !== w || base.image.height !== h) {
      const image = document.createElement("canvas");
      image.width = w;
      image.height = h;
      const ctx = image.getContext("2d");
      ctx.fillStyle = "#edf0f6";
      ctx.fillRect(0, 0, w, h);
      ctx.setTransform(pixels, 0, 0, pixels, dx, dy);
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
      this.miniBase = base = { parts, image };
    }
    const ctx = mini.getContext("2d");
    ctx.resetTransform();
    ctx.drawImage(base.image, 0, 0);
    ctx.setTransform(pixels, 0, 0, pixels, dx, dy);
    const start = this.plan.toBoard(this.toFloor({ x: 0, y: 0 }));
    const end = this.plan.toBoard(this.toFloor({ x: this.width, y: this.height }));
    const clamp = v => Math.max(0, Math.min(boardSize, v));
    ctx.beginPath();
    ctx.rect(clamp(start.x), clamp(start.y), clamp(end.x) - clamp(start.x), clamp(end.y) - clamp(start.y));
    paintPart(ctx, "#284ee812", "#7d96da", .7 * ratio / pixels);
    const anchor = this.rotationPart ?? (this.activePoint && this.plan.toBoard(this.activePoint));
    if (anchor) {
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, 3.25 * ratio / pixels, 0, 2 * Math.PI);
      paintPart(ctx, planInk.edit, "#fff", ratio / pixels);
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
    const { ctx, scale, scaleX } = this;
    ctx.resetTransform();
    ctx.fillStyle = planInk.outside;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
    ctx.save();
    ctx.setTransform(scaleX * ratio, 0, 0, scale * ratio,
      (width / 2 - this.center.x * scaleX) * ratio, (height / 2 - this.center.y * scale) * ratio);
    const labels = this.boardScale >= 1.7 ? this.seatLabels ?? [] : [];
    const reserved = [];
    for (const { node, point } of this.markers.values()) this.position(node, point);
    const boardScaleX = scaleX * this.plan.frame.width / boardSize;
    for (const { node, point, label } of labels.length ? this.markers.values() : []) {
      if (node.hidden) continue;
      const p = this.plan.toBoard(point), dot = node.getBoundingClientRect();
      reserved.push({ ...p, w: dot.width / boardScaleX, h: dot.height / this.boardScale });
      if (label.hidden) continue;
      const tag = label.getBoundingClientRect();
      reserved.push({ x: p.x + (tag.left + tag.width / 2 - dot.left - dot.width / 2) / boardScaleX,
        y: p.y + (tag.top + tag.height / 2 - dot.top - dot.height / 2) / this.boardScale,
        w: (tag.width + 4) / boardScaleX, h: (tag.height + 4) / this.boardScale });
    }
    const topLeft = this.plan.toBoard(this.toFloor({ x: 0, y: 0 }));
    const bottomRight = this.plan.toBoard(this.toFloor({ x: width, y: height }));
    const viewport = { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
    this.numberLabels = this.plan.draw(ctx, this.seatPoints, this.parts, this.partSelection, this.partPreview,
      labels, reserved, this.activeSpotId, this.boardScale, viewport);
    if (this.seam && !this.availableEdges) {
      const [a, b] = this.seam.map(point => this.plan.fromBoard(point));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = planInk.joined;
      ctx.lineWidth = 3 / scale;
      ctx.stroke();
    }
    if (this.landmarkArea) this.plan.drawLandmarkArea(ctx, this.landmarkArea);
    this.drawSeatTargets();
    ctx.restore();
    if (this.availableEdges) this.drawWorkstationEdges(ratio, width, height, scaleX, scale);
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
      const { x, y, width } = this.landmarkArea.bounds;
      this.position(this.areaLabel, { x: x + width / 2, y });
    }
    this.drawMiniMap(ratio);
  }
}
