"use strict";

(function () {
  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  function cropText(key, fallback) {
    const i18n = typeof window !== "undefined" && window.HeystI18n;
    const lang = (typeof document !== "undefined" && document.documentElement.getAttribute("lang")) || "en";
    if (i18n && typeof i18n.t === "function") return i18n.t(lang, key, fallback);
    return fallback;
  }

  function loadImage(dataUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(cropText("err_img_load", "Failed to load image.")));
      img.src = dataUrl;
    });
  }

  function computeDefaultCrop(img) {
    const ratio = img.naturalHeight / Math.max(1, img.naturalWidth);
    // 832x1216 gibi dikey portrelerde yuz genelde ust-orta bolgededir
    return {
      x: 50,
      y: ratio > 1.15 ? 24 : 50,
      zoom: 1,
    };
  }

  function computeDrawRect(img, boxSize, crop) {
    const baseScale = Math.max(boxSize / img.naturalWidth, boxSize / img.naturalHeight);
    const scale = baseScale * clamp(crop.zoom || 1, 1, 4);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const maxOffsetX = Math.max(0, drawW - boxSize);
    const maxOffsetY = Math.max(0, drawH - boxSize);
    const dx = -maxOffsetX * (clamp(crop.x ?? 50, 0, 100) / 100);
    const dy = -maxOffsetY * (clamp(crop.y ?? 50, 0, 100) / 100);
    return { dx, dy, drawW, drawH, maxOffsetX, maxOffsetY };
  }

  function openAvatarCropper({ dataUrl, initialCrop = null, title = "" }) {
    const effectiveTitle = title || cropText("ui_0241", "Chat Avatar Crop (1:1 Circle)");
    return new Promise(async (resolve) => {
      const modal = document.getElementById("avatarCropModal");
      const titleEl = document.getElementById("cropModalTitle");
      const canvas = document.getElementById("cropCanvas");
      const zoomRange = document.getElementById("cropZoomRange");
      const zoomVal = document.getElementById("cropZoomVal");
      const btnReset = document.getElementById("btnCropReset");
      const btnCancel = document.getElementById("btnCropCancel");
      const btnClose = document.getElementById("btnCloseCrop");
      const btnApply = document.getElementById("btnCropApply");

      if (!modal || !canvas) {
        resolve(null);
        return;
      }

      let img;
      try {
        img = await loadImage(dataUrl);
      } catch {
        resolve(null);
        return;
      }

      const viewSize = 320;
      const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      canvas.width = viewSize * dpr;
      canvas.height = viewSize * dpr;
      canvas.style.width = `${viewSize}px`;
      canvas.style.height = `${viewSize}px`;
      const ctx = canvas.getContext("2d");

      const defCrop = computeDefaultCrop(img);
      let state = {
        x: initialCrop && Number.isFinite(Number(initialCrop.x)) ? clamp(Number(initialCrop.x), 0, 100) : defCrop.x,
        y: initialCrop && Number.isFinite(Number(initialCrop.y)) ? clamp(Number(initialCrop.y), 0, 100) : defCrop.y,
        zoom: initialCrop && Number.isFinite(Number(initialCrop.zoom)) ? clamp(Number(initialCrop.zoom), 1, 4) : defCrop.zoom,
      };

      titleEl.textContent = effectiveTitle;
      zoomRange.value = String(state.zoom);
      zoomVal.textContent = `${state.zoom.toFixed(2)}×`;

      function draw() {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, viewSize, viewSize);

        ctx.fillStyle = "#080a0f";
        ctx.fillRect(0, 0, viewSize, viewSize);

        const rect = computeDrawRect(img, viewSize, state);
        ctx.drawImage(img, rect.dx, rect.dy, rect.drawW, rect.drawH);

        // Daire disi karartma maskesi
        const r = viewSize / 2 - 6;
        const cx = viewSize / 2;
        const cy = viewSize / 2;
        ctx.beginPath();
        ctx.rect(0, 0, viewSize, viewSize);
        ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
        ctx.fillStyle = "rgba(5, 7, 12, 0.62)";
        ctx.fill("evenodd");

        // Ince kilavuz cizgileri
        ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx + r, cy);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.stroke();

        // Net daire cercevesi
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.86)";
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.restore();
      }

      let dragging = false;
      let startX = 0;
      let startY = 0;
      let startCropX = state.x;
      let startCropY = state.y;

      const onPointerDown = (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.preventDefault();
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startCropX = state.x;
        startCropY = state.y;
      };

      const onPointerMove = (e) => {
        if (!dragging) return;
        e.preventDefault();
        const rect = computeDrawRect(img, viewSize, state);
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (rect.maxOffsetX > 0.5) {
          state.x = clamp(startCropX - (dx / rect.maxOffsetX) * 100, 0, 100);
        }
        if (rect.maxOffsetY > 0.5) {
          state.y = clamp(startCropY - (dy / rect.maxOffsetY) * 100, 0, 100);
        }
        draw();
      };

      const onPointerUp = () => {
        dragging = false;
      };

      const onWheel = (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        state.zoom = clamp(Number((state.zoom + delta).toFixed(2)), 1, 4);
        zoomRange.value = String(state.zoom);
        zoomVal.textContent = `${state.zoom.toFixed(2)}×`;
        draw();
      };

      const onZoomInput = () => {
        state.zoom = clamp(Number(zoomRange.value) || 1, 1, 4);
        zoomVal.textContent = `${state.zoom.toFixed(2)}×`;
        draw();
      };

      const onReset = () => {
        state = { ...defCrop };
        zoomRange.value = String(state.zoom);
        zoomVal.textContent = `${state.zoom.toFixed(2)}×`;
        draw();
      };

      function cleanup(result) {
        canvas.removeEventListener("pointerdown", onPointerDown);
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        canvas.removeEventListener("wheel", onWheel);
        zoomRange.removeEventListener("input", onZoomInput);
        zoomRange.removeEventListener("change", onZoomInput);
        btnReset.removeEventListener("click", onReset);
        btnCancel.removeEventListener("click", onCancel);
        btnClose.removeEventListener("click", onCancel);
        btnApply.removeEventListener("click", onApply);
        modal.classList.add("hidden");
        resolve(result);
      }

      const onCancel = () => cleanup(null);

      const onApply = () => {
        const outSize = 512;
        const off = document.createElement("canvas");
        off.width = outSize;
        off.height = outSize;
        const octx = off.getContext("2d");
        const rect = computeDrawRect(img, outSize, state);
        octx.fillStyle = "#080a0f";
        octx.fillRect(0, 0, outSize, outSize);
        octx.drawImage(img, rect.dx, rect.dy, rect.drawW, rect.drawH);
        const thumbDataUrl = off.toDataURL("image/png");
        cleanup({
          thumbDataUrl,
          crop: {
            x: Number(state.x.toFixed(2)),
            y: Number(state.y.toFixed(2)),
            zoom: Number(state.zoom.toFixed(2)),
          },
        });
      };

      canvas.addEventListener("pointerdown", onPointerDown);
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
      canvas.addEventListener("wheel", onWheel, { passive: false });
      zoomRange.addEventListener("input", onZoomInput);
      zoomRange.addEventListener("change", onZoomInput);
      btnReset.addEventListener("click", onReset);
      btnCancel.addEventListener("click", onCancel);
      btnClose.addEventListener("click", onCancel);
      btnApply.addEventListener("click", onApply);

      modal.classList.remove("hidden");
      draw();
    });
  }

  const bgImgRatioCache = new Map();

  function resolveBgImageRatio(imgEl) {
    if (!imgEl) return 0;
    let url = imgEl.dataset && imgEl.dataset.bgUrl ? imgEl.dataset.bgUrl : "";
    if (!url && imgEl.style && imgEl.style.backgroundImage) {
      const m = imgEl.style.backgroundImage.match(/url\(["']?(.+?)["']?\)/i);
      if (m && m[1]) url = m[1];
    }
    if (!url || url === "none") return 0;
    if (bgImgRatioCache.has(url)) {
      return bgImgRatioCache.get(url) || 0;
    }
    bgImgRatioCache.set(url, 0);
    const probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        bgImgRatioCache.set(url, probe.naturalWidth / probe.naturalHeight);
      }
    };
    probe.onerror = () => {
      bgImgRatioCache.delete(url);
    };
    probe.src = url;
    return 0;
  }

  function bindBgStagePreview({ boxEl, getBg, onUpdate }) {
    if (!boxEl) return;
    const imgEl = boxEl.querySelector(".bg-preview-img") || boxEl;
    let dragging = false;
    let activePointerId = null;
    let startX = 0;
    let startY = 0;
    let baseFx = 50;
    let baseFy = 50;

    boxEl.addEventListener("pointerenter", () => {
      resolveBgImageRatio(imgEl);
    });

    boxEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const bg = getBg();
      if (!bg || (bg.mode !== "preset" && bg.mode !== "custom")) return;
      e.preventDefault();
      resolveBgImageRatio(imgEl);
      dragging = true;
      activePointerId = e.pointerId;
      try {
        boxEl.setPointerCapture(e.pointerId);
      } catch {}
      startX = e.clientX;
      startY = e.clientY;
      baseFx = Number.isFinite(Number(bg.focusX)) ? Number(bg.focusX) : 50;
      baseFy = Number.isFinite(Number(bg.focusY)) ? Number(bg.focusY) : 50;
    });

    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const bg = getBg();
      if (!bg || (bg.mode !== "preset" && bg.mode !== "custom")) return;
      const w = Math.max(1, imgEl.clientWidth);
      const h = Math.max(1, imgEl.clientHeight);
      const zoom = Math.max(1, Number(bg.zoom) || 1);
      const boxRatio = w / h;
      const imgRatio = resolveBgImageRatio(imgEl) || boxRatio;
      let baseW = w;
      let baseH = h;
      if (imgRatio > boxRatio) {
        baseW = h * imgRatio;
        baseH = h;
      } else {
        baseW = w;
        baseH = w / imgRatio;
      }
      const rangeX = Math.max(0, baseW * zoom - w);
      const rangeY = Math.max(0, baseH * zoom - h);
      const moveX = e.clientX - startX;
      const moveY = e.clientY - startY;

      const nextFx = rangeX >= 2 ? clamp(baseFx - (moveX / rangeX) * 100, 0, 100) : baseFx;
      const nextFy = rangeY >= 2 ? clamp(baseFy - (moveY / rangeY) * 100, 0, 100) : baseFy;
      onUpdate({
        focusX: Number(nextFx.toFixed(1)),
        focusY: Number(nextFy.toFixed(1)),
      });
    });

    const endDrag = () => {
      dragging = false;
      if (activePointerId !== null) {
        try {
          boxEl.releasePointerCapture(activePointerId);
        } catch {}
        activePointerId = null;
      }
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);

    boxEl.addEventListener(
      "wheel",
      (e) => {
        const bg = getBg();
        if (!bg || (bg.mode !== "preset" && bg.mode !== "custom")) return;
        e.preventDefault();
        const curZoom = Number.isFinite(Number(bg.zoom)) ? Number(bg.zoom) : 1;
        const nextZoom = clamp(Number((curZoom + (e.deltaY < 0 ? 0.1 : -0.1)).toFixed(2)), 1, 2.5);
        onUpdate({ zoom: nextZoom });
      },
      { passive: false }
    );
  }

  async function renderCroppedThumbDataUrl(dataUrl, crop = null, outSize = 512) {
    if (!dataUrl) return "";
    try {
      const img = await loadImage(dataUrl);
      const defCrop = computeDefaultCrop(img);
      const effCrop = {
        x: crop && Number.isFinite(Number(crop.x)) ? clamp(Number(crop.x), 0, 100) : defCrop.x,
        y: crop && Number.isFinite(Number(crop.y)) ? clamp(Number(crop.y), 0, 100) : defCrop.y,
        zoom: crop && Number.isFinite(Number(crop.zoom)) ? clamp(Number(crop.zoom), 1, 4) : defCrop.zoom,
      };
      const off = document.createElement("canvas");
      off.width = outSize;
      off.height = outSize;
      const octx = off.getContext("2d");
      const rect = computeDrawRect(img, outSize, effCrop);
      octx.fillStyle = "#080a0f";
      octx.fillRect(0, 0, outSize, outSize);
      octx.drawImage(img, rect.dx, rect.dy, rect.drawW, rect.drawH);
      return off.toDataURL("image/png");
    } catch {
      return "";
    }
  }

  window.HeystCropper = {
    openAvatarCropper,
    renderCroppedThumbDataUrl,
    bindBgStagePreview,
  };
})();
