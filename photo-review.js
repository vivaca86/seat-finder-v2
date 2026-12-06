const photoUI = Object.fromEntries([
  "open", "tools", "request", "camera", "region", "attach", "files", "download", "import", "draft-file", "compare",
  "apply", "close", "message"
].map(name => [name, document.getElementById(`photo-${name}`)]));

function photoPreviewLayout() {
  const photo = state.photoEdit;
  return photo?.showDraft ? photo.proposal?.layout : null;
}

function photoRegionSelecting() {
  return state.photoEdit?.phase === "region" && !state.busy && seatSync.canEdit;
}

function renderPhotoReview() {
  const photo = state.photoEdit;
  const mode = state.mode === "register" && seatSync.canEdit;
  document.body.classList.toggle("is-photo-review", Boolean(photo));
  photoUI.open.hidden = !mode || (!photo && hasActiveEditorTool());
  photoUI.open.disabled = state.busy;
  photoUI.open.setAttribute("aria-expanded", String(Boolean(photo)));
  photoUI.tools.hidden = !photo;
  if (!photo) return;
  photoUI.request.hidden = Boolean(photo.proposal);
  photoUI.camera.setAttribute("aria-pressed", String(["camera", "facing"].includes(photo.phase)));
  photoUI.region.setAttribute("aria-pressed", String(photo.phase === "region"));
  photoUI.attach.textContent = photo.files.length ? `첨부 사진 ${photo.files.length}장` : "사진 첨부";
  photoUI.download.disabled = photo.saving || seatSync.status !== "ready" || !photo.camera || !photo.facing || !photo.bounds;
  photoUI.import.disabled = state.busy;
  photoUI.compare.hidden = !photo.proposal;
  photoUI.compare.disabled = state.busy;
  photoUI.compare.textContent = photo.showDraft ? "현재 도면 보기" : "시안 보기";
  photoUI.compare.setAttribute("aria-pressed", String(Boolean(photo.showDraft)));
  photoUI.apply.hidden = !photo.proposal;
  const outdated = photo.proposal && photo.proposal.baseRevision !== (seatSync.records.get(state.floor)?.revision ?? 0);
  photoUI.apply.disabled = state.busy || seatSync.status !== "ready" || !seatSync.canEdit || !photo.showDraft || Boolean(outdated);
  if (outdated) showMessage(photoUI.message, "공유 도면이 바뀌었습니다. 최신 도면을 기준으로 시안을 다시 확인해 주세요.", "error");
  photoUI.close.disabled = state.busy;
}

function showPhotoReview(message, kind = "") {
  showMessage(photoUI.message, message, kind);
  renderRegister();
  renderPins();
}

function closePhotoReview() {
  if (state.busy) return;
  state.photoEdit = null;
  renderRegister();
  renderPins();
  ui.canvas.focus({ preventScroll: true });
}

function pickPhotoPoint(point) {
  const photo = state.photoEdit;
  if (state.busy || !photo || !["camera", "facing"].includes(photo.phase)) return;
  if (!mapView.plan.floorZone(point)) {
    showPhotoReview("도면 안쪽을 선택해 주세요.", "error");
    return;
  }
  const position = { x: Math.round(point.x), y: Math.round(point.y) };
  if (photo.phase === "camera") {
    Object.assign(photo, { camera: position, facing: null, phase: "facing" });
    showPhotoReview("카메라가 향한 쪽을 도면에서 한 번 더 선택해 주세요.");
  } else {
    const start = mapView.plan.toBoard(photo.camera), end = mapView.plan.toBoard(position);
    if (Math.hypot(end.x - start.x, end.y - start.y) < 5) {
      showPhotoReview("촬영 위치에서 떨어진 지점으로 방향을 표시해 주세요.", "error");
      return;
    }
    Object.assign(photo, { facing: position, phase: null });
    showPhotoReview(photo.bounds ? "촬영 위치와 방향을 표시했습니다." : "수정 구역을 드래그해 표시해 주세요.");
  }
}

function pickPhotoRegion(start, end) {
  if (!photoRegionSelecting()) return;
  const { x, y, width, height } = mapView.plan.frame;
  const left = Math.max(x, Math.min(start.x, end.x));
  const right = Math.min(x + width, Math.max(start.x, end.x));
  const top = Math.max(y, Math.min(start.y, end.y));
  const bottom = Math.min(y + height, Math.max(start.y, end.y));
  if (right - left < width * .006 || bottom - top < height * .006) {
    showPhotoReview("수정할 구역의 범위를 드래그해 주세요.", "error");
    return;
  }
  Object.assign(state.photoEdit, { bounds: { left, top, right, bottom }, phase: null });
  showPhotoReview(state.photoEdit.camera && state.photoEdit.facing ? "수정 구역을 표시했습니다." :
    "촬영 위치와 방향도 도면에 표시해 주세요.");
}

function drawPhotoReference(ctx, photo, project) {
  ctx.save();
  ctx.strokeStyle = "#286196";
  ctx.lineWidth = 2;
  if (photo.bounds) {
    const { left, top, right, bottom } = photo.bounds;
    const start = project({ x: left, y: top }), end = project({ x: right, y: bottom });
    const w = end.x - start.x, h = end.y - start.y;
    ctx.setLineDash([7, 4]);
    ctx.fillStyle = "#5b9bd426";
    ctx.fillRect(start.x, start.y, w, h);
    ctx.strokeRect(start.x, start.y, w, h);
    ctx.setLineDash([]);
  }
  if (photo.camera) {
    const from = project(photo.camera);
    ctx.fillStyle = "#286196";
    if (photo.facing) {
      const to = project(photo.facing);
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineTo(to.x - Math.cos(angle - .52) * 12, to.y - Math.sin(angle - .52) * 12);
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(to.x - Math.cos(angle + .52) * 12, to.y - Math.sin(angle + .52) * 12);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(from.x, from.y, 5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.stroke();
  }
  ctx.restore();
}

async function savePhotoRequest() {
  const photo = state.photoEdit;
  if (!photo || photoUI.download.disabled) return;
  photo.saving = true;
  const floor = state.floor, plan = floors.get(floor).plan;
  const revision = seatSync.records.get(floor)?.revision ?? 0;
  const points = allSeatSpots(), parts = activeFloorParts();
  const mark = { camera: photo.camera, facing: photo.facing, bounds: photo.bounds };
  const files = photo.files;
  const images = [];
  showPhotoReview("사진 요청 자료를 만드는 중입니다.");
  try {
    const size = 1200, margin = 24, title = 72;
    let imageHeight = 0;
    for (const file of files) {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
      const image = { bitmap, w: Math.round(bitmap.width * scale), h: Math.round(bitmap.height * scale) };
      images.push(image);
      imageHeight += image.h + margin;
      if (imageHeight + size + title + margin > 8192) {
        showPhotoReview("한 이미지에 담기에는 사진이 많습니다. 사진을 나누어 저장해 주세요.", "error");
        return;
      }
    }
    const canvas = document.createElement("canvas");
    canvas.width = size + margin * 2;
    canvas.height = title + size + margin + imageHeight;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#183934";
    ctx.font = "bold 24px sans-serif";
    ctx.fillText(`자리 찾기 v2 · ${floor}층 사진 수정 요청 · 도면 버전 ${revision}`, margin, 38);
    const { x, y, width, height } = plan.frame;
    const sx = size / width, sy = size / height;
    const matrix = floorViewMatrix(plan.viewTurns, sx, sy, { x: x + width / 2, y: y + height / 2 },
      { x: margin + size / 2, y: title + size / 2 });
    const project = point => projectMapPoint(matrix, point);
    ctx.save();
    ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
    plan.draw(ctx, points, parts);
    ctx.restore();
    drawPhotoReference(ctx, mark, project);
    let top = title + size + margin;
    for (const image of images) {
      ctx.drawImage(image.bitmap, margin + (size - image.w) / 2, top, image.w, image.h);
      top += image.h + margin;
    }
    const file = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .93));
    if (!file) throw new Error("Could not export the capture");
    const href = URL.createObjectURL(file);
    const download = document.createElement("a");
    download.href = href;
    download.download = `자리찾기-v2-${floor}층-사진-수정요청-v${revision}.jpg`;
    download.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    if (state.photoEdit === photo) showPhotoReview("저장한 자료를 채팅에 첨부해 주세요.", "success");
  } catch {
    if (state.photoEdit === photo) showPhotoReview("사진 자료를 만들 수 없습니다. JPG나 PNG 사진을 선택해 주세요.", "error");
  } finally {
    for (const { bitmap } of images) bitmap.close();
    photo.saving = false;
    if (state.photoEdit === photo) renderPhotoReview();
  }
}

async function readPhotoProposal(event) {
  const [file] = event.target.files;
  event.target.value = "";
  const photo = state.photoEdit, floor = state.floor;
  if (!file || !photo || state.busy) return;
  const request = (photo.fileRequest ?? 0) + 1;
  Object.assign(photo, { fileRequest: request, proposal: null, showDraft: false });
  showPhotoReview("선택한 시안을 확인하고 있습니다.");
  const current = () => state.photoEdit === photo && state.floor === floor && photo.fileRequest === request;
  try {
    if (file.size > 1050000) throw new Error("Large proposal");
    const data = JSON.parse(await file.text());
    if (!current()) return;
    if (!data || data.site !== "seat-finder-v2" || !Number.isSafeInteger(data.baseRevision) || data.baseRevision < 0 ||
        !data.layout || !Object.hasOwn(data.layout, "objects")) {
      throw new Error("Invalid proposal");
    }
    if (data.floor !== floor) {
      showPhotoReview("시안에 해당하는 층에서 다시 불러와 주세요.", "error");
      return;
    }
    if (data.baseRevision !== (seatSync.records.get(floor)?.revision ?? 0)) {
      showPhotoReview("시안을 만든 뒤 도면이 바뀌었습니다. 최신 도면을 기준으로 시안을 업데이트해 주세요.", "error");
      return;
    }
    const layout = validateSeatData({ groups: state.groups, ...data.layout }, floor);
    const error = retainedSeatError(state, layout, floor);
    if (error) {
      showPhotoReview(`${error} 시안을 확인해 주세요.`, "error");
      return;
    }
    Object.assign(photo, { proposal: { baseRevision: data.baseRevision, layout }, showDraft: true, phase: null });
    showPhotoReview("불러온 시안입니다. 배치를 확인한 뒤 적용할 수 있습니다.");
  } catch {
    if (current()) showPhotoReview("시안 파일을 읽을 수 없습니다. 받아 둔 JSON 시안을 선택해 주세요.", "error");
  }
}

async function applyPhotoProposal() {
  const proposal = state.photoEdit?.proposal;
  if (!proposal || photoUI.apply.disabled) return;
  setBusy(true);
  try {
    const result = await updateSeatData((layout, revision) => {
      if (proposal.baseRevision !== revision) {
        return { error: "도면이 바뀌었습니다. 최신 도면을 기준으로 시안을 다시 확인해 주세요." };
      }
      const error = retainedSeatError(layout, proposal.layout, state.floor);
      if (error) return { error };
      Object.assign(layout, proposal.layout);
    });
    if (result.error) {
      showPhotoReview(result.error, "error");
      return;
    }
    state.photoEdit = null;
    renderUpdatedSeatData();
    showMessage(ui.spotMessage, "사진 시안을 적용했습니다.", "success");
  } catch {
    showPhotoReview("시안을 저장할 수 없습니다. 공유 저장 연결을 확인해 주세요.", "error");
  } finally {
    setBusy(false);
  }
}

function bindPhotoReview() {
  photoUI.open.addEventListener("click", () => {
    if (state.photoEdit) return closePhotoReview();
    if (state.mode !== "register" || !seatSync.canEdit || hasActiveEditorTool() || state.busy) return;
    state.photoEdit = { phase: "camera", files: [] };
    showMessage(ui.spotMessage, "");
    showPhotoReview("사진을 찍은 위치를 도면에서 선택해 주세요.");
    ui.canvas.focus({ preventScroll: true });
  });
  photoUI.camera.addEventListener("click", () => {
    state.photoEdit.phase = "camera";
    showPhotoReview("사진을 찍은 위치를 도면에서 선택해 주세요.");
  });
  photoUI.region.addEventListener("click", () => {
    const photo = state.photoEdit;
    photo.phase = photo.phase === "region" ? null : "region";
    showPhotoReview(photo.phase ? "수정할 구역을 드래그해 표시해 주세요." : "");
  });
  photoUI.attach.addEventListener("click", () => photoUI.files.click());
  photoUI.files.addEventListener("change", event => {
    const files = [...event.target.files];
    event.target.value = "";
    if (files.length && state.photoEdit) {
      state.photoEdit.files = files;
      showPhotoReview(`사진 ${files.length}장을 첨부했습니다.`);
    }
  });
  photoUI.download.addEventListener("click", savePhotoRequest);
  photoUI.import.addEventListener("click", () => photoUI["draft-file"].click());
  photoUI["draft-file"].addEventListener("change", readPhotoProposal);
  photoUI.compare.addEventListener("click", () => {
    const photo = state.photoEdit;
    photo.showDraft = !photo.showDraft;
    showPhotoReview(photo.showDraft ? "불러온 시안입니다." : "현재 저장된 도면입니다.");
  });
  photoUI.apply.addEventListener("click", applyPhotoProposal);
  photoUI.close.addEventListener("click", closePhotoReview);
}
