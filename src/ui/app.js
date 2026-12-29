"use strict";

const $ = (id) => document.getElementById(id);
const RING_CIRC = 2 * Math.PI * 13;
const Icons = window.HeystIcons;
const Presets = window.HeystPresets;
const Cropper = window.HeystCropper;

let appState = null;
let characters = [];
let chats = [];
let personas = [];
let activePersona = null;
let loreEntries = [];
let activeCharacter = null;
let activeChat = null;
let localTrStatus = null;
let builtinAssets = { avatars: [], backgrounds: [] };

let showcaseOpen = false;
let showcaseTab = "mine";
let showcaseTagFilter = "";
let roleplayPacks = [];
let packCategories = [];
let packsIsDev = false;
let packCategoryFilter = "all";
let packSelectedLang = "tr";
let previewPackId = "";
let previewPackLang = "tr";
let previewGreetingIdx = 0;
let previewShowTrGreeting = false;
let pvPackId = "";
let pvDraft = null;
let charQuickTargetId = "";
let charBgDraft = null;
let charAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null };
let personaAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null };
let appearanceDraft = null;
let avatarGalleryCallback = null;

let downloadQueue = [];
let localModels = [];
let localModelsByName = new Map();
let currentHfRepos = [];
let currentHfFiles = [];
let currentDirectFiles = [];
let recommendedData = null;
let selectedRecTier = "all";
let recTierInitialized = false;
let resolvingRecIds = new Set();
let gpuInfo = null;
let inspectedBackup = null;

let activeRequest = null; // { requestId, msgId, swipeIndex, mode, baseText }
let isSendingMessage = false;
let lastContextTrimmedCount = 0;
let ctxMeterSeq = 0;
let msgSearchMatches = [];
let msgSearchIdx = -1;

function clearMsgSearchHighlights() {
  for (const el of document.querySelectorAll("#messageList .msg.msg-search-hit, #messageList .msg.msg-search-active")) {
    el.classList.remove("msg-search-hit", "msg-search-active");
  }
  msgSearchMatches = [];
  msgSearchIdx = -1;
  const cnt = $("msgSearchCount");
  if (cnt) cnt.textContent = "0 / 0";
}

function runMsgSearch(rawQuery) {
  clearMsgSearchHighlights();
  const q = String(rawQuery || "").trim();
  if (!q) return;
  const qLower = q.toLowerCase();
  const qTr = q.toLocaleLowerCase("tr-TR");
  const msgEls = Array.from(document.querySelectorAll("#messageList .msg"));
  for (const el of msgEls) {
    const body = el.querySelector(".msg-body");
    const txt = body ? body.textContent || "" : "";
    if (txt.toLowerCase().includes(qLower) || txt.toLocaleLowerCase("tr-TR").includes(qTr)) {
      el.classList.add("msg-search-hit");
      msgSearchMatches.push(el);
    }
  }
  if (msgSearchMatches.length > 0) {
    msgSearchIdx = msgSearchMatches.length - 1;
    focusMsgSearchMatch();
  }
}

function focusMsgSearchMatch() {
  for (const el of msgSearchMatches) el.classList.remove("msg-search-active");
  const cnt = $("msgSearchCount");
  if (!msgSearchMatches.length || msgSearchIdx < 0) {
    if (cnt) cnt.textContent = "0 / 0";
    return;
  }
  const active = msgSearchMatches[msgSearchIdx];
  active.classList.add("msg-search-active");
  active.scrollIntoView({ behavior: "smooth", block: "center" });
  if (cnt) cnt.textContent = `${msgSearchIdx + 1} / ${msgSearchMatches.length}`;
}

function stepMsgSearch(delta) {
  if (!msgSearchMatches.length) return;
  msgSearchIdx = (msgSearchIdx + delta + msgSearchMatches.length) % msgSearchMatches.length;
  focusMsgSearchMatch();
}

function openMsgSearch() {
  const bar = $("msgSearchBar");
  const inp = $("msgSearchInput");
  if (!bar || !inp || !activeChat) return;
  bar.classList.remove("hidden");
  inp.focus();
  inp.select();
  if (inp.value.trim()) runMsgSearch(inp.value);
}

function closeMsgSearch() {
  const bar = $("msgSearchBar");
  if (bar) bar.classList.add("hidden");
  clearMsgSearchHighlights();
}
let editingMsgId = null;
let translatingMsgIds = new Set();
let dragDepth = 0;

// --- Yardimcilar ---
function fmtSize(bytes) {
  if (!bytes) return "-";
  if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + " GB";
  return (bytes / 1048576).toFixed(0) + " MB";
}

function fmtSpeed(bps) {
  if (!bps || bps <= 0) return "";
  return (bps / 1048576).toFixed(1) + " MB/s";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatRoleplayText(raw) {
  let html = escapeHtml(raw);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  html = html.replace(/&quot;([^&]+?)&quot;/g, '<span class="quote">&quot;$1&quot;</span>');
  return html;
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// --- Toast (kisa sureli kullanici bildirimleri) ve Kalici Banner ayrimi ---
function showToast(type, text, durationMs = 2800) {
  if (!text) return;
  const container = $("toastContainer");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = `toast ${type || "ok"}`;
  toast.textContent = text;
  container.appendChild(toast);

  const visibleMs = Math.max(2500, Number(durationMs) || 2800);
  setTimeout(() => {
    toast.classList.add("fade-out");
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 280);
  }, visibleMs);
}

function showBanner(type, text, actionLabel = "", actionFn = null) {
  const box = $("bannerBox");
  if (!text) {
    box.className = "banner hidden";
    box.innerHTML = "";
    return;
  }
  box.className = `banner ${type}`;
  box.innerHTML = "";
  const span = document.createElement("span");
  span.textContent = text;
  box.appendChild(span);

  if (actionLabel && actionFn) {
    const btn = document.createElement("button");
    btn.className = "btn sm primary";
    btn.textContent = actionLabel;
    btn.onclick = actionFn;
    box.appendChild(btn);
  }
}

function showModalNotice(type, text) {
  const box = $("modalNotice");
  if (!text) {
    box.className = "banner hidden";
    box.textContent = "";
    return;
  }
  box.className = `banner ${type}`;
  box.textContent = text;
}

// --- Avatar & Ikon Yardimcilari ---
function hydrateStaticIcons() {
  if (!Icons) return;
  document.querySelectorAll("[data-icon]").forEach((el) => {
    const name = el.dataset.icon;
    const size = Number(el.dataset.size) || 15;
    el.innerHTML = Icons.svg(name, size);
  });
}

function getCircleAvatarUrl(info) {
  if (!info) return "";
  return info.avatarThumbUrl || info.avatarUrl || "";
}

function getPortraitAvatarUrl(info) {
  if (!info) return "";
  return info.avatarUrl || info.avatarThumbUrl || "";
}

function renderAvatarElement(el, info, usePortrait = false) {
  if (!el) return;
  el.innerHTML = "";
  const name = (info && info.name) || "?";
  const color = (info && info.color) || "var(--accent)";
  const avatarUrl = usePortrait ? getPortraitAvatarUrl(info) : getCircleAvatarUrl(info);
  el.style.background = color;

  if (avatarUrl) {
    const img = document.createElement("img");
    img.className = "avatar-img";
    img.src = avatarUrl;
    img.alt = name;
    img.onerror = () => {
      el.innerHTML = "";
      el.textContent = name.slice(0, 1).toUpperCase();
    };
    el.appendChild(img);
  } else {
    el.textContent = name.slice(0, 1).toUpperCase();
  }
}

// --- Gorunum, Tema, Duzen & Arka Plan ---
function getDefaultBg(allowInherit = false) {
  return {
    mode: allowInherit ? "inherit" : "solid",
    solidTone: "theme",
    presetId: "svg_starfield",
    fileName: "",
    fileUrl: "",
    focusX: 50,
    focusY: 50,
    zoom: 1,
    dim: 55,
    blur: 0,
  };
}

function getCurrentAppearance() {
  const raw = (appState && appState.config && appState.config.appearance) || {};
  return {
    theme: raw.theme || "midnight",
    chatLayout: raw.chatLayout || "stream",
    fontSize: Number(raw.fontSize) || 14,
    lineHeight: Number(raw.lineHeight) || 1.65,
    messageWidth: raw.messageWidth || "normal",
    zenMode: Boolean(raw.zenMode),
    background: {
      ...getDefaultBg(false),
      ...(raw.background || {}),
      fileUrl: (appState && appState.globalBackgroundUrl) || (raw.background && raw.background.fileUrl) || "",
    },
  };
}

function resolveBgPresetUrl(presetId) {
  if (!presetId) return "";
  if (String(presetId).startsWith("svg_")) {
    return Presets ? Presets.getSvgBackgroundDataUrl(presetId) : "";
  }
  const found = (builtinAssets.backgrounds || []).find((b) => b.id === presetId);
  return found ? found.url : "";
}

function getAllBgPresets() {
  const list = [];
  if (Presets && Array.isArray(Presets.SVG_BACKGROUNDS)) {
    for (const s of Presets.SVG_BACKGROUNDS) {
      list.push({ id: s.id, name: s.name, url: Presets.getSvgBackgroundDataUrl(s.id) });
    }
  }
  for (const b of builtinAssets.backgrounds || []) {
    list.push({ id: b.id, name: b.name, url: b.url });
  }
  return list;
}

function applyBgLayers(containerEl, imgEl, dimEl, bg, charInfo = null) {
  if (!containerEl || !imgEl || !dimEl) return;
  const eff = { ...getDefaultBg(false), ...(bg || {}) };
  if (eff.mode === "solid") {
    containerEl.style.background = Presets ? Presets.getSolidToneCss(eff.solidTone) : "var(--bg)";
    imgEl.style.opacity = "0";
    imgEl.style.backgroundImage = "none";
    dimEl.style.background = "transparent";
    return;
  }

  if (eff.mode === "ambient") {
    const avUrl = getPortraitAvatarUrl(charInfo);
    const col = (charInfo && charInfo.color) || "var(--accent)";
    if (avUrl) {
      containerEl.style.background = "var(--bg)";
      imgEl.style.backgroundImage = `url("${avUrl.replace(/"/g, '\\"')}")`;
      imgEl.style.backgroundPosition = "50% 30%";
      imgEl.style.transform = "scale(1.22)";
      imgEl.style.filter = "blur(38px) saturate(1.25)";
      imgEl.style.opacity = "0.55";
      dimEl.style.background = `radial-gradient(ellipse at center, rgba(6,8,12,0.45) 0%, rgba(6,8,12,0.78) 100%)`;
    } else {
      containerEl.style.background = `radial-gradient(ellipse at 20% 20%, ${col}33, transparent 55%), radial-gradient(ellipse at 80% 80%, ${col}22, transparent 55%), var(--bg)`;
      imgEl.style.opacity = "0";
      imgEl.style.backgroundImage = "none";
      dimEl.style.background = "transparent";
    }
    return;
  }

  const imageUrl =
    eff.mode === "preset"
      ? resolveBgPresetUrl(eff.presetId)
      : eff.mode === "custom"
      ? eff.fileUrl || ""
      : "";

  if (!imageUrl) {
    containerEl.style.background = "var(--bg)";
    imgEl.style.opacity = "0";
    imgEl.style.backgroundImage = "none";
    dimEl.style.background = "transparent";
    return;
  }

  containerEl.style.background = "var(--bg)";
  imgEl.style.backgroundImage = `url("${String(imageUrl).replace(/"/g, '\\"')}")`;
  imgEl.style.backgroundPosition = `${eff.focusX}% ${eff.focusY}%`;
  imgEl.style.transform = `scale(${eff.zoom || 1})`;
  imgEl.style.filter = eff.blur > 0 ? `blur(${eff.blur}px)` : "none";
  imgEl.style.opacity = "1";
  const alpha = Math.max(0, Math.min(0.92, (Number(eff.dim) || 0) / 100));
  dimEl.style.background = `rgba(6, 8, 12, ${alpha.toFixed(2)})`;
}

function renderChatStageBackground() {
  const globalApp = appearanceDraft || getCurrentAppearance();
  const charBg = activeCharacter && activeCharacter.background;
  const effBg =
    charBg && charBg.mode && charBg.mode !== "inherit"
      ? charBg
      : globalApp.background;
  applyBgLayers($("chatStageBg"), $("chatStageImg"), $("chatStageDim"), effBg, activeCharacter);
}

function applyAppearance(appearance) {
  const ap = appearance || getCurrentAppearance();
  document.documentElement.dataset.theme = ap.theme || "midnight";
  const widthMap = { compact: "680px", normal: "840px", wide: "1060px" };
  document.documentElement.style.setProperty("--chat-font-size", `${ap.fontSize || 14}px`);
  document.documentElement.style.setProperty("--chat-line-height", String(ap.lineHeight || 1.65));
  document.documentElement.style.setProperty("--chat-max-width", widthMap[ap.messageWidth] || "840px");

  const main = $("chatMain");
  if (main) main.dataset.layout = ap.chatLayout || "stream";
  document.body.classList.toggle("zen-mode", Boolean(ap.zenMode));

  const zenBtn = $("btnZenMode");
  if (zenBtn && Icons) {
    zenBtn.innerHTML = Icons.svg(ap.zenMode ? "zenExit" : "zen", 15);
  }
  renderChatStageBackground();
}

function renderThemeGrid() {
  const grid = $("themeGrid");
  if (!grid || !Presets) return;
  const activeTheme = (appearanceDraft && appearanceDraft.theme) || "midnight";
  grid.innerHTML = "";
  for (const t of Presets.THEMES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "theme-card" + (t.id === activeTheme ? " active" : "");
    const sw = document.createElement("div");
    sw.className = "theme-swatches";
    for (const c of t.swatches) {
      const sp = document.createElement("span");
      sp.className = "theme-swatch";
      sp.style.background = c;
      sw.appendChild(sp);
    }
    const nm = document.createElement("div");
    nm.className = "theme-card-name";
    nm.textContent = t.name;
    btn.append(sw, nm);
    btn.onclick = () => {
      if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
      appearanceDraft.theme = t.id;
      applyAppearance(appearanceDraft);
      renderThemeGrid();
    };
    grid.appendChild(btn);
  }
}

function renderToneGrid(containerEl, activeToneId, onSelect) {
  if (!containerEl || !Presets) return;
  containerEl.innerHTML = "";
  for (const tone of Presets.SOLID_TONES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tone-card" + (tone.id === activeToneId ? " active" : "");
    const sw = document.createElement("div");
    sw.className = "tone-swatch";
    sw.style.background = tone.swatch;
    const nm = document.createElement("div");
    nm.className = "tone-name";
    nm.textContent = tone.name;
    btn.append(sw, nm);
    btn.onclick = () => onSelect(tone.id);
    containerEl.appendChild(btn);
  }
}

function renderBgPresetGrid(containerEl, activePresetId, onSelect) {
  if (!containerEl) return;
  containerEl.innerHTML = "";
  for (const p of getAllBgPresets()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "bg-preset-card" + (p.id === activePresetId ? " active" : "");
    const thumb = document.createElement("div");
    thumb.className = "bg-preset-thumb";
    const img = document.createElement("img");
    img.src = p.url;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    thumb.appendChild(img);
    btn.appendChild(thumb);
    btn.onclick = () => onSelect(p.id);
    containerEl.appendChild(btn);
  }
}

function syncBgPreviewLive(prefix, bgObj, charInfo = null) {
  if (!bgObj) return;
  const zoomVal = $(`val${prefix.charAt(0).toUpperCase() + prefix.slice(1)}BgZoom`);
  const dimVal = $(`val${prefix.charAt(0).toUpperCase() + prefix.slice(1)}BgDim`);
  const blurVal = $(`val${prefix.charAt(0).toUpperCase() + prefix.slice(1)}BgBlur`);
  if (zoomVal) zoomVal.textContent = `${Number(bgObj.zoom || 1).toFixed(2)}×`;
  if (dimVal) dimVal.textContent = `${Math.round(bgObj.dim ?? 55)}%`;
  if (blurVal) blurVal.textContent = `${Math.round(bgObj.blur || 0)} px`;
  applyBgLayers($(`${prefix}BgPreviewBox`), $(`${prefix}BgPreviewImg`), $(`${prefix}BgPreviewDim`), bgObj, charInfo);
}

function syncPackVisualBgLive() {
  if (!pvDraft) return;
  const pack = roleplayPacks.find((p) => p.id === pvPackId);
  const bg = pvDraft.background;
  $("valPvBgZoom").textContent = `${Number(bg.zoom || 1).toFixed(2)}×`;
  $("valPvBgDim").textContent = `${Math.round(bg.dim ?? 55)}%`;
  $("valPvBgBlur").textContent = `${Math.round(bg.blur || 0)} px`;
  const portraitUrl =
    pvDraft.avatarUrl ||
    pvDraft.avatarAssetUrl ||
    (Presets ? Presets.getSvgAvatarDataUrl(pvDraft.avatarFallbackSvg) : "");
  applyBgLayers(
    $("pvBgPreviewBox"),
    $("pvBgPreviewImg"),
    $("pvBgPreviewDim"),
    bg,
    { color: (pack && pack.color) || "var(--accent)", avatarUrl: portraitUrl }
  );
}

function syncBgEditorUI(prefix, bgObj, charInfo = null) {
  const modeSel = $(`${prefix}BgMode`);
  const solidBlock = $(`${prefix}BgSolidBlock`);
  const presetBlock = $(`${prefix}BgPresetBlock`);
  const customBlock = $(`${prefix}BgCustomBlock`);
  const adjustBlock = $(`${prefix}BgAdjustBlock`);
  const customName = $(`${prefix}BgCustomName`);
  const zoomInput = $(`${prefix}BgZoom`);
  const dimInput = $(`${prefix}BgDim`);
  const blurInput = $(`${prefix}BgBlur`);
  const zoomVal = $(`val${prefix.charAt(0).toUpperCase() + prefix.slice(1)}BgZoom`);
  const dimVal = $(`val${prefix.charAt(0).toUpperCase() + prefix.slice(1)}BgDim`);
  const blurVal = $(`val${prefix.charAt(0).toUpperCase() + prefix.slice(1)}BgBlur`);

  if (!modeSel || !bgObj) return;
  modeSel.value = bgObj.mode;
  solidBlock.classList.toggle("hidden", bgObj.mode !== "solid");
  presetBlock.classList.toggle("hidden", bgObj.mode !== "preset");
  customBlock.classList.toggle("hidden", bgObj.mode !== "custom");
  const showAdjust = bgObj.mode === "preset" || (bgObj.mode === "custom" && Boolean(bgObj.fileUrl));
  adjustBlock.classList.toggle("hidden", !showAdjust);

  if (customName) {
    customName.textContent = bgObj.fileName || "Görsel seçilmedi";
  }
  if (zoomInput) zoomInput.value = String(bgObj.zoom || 1);
  if (dimInput) dimInput.value = String(bgObj.dim ?? 55);
  if (blurInput) blurInput.value = String(bgObj.blur || 0);
  if (zoomVal) zoomVal.textContent = `${Number(bgObj.zoom || 1).toFixed(2)}×`;
  if (dimVal) dimVal.textContent = `${Math.round(bgObj.dim ?? 55)}%`;
  if (blurVal) blurVal.textContent = `${Math.round(bgObj.blur || 0)} px`;

  if (showAdjust) {
    applyBgLayers($(`${prefix}BgPreviewBox`), $(`${prefix}BgPreviewImg`), $(`${prefix}BgPreviewDim`), bgObj, charInfo);
  }
}

function fillAppearanceForm() {
  if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
  const ap = appearanceDraft;
  renderThemeGrid();
  document.querySelectorAll("#layoutPicker .layout-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.layout === ap.chatLayout);
  });
  $("cfgFontSize").value = String(ap.fontSize);
  $("valFontSize").textContent = `${ap.fontSize} px`;
  $("cfgLineHeight").value = String(ap.lineHeight);
  $("valLineHeight").textContent = Number(ap.lineHeight).toFixed(2);
  $("cfgMsgWidth").value = ap.messageWidth;

  renderToneGrid($("globalBgSolidGrid"), ap.background.solidTone, (toneId) => {
    ap.background.solidTone = toneId;
    fillAppearanceForm();
    renderChatStageBackground();
  });
  renderBgPresetGrid($("globalBgPresetGrid"), ap.background.presetId, (presetId) => {
    ap.background.presetId = presetId;
    fillAppearanceForm();
    renderChatStageBackground();
  });
  syncBgEditorUI("global", ap.background, activeCharacter);
}

async function saveAppearance(showNotification = true) {
  if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
  const bg = appearanceDraft.background;
  const payload = {
    appearance: {
      theme: appearanceDraft.theme,
      chatLayout: appearanceDraft.chatLayout,
      fontSize: appearanceDraft.fontSize,
      lineHeight: appearanceDraft.lineHeight,
      messageWidth: appearanceDraft.messageWidth,
      zenMode: appearanceDraft.zenMode,
      background: {
        mode: bg.mode,
        solidTone: bg.solidTone,
        presetId: bg.presetId,
        fileName: bg.fileName || "",
        focusX: bg.focusX,
        focusY: bg.focusY,
        zoom: bg.zoom,
        dim: bg.dim,
        blur: bg.blur,
      },
    },
  };
  const next = await window.heyst.saveConfig(payload);
  renderAppState(next);
  if (showNotification) showToast("ok", "Görünüm ayarları kaydedildi.");
}

async function setZenMode(enabled) {
  if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
  appearanceDraft.zenMode = Boolean(enabled);
  applyAppearance(appearanceDraft);
  await window.heyst.saveConfig({ appearance: { zenMode: Boolean(enabled) } });
}

// --- Hazir Avatar Galerisi & 1:1 Daire Kadraj Akisi ---
async function refreshBuiltinAssets() {
  try {
    const res = await window.heyst.listBuiltinAssets();
    if (res) {
      builtinAssets = {
        avatars: Array.isArray(res.avatars) ? res.avatars : [],
        backgrounds: Array.isArray(res.backgrounds) ? res.backgrounds : [],
      };
    }
  } catch {}
}

function openAvatarGallery(onPick) {
  avatarGalleryCallback = onPick;
  const grid = $("avatarGalleryGrid");
  grid.innerHTML = "";

  const items = [];
  if (Presets && Array.isArray(Presets.SVG_AVATARS)) {
    for (const a of Presets.SVG_AVATARS) {
      items.push({
        id: a.id,
        name: a.name,
        type: "svg",
        url: Presets.getSvgAvatarDataUrl(a.id),
      });
    }
  }
  for (const b of builtinAssets.avatars || []) {
    items.push({
      id: b.id,
      name: b.name,
      type: "asset",
      fileName: b.fileName,
      url: b.url,
    });
  }

  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "gallery-item";
    const imgWrap = document.createElement("div");
    imgWrap.className = "gallery-item-img";
    const img = document.createElement("img");
    img.src = item.url;
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    imgWrap.appendChild(img);
    btn.appendChild(imgWrap);
    btn.onclick = async () => {
      $("avatarGalleryModal").classList.add("hidden");
      if (!avatarGalleryCallback) return;
      let dataUrl = "";
      if (item.type === "svg") {
        dataUrl = item.url;
      } else {
        const res = await window.heyst.readBuiltinImageDataUrl({
          kind: "avatar",
          fileName: item.fileName,
        });
        if (!res || !res.ok) {
          showToast("err", (res && res.error) || "Görsel okunamadı.");
          return;
        }
        dataUrl = res.dataUrl;
      }
      await avatarGalleryCallback(dataUrl, item.name, item);
    };
    grid.appendChild(btn);
  }

  $("avatarGalleryModal").classList.remove("hidden");
}

function updateCharAvatarPreviews() {
  const info = {
    name: $("ceName").value || "K",
    color: (activeCharacter && activeCharacter.color) || "var(--accent)",
    avatarUrl: charAvatarDraft.avatarUrl,
    avatarThumbUrl: charAvatarDraft.avatarThumbUrl,
  };
  renderAvatarElement($("cePortraitPreview"), info, true);
  renderAvatarElement($("ceAvatarPreview"), info, false);
  $("btnCropCharAvatar").classList.toggle("hidden", !charAvatarDraft.avatar);
}

function updatePersonaAvatarPreviews() {
  const info = {
    name: $("peName").value || "K",
    color: "#3b82f6",
    avatarUrl: personaAvatarDraft.avatarUrl,
    avatarThumbUrl: personaAvatarDraft.avatarThumbUrl,
  };
  renderAvatarElement($("pePortraitPreview"), info, true);
  renderAvatarElement($("peAvatarPreview"), info, false);
  $("btnCropPersonaAvatar").classList.toggle("hidden", !personaAvatarDraft.avatar);
}

async function applyCroppedAvatar(kind, sourceDataUrl, existingAvatarFile = "", initialCrop = null) {
  if (!Cropper || !sourceDataUrl) return;
  const cropped = await Cropper.openAvatarCropper({
    dataUrl: sourceDataUrl,
    initialCrop,
    title: kind === "persona" ? "Persona Avatar Kadrajı (1:1 Daire)" : "Karakter Avatar Kadrajı (1:1 Daire)",
  });
  if (!cropped) return;

  const saved = await window.heyst.saveAvatarPair({
    kind,
    originalDataUrl: existingAvatarFile ? "" : sourceDataUrl,
    existingAvatarFile,
    thumbDataUrl: cropped.thumbDataUrl,
  });
  if (!saved || !saved.ok) {
    showToast("err", (saved && saved.error) || "Avatar kaydedilemedi.");
    return;
  }

  if (kind === "persona") {
    personaAvatarDraft = {
      avatar: saved.avatar,
      avatarUrl: saved.avatarUrl,
      avatarThumb: saved.avatarThumb,
      avatarThumbUrl: saved.avatarThumbUrl,
      avatarCrop: cropped.crop,
    };
    $("peAvatar").value = saved.avatar;
    $("peAvatarThumb").value = saved.avatarThumb;
    updatePersonaAvatarPreviews();
  } else {
    charAvatarDraft = {
      avatar: saved.avatar,
      avatarUrl: saved.avatarUrl,
      avatarThumb: saved.avatarThumb,
      avatarThumbUrl: saved.avatarThumbUrl,
      avatarCrop: cropped.crop,
    };
    $("ceAvatar").value = saved.avatar;
    $("ceAvatarThumb").value = saved.avatarThumb;
    updateCharAvatarPreviews();
  }
}

// --- Karakter Vitrini ---
function toggleShowcase(open) {
  showcaseOpen = Boolean(open);
  $("showcaseView").classList.toggle("hidden", !showcaseOpen);
  $("chatView").classList.toggle("hidden", showcaseOpen);
  $("btnOpenShowcase").classList.toggle("active", showcaseOpen);
  if (showcaseOpen) {
    switchShowcaseTab(showcaseTab || "mine");
  } else {
    renderChatStageBackground();
  }
}

function switchShowcaseTab(tab) {
  showcaseTab = tab === "packs" ? "packs" : "mine";
  const isPacks = showcaseTab === "packs";
  $("stab_mine").classList.toggle("active", !isPacks);
  $("stab_packs").classList.toggle("active", isPacks);
  $("spane_mine").classList.toggle("hidden", isPacks);
  $("spane_packs").classList.toggle("hidden", !isPacks);
  $("showcaseMineActions").classList.toggle("hidden", isPacks);
  $("showcasePackActions").classList.toggle("hidden", !isPacks);
  if (isPacks) {
    refreshRoleplayPacks();
  } else {
    renderShowcase();
  }
}

function getPackPortraitUrl(pack) {
  if (!pack || !pack.visuals) return "";
  if (pack.visuals.avatarUrl) return pack.visuals.avatarUrl;
  if (pack.visuals.avatarAssetUrl) return pack.visuals.avatarAssetUrl;
  if (pack.visuals.avatarFallbackSvg && Presets) {
    return Presets.getSvgAvatarDataUrl(pack.visuals.avatarFallbackSvg);
  }
  return "";
}

async function refreshRoleplayPacks() {
  try {
    const res = await window.heyst.listRoleplayPacks();
    if (res && res.ok) {
      packsIsDev = Boolean(res.isDev);
      packCategories = Array.isArray(res.categories) ? res.categories : [];
      roleplayPacks = Array.isArray(res.items) ? res.items : [];
      if ($("packsCountBadge")) {
        $("packsCountBadge").textContent = String(roleplayPacks.length);
      }
      if ($("btnDevMapPackVisuals")) {
        $("btnDevMapPackVisuals").classList.toggle("hidden", !packsIsDev);
      }
    }
  } catch (err) {
    showToast("err", `Hazır paketler yüklenemedi: ${err.message || err}`);
  }
  renderRoleplayPacks();
}

function renderRoleplayPacks() {
  const catBar = $("packsCategoryBar");
  const grid = $("packsGrid");
  if (!catBar || !grid) return;

  $("packLangTr").classList.toggle("active", packSelectedLang === "tr");
  $("packLangEn").classList.toggle("active", packSelectedLang === "en");
  $("packsEnHint").classList.toggle("hidden", packSelectedLang !== "en");

  catBar.innerHTML = "";
  const cats =
    packCategories.length > 0
      ? packCategories
      : [{ id: "all", label: "Tümü" }];
  for (const cat of cats) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn chip" + (packCategoryFilter === cat.id ? " active" : "");
    b.textContent = cat.label;
    b.onclick = () => {
      packCategoryFilter = cat.id;
      renderRoleplayPacks();
    };
    catBar.appendChild(b);
  }

  const q = ($("packsSearch").value || "").trim().toLocaleLowerCase("tr-TR");
  const filtered = roleplayPacks.filter((pack) => {
    if (packCategoryFilter !== "all" && pack.category !== packCategoryFilter) return false;
    if (!q) return true;
    const loc = (pack.locales && pack.locales[packSelectedLang]) || {};
    const hay = [
      loc.name,
      loc.tagline,
      loc.description,
      pack.categoryLabel,
      (loc.tags || []).join(" "),
    ]
      .join(" ")
      .toLocaleLowerCase("tr-TR");
    return hay.includes(q);
  });

  grid.innerHTML = "";
  if (!filtered.length) {
    grid.innerHTML = '<div class="muted" style="padding:18px;font-size:13px">Aramaya uygun hazır roleplay paketi bulunamadı.</div>';
    return;
  }

  for (const pack of filtered) {
    const loc = (pack.locales && pack.locales[packSelectedLang]) || (pack.locales && pack.locales.tr) || {};
    const installedLangs = Array.isArray(pack.installedLangs) ? pack.installedLangs : [];
    const greetCount = 1 + (Array.isArray(loc.alternateGreetings) ? loc.alternateGreetings.length : 0);
    const loreCount = Array.isArray(loc.loreEntries) ? loc.loreEntries.length : 0;

    const card = document.createElement("div");
    card.className = "char-card";

    const portrait = document.createElement("div");
    portrait.className = "char-card-portrait";
    portrait.style.background = pack.color || "var(--accent)";
    const pUrl = getPackPortraitUrl(pack);
    if (pUrl) {
      const img = document.createElement("img");
      img.src = pUrl;
      img.alt = loc.name || "";
      portrait.appendChild(img);
    } else {
      portrait.textContent = (loc.name || "?").slice(0, 1).toUpperCase();
    }

    const badgeTop = document.createElement("div");
    badgeTop.className = "pack-badge-top";
    const catBadge = document.createElement("span");
    catBadge.className = "pack-cat-badge";
    catBadge.textContent = pack.categoryLabel || "";
    badgeTop.appendChild(catBadge);
    if (installedLangs.length > 0) {
      const instBadge = document.createElement("span");
      instBadge.className = "pack-installed-badge";
      instBadge.textContent = `Kütüphanede (${installedLangs.map((x) => x.toUpperCase()).join("/")})`;
      badgeTop.appendChild(instBadge);
    } else if (pack.hasUserOverride) {
      const ovBadge = document.createElement("span");
      ovBadge.className = "pack-override-badge";
      ovBadge.textContent = "Özel";
      badgeTop.appendChild(ovBadge);
    }
    portrait.appendChild(badgeTop);

    const overlay = document.createElement("div");
    overlay.className = "char-card-overlay";
    overlay.innerHTML = `<div class="char-card-name">${escapeHtml(loc.name || "")}</div>${loc.tagline ? `<div class="char-card-tagline">${escapeHtml(loc.tagline)}</div>` : ""}`;
    portrait.appendChild(overlay);
    portrait.onclick = () => openPackPreview(pack.id, packSelectedLang);

    const body = document.createElement("div");
    body.className = "char-card-body";

    const metaLine = document.createElement("div");
    metaLine.className = "pack-meta-line";
    metaLine.textContent = `${greetCount} Açılış · ${loreCount} Lore · Yazar Notu · ${pack.recommendedModels || "8B–24B"}`;

    const tagsDiv = document.createElement("div");
    tagsDiv.className = "char-card-tags";
    for (const tg of (loc.tags || []).slice(0, 3)) {
      const sp = document.createElement("span");
      sp.className = "rec-tag";
      sp.textContent = tg;
      tagsDiv.appendChild(sp);
    }

    const actions = document.createElement("div");
    actions.className = "char-card-actions";
    const btnVis = document.createElement("button");
    btnVis.className = "btn sm";
    btnVis.title = "Görseli Özelleştir";
    btnVis.innerHTML = Icons ? Icons.svg("palette", 13) : "Görsel";
    btnVis.onclick = () => openPackVisualModal(pack.id);
    const btnPrev = document.createElement("button");
    btnPrev.className = "btn sm";
    btnPrev.textContent = "Önizle";
    btnPrev.onclick = () => openPackPreview(pack.id, packSelectedLang);
    const btnStart = document.createElement("button");
    btnStart.className = "btn sm primary full";
    btnStart.textContent = "Başlat";
    btnStart.onclick = () => installPackAction(pack.id, packSelectedLang, true, false);
    actions.append(btnVis, btnPrev, btnStart);

    body.append(metaLine, tagsDiv, actions);
    card.append(portrait, body);
    grid.appendChild(card);
  }
}

function openPackPreview(packId, lang = "tr") {
  const pack = roleplayPacks.find((p) => p.id === packId);
  if (!pack) return;
  previewPackId = pack.id;
  previewPackLang = lang === "en" ? "en" : "tr";
  previewGreetingIdx = 0;
  previewShowTrGreeting = false;
  if (Icons) {
    $("ppGreetPrev").innerHTML = Icons.svg("chevronLeft", 12);
    $("ppGreetNext").innerHTML = Icons.svg("chevronRight", 12);
  }
  renderPackPreview();
  $("packPreviewModal").classList.remove("hidden");
}

function renderPackPreview() {
  const pack = roleplayPacks.find((p) => p.id === previewPackId);
  if (!pack) return;
  const loc = (pack.locales && pack.locales[previewPackLang]) || (pack.locales && pack.locales.tr);
  const trLoc = (pack.locales && pack.locales.tr) || loc;
  if (!loc) return;

  $("ppLangTr").classList.toggle("active", previewPackLang === "tr");
  $("ppLangEn").classList.toggle("active", previewPackLang === "en");
  $("ppTitle").textContent = loc.name || "";
  $("ppCategoryBadge").textContent = pack.categoryLabel || "";
  $("ppModelsBadge").textContent = pack.recommendedModels || "8B–24B";
  $("ppTagline").textContent = loc.tagline || "";

  const port = $("ppPortrait");
  port.innerHTML = "";
  port.style.background = pack.color || "var(--accent)";
  const pUrl = getPackPortraitUrl(pack);
  if (pUrl) {
    const img = document.createElement("img");
    img.src = pUrl;
    img.alt = loc.name || "";
    port.appendChild(img);
  } else {
    port.textContent = (loc.name || "?").slice(0, 1).toUpperCase();
  }

  const tagsEl = $("ppTags");
  tagsEl.innerHTML = "";
  for (const tg of loc.tags || []) {
    const sp = document.createElement("span");
    sp.className = "rec-tag";
    sp.textContent = tg;
    tagsEl.appendChild(sp);
  }

  const instRow = $("ppInstalledRow");
  const installedLangs = Array.isArray(pack.installedLangs) ? pack.installedLangs : [];
  if (installedLangs.length > 0) {
    instRow.classList.remove("hidden");
    instRow.innerHTML = `<span class="pack-installed-badge">Kütüphanede: ${installedLangs.map((x) => x.toUpperCase()).join(", ")}</span>`;
  } else {
    instRow.classList.add("hidden");
    instRow.innerHTML = "";
  }

  $("ppEnNote").classList.toggle("hidden", previewPackLang !== "en");
  $("ppDescription").textContent = loc.description || "";
  $("ppPersonality").textContent = loc.personality || "";
  $("ppScenario").textContent = loc.scenario || "";

  const greetings = [loc.firstMessage, ...(loc.alternateGreetings || [])].filter(Boolean);
  const trGreetings = [trLoc.firstMessage, ...(trLoc.alternateGreetings || [])].filter(Boolean);
  if (previewGreetingIdx >= greetings.length) previewGreetingIdx = 0;
  if (previewGreetingIdx < 0) previewGreetingIdx = Math.max(0, greetings.length - 1);

  $("ppGreetCounter").textContent = `${greetings.length ? previewGreetingIdx + 1 : 0}/${greetings.length}`;
  $("ppGreetPrev").disabled = previewGreetingIdx <= 0;
  $("ppGreetNext").disabled = previewGreetingIdx >= greetings.length - 1;

  const toggleTrBtn = $("ppGreetToggleTr");
  toggleTrBtn.classList.toggle("hidden", previewPackLang !== "en");
  toggleTrBtn.textContent = previewShowTrGreeting ? "EN Orijinali Önizle" : "TR Çevirisini Önizle";

  const activeGreetRaw =
    previewPackLang === "en" && previewShowTrGreeting && trGreetings[previewGreetingIdx]
      ? trGreetings[previewGreetingIdx]
      : greetings[previewGreetingIdx] || "";
  const userName = (activePersona && activePersona.name) || "Kullanıcı";
  const resolvedGreet = activeGreetRaw
    .replace(/\{\{char\}\}/gi, loc.name || "Karakter")
    .replace(/\{\{user\}\}/gi, userName);
  $("ppGreetBody").innerHTML = formatRoleplayText(resolvedGreet);

  const loreListEl = $("ppLoreList");
  loreListEl.innerHTML = "";
  for (const item of loc.loreEntries || []) {
    const div = document.createElement("div");
    div.className = "pack-lore-chip";
    div.innerHTML = `<div class="pack-lore-title">${escapeHtml(item.title || "")}</div><div class="pack-lore-keys">${escapeHtml((item.keys || []).join(", "))}</div><div class="pack-lore-content">${escapeHtml(item.content || "")}</div>`;
    loreListEl.appendChild(div);
  }

  const anText = loc.authorsNote && loc.authorsNote.text ? loc.authorsNote.text : "";
  const anDepth = loc.authorsNote && Number.isFinite(Number(loc.authorsNote.depth)) ? loc.authorsNote.depth : 2;
  $("ppAuthorsNote").textContent = anText
    ? `${anText}\n\n(Derinlik / Depth: ${anDepth})`
    : "Tanımlı başlangıç notu yok.";
}

async function computePackThumbDataUrl(pack) {
  if (!pack || !pack.visuals || !Cropper || typeof Cropper.renderCroppedThumbDataUrl !== "function") {
    return "";
  }
  const vis = pack.visuals;
  // Ozel thumb zaten hazirsa yeniden uretmeye gerek yok
  if (vis.avatarThumb) return "";
  let dataUrl = "";
  if (vis.avatarAsset) {
    const r = await window.heyst.readBuiltinImageDataUrl({ kind: "avatar", fileName: vis.avatarAsset });
    if (r && r.ok) dataUrl = r.dataUrl;
  } else if (vis.avatarFile) {
    const r = await window.heyst.readAvatarDataUrl(vis.avatarFile);
    if (r && r.ok) dataUrl = r.dataUrl;
  }
  if (!dataUrl) return "";
  return Cropper.renderCroppedThumbDataUrl(dataUrl, vis.avatarCrop, 512);
}

async function installPackAction(packId, lang, startChat, saveToLibrary = false) {
  if (activeRequest && startChat) {
    showToast("warn", "Yanıt üretilirken yeni sohbete geçilemez.");
    return;
  }
  const pack = roleplayPacks.find((p) => p.id === packId);
  const thumbDataUrl = await computePackThumbDataUrl(pack);
  const res = await window.heyst.installRoleplayPack({
    packId,
    lang,
    startChat,
    saveToLibrary: Boolean(saveToLibrary),
    thumbDataUrl,
  });
  if (!res || !res.ok) {
    showToast("err", (res && res.error) || "Paket kurulamadı.", 3800);
    return;
  }
  const ch = res.character;
  const loreNote = res.importedLoreCount ? `+${res.importedLoreCount} Lorebook` : "";
  const anNote = ch && ch.defaultAuthorsNote && ch.defaultAuthorsNote.text ? "Yazar Notu" : "";
  const extras = [loreNote, anNote].filter(Boolean).join(", ");
  const extrasTxt = extras ? ` (${extras})` : "";

  $("packPreviewModal").classList.add("hidden");
  await refreshRoleplayPacks();

  if (startChat && res.chat) {
    await refreshCharactersAndChats(ch.id, res.chat.id);
    toggleShowcase(false);
    showToast("ok", `${ch.name} (${String(res.lang || lang).toUpperCase()}) sohbeti başlatıldı${extrasTxt}.`, 3400);
  } else {
    await touchRecentCharacter(ch.id);
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    showToast("ok", `${ch.name} (${String(res.lang || lang).toUpperCase()}) Karakterlerim'e kopyalandı${extrasTxt}.`, 3400);
  }
}

// --- Paket Gorsel Eslestirici & Ozellestirici ---
function openPackVisualModal(packId) {
  if (!roleplayPacks.length) return;
  const idx = Math.max(0, roleplayPacks.findIndex((p) => p.id === packId));
  const pack = roleplayPacks[idx];
  if (!pack) return;
  pvPackId = pack.id;
  const v = pack.visuals || {};
  pvDraft = {
    avatarAsset: v.avatarAsset || "",
    avatarAssetUrl: v.avatarAssetUrl || "",
    avatarFile: v.avatarFile || "",
    avatarUrl: v.avatarUrl || "",
    avatarThumb: v.avatarThumb || "",
    avatarThumbUrl: v.avatarThumbUrl || "",
    avatarFallbackSvg: v.avatarFallbackSvg || "svg_female",
    avatarCrop: v.avatarCrop ? { ...v.avatarCrop } : { x: 50, y: 28, zoom: 1 },
    background: {
      ...getDefaultBg(false),
      ...(v.background || {}),
      mode: v.background && v.background.mode && v.background.mode !== "inherit" ? v.background.mode : "solid",
    },
    hasUserOverride: Boolean(pack.hasUserOverride),
    _pendingThumbDataUrl: "",
  };
  if (Icons) {
    $("btnPvPrevPack").innerHTML = Icons.svg("chevronLeft", 12);
    $("btnPvNextPack").innerHTML = Icons.svg("chevronRight", 12);
  }
  $("btnPvSaveDefault").classList.toggle("hidden", !packsIsDev);
  $("pvApplyInstalled").checked = true;
  refreshPackVisualModalUI();
  $("packVisualModal").classList.remove("hidden");

  if (!pvDraft.avatarThumbUrl && (pvDraft.avatarFile || pvDraft.avatarAsset) && Cropper && typeof Cropper.renderCroppedThumbDataUrl === "function") {
    const targetPackId = pvPackId;
    const targetDraft = pvDraft;
    (async () => {
      let dataUrl = "";
      if (targetDraft.avatarFile) {
        const r = await window.heyst.readAvatarDataUrl(targetDraft.avatarFile);
        if (r && r.ok) dataUrl = r.dataUrl;
      } else if (targetDraft.avatarAsset) {
        const r = await window.heyst.readBuiltinImageDataUrl({ kind: "avatar", fileName: targetDraft.avatarAsset });
        if (r && r.ok) dataUrl = r.dataUrl;
      }
      if (!dataUrl || pvPackId !== targetPackId || pvDraft !== targetDraft || targetDraft._pendingThumbDataUrl) return;
      const thumbDataUrl = await Cropper.renderCroppedThumbDataUrl(dataUrl, targetDraft.avatarCrop, 512);
      if (!thumbDataUrl || pvPackId !== targetPackId || pvDraft !== targetDraft || targetDraft._pendingThumbDataUrl) return;
      targetDraft._pendingThumbDataUrl = thumbDataUrl;
      const trLoc = (pack.locales && pack.locales.tr) || {};
      renderAvatarElement($("pvAvatarPreview"), {
        name: trLoc.name || "K",
        color: pack.color || "var(--accent)",
        avatarUrl: targetDraft.avatarUrl || targetDraft.avatarAssetUrl || "",
        avatarThumbUrl: thumbDataUrl,
      }, false);
    })().catch(() => {});
  }
}

function refreshPackVisualModalUI() {
  const idx = Math.max(0, roleplayPacks.findIndex((p) => p.id === pvPackId));
  const pack = roleplayPacks[idx];
  if (!pack || !pvDraft) return;

  const trLoc = (pack.locales && pack.locales.tr) || {};
  $("pvTitle").textContent = `${trLoc.name || pack.id} — Görsel`;
  $("pvPackCounter").textContent = `${idx + 1}/${roleplayPacks.length}`;
  $("btnPvPrevPack").disabled = idx <= 0;
  $("btnPvNextPack").disabled = idx >= roleplayPacks.length - 1;

  const badge = $("pvStatusBadge");
  if (pvDraft.hasUserOverride) {
    badge.className = "tag tag-profile";
    badge.textContent = "Özel Görsel Aktif";
  } else {
    badge.className = "tag";
    badge.textContent = "Varsayılan";
  }

  const portraitUrl =
    pvDraft.avatarUrl ||
    pvDraft.avatarAssetUrl ||
    (Presets ? Presets.getSvgAvatarDataUrl(pvDraft.avatarFallbackSvg) : "");
  const circleUrl = pvDraft._pendingThumbDataUrl || pvDraft.avatarThumbUrl || portraitUrl;
  const info = {
    name: trLoc.name || "K",
    color: pack.color || "var(--accent)",
    avatarUrl: portraitUrl,
    avatarThumbUrl: circleUrl,
  };
  renderAvatarElement($("pvPortraitPreview"), info, true);
  renderAvatarElement($("pvAvatarPreview"), info, false);

  const srcText = pvDraft.avatarFile
    ? "Özel yüklenen görsel"
    : pvDraft.avatarAsset
    ? `Hazır galeri: ${pvDraft.avatarAsset}`
    : "Varsayılan SVG portre";
  $("pvAvatarSourceText").textContent = srcText;
  $("btnPvCropAvatar").classList.toggle("hidden", !(pvDraft.avatarFile || pvDraft.avatarAsset));

  const bg = pvDraft.background;
  $("pvBgMode").value = bg.mode || "solid";
  $("pvBgSolidBlock").classList.toggle("hidden", bg.mode !== "solid");
  $("pvBgPresetBlock").classList.toggle("hidden", bg.mode !== "preset");
  $("pvBgCustomBlock").classList.toggle("hidden", bg.mode !== "custom");
  $("pvBgAdjustBlock").classList.toggle("hidden", bg.mode !== "preset" && bg.mode !== "custom");
  $("pvBgCustomName").textContent = bg.fileName || "Görsel seçilmedi";

  $("pvBgZoom").value = bg.zoom;
  $("valPvBgZoom").textContent = `${Number(bg.zoom).toFixed(2)}×`;
  $("pvBgDim").value = bg.dim;
  $("valPvBgDim").textContent = `${Math.round(bg.dim)}%`;
  $("pvBgBlur").value = bg.blur;
  $("valPvBgBlur").textContent = `${Math.round(bg.blur)} px`;

  renderToneGrid($("pvBgSolidGrid"), bg.solidTone, (toneId) => {
    pvDraft.background.solidTone = toneId;
    refreshPackVisualModalUI();
  });
  renderBgPresetGrid($("pvBgPresetGrid"), bg.presetId, (presetId) => {
    pvDraft.background.presetId = presetId;
    refreshPackVisualModalUI();
  });
  applyBgLayers(
    $("pvBgPreviewBox"),
    $("pvBgPreviewImg"),
    $("pvBgPreviewDim"),
    bg,
    { color: pack.color, avatarUrl: portraitUrl }
  );
}

function renderShowcase() {
  const tagBar = $("showcaseTagBar");
  const grid = $("showcaseGrid");
  if (!tagBar || !grid) return;

  const userChars = characters.filter((c) => !c.isPackInstance);
  const q = ($("showcaseSearch").value || "").trim().toLocaleLowerCase("tr-TR");
  const allTags = new Set();
  for (const c of userChars) {
    for (const tg of c.tags || []) {
      const clean = String(tg || "").trim();
      if (clean) allTags.add(clean);
    }
  }

  tagBar.innerHTML = "";
  if (allTags.size > 0) {
    const allBtn = document.createElement("button");
    allBtn.className = "btn chip" + (!showcaseTagFilter ? " active" : "");
    allBtn.textContent = "Tümü";
    allBtn.onclick = () => {
      showcaseTagFilter = "";
      renderShowcase();
    };
    tagBar.appendChild(allBtn);

    for (const tg of Array.from(allTags).sort((a, b) => a.localeCompare(b, "tr-TR"))) {
      const b = document.createElement("button");
      b.className = "btn chip" + (showcaseTagFilter === tg ? " active" : "");
      b.textContent = tg;
      b.onclick = () => {
        showcaseTagFilter = showcaseTagFilter === tg ? "" : tg;
        renderShowcase();
      };
      tagBar.appendChild(b);
    }
  }

  const filtered = userChars.filter((c) => {
    if (showcaseTagFilter && !(c.tags || []).includes(showcaseTagFilter)) return false;
    if (!q) return true;
    const hay = [c.name, c.tagline, c.description, (c.tags || []).join(" ")]
      .join(" ")
      .toLocaleLowerCase("tr-TR");
    return hay.includes(q);
  });

  grid.innerHTML = "";
  if (!filtered.length) {
    const msg = userChars.length === 0
      ? "Henüz kendi oluşturduğun veya özelleştirdiğin bir karakter yok. '+ Yeni Karakter' ile oluşturabilir veya 'Hazır Roleplay Paketleri' sekmesinden doğrudan sohbet başlatabilirsin."
      : "Aramaya uygun karakter bulunamadı.";
    grid.innerHTML = `<div class="muted" style="padding:18px;font-size:13px;grid-column:1 / -1;line-height:1.5">${msg}</div>`;
    return;
  }

  for (const c of filtered) {
    const card = document.createElement("div");
    card.className = "char-card" + (activeCharacter && activeCharacter.id === c.id ? " active-card" : "");

    const portrait = document.createElement("div");
    portrait.className = "char-card-portrait";
    portrait.style.background = c.color || "var(--accent)";
    const pUrl = getPortraitAvatarUrl(c);
    if (pUrl) {
      const img = document.createElement("img");
      img.src = pUrl;
      img.alt = c.name;
      portrait.appendChild(img);
    } else {
      portrait.textContent = (c.name || "?").slice(0, 1).toUpperCase();
    }

    const overlay = document.createElement("div");
    overlay.className = "char-card-overlay";
    overlay.innerHTML = `<div class="char-card-name">${escapeHtml(c.name)}</div>${c.tagline ? `<div class="char-card-tagline">${escapeHtml(c.tagline)}</div>` : ""}`;
    portrait.appendChild(overlay);
    portrait.onclick = () => openCharQuickModal(c.id);

    const body = document.createElement("div");
    body.className = "char-card-body";
    const tagsDiv = document.createElement("div");
    tagsDiv.className = "char-card-tags";
    for (const tg of (c.tags || []).slice(0, 4)) {
      const sp = document.createElement("span");
      sp.className = "rec-tag";
      sp.textContent = tg;
      tagsDiv.appendChild(sp);
    }

    const actions = document.createElement("div");
    actions.className = "char-card-actions";
    const btnChat = document.createElement("button");
    btnChat.className = "btn sm primary full";
    btnChat.textContent = "Yeni Sohbet";
    btnChat.onclick = async () => {
      if (activeRequest) return;
      const ch = await window.heyst.createChat(c.id);
      await touchRecentCharacter(c.id);
      await window.heyst.saveConfig({ lastCharacterId: c.id, lastChatId: ch.id });
      await refreshCharactersAndChats(c.id, ch.id);
      toggleShowcase(false);
    };
    const btnEdit = document.createElement("button");
    btnEdit.className = "btn sm";
    btnEdit.title = "Düzenle";
    btnEdit.innerHTML = Icons ? Icons.svg("edit", 13) : "Düzenle";
    btnEdit.onclick = () => openCharModal(c);
    const btnDel = document.createElement("button");
    btnDel.className = "btn sm danger";
    btnDel.title = "Karakteri sil";
    btnDel.innerHTML = Icons ? Icons.svg("trash", 13) : "Sil";
    btnDel.onclick = async () => {
      await window.heyst.deleteCharacter(c.id);
      await removeRecentCharacter(c.id);
      if (activeCharacter && activeCharacter.id === c.id) activeCharacter = null;
      if (activeChat && activeChat.characterId === c.id) {
        activeChat = null;
        await window.heyst.saveConfig({ lastChatId: "" });
      }
      await refreshRoleplayPacks();
      await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
      showToast("ok", `${c.name} silindi.`);
    };
    actions.append(btnChat, btnEdit, btnDel);

    body.append(tagsDiv, actions);
    card.append(portrait, body);
    grid.appendChild(card);
  }
}

function getDateGroupLabel(ts) {
  if (!ts) return "Daha Eski";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400000;
  const startWeek = startToday - 6 * 86400000;
  if (ts >= startToday) return "Bugün";
  if (ts >= startYesterday) return "Dün";
  if (ts >= startWeek) return "Son 7 Gün";
  return "Daha Eski";
}

// --- Swipe & Ceviri Yapisi Yardimcilari ---
function normalizeSwipe(raw) {
  if (raw && typeof raw === "object") {
    const translated = String(raw.translated || "");
    return {
      original: String(raw.original || ""),
      translated,
      showTranslated: Boolean(raw.showTranslated && translated),
      originalLang: String(raw.originalLang || ""),
      translatedLang: String(raw.translatedLang || ""),
    };
  }
  return {
    original: String(raw || ""),
    translated: "",
    showTranslated: false,
    originalLang: "",
    translatedLang: "",
  };
}

function getActiveSwipeIndex(msg) {
  if (!msg || !Array.isArray(msg.swipes) || msg.swipes.length === 0) return 0;
  return Math.max(0, Math.min(msg.swipes.length - 1, msg.activeSwipe || 0));
}

function getActiveSwipe(msg) {
  if (!msg) return normalizeSwipe("");
  if (Array.isArray(msg.swipes) && msg.swipes.length > 0) {
    return normalizeSwipe(msg.swipes[getActiveSwipeIndex(msg)]);
  }
  return normalizeSwipe(msg.content || "");
}

function updateActiveSwipe(msg, updater) {
  if (!Array.isArray(msg.swipes) || msg.swipes.length === 0) {
    msg.swipes = [normalizeSwipe(msg.content || "")];
    msg.activeSwipe = 0;
  }
  const idx = getActiveSwipeIndex(msg);
  const cur = normalizeSwipe(msg.swipes[idx]);
  msg.swipes[idx] = typeof updater === "function" ? updater(cur) : normalizeSwipe(updater);
  return msg.swipes[idx];
}

function getDisplayText(msg) {
  const sw = getActiveSwipe(msg);
  return sw.showTranslated && sw.translated ? sw.translated : sw.original;
}

function getTranslationConfig() {
  return (
    (appState && appState.config && appState.config.translation) || {
      mode: "off",
      provider: "google",
      userLang: "tr",
      modelLang: "en",
      libreUrl: "https://lingva.ml",
      libreApiKey: "",
      deeplApiKey: "",
    }
  );
}

function getModelText(msg) {
  const sw = getActiveSwipe(msg);
  const tr = getTranslationConfig();
  if (tr.mode === "both" && tr.userLang !== tr.modelLang) {
    if (sw.originalLang === tr.modelLang && sw.original) return sw.original;
    if (sw.translatedLang === tr.modelLang && sw.translated) return sw.translated;
  }
  return sw.original;
}

function createProgressRing(percent, mode = "downloading", mini = false) {
  const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
  const offset = RING_CIRC * (1 - pct / 100);
  const wrap = document.createElement("div");
  wrap.className = "ring-wrap" + (mini ? " mini" : "");

  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "ring-svg");
  svg.setAttribute("viewBox", "0 0 32 32");

  const bg = document.createElementNS(ns, "circle");
  bg.setAttribute("class", "ring-bg");
  bg.setAttribute("cx", "16");
  bg.setAttribute("cy", "16");
  bg.setAttribute("r", "13");

  const fg = document.createElementNS(ns, "circle");
  fg.setAttribute(
    "class",
    "ring-fg" + (mode === "paused" ? " paused" : mode === "verifying" ? " verifying" : "")
  );
  fg.setAttribute("cx", "16");
  fg.setAttribute("cy", "16");
  fg.setAttribute("r", "13");
  fg.setAttribute("stroke-dasharray", String(RING_CIRC));
  fg.setAttribute("stroke-dashoffset", String(offset));

  svg.appendChild(bg);
  svg.appendChild(fg);
  wrap.appendChild(svg);

  if (!mini) {
    const lbl = document.createElement("span");
    lbl.className = "ring-label";
    lbl.textContent = mode === "verifying" ? "✓" : `${pct}%`;
    wrap.appendChild(lbl);
  }
  return wrap;
}

// --- Sag Cekmece Sekme Gecisi ---
function switchDrawerTab(name) {
  for (const k of ["appearance", "settings", "roleplay", "translate"]) {
    $("dtab_" + k).classList.toggle("active", k === name);
    $("dpane_" + k).classList.toggle("hidden", k !== name);
  }
  if (name === "translate") {
    refreshLocalTranslatorStatus();
  } else if (name === "appearance") {
    fillAppearanceForm();
  }
}

// --- Durum & Baslik Cubugu ---
function renderAppState(st) {
  appState = st;
  const dot = $("modelDot");
  dot.className =
    "status-dot " +
    (st.phase === "ready"
      ? "ready"
      : st.phase === "loading"
      ? "loading"
      : st.phase === "error"
      ? "error"
      : "idle");

  if (st.phase === "ready" && st.loadedModelName) {
    $("modelPillText").textContent = st.loadedModelName;
  } else if (st.phase === "loading") {
    $("modelPillText").textContent = st.statusText || "Model yükleniyor...";
  } else if (st.config && st.config.lastModelPath) {
    const base = st.config.lastModelPath.split(/[\\/]/).pop();
    $("modelPillText").textContent = st.modelExists ? `${base} (Kapalı)` : "Model bulunamadı";
  } else {
    $("modelPillText").textContent = "Model seç veya indir";
  }

  $("btnStopVram").classList.toggle("hidden", !st.llmRunning);
  $("btnSend").classList.toggle("hidden", Boolean(st.generating));
  $("btnAbort").classList.toggle("hidden", !st.generating);
  $("btnContinue").disabled = Boolean(st.generating);

  // Kalici motor/model uyarilari (Toast'lari kesinlikle silmez)
  if (!st.engineReady) {
    showBanner("err", "Gömülü RTX CUDA motoru (llama-server.exe) bulunamadı.");
  } else if (st.phase === "error" && st.errorDetail) {
    if (st.errorCode === "vram_oom") {
      showBanner("err", st.errorDetail, "Önerilen RTX Ayarlarını Uygula", async () => {
        const rec = await window.heyst.recommendModelSettings();
        if (!rec || !rec.ok) {
          showToast("err", "Önerilen ayarlar hesaplanamadı.");
          return;
        }
        await window.heyst.saveConfig({
          runtime: { ...st.config.runtime, ...(rec.runtime || {}) },
          sampling: { ...st.config.sampling, ...(rec.sampling || {}) },
        });
        showToast("ok", "Önerilen RTX ayarları uygulandı, model yeniden başlatılıyor...", 3500);
        await window.heyst.startModel();
      });
    } else if (st.errorCode === "corrupt_gguf") {
      showBanner("err", st.errorDetail, "Model Yöneticisini Aç", () => openModelsModal("local"));
    } else {
      showBanner("err", st.errorDetail, "Loglar", () => window.heyst.openLogs());
    }
  } else if (!st.modelExists && st.phase !== "loading") {
    showBanner(
      "warn",
      st.config.lastModelPath
        ? "Kayıtlı model dosyası bulunamadı. Yeni bir model seç veya indir."
        : "Başlamak için bir .gguf modeli indir veya bilgisayarından seç.",
      "Model Seç / İndir",
      () => openModelsModal("hf")
    );
  } else {
    showBanner("", "");
  }

  fillSettingsForm(st.config);
  fillTranslationForm(st.config);
  appearanceDraft = getCurrentAppearance();
  applyAppearance(appearanceDraft);
  if (!$("dpane_appearance").classList.contains("hidden")) {
    fillAppearanceForm();
  }
  renderActiveModelProfile(st);
  updateContextMeter();
}

function renderActiveModelProfile(st) {
  const nameEl = $("activeProfileModel");
  const badgeEl = $("activeProfileBadge");
  const noteEl = $("activeProfileNote");
  const resetBtn = $("btnResetProfile");
  if (!nameEl || !badgeEl || !noteEl || !resetBtn) return;

  if (!st || !st.config || !st.config.lastModelPath || !st.modelExists) {
    nameEl.textContent = "Model seçilmedi";
    badgeEl.className = "tag";
    badgeEl.textContent = "Varsayılan";
    noteEl.textContent = "Model seçildiğinde dosya imzalı ayarlar otomatik hatırlanır.";
    resetBtn.classList.add("hidden");
    return;
  }

  const baseName = st.config.lastModelPath.split(/[\\/]/).pop();
  nameEl.textContent = baseName;
  nameEl.title = baseName;

  if (st.activeModelHasProfile) {
    badgeEl.className = "tag tag-ok";
    badgeEl.textContent = "Kayıtlı Profil";
    const dt = st.activeModelProfileUpdatedAt
      ? new Date(st.activeModelProfileUpdatedAt).toLocaleDateString("tr-TR")
      : "";
    noteEl.textContent = dt
      ? `Dosya imzalı profil aktif (güncelleme: ${dt}).`
      : "Bu modele özel ayarlar kaydedildi ve geçişte otomatik uygulanır.";
    resetBtn.classList.remove("hidden");
  } else {
    badgeEl.className = "tag";
    badgeEl.textContent = "Varsayılan";
    noteEl.textContent = "Ayarları kaydettiğinde bu model için dosya imzalı profil oluşturulur.";
    resetBtn.classList.add("hidden");
  }
}

function fillSettingsForm(cfg) {
  if (!cfg) return;
  $("cfgUserName").value = (activePersona && activePersona.name) || cfg.general.userName || "Kullanici";
  $("cfgAutoStart").checked = Boolean(cfg.general.autoStart);
  $("modelsDirInput").value = cfg.general.modelsDir || "models";

  $("cfgTemp").value = cfg.sampling.temperature;
  $("valTemp").textContent = Number(cfg.sampling.temperature).toFixed(2);
  $("cfgMinP").value = cfg.sampling.minP;
  $("valMinP").textContent = Number(cfg.sampling.minP).toFixed(2);
  $("cfgRep").value = cfg.sampling.repeatPenalty;
  $("valRep").textContent = Number(cfg.sampling.repeatPenalty).toFixed(2);
  if ($("cfgPresence")) {
    $("cfgPresence").value = cfg.sampling.presencePenalty ?? 0;
    $("valPresence").textContent = Number(cfg.sampling.presencePenalty ?? 0).toFixed(2);
  }
  if ($("cfgFrequency")) {
    $("cfgFrequency").value = cfg.sampling.frequencyPenalty ?? 0;
    $("valFrequency").textContent = Number(cfg.sampling.frequencyPenalty ?? 0).toFixed(2);
  }
  if ($("cfgDryMult")) {
    $("cfgDryMult").value = cfg.sampling.dryMultiplier ?? 0;
    $("valDryMult").textContent = Number(cfg.sampling.dryMultiplier ?? 0).toFixed(2);
  }
  if ($("cfgDryBase")) {
    $("cfgDryBase").value = cfg.sampling.dryBase ?? 1.75;
    $("valDryBase").textContent = Number(cfg.sampling.dryBase ?? 1.75).toFixed(2);
  }
  if ($("cfgDryLen")) $("cfgDryLen").value = cfg.sampling.dryAllowedLength ?? 2;
  $("cfgMaxTokens").value = cfg.sampling.maxTokens;
  $("cfgTopP").value = cfg.sampling.topP;
  $("cfgSysPrompt").value = cfg.sampling.systemPrompt || "";

  $("cfgCtx").value = cfg.runtime.ctxSize;
  $("cfgNgl").value = cfg.runtime.gpuLayers;
  $("cfgThreads").value = cfg.runtime.threads;
  $("cfgKv").value = cfg.runtime.kvCacheQuant || "";
  $("cfgFlashAttn").checked = Boolean(cfg.runtime.flashAttn);
  if ($("cfgChatTemplate")) {
    $("cfgChatTemplate").value = cfg.runtime.chatTemplate || "";
    if ($("cfgCustomTemplateWrap")) {
      $("cfgCustomTemplateWrap").classList.toggle("hidden", $("cfgChatTemplate").value !== "custom");
    }
  }
  if ($("cfgCustomTemplate")) $("cfgCustomTemplate").value = cfg.runtime.customChatTemplate || "";
  $("cfgExtraArgs").value = cfg.runtime.extraArgs || "";
}

function readSettingsForm() {
  return {
    general: {
      userName: $("cfgUserName").value.trim() || "Kullanici",
      autoStart: $("cfgAutoStart").checked,
      modelsDir: $("modelsDirInput").value.trim() || "models",
    },
    sampling: {
      temperature: Number($("cfgTemp").value),
      minP: Number($("cfgMinP").value),
      topP: Number($("cfgTopP").value),
      repeatPenalty: Number($("cfgRep").value),
      presencePenalty: $("cfgPresence") ? Number($("cfgPresence").value) : 0,
      frequencyPenalty: $("cfgFrequency") ? Number($("cfgFrequency").value) : 0,
      dryMultiplier: $("cfgDryMult") ? Number($("cfgDryMult").value) : 0,
      dryBase: $("cfgDryBase") ? Number($("cfgDryBase").value) : 1.75,
      dryAllowedLength: $("cfgDryLen") ? Number($("cfgDryLen").value) : 2,
      maxTokens: Number($("cfgMaxTokens").value),
      systemPrompt: $("cfgSysPrompt").value,
    },
    runtime: {
      ctxSize: Number($("cfgCtx").value),
      gpuLayers: Number($("cfgNgl").value),
      threads: Number($("cfgThreads").value),
      kvCacheQuant: $("cfgKv").value,
      flashAttn: $("cfgFlashAttn").checked,
      chatTemplate: $("cfgChatTemplate") ? $("cfgChatTemplate").value : "",
      customChatTemplate: $("cfgCustomTemplate") ? $("cfgCustomTemplate").value : "",
      extraArgs: $("cfgExtraArgs").value.trim(),
    },
  };
}

function updateTranslationProviderFields() {
  const prov = $("trProvider").value;
  $("trLibreBlock").classList.toggle("hidden", prov !== "libre");
  $("trDeepLBlock").classList.toggle("hidden", prov !== "deepl");
}

function fillTranslationForm(cfg) {
  if (!cfg || !cfg.translation) return;
  const t = cfg.translation;
  $("trMode").value = t.mode || "off";
  $("trProvider").value = t.provider || "google";
  $("trUserLang").value = t.userLang || "tr";
  $("trModelLang").value = t.modelLang || "en";
  $("trLibreUrl").value = t.libreUrl || "";
  $("trLibreKey").value = t.libreApiKey || "";
  $("trDeepLKey").value = t.deeplApiKey || "";
  updateTranslationProviderFields();
}

function readTranslationForm() {
  return {
    translation: {
      mode: $("trMode").value,
      provider: $("trProvider").value,
      userLang: $("trUserLang").value,
      modelLang: $("trModelLang").value,
      libreUrl: $("trLibreUrl").value.trim(),
      libreApiKey: $("trLibreKey").value.trim(),
      deeplApiKey: $("trDeepLKey").value.trim(),
    },
  };
}

function renderLocalTranslatorStatus(st) {
  if (!st) return;
  localTrStatus = st;
  const badge = $("localTrBadge");
  const sizeEl = $("localTrSize");
  const progWrap = $("localTrProgressWrap");
  const btnDl = $("btnDownloadLocalTr");
  const btnDel = $("btnDeleteLocalTr");

  if (st.downloading) {
    badge.className = "tag tag-queue";
    badge.textContent = "İndiriliyor...";
    progWrap.classList.remove("hidden");
    const p = st.progress || {};
    $("localTrStage").textContent = p.stage || "İndiriliyor...";
    $("localTrPct").textContent = `${p.percent || 0}%`;
    $("localTrBar").style.width = `${p.percent || 0}%`;
    $("localTrFile").textContent = p.file || "\u00a0";
    btnDl.disabled = true;
    btnDl.textContent = `İndiriliyor (${p.percent || 0}%)...`;
    btnDel.classList.add("hidden");
  } else if (st.installed) {
    badge.className = "tag tag-ok";
    badge.textContent = "✓ Çevrimdışı Hazır";
    sizeEl.textContent = st.sizeBytes ? fmtSize(st.sizeBytes) : "";
    progWrap.classList.add("hidden");
    btnDl.disabled = false;
    btnDl.textContent = "Modeli Doğrula / Güncelle";
    btnDel.classList.remove("hidden");
  } else {
    badge.className = "tag";
    badge.textContent = "Kurulu Değil";
    sizeEl.textContent = st.sizeBytes > 1024 ? fmtSize(st.sizeBytes) : "";
    progWrap.classList.add("hidden");
    btnDl.disabled = false;
    btnDl.textContent = "Yerel Çeviri Modelini İndir";
    btnDel.classList.toggle("hidden", !(st.sizeBytes > 1024));
  }
}

async function refreshLocalTranslatorStatus() {
  try {
    const st = await window.heyst.getLocalTranslatorStatus();
    renderLocalTranslatorStatus(st);
  } catch {}
}

// --- Personalalar ---
async function refreshPersonas() {
  const res = await window.heyst.listPersonas();
  personas = (res && res.items) || [];
  const activeId = (res && res.activeId) || "";
  activePersona = personas.find((p) => p.id === activeId) || personas[0] || null;
  renderPersonaPanel();
}

function renderPersonaPanel() {
  const sel = $("personaSelect");
  sel.innerHTML = "";
  for (const p of personas) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name;
    if (activePersona && p.id === activePersona.id) opt.selected = true;
    sel.appendChild(opt);
  }

  if (activePersona) {
    renderAvatarElement($("activePersonaAvatar"), activePersona);
    $("activePersonaDesc").textContent = activePersona.description || "Açıklama eklenmemiş";
    $("cfgUserName").value = activePersona.name;
    renderAvatarElement($("sidebarPersonaAvatar"), activePersona);
    $("sidebarPersonaName").textContent = activePersona.name;
    $("sidebarPersonaDesc").textContent = activePersona.description || "Roleplay kimliğini yönet";
  }
  $("btnDeletePersona").disabled = personas.length <= 1;
}

function openPersonaModal(personaObj = null) {
  $("personaModalTitle").textContent = personaObj ? "Personayı Düzenle" : "Yeni Persona";
  $("peId").value = personaObj ? personaObj.id : "";
  $("peAvatar").value = personaObj ? personaObj.avatar || "" : "";
  $("peAvatarThumb").value = personaObj ? personaObj.avatarThumb || "" : "";
  $("peName").value = personaObj ? personaObj.name || "" : "";
  $("peDesc").value = personaObj ? personaObj.description || "" : "";
  personaAvatarDraft = {
    avatar: personaObj ? personaObj.avatar || "" : "",
    avatarUrl: personaObj ? personaObj.avatarUrl || "" : "",
    avatarThumb: personaObj ? personaObj.avatarThumb || "" : "",
    avatarThumbUrl: personaObj ? personaObj.avatarThumbUrl || "" : "",
    avatarCrop: personaObj ? personaObj.avatarCrop || null : null,
  };
  updatePersonaAvatarPreviews();
  $("personaModal").classList.remove("hidden");
}

// --- Author's Note (Sohbet Bazli) ---
function fillAuthorsNoteForm() {
  const an = (activeChat && activeChat.authorsNote) || { text: "", depth: 2, enabled: true };
  $("anEnabled").checked = an.enabled !== false;
  $("anDepth").value = Number.isFinite(Number(an.depth)) ? Number(an.depth) : 2;
  $("anText").value = an.text || "";
  fillMemorySummaryForm();
}

function fillMemorySummaryForm() {
  const mem = (activeChat && activeChat.memorySummary) || { text: "", enabled: true, updatedAt: 0 };
  if ($("memEnabled")) $("memEnabled").checked = mem.enabled !== false;
  if ($("memText")) $("memText").value = mem.text || "";
}

async function saveMemorySummary(showNotification = true) {
  if (!activeChat) return;
  activeChat.memorySummary = {
    enabled: $("memEnabled") ? $("memEnabled").checked : true,
    text: $("memText") ? $("memText").value : "",
    updatedAt: Date.now(),
  };
  await window.heyst.saveChat(activeChat);
  updateContextMeter();
  if (showNotification) {
    showToast("ok", "Sahne özeti kaydedildi.");
  }
}

async function autoSummarizeActiveChat() {
  if (activeRequest || isSendingMessage) {
    showToast("warn", "Yanıt üretilirken özetleme yapılamaz.");
    return;
  }
  if (!activeChat || !Array.isArray(activeChat.messages) || activeChat.messages.length < 2) {
    showToast("warn", "Özetlenecek en az 2 mesaj olmalı.");
    return;
  }
  const btn = $("btnAutoSummarize");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Özetleniyor...";
  }
  try {
    const res = await window.heyst.summarizeChat({
      character: activeCharacter,
      existingSummary: activeChat.memorySummary ? activeChat.memorySummary.text : "",
      messages: buildHistoryPayload(false),
    });
    if (!res || !res.ok) {
      showToast("err", (res && res.error) || "Otomatik özetleme başarısız oldu.", 3800);
      return;
    }
    activeChat.memorySummary = {
      enabled: $("memEnabled") ? $("memEnabled").checked : true,
      text: res.summary,
      updatedAt: Date.now(),
    };
    fillMemorySummaryForm();
    await window.heyst.saveChat(activeChat);
    updateContextMeter();
    showToast("ok", "Sahne özeti güncellendi.");
  } catch (err) {
    showToast("err", String(err.message || err), 3800);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Otomatik Özetle";
    }
  }
}

async function saveAuthorsNote(showNotification = true) {
  if (!activeChat) return;
  const depthNum = Number.parseInt($("anDepth").value, 10);
  activeChat.authorsNote = {
    enabled: $("anEnabled").checked,
    depth: Number.isFinite(depthNum) ? Math.max(0, Math.min(20, depthNum)) : 2,
    text: $("anText").value,
  };
  await window.heyst.saveChat(activeChat);
  if (showNotification) {
    showToast("ok", "Author's Note kaydedildi.");
  }
}

// --- Lorebook / World Info ---
async function refreshLorebook() {
  const charId = activeCharacter ? activeCharacter.id : "";
  loreEntries = (await window.heyst.listLoreEntries(charId)) || [];
  renderLoreList();
}

function renderLoreList() {
  const box = $("loreList");
  box.innerHTML = "";
  if (!loreEntries.length) {
    box.innerHTML = '<div class="muted" style="font-size:11.5px;padding:6px 2px">Henüz Lorebook kaydı yok. Yeni kayıt ekleyebilir veya SillyTavern .json dosyası içe aktarabilirsin.</div>';
    return;
  }

  for (const entry of loreEntries) {
    const card = document.createElement("div");
    card.className = "lore-item" + (entry.enabled === false ? " disabled" : "");

    const top = document.createElement("div");
    top.className = "lore-top";

    const titleWrap = document.createElement("div");
    titleWrap.className = "lore-title-wrap";

    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = entry.enabled !== false;
    chk.title = "Aktif / Pasif";
    chk.onchange = async () => {
      await window.heyst.saveLoreEntry({ ...entry, enabled: chk.checked });
      await refreshLorebook();
    };

    const title = document.createElement("span");
    title.className = "lore-title";
    title.textContent = entry.title || "Kayıt";
    titleWrap.append(chk, title);

    const actions = document.createElement("div");
    actions.className = "btn-row-tight";
    const btnEd = document.createElement("button");
    btnEd.className = "msg-tool";
    btnEd.textContent = "Düzenle";
    btnEd.onclick = () => openLoreModal(entry);
    actions.appendChild(btnEd);

    top.append(titleWrap, actions);
    card.appendChild(top);

    const keysRow = document.createElement("div");
    keysRow.className = "lore-keys";
    if (entry.constant) {
      const chip = document.createElement("span");
      chip.className = "lore-key-chip const";
      chip.textContent = "Sabit";
      keysRow.appendChild(chip);
    }
    if (entry.characterId) {
      const chip = document.createElement("span");
      chip.className = "lore-key-chip";
      chip.textContent = "Karakter";
      keysRow.appendChild(chip);
    }
    for (const k of (entry.keys || []).slice(0, 6)) {
      const chip = document.createElement("span");
      chip.className = "lore-key-chip";
      chip.textContent = k;
      keysRow.appendChild(chip);
    }
    if ((entry.keys || []).length > 6) {
      const more = document.createElement("span");
      more.className = "lore-key-chip";
      more.textContent = `+${entry.keys.length - 6}`;
      keysRow.appendChild(more);
    }
    card.appendChild(keysRow);

    if (entry.content) {
      const prev = document.createElement("div");
      prev.className = "lore-preview";
      prev.textContent = entry.content;
      card.appendChild(prev);
    }

    box.appendChild(card);
  }
}

function openLoreModal(entry = null) {
  $("loreModalTitle").textContent = entry ? "Lorebook Kaydını Düzenle" : "Yeni Lorebook Kaydı";
  $("leId").value = entry ? entry.id : "";
  $("leTitle").value = entry ? entry.title || "" : "";
  $("leOrder").value = entry ? entry.order ?? 100 : 100;
  $("leKeys").value = entry ? (entry.keys || []).join(", ") : "";
  $("leScope").value = entry && entry.characterId ? "char" : "";
  $("leContent").value = entry ? entry.content || "" : "";
  $("leEnabled").checked = entry ? entry.enabled !== false : true;
  $("leConstant").checked = entry ? Boolean(entry.constant) : false;
  $("btnDeleteLore").classList.toggle("hidden", !entry);
  $("loreModal").classList.remove("hidden");
}

// --- Karakter & Sohbet Yonetimi ---
async function touchRecentCharacter(charId) {
  if (!charId) return;
  const cur = (appState && appState.config && Array.isArray(appState.config.recentCharacterIds))
    ? appState.config.recentCharacterIds
    : [];
  const next = [charId, ...cur.filter((id) => id !== charId)].slice(0, 10);
  const st = await window.heyst.saveConfig({ recentCharacterIds: next });
  if (st) appState = st;
}

async function removeRecentCharacter(charId) {
  const cur = (appState && appState.config && Array.isArray(appState.config.recentCharacterIds))
    ? appState.config.recentCharacterIds
    : [];
  const next = cur.filter((id) => id !== charId);
  const st = await window.heyst.saveConfig({ recentCharacterIds: next });
  if (st) appState = st;
  renderCharacterList();
}

function syncChatEmptyState() {
  const hasChat = Boolean(activeChat && activeCharacter);
  if ($("chatEmptyState")) $("chatEmptyState").classList.toggle("hidden", hasChat);
  if ($("chatActiveWrap")) $("chatActiveWrap").classList.toggle("hidden", !hasChat);
  if (!hasChat) {
    renderChatStageBackground();
  }
}

async function refreshCharactersAndChats(selectCharId = null, selectChatId = null) {
  characters = await window.heyst.listCharacters();
  chats = await window.heyst.listChats("");

  if (selectChatId) {
    lastContextTrimmedCount = 0;
    const loaded = await window.heyst.getChat(selectChatId);
    if (loaded) {
      activeChat = loaded;
      activeCharacter = characters.find((c) => c.id === loaded.characterId) || null;
    } else {
      activeChat = null;
      activeCharacter = selectCharId ? characters.find((c) => c.id === selectCharId) || null : null;
    }
  } else if (selectCharId) {
    activeCharacter = characters.find((c) => c.id === selectCharId) || null;
    if (activeChat && activeCharacter && activeChat.characterId !== activeCharacter.id) {
      activeChat = null;
    }
  } else {
    if (activeChat) {
      const stillExists = chats.some((ch) => ch.id === activeChat.id);
      if (!stillExists) {
        activeChat = null;
        activeCharacter = null;
      } else {
        activeCharacter = characters.find((c) => c.id === activeChat.characterId) || null;
      }
    } else {
      activeCharacter = null;
    }
  }

  renderCharacterList();
  renderChatList();
  syncChatEmptyState();
  if (activeChat && activeCharacter) {
    fillAuthorsNoteForm();
    renderChatHeader();
    renderChatStageBackground();
    renderMessages();
  } else {
    fillAuthorsNoteForm();
  }
  if (showcaseOpen && showcaseTab === "mine") renderShowcase();
  await refreshLorebook();
  updateContextMeter();
}

function renderCharacterList() {
  const list = $("charList");
  list.innerHTML = "";
  const recentIds = (appState && appState.config && Array.isArray(appState.config.recentCharacterIds))
    ? appState.config.recentCharacterIds
    : [];
  const byId = new Map(characters.map((c) => [c.id, c]));
  const recentChars = [];
  for (const id of recentIds) {
    const c = byId.get(id);
    if (c) recentChars.push(c);
    if (recentChars.length >= 10) break;
  }

  if (!recentChars.length) {
    list.innerHTML = '<div class="recent-char-empty">Son kullanılan karakter yok</div>';
    return;
  }

  for (const c of recentChars) {
    const tile = document.createElement("div");
    tile.className = "recent-char-tile" + (activeCharacter && activeCharacter.id === c.id ? " active" : "");
    tile.title = c.tagline ? `${c.name} — ${c.tagline}` : c.name;

    const av = document.createElement("span");
    av.className = "recent-char-avatar";
    renderAvatarElement(av, c);

    const lbl = document.createElement("span");
    lbl.className = "recent-char-name";
    lbl.textContent = c.name.split(/\s+/)[0];

    const del = document.createElement("button");
    del.type = "button";
    del.className = "recent-char-del";
    del.innerHTML = Icons ? Icons.svg("close", 9) : "✕";
    del.title = "Son kullanılanlardan kaldır";
    del.onclick = async (e) => {
      e.stopPropagation();
      await removeRecentCharacter(c.id);
    };

    tile.append(av, lbl, del);
    tile.onclick = () => openCharQuickModal(c.id);
    list.appendChild(tile);
  }
}

function renderChatList() {
  const list = $("chatList");
  list.innerHTML = "";
  const byId = new Map(characters.map((c) => [c.id, c]));
  const query = ($("chatSearchInput") ? $("chatSearchInput").value : "").trim().toLocaleLowerCase("tr-TR");
  const filtered = query
    ? chats.filter((ch) => {
        const c = byId.get(ch.characterId);
        const hay = `${ch.title || ""} ${(c && c.name) || ""}`.toLocaleLowerCase("tr-TR");
        return hay.includes(query);
      })
    : chats;

  if ($("chatHistoryCount")) {
    $("chatHistoryCount").textContent = chats.length ? String(chats.length) : "";
  }

  if (!filtered.length) {
    list.innerHTML = `<div class="muted" style="font-size:11.5px;padding:8px">${query ? "Eşleşen sohbet yok." : "Henüz sohbet geçmişi yok."}</div>`;
    return;
  }

  let lastGroup = "";
  for (const ch of filtered) {
    const groupLabel = getDateGroupLabel(ch.updatedAt || ch.createdAt);
    if (groupLabel !== lastGroup) {
      const gh = document.createElement("div");
      gh.className = "chat-date-group";
      gh.textContent = groupLabel;
      list.appendChild(gh);
      lastGroup = groupLabel;
    }

    const c = byId.get(ch.characterId) || { name: "Karakter", color: "#5b8cff" };
    const item = document.createElement("div");
    item.className = "nav-item" + (activeChat && activeChat.id === ch.id ? " active" : "");

    const main = document.createElement("div");
    main.className = "nav-item-main";
    const av = document.createElement("span");
    av.className = "mini-avatar";
    av.style.width = "22px";
    av.style.height = "22px";
    av.style.fontSize = "10px";
    renderAvatarElement(av, c);

    const textWrap = document.createElement("div");
    textWrap.className = "chat-nav-text";
    const lbl = document.createElement("span");
    lbl.className = "nav-label";
    lbl.textContent = ch.title || "Sohbet";
    const sub = document.createElement("span");
    sub.className = "chat-nav-char";
    sub.textContent = c.name || "Karakter";
    textWrap.append(lbl, sub);

    main.append(av, textWrap);

    const del = document.createElement("button");
    del.className = "nav-del";
    del.innerHTML = Icons ? Icons.svg("close", 12) : "✕";
    del.title = "Sohbeti sil";
    del.onclick = async (e) => {
      e.stopPropagation();
      if (activeRequest) return;
      await window.heyst.deleteChat(ch.id);
      if (activeChat && activeChat.id === ch.id) {
        activeChat = null;
        activeCharacter = null;
        await window.heyst.saveConfig({ lastChatId: "" });
      }
      await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
      showToast("ok", "Sohbet silindi.");
    };

    item.appendChild(main);
    item.appendChild(del);
    item.onclick = async () => {
      if (activeRequest) return;
      const loaded = await window.heyst.getChat(ch.id);
      if (loaded) {
        lastContextTrimmedCount = 0;
        activeChat = loaded;
        activeCharacter = byId.get(loaded.characterId) || null;
        if (activeCharacter) await touchRecentCharacter(activeCharacter.id);
        await window.heyst.saveConfig({
          lastCharacterId: loaded.characterId || "",
          lastChatId: loaded.id,
        });
        syncChatEmptyState();
        fillAuthorsNoteForm();
        renderCharacterList();
        renderChatList();
        renderChatHeader();
        renderChatStageBackground();
        renderMessages();
        await refreshLorebook();
        updateContextMeter();
        if (showcaseOpen) toggleShowcase(false);
      }
    };
    list.appendChild(item);
  }
}

function openCharQuickModal(charId) {
  const c = characters.find((x) => x.id === charId);
  if (!c) return;
  charQuickTargetId = c.id;
  const charChats = chats.filter((ch) => ch.characterId === c.id);

  $("cqTitle").textContent = c.name;
  $("cqTagline").textContent = c.tagline || "Karakter özeti";
  $("cqDesc").textContent = c.description || "Açıklama eklenmemiş.";
  $("cqChatCount").textContent = charChats.length
    ? `${charChats.length} kayıtlı sohbet`
    : "Bu karakterle henüz sohbet yok";

  const port = $("cqPortrait");
  port.innerHTML = "";
  port.style.background = c.color || "var(--accent)";
  const pUrl = getPortraitAvatarUrl(c);
  if (pUrl) {
    const img = document.createElement("img");
    img.src = pUrl;
    img.alt = c.name;
    port.appendChild(img);
  } else {
    port.textContent = (c.name || "?").slice(0, 1).toUpperCase();
  }

  const tagsEl = $("cqTags");
  tagsEl.innerHTML = "";
  for (const tg of (c.tags || []).slice(0, 5)) {
    const sp = document.createElement("span");
    sp.className = "rec-tag";
    sp.textContent = tg;
    tagsEl.appendChild(sp);
  }

  $("btnCqContinue").classList.toggle("hidden", charChats.length === 0);
  $("charQuickModal").classList.remove("hidden");
}

function renderChatHeader() {
  if (!activeCharacter) return;
  renderAvatarElement($("chatAvatar"), activeCharacter);
  $("chatCharName").textContent = activeCharacter.name;
  $("chatCharTag").textContent = activeCharacter.tagline || "";
}

// --- Mesaj Bazli Ceviri ---
async function translateSingleMessage(msg) {
  if (!msg || !activeChat || translatingMsgIds.has(msg.id)) return;
  const targetChatId = activeChat.id;
  const targetSwipeIdx = msg.activeSwipe || 0;
  const sw = normalizeSwipe(msg.swipes && msg.swipes[targetSwipeIdx]);
  const sourceText = sw.original.trim();
  if (!sourceText) return;

  const tr = getTranslationConfig();
  let sourceLang = tr.modelLang || "en";
  let targetLang = tr.userLang || "tr";

  if (msg.role === "user") {
    if (sw.originalLang === tr.userLang || !sw.originalLang) {
      sourceLang = tr.userLang || "tr";
      targetLang = tr.modelLang || "en";
    }
  } else {
    sourceLang = tr.modelLang || "en";
    targetLang = tr.userLang || "tr";
  }

  if (sourceLang === targetLang) {
    sourceLang = "auto";
    targetLang = tr.userLang || "tr";
  }

  translatingMsgIds.add(msg.id);
  renderMessages(false);

  try {
    const res = await window.heyst.translateText({
      text: sourceText,
      sourceLang,
      targetLang,
    });
    if (!activeChat || activeChat.id !== targetChatId) return;
    if (!res || !res.ok) {
      showToast("err", (res && res.error) || "Çeviri başarısız oldu.", 3500);
      return;
    }
    if (Array.isArray(msg.swipes) && msg.swipes[targetSwipeIdx]) {
      const cur = normalizeSwipe(msg.swipes[targetSwipeIdx]);
      msg.swipes[targetSwipeIdx] = {
        ...cur,
        translated: res.text,
        originalLang: cur.originalLang || sourceLang,
        translatedLang: targetLang,
        showTranslated: true,
      };
      await window.heyst.saveChat(activeChat);
    }
  } catch (err) {
    if (activeChat && activeChat.id === targetChatId) {
      showToast("err", String(err.message || err), 3500);
    }
  } finally {
    translatingMsgIds.delete(msg.id);
    if (!activeRequest && activeChat && activeChat.id === targetChatId) {
      renderMessages(false);
    }
  }
}

function renderMessages(scrollBottom = true) {
  const list = $("messageList");
  list.innerHTML = "";
  if (!activeChat || !Array.isArray(activeChat.messages)) return;

  const userName =
    (activePersona && activePersona.name) ||
    (appState && appState.config && appState.config.general.userName) ||
    "Kullanici";
  const charName = (activeCharacter && activeCharacter.name) || "Karakter";

  activeChat.messages.forEach((msg, idx) => {
    const isLast = idx === activeChat.messages.length - 1;
    const isStreamingThis = Boolean(activeRequest && activeRequest.msgId === msg.id);
    const isTranslatingThis = translatingMsgIds.has(msg.id);
    const sw = getActiveSwipe(msg);

    const hasSwipes = msg.role === "assistant" && Array.isArray(msg.swipes) && msg.swipes.length > 1;
    const card = document.createElement("div");
    card.className =
      "msg " +
      (msg.role === "user" ? "user" : "assistant") +
      (hasSwipes ? " has-swipes" : "");
    card.dataset.msgId = msg.id;

    const head = document.createElement("div");
    head.className = "msg-head";

    const author = document.createElement("div");
    author.className = "msg-author";

    const av = document.createElement("span");
    av.className = "msg-avatar";
    if (msg.role === "user") {
      renderAvatarElement(av, activePersona || { name: userName, color: "#3b82f6" });
    } else {
      renderAvatarElement(av, activeCharacter || { name: charName, color: "#5b8cff" });
    }
    author.appendChild(av);

    const nameSpan = document.createElement("span");
    nameSpan.textContent = msg.role === "user" ? userName : charName;
    author.appendChild(nameSpan);

    if (sw.translated) {
      const badge = document.createElement("span");
      badge.className = "tr-badge" + (sw.showTranslated ? "" : " orig");
      badge.textContent = sw.showTranslated ? "Çeviri" : "Orijinal";
      author.appendChild(badge);
    }

    if (msg.meta && msg.meta.tokPerSec) {
      const sp = document.createElement("span");
      sp.className = "muted";
      sp.style.fontWeight = "400";
      sp.style.fontSize = "11px";
      sp.textContent = `${msg.meta.tokPerSec} tok/s`;
      author.appendChild(sp);
    }

    const tools = document.createElement("div");
    tools.className = "msg-tools";

    // Swipe cubugu (birden fazla alternatif varsa)
    if (hasSwipes) {
      const sb = document.createElement("span");
      sb.className = "swipe-bar";
      const prev = document.createElement("button");
      prev.className = "swipe-btn";
      prev.innerHTML = Icons ? Icons.svg("chevronLeft", 12) : "◀";
      prev.disabled = msg.activeSwipe <= 0 || Boolean(activeRequest);
      prev.onclick = async () => {
        msg.activeSwipe = Math.max(0, msg.activeSwipe - 1);
        await window.heyst.saveChat(activeChat);
        renderMessages(false);
        updateContextMeter();
      };
      const num = document.createElement("span");
      num.textContent = `${msg.activeSwipe + 1}/${msg.swipes.length}`;
      const next = document.createElement("button");
      next.className = "swipe-btn";
      next.innerHTML = Icons ? Icons.svg("chevronRight", 12) : "▶";
      next.disabled = msg.activeSwipe >= msg.swipes.length - 1 || Boolean(activeRequest);
      next.onclick = async () => {
        msg.activeSwipe = Math.min(msg.swipes.length - 1, msg.activeSwipe + 1);
        await window.heyst.saveChat(activeChat);
        renderMessages(false);
        updateContextMeter();
      };
      sb.append(prev, num, next);
      tools.appendChild(sb);
    }

    if (!isStreamingThis) {
      // Cevir & Orijinali Gor / Ceviriyi Gor gecisi
      if (sw.translated) {
        const btnToggleTr = document.createElement("button");
        btnToggleTr.className = "msg-tool" + (sw.showTranslated ? " active-tool" : "");
        btnToggleTr.innerHTML = `${Icons ? Icons.svg("translate", 12) : ""}<span>${sw.showTranslated ? "Orijinal" : "Çeviri"}</span>`;
        btnToggleTr.title = sw.showTranslated ? "Orijinali Gör" : "Çeviriyi Gör";
        btnToggleTr.onclick = async () => {
          updateActiveSwipe(msg, (cur) => ({ ...cur, showTranslated: !cur.showTranslated }));
          await window.heyst.saveChat(activeChat);
          renderMessages(false);
        };
        tools.appendChild(btnToggleTr);

        const btnReTr = document.createElement("button");
        btnReTr.className = "msg-tool";
        btnReTr.innerHTML = isTranslatingThis ? "..." : Icons ? Icons.svg("refresh", 12) : "↻";
        btnReTr.title = "Güncel sağlayıcıyla yeniden çevir";
        btnReTr.disabled = isTranslatingThis;
        btnReTr.onclick = () => translateSingleMessage(msg);
        tools.appendChild(btnReTr);
      } else {
        const btnTr = document.createElement("button");
        btnTr.className = "msg-tool";
        btnTr.innerHTML = isTranslatingThis ? "<span>Çevriliyor...</span>" : `${Icons ? Icons.svg("translate", 12) : ""}<span>Çevir</span>`;
        btnTr.title = "Mesajı çevir";
        btnTr.disabled = isTranslatingThis;
        btnTr.onclick = () => translateSingleMessage(msg);
        tools.appendChild(btnTr);
      }

      // Sohbet Dallandirma (Branch)
      const btnBranch = document.createElement("button");
      btnBranch.className = "msg-tool";
      btnBranch.innerHTML = Icons ? Icons.svg("branch", 12) : "Dallandır";
      btnBranch.title = "Bu mesaja kadar olan geçmişi yeni bir sohbet olarak dallandır";
      btnBranch.onclick = async () => {
        if (activeRequest || isSendingMessage) {
          showToast("warn", "Yanıt üretilirken dallandırma yapılamaz.");
          return;
        }
        if (translatingMsgIds.size > 0) {
          showToast("warn", "Çeviri tamamlanmadan dallandırma yapılamaz.");
          return;
        }
        try {
          const branched = await window.heyst.branchChat(activeChat.id, idx);
          await window.heyst.saveConfig({ lastChatId: branched.id });
          await refreshCharactersAndChats(activeCharacter.id, branched.id);
          showToast("ok", "Sohbet bu noktadan dallandırıldı.");
        } catch (err) {
          showToast("err", String(err.message || err), 3200);
        }
      };
      tools.appendChild(btnBranch);

      if (msg.role === "assistant" && isLast && idx > 0) {
        const btnRegen = document.createElement("button");
        btnRegen.className = "msg-tool";
        btnRegen.innerHTML = `${Icons ? Icons.svg("refresh", 12) : ""}<span>Yenile</span>`;
        btnRegen.title = "Yanıtı yeniden üret";
        btnRegen.onclick = () => regenerateLast();
        tools.appendChild(btnRegen);
      }

      const btnEdit = document.createElement("button");
      btnEdit.className = "msg-tool";
      btnEdit.innerHTML = Icons ? Icons.svg("edit", 12) : "Düzenle";
      btnEdit.title = "Düzenle";
      btnEdit.onclick = () => {
        editingMsgId = msg.id;
        renderMessages(false);
      };
      tools.appendChild(btnEdit);

      const btnCopy = document.createElement("button");
      btnCopy.className = "msg-tool";
      btnCopy.innerHTML = Icons ? Icons.svg("copy", 12) : "Kopyala";
      btnCopy.title = "Kopyala";
      btnCopy.onclick = () => {
        navigator.clipboard.writeText(getDisplayText(msg));
        showToast("ok", "Mesaj kopyalandı.");
      };
      tools.appendChild(btnCopy);

      const btnDel = document.createElement("button");
      btnDel.className = "msg-tool danger";
      btnDel.innerHTML = Icons ? Icons.svg("trash", 12) : "Sil";
      btnDel.title = "Sil";
      btnDel.onclick = async () => {
        if (activeRequest) return;
        activeChat.messages.splice(idx, 1);
        await window.heyst.saveChat(activeChat);
        renderMessages(false);
        updateContextMeter();
      };
      tools.appendChild(btnDel);
    }

    head.append(author, tools);
    card.appendChild(head);

    if (editingMsgId === msg.id) {
      const ta = document.createElement("textarea");
      ta.className = "edit-area";
      ta.value = getDisplayText(msg);

      const actions = document.createElement("div");
      actions.className = "edit-actions";
      const btnCancel = document.createElement("button");
      btnCancel.className = "btn sm";
      btnCancel.textContent = "İptal";
      btnCancel.onclick = () => {
        editingMsgId = null;
        renderMessages(false);
      };
      const btnSave = document.createElement("button");
      btnSave.className = "btn sm primary";
      btnSave.textContent = "Kaydet";
      btnSave.onclick = async () => {
        updateActiveSwipe(msg, (cur) => {
          if (cur.showTranslated && cur.translated) {
            return { ...cur, translated: ta.value };
          }
          return { ...cur, original: ta.value, translated: msg.role === "user" ? "" : cur.translated };
        });
        editingMsgId = null;
        await window.heyst.saveChat(activeChat);
        renderMessages(false);
        updateContextMeter();
      };
      actions.append(btnCancel, btnSave);
      card.append(ta, actions);
    } else {
      const body = document.createElement("div");
      body.className = "msg-body";
      body.innerHTML =
        formatRoleplayText(getDisplayText(msg)) +
        (isStreamingThis ? '<span class="cursor-blink"></span>' : "");
      card.appendChild(body);
    }

    list.appendChild(card);
  });

  if (scrollBottom) {
    list.scrollTop = list.scrollHeight;
  }
}

async function updateContextMeter() {
  const seq = ++ctxMeterSeq;
  const maxCtx = (appState && appState.config && appState.config.runtime.ctxSize) || 8192;
  const textEl = $("ctxMeterText");
  const fillEl = $("ctxMeterFill");
  if (!activeChat) {
    if (textEl) textEl.textContent = `Bağlam: 0 / ${maxCtx} token`;
    if (fillEl) {
      fillEl.style.width = "0%";
      fillEl.className = "ctx-fill ok";
    }
    return;
  }
  const parts = [];
  const sysPrompt = (appState && appState.config && appState.config.sampling && appState.config.sampling.systemPrompt) || "";
  if (sysPrompt.trim()) parts.push(sysPrompt.trim());
  if (activeCharacter) {
    if (activeCharacter.description) parts.push(activeCharacter.description);
    if (activeCharacter.personality) parts.push(activeCharacter.personality);
    if (activeCharacter.scenario) parts.push(activeCharacter.scenario);
    if (activeCharacter.mesExample) parts.push(activeCharacter.mesExample);
  }
  if (activeChat.authorsNote && activeChat.authorsNote.enabled !== false && activeChat.authorsNote.text) {
    parts.push(activeChat.authorsNote.text);
  }
  if (activeChat.memorySummary && activeChat.memorySummary.enabled !== false && activeChat.memorySummary.text) {
    parts.push(activeChat.memorySummary.text);
  }
  for (const m of activeChat.messages) {
    parts.push(getModelText(m));
  }
  const combined = parts.join("\n");
  const approx = await window.heyst.countTokens(combined);
  if (seq !== ctxMeterSeq) return;
  const pct = Math.min(100, Math.round((approx / Math.max(1, maxCtx)) * 100));
  const trimSuffix =
    lastContextTrimmedCount > 0 ? ` · ${lastContextTrimmedCount} eski tur pencere dışı` : "";
  if (textEl) textEl.textContent = `Bağlam: ~${approx} / ${maxCtx} token (%${pct})${trimSuffix}`;
  if (fillEl) {
    fillEl.style.width = `${pct}%`;
    fillEl.className = "ctx-fill " + (pct >= 85 ? "err" : pct >= 60 ? "warn" : "ok");
  }
}

// --- Mesaj Gonderme, Yeniden Uretme, Devam Et ---
function buildHistoryPayload(excludeLastAssistant = false) {
  const msgs = activeChat ? activeChat.messages : [];
  const slice = excludeLastAssistant ? msgs.slice(0, -1) : msgs;
  return slice.map((m) => ({
    role: m.role,
    content: getModelText(m),
  }));
}

function cleanupEmptySwipe(msg, swipeIndex) {
  if (
    msg &&
    Array.isArray(msg.swipes) &&
    msg.swipes.length > 1 &&
    swipeIndex === msg.swipes.length - 1 &&
    !(msg.swipes[swipeIndex] && String(msg.swipes[swipeIndex].original || "").trim())
  ) {
    msg.swipes.pop();
    msg.activeSwipe = Math.max(0, msg.swipes.length - 1);
    return true;
  }
  return false;
}

async function sendUserMessage() {
  if (activeRequest || isSendingMessage || !activeChat) return;
  const input = $("msgInput");
  const text = input.value.trim();
  if (!text) return;

  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }

  isSendingMessage = true;
  try {
    const targetChatId = activeChat.id;
    input.value = "";
    autoGrowInput();

    const tr = getTranslationConfig();
    const userSwipe = {
      original: text,
      translated: "",
      showTranslated: false,
      originalLang: tr.mode === "both" ? tr.userLang : "",
      translatedLang: tr.mode === "both" ? tr.modelLang : "",
    };

    if (tr.mode === "both" && tr.userLang !== tr.modelLang) {
      $("speedMeter").textContent = "Mesaj çevriliyor...";
      const trRes = await window.heyst.translateText({
        text,
        sourceLang: tr.userLang,
        targetLang: tr.modelLang,
      });
      if (!activeChat || activeChat.id !== targetChatId) return;
      if (trRes && trRes.ok && trRes.text) {
        userSwipe.translated = trRes.text;
      } else {
        showToast(
          "warn",
          `Giden mesaj çevrilemedi, orijinal gönderiliyor: ${(trRes && trRes.error) || ""}`,
          3500
        );
      }
      $("speedMeter").textContent = "";
    }

    const userMsg = {
      id: `m_${Date.now()}_u`,
      role: "user",
      swipes: [userSwipe],
      activeSwipe: 0,
      createdAt: Date.now(),
      meta: {},
    };
    const aiMsg = {
      id: `m_${Date.now()}_a`,
      role: "assistant",
      swipes: [
        {
          original: "",
          translated: "",
          showTranslated: false,
          originalLang: tr.mode === "both" || tr.mode === "incoming" ? tr.modelLang : "",
          translatedLang: "",
        },
      ],
      activeSwipe: 0,
      createdAt: Date.now(),
      meta: {},
    };

    if (activeChat.messages.length <= 1) {
      activeChat.title = text.slice(0, 42) + (text.length > 42 ? "..." : "");
    }

    activeChat.messages.push(userMsg, aiMsg);
    await window.heyst.saveChat(activeChat);
    chats = await window.heyst.listChats(activeCharacter.id);
    renderChatList();

    const requestId = `req_${Date.now()}`;
    activeRequest = { requestId, msgId: aiMsg.id, swipeIndex: 0, mode: "chat", baseText: "" };
    renderMessages(true);

    await window.heyst.sendChat({
      requestId,
      character: activeCharacter,
      messages: buildHistoryPayload(true),
      authorsNote: activeChat.authorsNote,
      memorySummary: activeChat.memorySummary,
      mode: "chat",
    });
  } finally {
    isSendingMessage = false;
  }
}

async function regenerateLast() {
  if (activeRequest || isSendingMessage || !activeChat || activeChat.messages.length === 0) return;
  const last = activeChat.messages[activeChat.messages.length - 1];
  if (last.role !== "assistant") return;

  const tr = getTranslationConfig();
  if (!Array.isArray(last.swipes)) last.swipes = [getActiveSwipe(last)];
  last.swipes.push({
    original: "",
    translated: "",
    showTranslated: false,
    originalLang: tr.mode === "both" || tr.mode === "incoming" ? tr.modelLang : "",
    translatedLang: "",
  });
  last.activeSwipe = last.swipes.length - 1;

  const requestId = `req_${Date.now()}`;
  activeRequest = {
    requestId,
    msgId: last.id,
    swipeIndex: last.activeSwipe,
    mode: "chat",
    baseText: "",
  };
  renderMessages(true);

  await window.heyst.sendChat({
    requestId,
    character: activeCharacter,
    messages: buildHistoryPayload(true),
    authorsNote: activeChat.authorsNote,
    memorySummary: activeChat.memorySummary,
    mode: "chat",
  });
}

async function continueLast() {
  if (activeRequest || isSendingMessage || !activeChat || activeChat.messages.length === 0) return;
  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }

  const tr = getTranslationConfig();
  let last = activeChat.messages[activeChat.messages.length - 1];
  if (last.role !== "assistant") {
    const aiMsg = {
      id: `m_${Date.now()}_a`,
      role: "assistant",
      swipes: [
        {
          original: "",
          translated: "",
          showTranslated: false,
          originalLang: tr.mode === "both" || tr.mode === "incoming" ? tr.modelLang : "",
          translatedLang: "",
        },
      ],
      activeSwipe: 0,
      createdAt: Date.now(),
      meta: {},
    };
    activeChat.messages.push(aiMsg);
    last = aiMsg;
  }

  const baseText = getActiveSwipe(last).original;
  const requestId = `req_${Date.now()}`;
  activeRequest = {
    requestId,
    msgId: last.id,
    swipeIndex: last.activeSwipe || 0,
    mode: "continue",
    baseText,
  };
  renderMessages(true);

  await window.heyst.sendChat({
    requestId,
    character: activeCharacter,
    messages: buildHistoryPayload(false),
    authorsNote: activeChat.authorsNote,
    memorySummary: activeChat.memorySummary,
    mode: "continue",
  });
}

// --- Kart Ice / Disa Aktarim ---
async function handleCardImportResult(res) {
  if (!res || res.canceled) return;
  if (!res.ok) {
    showToast("err", res.error || "Kart içe aktarılamadı.", 3800);
    return;
  }
  const ch = res.character;
  $("charModal").classList.add("hidden");
  await touchRecentCharacter(ch.id);
  await refreshCharactersAndChats(ch.id, activeChat ? activeChat.id : null);
  const loreNote = res.importedLoreCount ? ` (+${res.importedLoreCount} Lorebook kaydı)` : "";
  showToast("ok", `Karakter içe aktarıldı: ${ch.name}${loreNote}`, 3200);
}

async function handleDroppedCardFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.(png|json)$/i.test(f.name));
  if (!files.length) {
    showToast("warn", "Yalnızca .png veya .json karakter kartları desteklenir.");
    return;
  }
  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const res = await window.heyst.importCardBuffer({ fileName: file.name, data: b64 });
      await handleCardImportResult(res);
    } catch (err) {
      showToast("err", `Kart okunamadı (${file.name}): ${err.message || err}`, 3800);
    }
  }
}

// --- Model Yoneticisi & Kuyruk ---
function switchModelTab(name) {
  for (const k of ["local", "recommended", "hf", "url"]) {
    $("mtab_" + k).classList.toggle("active", k === name);
    $("mpane_" + k).classList.toggle("hidden", k !== name);
  }
  if (name === "recommended") {
    loadRecommendedModels();
  }
}

function openModelsModal(tab = "local") {
  showModalNotice("", "");
  $("modelsModal").classList.remove("hidden");
  switchModelTab(tab);
  refreshLocalModels();
}

function findLocalModelForRecommended(item) {
  const repoLeaf = String(item.repoId || "").split("/").pop().replace(/-GGUF$/i, "").toLowerCase();
  const quant = String(item.preferredQuant || "").toLowerCase();
  for (const m of localModels) {
    const nm = String(m.name || "").toLowerCase();
    const matchesRepo =
      (repoLeaf && nm.includes(repoLeaf.replace(/^google_/, ""))) ||
      (repoLeaf.includes("nemomix") && nm.includes("nemomix")) ||
      (repoLeaf.includes("mag-mell") && (nm.includes("mag-mell") || nm.includes("magmell"))) ||
      (repoLeaf.includes("stheno") && nm.includes("stheno"));
    if (matchesRepo && (!quant || nm.includes(quant))) {
      return m;
    }
  }
  return null;
}

function findQueueForRecommended(item) {
  const repoLower = String(item.repoId || "").toLowerCase();
  const quantLower = String(item.preferredQuant || "").toLowerCase();
  const exact = downloadQueue.find(
    (q) =>
      String(q.repoId || "").toLowerCase() === repoLower &&
      (!quantLower || String(q.fileName || "").toLowerCase().includes(quantLower))
  );
  if (exact) return exact;
  return null;
}

async function loadRecommendedModels() {
  try {
    recommendedData = await window.heyst.getRecommendedModels();
    if (!recTierInitialized && recommendedData && recommendedData.detectedTier) {
      selectedRecTier = recommendedData.detectedTier;
      recTierInitialized = true;
    }
    renderRecommendedModels();
  } catch (err) {
    showModalNotice("err", `Önerilen modeller yüklenemedi: ${err.message || err}`);
  }
}

async function startRecommendedDownload(item) {
  if (!item || resolvingRecIds.has(item.id)) return;
  showModalNotice("", "");
  resolvingRecIds.add(item.id);
  renderRecommendedModels();
  try {
    const res = await window.heyst.downloadRecommendedModel({
      itemId: item.id,
      modelsDir: $("modelsDirInput").value.trim() || "models",
    });
    if (!res || !res.ok) {
      showModalNotice("err", (res && res.error) || "İndirme başlatılamadı.");
      return;
    }
    if (res.enqueueResult && res.enqueueResult.alreadyExists) {
      await refreshLocalModels();
      showModalNotice("ok", `Model zaten mevcut: ${res.enqueueResult.fileName}`);
    } else if (res.file) {
      showToast("ok", `Kuyruğa eklendi: ${res.file.fileName}`);
    }
  } catch (err) {
    showModalNotice("err", String(err.message || err));
  } finally {
    resolvingRecIds.delete(item.id);
    renderRecommendedModels();
  }
}

function renderRecommendedModels() {
  const list = $("recommendedList");
  if (!list) return;
  list.innerHTML = "";

  const detectedTier = (recommendedData && recommendedData.detectedTier) || "all";
  const vramMb = (recommendedData && recommendedData.totalVramMb) || 0;
  const gpuSummary = $("recGpuSummary");
  if (gpuSummary) {
    if (vramMb > 0) {
      const gb = (vramMb / 1024).toFixed(1);
      const tierTxt = detectedTier === "16gb" ? "16+ GB" : detectedTier === "12gb" ? "12 GB" : "8 GB";
      gpuSummary.textContent = `Algılanan: ${gb} GB VRAM (Önerilen: ${tierTxt})`;
    } else {
      gpuSummary.textContent = "NVIDIA VRAM algılanamadı";
    }
  }

  document.querySelectorAll(".rec-tier-btn").forEach((btn) => {
    const t = btn.dataset.tier;
    btn.classList.toggle("active", t === selectedRecTier);
    btn.classList.toggle("rec-detected", detectedTier !== "all" && t === detectedTier);
  });

  const items = (recommendedData && recommendedData.items) || [];
  const filtered = selectedRecTier === "all"
    ? items
    : items.filter((it) => it.tier === selectedRecTier);

  if (!filtered.length) {
    list.innerHTML = '<div class="muted" style="font-size:12px;padding:8px">Bu filtreye uygun model bulunamadı.</div>';
    return;
  }

  for (const item of filtered) {
    const card = document.createElement("div");
    card.className = "rec-card";

    const top = document.createElement("div");
    top.className = "rec-card-top";
    const nm = document.createElement("div");
    nm.className = "rec-card-name";
    nm.textContent = item.name;
    const tierBadge = document.createElement("span");
    tierBadge.className = "rec-card-tier";
    tierBadge.textContent = item.tierLabel;
    top.append(nm, tierBadge);

    const tags = document.createElement("div");
    tags.className = "rec-tags";
    const qTag = document.createElement("span");
    qTag.className = "rec-tag quant";
    qTag.textContent = item.preferredQuant;
    tags.appendChild(qTag);
    for (const tg of item.tags || []) {
      const span = document.createElement("span");
      span.className = "rec-tag";
      span.textContent = tg;
      tags.appendChild(span);
    }

    const desc = document.createElement("div");
    desc.className = "rec-card-desc";
    desc.textContent = item.desc;

    const meta = document.createElement("div");
    meta.className = "rec-meta-row";
    const sizeSpan = document.createElement("span");
    sizeSpan.textContent = `~${fmtSize(item.approxBytes)}`;
    const fitSpan = document.createElement("span");
    const fitLevel = (item.fit && item.fit.level) || "unknown";
    fitSpan.className =
      fitLevel === "good" ? "fit-good" : fitLevel === "tight" ? "fit-tight" : fitLevel === "over" ? "fit-over" : "";
    fitSpan.textContent = (item.fit && item.fit.label) || "Bilinmiyor";
    meta.append(sizeSpan, fitSpan);

    const actions = document.createElement("div");
    actions.className = "rec-actions";

    const q = findQueueForRecommended(item);
    const local = findLocalModelForRecommended(item);
    const isResolving = resolvingRecIds.has(item.id);

    if (q) {
      if (q.status === "downloading" || q.status === "verifying" || q.status === "paused") {
        actions.appendChild(createProgressRing(q.percent, q.status, true));
      }
      appendQueueControls(actions, q);
    } else if (local) {
      const tag = document.createElement("span");
      tag.className = "tag tag-ok";
      tag.textContent = "✓ İndirildi";
      const btnUse = document.createElement("button");
      btnUse.className = "btn sm primary";
      btnUse.textContent = "Yükle";
      btnUse.onclick = async () => {
        $("modelsModal").classList.add("hidden");
        await window.heyst.startModel(local.path);
      };
      actions.append(tag, btnUse);
    } else {
      const btnDl = document.createElement("button");
      btnDl.className = "btn sm primary";
      btnDl.disabled = isResolving;
      btnDl.textContent = isResolving
        ? "Çözümleniyor..."
        : downloadQueue.length > 0
        ? "Sıraya Ekle"
        : "İndir";
      btnDl.onclick = () => startRecommendedDownload(item);
      actions.appendChild(btnDl);
    }

    const btnVers = document.createElement("button");
    btnVers.className = "btn sm";
    btnVers.textContent = "Sürümler";
    btnVers.onclick = () => {
      switchModelTab("hf");
      $("hfQuery").value = item.repoId;
      $("hfResults").classList.add("hidden");
      loadRepoFiles(item.repoId, $("hfFiles"), "hf");
    };
    actions.appendChild(btnVers);

    card.append(top, tags, desc, meta, actions);
    list.appendChild(card);
  }
}

function findQueueItemForFile(fileName, url) {
  const lower = String(fileName || "").toLowerCase();
  return downloadQueue.find((q) => q.fileName.toLowerCase() === lower || (url && q.url === url)) || null;
}

function findQueueStateForRepo(repoId) {
  const lower = String(repoId || "").toLowerCase();
  const matches = downloadQueue.filter((q) => String(q.repoId || "").toLowerCase() === lower);
  if (!matches.length) return null;
  return (
    matches.find((q) => q.status === "downloading" || q.status === "verifying") ||
    matches.find((q) => q.status === "queued") ||
    matches[0]
  );
}

function renderTitlebarDownloadBadge() {
  const badge = $("tbDownloadBadge");
  if (!downloadQueue.length) {
    badge.classList.add("hidden");
    return;
  }
  const active =
    downloadQueue.find((q) => q.status === "downloading" || q.status === "verifying") ||
    downloadQueue[0];
  badge.classList.remove("hidden");
  const ringHolder = $("tbDownloadRing");
  ringHolder.innerHTML = "";
  ringHolder.appendChild(createProgressRing(active.percent, active.status, true));
  const extra = downloadQueue.length > 1 ? ` (+${downloadQueue.length - 1})` : "";
  $("tbDownloadText").textContent = `${active.percent || 0}%${extra}`;
}

function appendQueueControls(container, q) {
  if (q.status === "downloading") {
    const bP = document.createElement("button");
    bP.className = "btn sm";
    bP.textContent = "Duraklat";
    bP.onclick = () => window.heyst.pauseDownload(q.id);
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = "İptal";
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(bP, bC);
  } else if (q.status === "verifying") {
    const tag = document.createElement("span");
    tag.className = "tag tag-ok";
    tag.textContent = "Doğrulanıyor";
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = "İptal";
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(tag, bC);
  } else if (q.status === "queued") {
    const tag = document.createElement("span");
    tag.className = "tag tag-queue";
    tag.textContent = `Sırada #${q.queueIndex}`;
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = "İptal";
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(tag, bC);
  } else if (q.status === "paused") {
    const bR = document.createElement("button");
    bR.className = "btn sm primary";
    bR.textContent = "Devam Et";
    bR.onclick = () => window.heyst.resumeDownload(q.id);
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = "İptal";
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(bR, bC);
  } else {
    const bR = document.createElement("button");
    bR.className = "btn sm primary";
    bR.textContent = "Tekrar Dene";
    bR.onclick = () => window.heyst.resumeDownload(q.id);
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = "Kaldır";
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(bR, bC);
  }
}

function renderQueueBox() {
  renderTitlebarDownloadBadge();
  const box = $("queueBox");
  const list = $("queueList");
  list.innerHTML = "";

  if (!downloadQueue.length) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");

  const active = downloadQueue.filter((q) => q.status === "downloading" || q.status === "verifying").length;
  const queued = downloadQueue.filter((q) => q.status === "queued").length;
  const paused = downloadQueue.filter((q) => q.status === "paused").length;
  const parts = [];
  if (active) parts.push(`${active} iniyor`);
  if (queued) parts.push(`${queued} sırada`);
  if (paused) parts.push(`${paused} duraklatıldı`);
  $("queueSummary").textContent = parts.join(" · ");

  const order = { downloading: 0, verifying: 0, queued: 1, paused: 2, error: 3 };
  const sorted = [...downloadQueue].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

  for (const q of sorted) {
    const row = document.createElement("div");
    row.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-left";
    if (q.status === "downloading" || q.status === "verifying" || q.status === "paused") {
      left.appendChild(createProgressRing(q.percent, q.status));
    }
    const text = document.createElement("div");
    text.className = "list-text";
    const nm = document.createElement("div");
    nm.className = "list-name";
    nm.textContent = q.fileName;
    const meta = document.createElement("div");
    meta.className = "list-meta";
    if (q.status === "downloading") {
      const sp = fmtSpeed(q.speedBps);
      meta.textContent = `İndiriliyor · ${fmtSize(q.downloaded)} / ${fmtSize(q.total)}${sp ? " · " + sp : ""}`;
    } else if (q.status === "verifying") {
      meta.textContent = "SHA-256 doğrulanıyor...";
    } else if (q.status === "queued") {
      meta.textContent = `Sırada #${q.queueIndex} · ${fmtSize(q.total)}`;
    } else if (q.status === "paused") {
      meta.textContent = `Duraklatıldı · ${fmtSize(q.downloaded)} / ${fmtSize(q.total)}`;
    } else {
      meta.textContent = `Hata: ${q.error}`;
      meta.style.color = "var(--err)";
    }
    text.append(nm, meta);
    left.appendChild(text);

    const right = document.createElement("div");
    right.className = "list-right";
    appendQueueControls(right, q);
    row.append(left, right);
    list.appendChild(row);
  }
}

function renderLocalModelsList() {
  const box = $("localModelsList");
  box.innerHTML = "";
  const activePath = (appState && appState.config && appState.config.lastModelPath) || "";
  const loadedPath = (appState && appState.loadedModelPath) || "";

  if (!localModels.length) {
    box.innerHTML = '<div class="list-item"><span class="muted">Bu klasörde henüz .gguf modeli yok. Hugging Face sekmesinden indirebilir veya bilgisayardan seçebilirsin.</span></div>';
    return;
  }

  for (const m of localModels) {
    const row = document.createElement("div");
    row.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-text";
    const nm = document.createElement("div");
    nm.className = "list-name";
    nm.textContent = m.name;
    const meta = document.createElement("div");
    meta.className = "list-meta";
    const metaParts = [fmtSize(m.size)];
    if (m.ggufMeta) {
      if (m.ggufMeta.architecture) metaParts.push(m.ggufMeta.architecture);
      metaParts.push(m.ggufMeta.hasJinjaTemplate ? "Jinja" : "Şablonsuz");
      if (m.ggufMeta.contextLength > 0) {
        metaParts.push(
          m.ggufMeta.contextLength >= 1024
            ? `${Math.round(m.ggufMeta.contextLength / 1024)}K ctx`
            : `${m.ggufMeta.contextLength} ctx`
        );
      }
    }
    metaParts.push(m.path);
    meta.textContent = metaParts.join(" · ");
    left.append(nm, meta);

    const right = document.createElement("div");
    right.className = "list-right";

    if (m.hasProfile) {
      const pTag = document.createElement("span");
      pTag.className = "tag tag-profile";
      pTag.title = "Bu model için kayıtlı dosya imzalı profil mevcut";
      pTag.textContent = "Profil";
      right.appendChild(pTag);
    }

    const isLoaded = appState && appState.llmRunning && loadedPath.toLowerCase() === m.path.toLowerCase();
    if (isLoaded) {
      const tag = document.createElement("span");
      tag.className = "tag tag-ok";
      tag.textContent = "● Yüklü";
      right.appendChild(tag);
    } else {
      const btn = document.createElement("button");
      btn.className = "btn sm primary";
      btn.textContent = activePath.toLowerCase() === m.path.toLowerCase() ? "Başlat" : "Yükle ve Kullan";
      btn.onclick = async () => {
        $("modelsModal").classList.add("hidden");
        await window.heyst.startModel(m.path);
      };
      right.appendChild(btn);
    }

    row.append(left, right);
    box.appendChild(row);
  }
}

function renderHfRepos() {
  const box = $("hfResults");
  if (!currentHfRepos.length) return;
  box.innerHTML = "";

  const pinned = [];
  const rest = [];
  for (const item of currentHfRepos) {
    const qState = findQueueStateForRepo(item.id);
    if (qState) pinned.push({ item, qState });
    else rest.push({ item, qState: null });
  }

  const makeRow = ({ item, qState }) => {
    const row = document.createElement("div");
    row.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-left";
    if (qState && (qState.status === "downloading" || qState.status === "verifying" || qState.status === "paused")) {
      left.appendChild(createProgressRing(qState.percent, qState.status));
    }
    const text = document.createElement("div");
    text.className = "list-text";
    text.innerHTML = `<div class="list-name">${escapeHtml(item.id)}</div><div class="list-meta">İndirme: ${item.downloads.toLocaleString("tr-TR")} · Beğeni: ${item.likes}</div>`;
    left.appendChild(text);

    const right = document.createElement("div");
    right.className = "list-right";
    if (qState && qState.status === "queued") {
      const tag = document.createElement("span");
      tag.className = "tag tag-queue";
      tag.textContent = `Sırada #${qState.queueIndex}`;
      right.appendChild(tag);
    }
    const btn = document.createElement("button");
    btn.className = "btn sm";
    btn.textContent = "Dosyaları Gör";
    btn.onclick = () => loadRepoFiles(item.id, $("hfFiles"), "hf");
    right.appendChild(btn);

    row.append(left, right);
    return row;
  };

  if (pinned.length) {
    const sticky = document.createElement("div");
    sticky.className = "sticky-group";
    pinned.forEach((e) => sticky.appendChild(makeRow(e)));
    box.appendChild(sticky);
  }
  rest.forEach((e) => box.appendChild(makeRow(e)));
}

function renderFileList(container, files) {
  container.innerHTML = "";
  container.classList.remove("hidden");
  if (!files || !files.length) {
    container.innerHTML = '<div class="list-item"><span class="muted">Bu repoda .gguf dosyası bulunamadı.</span></div>';
    return;
  }

  const pinned = [];
  const downloaded = [];
  const normal = [];
  for (const f of files) {
    const q = findQueueItemForFile(f.fileName, f.url);
    const local = localModelsByName.get(f.fileName.toLowerCase()) || null;
    if (q) pinned.push({ f, q, local });
    else if (local) downloaded.push({ f, q: null, local });
    else normal.push({ f, q: null, local: null });
  }

  const qOrder = { downloading: 0, verifying: 0, queued: 1, paused: 2, error: 3 };
  pinned.sort((a, b) => (qOrder[a.q.status] ?? 9) - (qOrder[b.q.status] ?? 9));

  const makeRow = ({ f, q, local }) => {
    const row = document.createElement("div");
    row.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-left";

    if (q && (q.status === "downloading" || q.status === "verifying" || q.status === "paused")) {
      left.appendChild(createProgressRing(q.percent, q.status));
    }

    const text = document.createElement("div");
    text.className = "list-text";
    const title = document.createElement("div");
    title.className = "list-name";
    title.textContent = f.fileName;
    const meta = document.createElement("div");
    meta.className = "list-meta";

    if (q && q.status === "downloading") {
      const sp = fmtSpeed(q.speedBps);
      meta.textContent = `${fmtSize(q.downloaded)} / ${fmtSize(q.total || f.size)}${sp ? " · " + sp : ""}`;
    } else if (q && q.status === "paused") {
      meta.textContent = `Duraklatıldı · ${fmtSize(q.downloaded)} / ${fmtSize(q.total || f.size)}`;
    } else {
      const fitCls = f.fit.level === "good" ? "fit-good" : f.fit.level === "tight" ? "fit-tight" : f.fit.level === "over" ? "fit-over" : "";
      meta.innerHTML = `${fmtSize(f.size)} · <span class="${fitCls}">${escapeHtml(f.fit.label)}</span>`;
    }
    text.append(title, meta);
    left.appendChild(text);

    const right = document.createElement("div");
    right.className = "list-right";
    if (q) {
      appendQueueControls(right, q);
    } else if (local) {
      const tag = document.createElement("span");
      tag.className = "tag tag-ok";
      tag.textContent = "✓ İndirildi";
      const btnUse = document.createElement("button");
      btnUse.className = "btn sm";
      btnUse.textContent = "Yükle";
      btnUse.onclick = async () => {
        $("modelsModal").classList.add("hidden");
        await window.heyst.startModel(local.path);
      };
      right.append(tag, btnUse);
    } else {
      const btn = document.createElement("button");
      btn.className = "btn sm primary";
      btn.textContent = downloadQueue.length > 0 ? "Sıraya Ekle" : "İndir";
      btn.onclick = () => enqueueModel(f);
      right.appendChild(btn);
    }

    row.append(left, right);
    return row;
  };

  if (pinned.length) {
    const sticky = document.createElement("div");
    sticky.className = "sticky-group";
    pinned.forEach((e) => sticky.appendChild(makeRow(e)));
    container.appendChild(sticky);
  }
  downloaded.forEach((e) => container.appendChild(makeRow(e)));
  normal.forEach((e) => container.appendChild(makeRow(e)));
}

function rerenderModelViews() {
  renderQueueBox();
  renderLocalModelsList();
  if (!$("mpane_recommended").classList.contains("hidden")) renderRecommendedModels();
  if (currentHfRepos.length && !$("hfResults").classList.contains("hidden")) renderHfRepos();
  if (currentHfFiles.length && !$("hfFiles").classList.contains("hidden")) renderFileList($("hfFiles"), currentHfFiles);
  if (currentDirectFiles.length && !$("directFiles").classList.contains("hidden")) renderFileList($("directFiles"), currentDirectFiles);
}

async function refreshLocalModels() {
  const res = await window.heyst.listLocalModels();
  localModels = res.items || [];
  localModelsByName = new Map(localModels.map((m) => [m.name.toLowerCase(), m]));
  $("modelsDirInput").value = res.modelsDir || "models";
  rerenderModelViews();
}

async function searchHf(termOverride = null) {
  showModalNotice("", "");
  if (termOverride !== null) $("hfQuery").value = termOverride;
  const q = $("hfQuery").value.trim();
  const box = $("hfResults");
  currentHfRepos = [];
  currentHfFiles = [];
  $("hfFiles").classList.add("hidden");
  box.classList.remove("hidden");
  box.innerHTML = '<div class="list-item"><span class="muted">Hugging Face aranıyor...</span></div>';

  const res = await window.heyst.hfSearch(q);
  if (!res.ok) {
    box.classList.add("hidden");
    return showModalNotice("err", res.error);
  }
  if (!res.items.length) {
    box.innerHTML = '<div class="list-item"><span class="muted">Eşleşen açık GGUF reposu bulunamadı.</span></div>';
    return;
  }
  currentHfRepos = res.items;
  renderHfRepos();
}

async function loadRepoFiles(repoId, targetEl, kind) {
  showModalNotice("", "");
  targetEl.classList.remove("hidden");
  targetEl.innerHTML = '<div class="list-item"><span class="muted">GGUF dosyaları listeleniyor...</span></div>';
  const res = await window.heyst.hfListFiles(repoId);
  if (!res.ok) {
    targetEl.classList.add("hidden");
    return showModalNotice("err", res.error);
  }
  if (kind === "hf") currentHfFiles = res.files;
  else currentDirectFiles = res.files;
  renderFileList(targetEl, res.files);
}

async function enqueueModel(f) {
  showModalNotice("", "");
  const res = await window.heyst.enqueueDownload({
    repoId: f.repoId || "",
    url: f.url,
    fileName: f.fileName || "",
    expectedSize: f.size || 0,
    sha256: f.sha256 || "",
    modelsDir: $("modelsDirInput").value.trim() || "models",
  });
  if (!res.ok) return showModalNotice("err", res.error || "İndirme başlatılamadı.");
  if (res.alreadyExists) {
    await refreshLocalModels();
    showModalNotice("ok", `Model zaten mevcut: ${res.fileName}`);
  }
}

// --- Faz 3: Moduler .stbak Yedekleme & Geri Yukleme ---
function showBackupNotice(type, text) {
  const box = $("backupNotice");
  if (!box) return;
  if (!text) {
    box.className = "banner hidden";
    box.textContent = "";
    return;
  }
  box.className = `banner ${type}`;
  box.textContent = text;
}

function switchBackupTab(name) {
  $("btab_create").classList.toggle("active", name === "create");
  $("btab_restore").classList.toggle("active", name === "restore");
  $("bpane_create").classList.toggle("hidden", name !== "create");
  $("bpane_restore").classList.toggle("hidden", name !== "restore");
  showBackupNotice("", "");
}

async function refreshBackupStats() {
  try {
    const stats = await window.heyst.getBackupStats();
    $("bakStatProfiles").textContent = `${stats.modelProfiles || 0} kayıtlı profil`;
    $("bakStatChars").textContent = `${stats.characters || 0} karakter · ${stats.chats || 0} sohbet · ${stats.avatars || 0} avatar · ${stats.backgrounds || 0} arka plan`;
    $("bakStatPersonas").textContent = `${stats.personas || 0} persona · ${stats.loreEntries || 0} Lorebook kaydı`;
  } catch {}
}

function openBackupModal(tab = "create") {
  inspectedBackup = null;
  $("restorePreview").classList.add("hidden");
  $("restoreFileLabel").textContent = "Henüz dosya seçilmedi";
  $("btnRunRestore").disabled = true;
  showBackupNotice("", "");
  switchBackupTab(tab);
  $("backupModal").classList.remove("hidden");
  refreshBackupStats();
}

function renderRestorePreview(info) {
  inspectedBackup = info;
  $("restoreFileLabel").textContent = info.fileName;
  $("restoreMetaName").textContent = info.fileName;
  const dateTxt = info.createdAt ? new Date(info.createdAt).toLocaleString("tr-TR") : "-";
  $("restoreMetaInfo").textContent = `${dateTxt} · ${fmtSize(info.fileSize)} · HeyST v${info.appVersion || "1.0.0"}`;

  const counts = info.counts || {};
  const setModRow = (key, wrapId, chkId, statId, presentText) => {
    const present = Boolean(info.modules && info.modules[key]);
    $(wrapId).classList.toggle("disabled", !present);
    $(chkId).disabled = !present;
    $(chkId).checked = present;
    $(statId).textContent = present ? presentText : "Bu yedek dosyasında yer almıyor";
  };

  setModRow("settings", "resWrapSettings", "resModSettings", "resStatSettings", "config.json (motor, örnekleme ve çeviri)");
  setModRow("modelProfiles", "resWrapProfiles", "resModProfiles", "resStatProfiles", `${counts.modelProfiles || 0} kayıtlı profil`);
  setModRow(
    "charactersAndChats",
    "resWrapChars",
    "resModChars",
    "resStatChars",
    `${counts.characters || 0} karakter · ${counts.chats || 0} sohbet`
  );
  setModRow(
    "personasAndLore",
    "resWrapPersonas",
    "resModPersonas",
    "resStatPersonas",
    `${counts.personas || 0} persona · ${counts.loreEntries || 0} Lorebook kaydı`
  );

  $("restorePreview").classList.remove("hidden");
  updateRestoreButtonState();
}

function updateRestoreButtonState() {
  if (!inspectedBackup) {
    $("btnRunRestore").disabled = true;
    return;
  }
  const anyChecked =
    ($("resModSettings").checked && !$("resModSettings").disabled) ||
    ($("resModProfiles").checked && !$("resModProfiles").disabled) ||
    ($("resModChars").checked && !$("resModChars").disabled) ||
    ($("resModPersonas").checked && !$("resModPersonas").disabled);
  $("btnRunRestore").disabled = !anyChecked;
}

// --- Karakter Modali ---
function refreshCharBgUI() {
  if (!charBgDraft) charBgDraft = getDefaultBg(true);
  const previewChar = {
    color: (activeCharacter && activeCharacter.color) || "var(--accent)",
    avatarUrl: charAvatarDraft.avatarUrl,
  };
  renderToneGrid($("charBgSolidGrid"), charBgDraft.solidTone, (toneId) => {
    charBgDraft.solidTone = toneId;
    refreshCharBgUI();
  });
  renderBgPresetGrid($("charBgPresetGrid"), charBgDraft.presetId, (presetId) => {
    charBgDraft.presetId = presetId;
    refreshCharBgUI();
  });
  syncBgEditorUI("char", charBgDraft, previewChar);
}

function openCharModal(charObj = null) {
  $("charModalTitle").textContent = charObj ? "Karakteri Düzenle" : "Yeni Karakter";
  $("ceId").value = charObj ? charObj.id : "";
  $("ceAvatar").value = charObj ? charObj.avatar || "" : "";
  $("ceAvatarThumb").value = charObj ? charObj.avatarThumb || "" : "";
  $("ceName").value = charObj ? charObj.name : "";
  $("ceTagline").value = charObj ? charObj.tagline || "" : "";
  $("ceTags").value = charObj && Array.isArray(charObj.tags) ? charObj.tags.join(", ") : "";
  $("ceDesc").value = charObj ? charObj.description || "" : "";
  $("cePers").value = charObj ? charObj.personality || "" : "";
  $("ceScen").value = charObj ? charObj.scenario || "" : "";
  $("ceFirst").value = charObj ? charObj.firstMessage || "" : "";
  $("ceSysPrompt").value = charObj ? charObj.systemPrompt || "" : "";
  const defAn = (charObj && charObj.defaultAuthorsNote) || { text: "", depth: 2 };
  $("ceDefaultAnText").value = defAn.text || "";
  $("ceDefaultAnDepth").value = Number.isFinite(Number(defAn.depth)) ? Number(defAn.depth) : 2;
  charAvatarDraft = {
    avatar: charObj ? charObj.avatar || "" : "",
    avatarUrl: charObj ? charObj.avatarUrl || "" : "",
    avatarThumb: charObj ? charObj.avatarThumb || "" : "",
    avatarThumbUrl: charObj ? charObj.avatarThumbUrl || "" : "",
    avatarCrop: charObj ? charObj.avatarCrop || null : null,
  };
  charBgDraft = {
    ...getDefaultBg(true),
    ...((charObj && charObj.background) || {}),
  };
  updateCharAvatarPreviews();
  refreshCharBgUI();
  $("ceExportRow").classList.toggle("hidden", !charObj);
  $("btnResetCharToPackDefault").classList.toggle("hidden", !(charObj && charObj.sourcePackId));
  $("btnDeleteChar").classList.toggle("hidden", !charObj);
  $("btnSaveChar").textContent = charObj && charObj.isPackInstance ? "Yeni Karakter Olarak Kaydet" : "Kaydet";
  $("charModalTitle").textContent = charObj
    ? (charObj.isPackInstance ? "Hazır Karakteri Özelleştir" : "Karakteri Düzenle")
    : "Yeni Karakter";
  $("charModal").classList.remove("hidden");
}

function autoGrowInput() {
  const ta = $("msgInput");
  ta.style.height = "auto";
  ta.style.height = Math.min(180, ta.scrollHeight) + "px";
}

// --- Olay Baglantilari ---
function bindEvents() {
  $("winMin").onclick = () => window.heyst.minimize();
  $("winMax").onclick = () => window.heyst.toggleMaximize();
  $("winClose").onclick = () => window.heyst.closeWindow();
  window.heyst.onMaximizedChange((isMax) => {
    if (Icons) $("winMax").innerHTML = Icons.svg(isMax ? "restore" : "maximize", 12);
    else $("winMax").textContent = isMax ? "❐" : "□";
  });

  $("btnToggleLeft").onclick = () => $("leftSidebar").classList.toggle("collapsed");
  $("btnToggleRight").onclick = () => $("rightDrawer").classList.toggle("collapsed");
  $("btnZenMode").onclick = () => setZenMode(!(appearanceDraft && appearanceDraft.zenMode));
  $("btnZenFromDrawer").onclick = () => setZenMode(true);
  $("btnExitZen").onclick = () => setZenMode(false);
  $("btnOpenShowcase").onclick = () => toggleShowcase(!showcaseOpen);
  $("btnBackToChat").onclick = () => toggleShowcase(false);
  $("stab_mine").onclick = () => switchShowcaseTab("mine");
  $("stab_packs").onclick = () => switchShowcaseTab("packs");
  $("showcaseSearch").oninput = () => renderShowcase();
  $("packsSearch").oninput = () => renderRoleplayPacks();
  $("packLangTr").onclick = () => {
    packSelectedLang = "tr";
    renderRoleplayPacks();
  };
  $("packLangEn").onclick = () => {
    packSelectedLang = "en";
    renderRoleplayPacks();
  };
  $("btnClosePackPreview").onclick = () => $("packPreviewModal").classList.add("hidden");
  $("ppLangTr").onclick = () => {
    previewPackLang = "tr";
    previewShowTrGreeting = false;
    renderPackPreview();
  };
  $("ppLangEn").onclick = () => {
    previewPackLang = "en";
    previewShowTrGreeting = false;
    renderPackPreview();
  };
  $("ppGreetPrev").onclick = () => {
    previewGreetingIdx = Math.max(0, previewGreetingIdx - 1);
    renderPackPreview();
  };
  $("ppGreetNext").onclick = () => {
    previewGreetingIdx += 1;
    renderPackPreview();
  };
  $("ppGreetToggleTr").onclick = () => {
    previewShowTrGreeting = !previewShowTrGreeting;
    renderPackPreview();
  };
  $("btnPackAddOnly").onclick = () => {
    if (previewPackId) installPackAction(previewPackId, previewPackLang, false, true);
  };
  $("btnPackAddAndChat").onclick = () => {
    if (previewPackId) installPackAction(previewPackId, previewPackLang, true, false);
  };
  $("btnPackPreviewVisual").onclick = () => {
    if (previewPackId) openPackVisualModal(previewPackId);
  };
  $("btnDevMapPackVisuals").onclick = () => {
    if (roleplayPacks.length > 0) openPackVisualModal(roleplayPacks[0].id);
  };
  $("btnEmptyOpenPacks").onclick = () => {
    showcaseTab = "packs";
    toggleShowcase(true);
  };
  $("btnEmptyOpenShowcase").onclick = () => {
    showcaseTab = "mine";
    toggleShowcase(true);
  };
  $("btnEmptyNewChar").onclick = () => openCharModal(null);

  // Karakter Hizli Karti
  $("btnCloseCharQuick").onclick = () => $("charQuickModal").classList.add("hidden");
  $("btnCqEdit").onclick = () => {
    const c = characters.find((x) => x.id === charQuickTargetId);
    $("charQuickModal").classList.add("hidden");
    if (c) openCharModal(c);
  };
  $("btnCqContinue").onclick = async () => {
    if (activeRequest || !charQuickTargetId) return;
    const latest = chats.find((ch) => ch.characterId === charQuickTargetId);
    $("charQuickModal").classList.add("hidden");
    if (latest) {
      await touchRecentCharacter(charQuickTargetId);
      await window.heyst.saveConfig({ lastCharacterId: charQuickTargetId, lastChatId: latest.id });
      await refreshCharactersAndChats(charQuickTargetId, latest.id);
      toggleShowcase(false);
    }
  };
  $("btnCqNewChat").onclick = async () => {
    if (activeRequest || !charQuickTargetId) return;
    const ch = await window.heyst.createChat(charQuickTargetId);
    $("charQuickModal").classList.add("hidden");
    await touchRecentCharacter(charQuickTargetId);
    await window.heyst.saveConfig({ lastCharacterId: charQuickTargetId, lastChatId: ch.id });
    await refreshCharactersAndChats(charQuickTargetId, ch.id);
    toggleShowcase(false);
  };

  // Paket Gorsel Eslestirici & Ozellestirici
  $("btnClosePackVisual").onclick = () => $("packVisualModal").classList.add("hidden");
  $("btnPvPrevPack").onclick = () => {
    const idx = roleplayPacks.findIndex((p) => p.id === pvPackId);
    if (idx > 0) openPackVisualModal(roleplayPacks[idx - 1].id);
  };
  $("btnPvNextPack").onclick = () => {
    const idx = roleplayPacks.findIndex((p) => p.id === pvPackId);
    if (idx >= 0 && idx < roleplayPacks.length - 1) openPackVisualModal(roleplayPacks[idx + 1].id);
  };
  $("btnPvPickGallery").onclick = () => {
    openAvatarGallery(async (dataUrl, _name, item) => {
      if (!pvDraft || !Cropper) return;
      const cropped = await Cropper.openAvatarCropper({
        dataUrl,
        initialCrop: pvDraft.avatarCrop,
        title: "Paket Avatar Kadrajı (1:1 Daire)",
      });
      if (!cropped) return;
      if (item && item.type === "asset" && item.fileName) {
        const savedPair = await window.heyst.saveAvatarPair({
          kind: "char",
          existingAvatarFile: "",
          thumbDataUrl: cropped.thumbDataUrl,
        });
        pvDraft.avatarAsset = item.fileName;
        pvDraft.avatarAssetUrl = item.url;
        pvDraft.avatarFile = "";
        pvDraft.avatarUrl = "";
        pvDraft.avatarThumb = savedPair && savedPair.ok ? savedPair.avatarThumb : "";
        pvDraft.avatarThumbUrl = savedPair && savedPair.ok ? savedPair.avatarThumbUrl : "";
        pvDraft.avatarCrop = cropped.crop;
        pvDraft._pendingThumbDataUrl = cropped.thumbDataUrl;
      } else {
        const savedPair = await window.heyst.saveAvatarPair({
          kind: "char",
          originalDataUrl: dataUrl,
          thumbDataUrl: cropped.thumbDataUrl,
        });
        if (!savedPair || !savedPair.ok) return showToast("err", "Avatar kaydedilemedi.");
        pvDraft.avatarAsset = "";
        pvDraft.avatarAssetUrl = "";
        pvDraft.avatarFile = savedPair.avatar;
        pvDraft.avatarUrl = savedPair.avatarUrl;
        pvDraft.avatarThumb = savedPair.avatarThumb;
        pvDraft.avatarThumbUrl = savedPair.avatarThumbUrl;
        pvDraft.avatarCrop = cropped.crop;
        pvDraft._pendingThumbDataUrl = cropped.thumbDataUrl;
      }
      refreshPackVisualModalUI();
    });
  };
  $("btnPvUploadAvatar").onclick = async () => {
    if (!pvDraft || !Cropper) return;
    const res = await window.heyst.pickImageData({ title: "Paket Portre Görseli Seç (832×1216 önerilir)" });
    if (!res || !res.ok) return;
    const cropped = await Cropper.openAvatarCropper({
      dataUrl: res.dataUrl,
      initialCrop: pvDraft.avatarCrop,
      title: "Paket Avatar Kadrajı (1:1 Daire)",
    });
    if (!cropped) return;
    const savedPair = await window.heyst.saveAvatarPair({
      kind: "char",
      originalDataUrl: res.dataUrl,
      thumbDataUrl: cropped.thumbDataUrl,
    });
    if (!savedPair || !savedPair.ok) return showToast("err", "Avatar kaydedilemedi.");
    pvDraft.avatarAsset = "";
    pvDraft.avatarAssetUrl = "";
    pvDraft.avatarFile = savedPair.avatar;
    pvDraft.avatarUrl = savedPair.avatarUrl;
    pvDraft.avatarThumb = savedPair.avatarThumb;
    pvDraft.avatarThumbUrl = savedPair.avatarThumbUrl;
    pvDraft.avatarCrop = cropped.crop;
    pvDraft._pendingThumbDataUrl = cropped.thumbDataUrl;
    refreshPackVisualModalUI();
  };
  $("btnPvCropAvatar").onclick = async () => {
    if (!pvDraft || !Cropper) return;
    let dataUrl = "";
    if (pvDraft.avatarFile) {
      const r = await window.heyst.readAvatarDataUrl(pvDraft.avatarFile);
      if (r && r.ok) dataUrl = r.dataUrl;
    } else if (pvDraft.avatarAsset) {
      const r = await window.heyst.readBuiltinImageDataUrl({ kind: "avatar", fileName: pvDraft.avatarAsset });
      if (r && r.ok) dataUrl = r.dataUrl;
    }
    if (!dataUrl) return showToast("err", "Avatar dosyası okunamadı.");
    const cropped = await Cropper.openAvatarCropper({
      dataUrl,
      initialCrop: pvDraft.avatarCrop,
      title: "Paket Avatar Kadrajı (1:1 Daire)",
    });
    if (!cropped) return;
    const savedPair = await window.heyst.saveAvatarPair({
      kind: "char",
      existingAvatarFile: pvDraft.avatarFile || "",
      thumbDataUrl: cropped.thumbDataUrl,
    });
    if (savedPair && savedPair.ok) {
      pvDraft.avatarThumb = savedPair.avatarThumb;
      pvDraft.avatarThumbUrl = savedPair.avatarThumbUrl;
    }
    pvDraft.avatarCrop = cropped.crop;
    pvDraft._pendingThumbDataUrl = cropped.thumbDataUrl;
    refreshPackVisualModalUI();
  };
  $("btnPvClearAvatar").onclick = () => {
    if (!pvDraft) return;
    pvDraft.avatarAsset = "";
    pvDraft.avatarAssetUrl = "";
    pvDraft.avatarFile = "";
    pvDraft.avatarUrl = "";
    pvDraft.avatarThumb = "";
    pvDraft.avatarThumbUrl = "";
    pvDraft._pendingThumbDataUrl = "";
    refreshPackVisualModalUI();
  };
  $("pvBgMode").onchange = () => {
    if (!pvDraft) return;
    pvDraft.background.mode = $("pvBgMode").value;
    refreshPackVisualModalUI();
  };
  $("btnPvPickBg").onclick = async () => {
    const res = await window.heyst.pickBackgroundImage();
    if (!res || !res.ok || !pvDraft) return;
    pvDraft.background.mode = "custom";
    pvDraft.background.fileName = res.fileName;
    pvDraft.background.fileUrl = res.fileUrl;
    refreshPackVisualModalUI();
  };
  $("btnPvClearBg").onclick = () => {
    if (!pvDraft) return;
    pvDraft.background.fileName = "";
    pvDraft.background.fileUrl = "";
    pvDraft.background.mode = "solid";
    refreshPackVisualModalUI();
  };
  for (const [id, key] of [
    ["pvBgZoom", "zoom"],
    ["pvBgDim", "dim"],
    ["pvBgBlur", "blur"],
  ]) {
    $(id).oninput = () => {
      if (!pvDraft) return;
      pvDraft.background[key] = Number($(id).value);
      syncPackVisualBgLive();
    };
  }
  $("btnPvResetBg").onclick = () => {
    if (!pvDraft) return;
    Object.assign(pvDraft.background, { focusX: 50, focusY: 50, zoom: 1, dim: 55, blur: 0 });
    refreshPackVisualModalUI();
  };
  if (Cropper) {
    Cropper.bindBgStagePreview({
      boxEl: $("pvBgPreviewBox"),
      getBg: () => pvDraft && pvDraft.background,
      onUpdate: (patch) => {
        if (!pvDraft) return;
        Object.assign(pvDraft.background, patch);
        if (patch.zoom !== undefined) $("pvBgZoom").value = String(pvDraft.background.zoom);
        syncPackVisualBgLive();
      },
    });
  }
  $("btnPvSaveOverride").onclick = async () => {
    if (!pvDraft || !pvPackId) return;
    const applyToInstalled = $("pvApplyInstalled").checked;
    const res = await window.heyst.savePackVisualOverride({
      packId: pvPackId,
      avatarAsset: pvDraft.avatarAsset,
      avatarFile: pvDraft.avatarFile,
      avatarThumb: pvDraft.avatarThumb,
      avatarCrop: pvDraft.avatarCrop,
      background: pvDraft.background,
      applyToInstalled,
    });
    if (!res || !res.ok) return showToast("err", (res && res.error) || "Görsel kaydedilemedi.");
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    if (!$("packPreviewModal").classList.contains("hidden") && previewPackId === pvPackId) {
      renderPackPreview();
    }
    pvDraft.hasUserOverride = true;
    refreshPackVisualModalUI();
    const extra = res.updatedChars ? ` (${res.updatedChars} karakter güncellendi)` : "";
    showToast("ok", `Özel paket görseli kaydedildi${extra}.`);
  };
  $("btnPvResetDefault").onclick = async () => {
    if (!pvPackId) return;
    const pack = roleplayPacks.find((p) => p.id === pvPackId);
    const applyToInstalled = $("pvApplyInstalled").checked;
    let defaultThumbDataUrl = "";
    if (pack && pack.defaultVisuals && pack.defaultVisuals.avatarAsset && Cropper) {
      const r = await window.heyst.readBuiltinImageDataUrl({
        kind: "avatar",
        fileName: pack.defaultVisuals.avatarAsset,
      });
      if (r && r.ok) {
        defaultThumbDataUrl = await Cropper.renderCroppedThumbDataUrl(
          r.dataUrl,
          pack.defaultVisuals.avatarCrop,
          512
        );
      }
    }
    const res = await window.heyst.resetPackVisualOverride({
      packId: pvPackId,
      applyToInstalled,
      defaultThumbDataUrl,
    });
    if (!res || !res.ok) return showToast("err", (res && res.error) || "Sıfırlanamadı.");
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    if (!$("packPreviewModal").classList.contains("hidden") && previewPackId === pvPackId) {
      renderPackPreview();
    }
    openPackVisualModal(pvPackId);
    showToast("ok", "Paket görseli varsayılana sıfırlandı.");
  };
  $("btnPvSaveDefault").onclick = async () => {
    if (!pvDraft || !pvPackId || !packsIsDev) return;
    const applyToInstalled = $("pvApplyInstalled").checked;
    let thumbDataUrl = pvDraft._pendingThumbDataUrl || "";
    if (!thumbDataUrl && pvDraft.avatarAsset && Cropper) {
      const r = await window.heyst.readBuiltinImageDataUrl({
        kind: "avatar",
        fileName: pvDraft.avatarAsset,
      });
      if (r && r.ok) {
        thumbDataUrl = await Cropper.renderCroppedThumbDataUrl(r.dataUrl, pvDraft.avatarCrop, 512);
      }
    }
    const res = await window.heyst.savePackDefaultVisual({
      packId: pvPackId,
      avatarAsset: pvDraft.avatarAsset,
      avatarFile: pvDraft.avatarFile,
      avatarCrop: pvDraft.avatarCrop,
      background: pvDraft.background,
      applyToInstalled,
      thumbDataUrl,
    });
    if (!res || !res.ok) return showToast("err", (res && res.error) || "Varsayılan olarak gömülemedi.", 4200);
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    if (!$("packPreviewModal").classList.contains("hidden") && previewPackId === pvPackId) {
      renderPackPreview();
    }
    openPackVisualModal(pvPackId);
    showToast("ok", "Seçimler varsayılan olarak src/roleplay-pack-visuals.json dosyasına gömüldü!");
  };

  $("btnResetCharToPackDefault").onclick = async () => {
    const id = $("ceId").value;
    const ch = characters.find((x) => x.id === id);
    if (!ch || !ch.sourcePackId) return;
    await refreshRoleplayPacks();
    const pack = roleplayPacks.find((p) => p.id === ch.sourcePackId);
    if (!pack || !pack.defaultVisuals) {
      return showToast("warn", "İlgili paket varsayılanı bulunamadı.");
    }
    let defaultThumbDataUrl = "";
    if (pack.defaultVisuals.avatarAsset && Cropper) {
      const r = await window.heyst.readBuiltinImageDataUrl({
        kind: "avatar",
        fileName: pack.defaultVisuals.avatarAsset,
      });
      if (r && r.ok) {
        defaultThumbDataUrl = await Cropper.renderCroppedThumbDataUrl(
          r.dataUrl,
          pack.defaultVisuals.avatarCrop,
          512
        );
      }
    }
    const res = await window.heyst.resetPackVisualOverride({
      packId: ch.sourcePackId,
      applyToInstalled: true,
      defaultThumbDataUrl,
    });
    if (!res || !res.ok) return showToast("err", (res && res.error) || "Sıfırlanamadı.");
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    const updated = characters.find((x) => x.id === id);
    if (updated) openCharModal(updated);
    showToast("ok", "Karakter görseli paket varsayılanına sıfırlandı.");
  };
  $("btnShowcaseNewChar").onclick = () => openCharModal(null);
  $("btnShowcaseImport").onclick = async () => {
    const res = await window.heyst.importCardDialog();
    await handleCardImportResult(res);
  };
  $("chatSearchInput").oninput = () => renderChatList();
  $("sidebarPersonaCard").onclick = () => openPersonaModal(activePersona);

  // Kısayollar: Ctrl+K (sohbet ara), Ctrl+F (mesaj ara), Ctrl+N (yeni sohbet), Escape
  document.addEventListener("keydown", (e) => {
    const keyLower = String(e.key || "").toLowerCase();
    if ((e.ctrlKey || e.metaKey) && keyLower === "k") {
      e.preventDefault();
      const s = $("chatSearchInput");
      if (s) { s.focus(); s.select(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && keyLower === "f") {
      if (activeChat) {
        e.preventDefault();
        openMsgSearch();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && keyLower === "n") {
      e.preventDefault();
      const btn = $("btnNewChat");
      if (btn) btn.click();
      return;
    }
    if (e.key !== "Escape") return;
    const msBar = $("msgSearchBar");
    if (msBar && !msBar.classList.contains("hidden")) {
      closeMsgSearch();
      return;
    }
    const modalIds = [
      "avatarCropModal",
      "avatarGalleryModal",
      "packVisualModal",
      "charQuickModal",
      "packPreviewModal",
      "loreModal",
      "personaModal",
      "charModal",
      "backupModal",
      "modelsModal",
    ];
    for (const id of modalIds) {
      const el = $(id);
      if (el && !el.classList.contains("hidden")) {
        if (id === "avatarCropModal") $("btnCropCancel").click();
        else el.classList.add("hidden");
        return;
      }
    }
    if (document.body.classList.contains("zen-mode")) {
      setZenMode(false);
    }
  });

  // Gorunum Sekmesi Olaylari
  document.querySelectorAll("#layoutPicker .layout-btn").forEach((btn) => {
    btn.onclick = () => {
      if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
      appearanceDraft.chatLayout = btn.dataset.layout;
      applyAppearance(appearanceDraft);
      fillAppearanceForm();
    };
  });
  $("cfgFontSize").oninput = () => {
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    appearanceDraft.fontSize = Number($("cfgFontSize").value) || 14;
    $("valFontSize").textContent = `${appearanceDraft.fontSize} px`;
    applyAppearance(appearanceDraft);
  };
  $("cfgLineHeight").oninput = () => {
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    appearanceDraft.lineHeight = Number($("cfgLineHeight").value) || 1.65;
    $("valLineHeight").textContent = Number(appearanceDraft.lineHeight).toFixed(2);
    applyAppearance(appearanceDraft);
  };
  $("cfgMsgWidth").onchange = () => {
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    appearanceDraft.messageWidth = $("cfgMsgWidth").value;
    applyAppearance(appearanceDraft);
  };
  $("globalBgMode").onchange = () => {
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    appearanceDraft.background.mode = $("globalBgMode").value;
    fillAppearanceForm();
    renderChatStageBackground();
  };
  $("btnPickGlobalBg").onclick = async () => {
    const res = await window.heyst.pickBackgroundImage();
    if (!res || !res.ok) return;
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    appearanceDraft.background.mode = "custom";
    appearanceDraft.background.fileName = res.fileName;
    appearanceDraft.background.fileUrl = res.fileUrl;
    fillAppearanceForm();
    renderChatStageBackground();
  };
  $("btnClearGlobalBg").onclick = () => {
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    appearanceDraft.background.fileName = "";
    appearanceDraft.background.fileUrl = "";
    appearanceDraft.background.mode = "solid";
    fillAppearanceForm();
    renderChatStageBackground();
  };
  for (const [id, key] of [
    ["globalBgZoom", "zoom"],
    ["globalBgDim", "dim"],
    ["globalBgBlur", "blur"],
  ]) {
    $(id).oninput = () => {
      if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
      appearanceDraft.background[key] = Number($(id).value);
      syncBgPreviewLive("global", appearanceDraft.background, activeCharacter);
      renderChatStageBackground();
    };
  }
  $("btnResetGlobalBg").onclick = () => {
    if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
    Object.assign(appearanceDraft.background, { focusX: 50, focusY: 50, zoom: 1, dim: 55, blur: 0 });
    fillAppearanceForm();
    renderChatStageBackground();
  };
  $("btnSaveAppearance").onclick = () => saveAppearance(true);

  if (Cropper) {
    Cropper.bindBgStagePreview({
      boxEl: $("globalBgPreviewBox"),
      getBg: () => appearanceDraft && appearanceDraft.background,
      onUpdate: (patch) => {
        if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
        Object.assign(appearanceDraft.background, patch);
        if (patch.zoom !== undefined) $("globalBgZoom").value = String(appearanceDraft.background.zoom);
        syncBgPreviewLive("global", appearanceDraft.background, activeCharacter);
        renderChatStageBackground();
      },
    });
    Cropper.bindBgStagePreview({
      boxEl: $("charBgPreviewBox"),
      getBg: () => charBgDraft,
      onUpdate: (patch) => {
        if (!charBgDraft) charBgDraft = getDefaultBg(true);
        Object.assign(charBgDraft, patch);
        if (patch.zoom !== undefined) $("charBgZoom").value = String(charBgDraft.zoom);
        syncBgPreviewLive("char", charBgDraft, {
          color: (activeCharacter && activeCharacter.color) || "var(--accent)",
          avatarUrl: charAvatarDraft.avatarUrl,
        });
      },
    });
  }

  // Hazir Avatar Galerisi Kapatma
  $("btnCloseAvatarGallery").onclick = () => $("avatarGalleryModal").classList.add("hidden");

  // Karakter Ozel Arka Plan Olaylari
  $("charBgMode").onchange = () => {
    if (!charBgDraft) charBgDraft = getDefaultBg(true);
    charBgDraft.mode = $("charBgMode").value;
    refreshCharBgUI();
  };
  $("btnPickCharBg").onclick = async () => {
    const res = await window.heyst.pickBackgroundImage();
    if (!res || !res.ok) return;
    if (!charBgDraft) charBgDraft = getDefaultBg(true);
    charBgDraft.mode = "custom";
    charBgDraft.fileName = res.fileName;
    charBgDraft.fileUrl = res.fileUrl;
    refreshCharBgUI();
  };
  $("btnClearCharBg").onclick = () => {
    if (!charBgDraft) charBgDraft = getDefaultBg(true);
    charBgDraft.fileName = "";
    charBgDraft.fileUrl = "";
    charBgDraft.mode = "inherit";
    refreshCharBgUI();
  };
  for (const [id, key] of [
    ["charBgZoom", "zoom"],
    ["charBgDim", "dim"],
    ["charBgBlur", "blur"],
  ]) {
    $(id).oninput = () => {
      if (!charBgDraft) charBgDraft = getDefaultBg(true);
      charBgDraft[key] = Number($(id).value);
      syncBgPreviewLive("char", charBgDraft, {
        color: (activeCharacter && activeCharacter.color) || "var(--accent)",
        avatarUrl: charAvatarDraft.avatarUrl,
      });
    };
  }
  $("btnResetCharBg").onclick = () => {
    if (!charBgDraft) charBgDraft = getDefaultBg(true);
    Object.assign(charBgDraft, { focusX: 50, focusY: 50, zoom: 1, dim: 55, blur: 0 });
    refreshCharBgUI();
  };

  $("modelPill").onclick = () => openModelsModal("local");
  $("btnOpenModels").onclick = () => openModelsModal("local");
  $("btnOpenBackup").onclick = () => openBackupModal("create");
  $("tbDownloadBadge").onclick = () => openModelsModal("hf");
  $("btnOpenLogs").onclick = () => window.heyst.openLogs();
  $("btnStopVram").onclick = () => window.heyst.stopModel();

  // Sag cekmece sekmeleri
  document.querySelectorAll(".drawer-tab[data-dtab]").forEach((btn) => {
    btn.onclick = () => switchDrawerTab(btn.dataset.dtab);
  });

  // Surukle-Birak Kart Ice Aktarma
  document.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
    e.preventDefault();
    dragDepth += 1;
    $("dropOverlay").classList.remove("hidden");
  });
  document.addEventListener("dragover", (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
    e.preventDefault();
  });
  document.addEventListener("dragleave", (e) => {
    if (dragDepth > 0) dragDepth -= 1;
    if (dragDepth === 0) $("dropOverlay").classList.add("hidden");
  });
  document.addEventListener("drop", async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $("dropOverlay").classList.add("hidden");
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await handleDroppedCardFiles(e.dataTransfer.files);
    }
  });

  // Model Yoneticisi
  $("btnCloseModels").onclick = () => $("modelsModal").classList.add("hidden");
  $("mtab_local").onclick = () => switchModelTab("local");
  $("mtab_recommended").onclick = () => switchModelTab("recommended");
  $("mtab_hf").onclick = () => switchModelTab("hf");
  $("mtab_url").onclick = () => switchModelTab("url");
  document.querySelectorAll(".rec-tier-btn").forEach((btn) => {
    btn.onclick = () => {
      selectedRecTier = btn.dataset.tier || "all";
      renderRecommendedModels();
    };
  });

  // Moduler .stbak Yedekleme & Geri Yukleme
  $("btnCloseBackup").onclick = () => $("backupModal").classList.add("hidden");
  $("btab_create").onclick = () => switchBackupTab("create");
  $("btab_restore").onclick = () => switchBackupTab("restore");
  $("btnOpenBackupsFolder").onclick = () => window.heyst.openBackupsFolder();
  $("btnOpenBackupsFolder2").onclick = () => window.heyst.openBackupsFolder();

  $("btnCreateBackup").onclick = async () => {
    showBackupNotice("", "");
    const selectedModules = {
      settings: $("bakModSettings").checked,
      modelProfiles: $("bakModProfiles").checked,
      charactersAndChats: $("bakModChars").checked,
      personasAndLore: $("bakModPersonas").checked,
    };
    if (!Object.values(selectedModules).some(Boolean)) {
      return showBackupNotice("warn", "En az bir modül seçmelisin.");
    }
    const res = await window.heyst.createBackupDialog(selectedModules);
    if (!res || res.canceled) return;
    if (!res.ok) return showBackupNotice("err", res.error || "Yedek oluşturulamadı.");
    showBackupNotice("ok", `Yedek oluşturuldu: ${res.fileName} (${fmtSize(res.sizeBytes)})`);
    showToast("ok", `Yedek alındı: ${res.fileName}`, 3200);
  };

  $("btnPickRestoreFile").onclick = async () => {
    showBackupNotice("", "");
    const res = await window.heyst.inspectBackupDialog();
    if (!res || res.canceled) return;
    if (!res.ok) {
      inspectedBackup = null;
      $("restorePreview").classList.add("hidden");
      $("btnRunRestore").disabled = true;
      return showBackupNotice("err", res.error || "Yedek dosyası okunamadı.");
    }
    renderRestorePreview(res);
  };

  for (const id of ["resModSettings", "resModProfiles", "resModChars", "resModPersonas"]) {
    $(id).onchange = updateRestoreButtonState;
  }

  $("btnRunRestore").onclick = async () => {
    if (!inspectedBackup) return;
    showBackupNotice("", "");
    const selectedModules = {
      settings: $("resModSettings").checked && !$("resModSettings").disabled,
      modelProfiles: $("resModProfiles").checked && !$("resModProfiles").disabled,
      charactersAndChats: $("resModChars").checked && !$("resModChars").disabled,
      personasAndLore: $("resModPersonas").checked && !$("resModPersonas").disabled,
    };
    $("btnRunRestore").disabled = true;
    try {
      const res = await window.heyst.restoreBackup({
        filePath: inspectedBackup.filePath,
        selectedModules,
      });
      if (!res || !res.ok) {
        updateRestoreButtonState();
        return showBackupNotice("err", (res && res.error) || "Geri yükleme başarısız.");
      }
      const nextState = res.state || (await window.heyst.getState());
      renderAppState(nextState);
      await refreshPersonas();
      await refreshLocalModels();
      await refreshCharactersAndChats();
      await refreshBackupStats();
      showBackupNotice(
        "ok",
        `Geri yükleme tamamlandı. Güvenlik kopyası: ${res.safetyBackupName}`
      );
      showToast("ok", `Yedek geri yüklendi (güvenlik kopyası alındı).`, 3600);
    } catch (err) {
      showBackupNotice("err", String(err.message || err));
    } finally {
      updateRestoreButtonState();
    }
  };

  $("btnHfSearch").onclick = () => searchHf();
  $("hfQuery").addEventListener("keydown", (e) => { if (e.key === "Enter") searchHf(); });
  document.querySelectorAll(".chip[data-q]").forEach((btn) => {
    btn.onclick = () => searchHf(btn.dataset.q);
  });

  $("btnDirectGo").onclick = async () => {
    const val = $("directInput").value.trim();
    if (!val) return;
    if (/\.gguf(\?.*)?$/i.test(val) && /^https?:\/\//i.test(val)) {
      await enqueueModel({ url: val });
    } else {
      await loadRepoFiles(val, $("directFiles"), "direct");
    }
  };

  $("btnPickModelFile").onclick = async () => {
    const p = await window.heyst.pickModelFile();
    if (!p) return;
    $("modelsModal").classList.add("hidden");
    await window.heyst.startModel(p);
  };

  $("btnPickModelsDir").onclick = async () => {
    const p = await window.heyst.pickModelsDir();
    if (!p) return;
    await window.heyst.saveConfig({ general: { modelsDir: p } });
    await refreshLocalModels();
  };

  // Sohbet & Karakter
  $("btnNewChat").onclick = async () => {
    if (activeRequest) return;
    if (!activeCharacter) {
      toggleShowcase(true);
      return showToast("ok", "Yeni sohbet başlatmak için bir karakter seçin.");
    }
    const ch = await window.heyst.createChat(activeCharacter.id);
    await touchRecentCharacter(activeCharacter.id);
    await window.heyst.saveConfig({ lastCharacterId: activeCharacter.id, lastChatId: ch.id });
    await refreshCharactersAndChats(activeCharacter.id, ch.id);
    toggleShowcase(false);
  };

  if ($("btnSearchChat")) {
    $("btnSearchChat").onclick = () => {
      const bar = $("msgSearchBar");
      if (bar && !bar.classList.contains("hidden")) closeMsgSearch();
      else openMsgSearch();
    };
  }
  if ($("btnExportChat")) {
    $("btnExportChat").onclick = async () => {
      if (!activeChat) return;
      const res = await window.heyst.exportChat(activeChat.id);
      if (!res || res.canceled) return;
      if (!res.ok) {
        showToast("err", res.error || "Sohbet dışa aktarılamadı.", 3500);
        return;
      }
      showToast("ok", "Sohbet dışa aktarıldı.");
    };
  }
  if ($("msgSearchInput")) $("msgSearchInput").oninput = () => runMsgSearch($("msgSearchInput").value);
  if ($("btnMsgSearchPrev")) $("btnMsgSearchPrev").onclick = () => stepMsgSearch(-1);
  if ($("btnMsgSearchNext")) $("btnMsgSearchNext").onclick = () => stepMsgSearch(1);
  if ($("btnMsgSearchClose")) $("btnMsgSearchClose").onclick = () => closeMsgSearch();

  $("btnResetChat").onclick = async () => {
    if (activeRequest || !activeCharacter) return;
    const ch = await window.heyst.createChat(activeCharacter.id);
    await touchRecentCharacter(activeCharacter.id);
    await window.heyst.saveConfig({ lastCharacterId: activeCharacter.id, lastChatId: ch.id });
    await refreshCharactersAndChats(activeCharacter.id, ch.id);
  };

  $("btnImportCardSidebar").onclick = async () => {
    const res = await window.heyst.importCardDialog();
    await handleCardImportResult(res);
  };
  $("btnImportCardModal").onclick = async () => {
    const res = await window.heyst.importCardDialog();
    await handleCardImportResult(res);
  };

  $("btnExportCardPng").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    const res = await window.heyst.exportCardDialog({ characterId: id, format: "png" });
    if (res && res.ok) showToast("ok", "Karakter kartı (.png) dışa aktarıldı.");
    else if (res && !res.canceled) showToast("err", res.error || "Dışa aktarma başarısız.", 3500);
  };
  $("btnExportCardJson").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    const res = await window.heyst.exportCardDialog({ characterId: id, format: "json" });
    if (res && res.ok) showToast("ok", "Karakter kartı (.json) dışa aktarıldı.");
    else if (res && !res.canceled) showToast("err", res.error || "Dışa aktarma başarısız.", 3500);
  };

  $("btnPickCharGallery").onclick = () => {
    openAvatarGallery((dataUrl) => applyCroppedAvatar("char", dataUrl));
  };
  $("btnPickCharAvatar").onclick = async () => {
    const res = await window.heyst.pickImageData({ title: "Karakter Portre Görseli Seç (832×1216 önerilir)" });
    if (!res || !res.ok) return;
    await applyCroppedAvatar("char", res.dataUrl);
  };
  $("btnCropCharAvatar").onclick = async () => {
    if (!charAvatarDraft.avatar) return;
    const res = await window.heyst.readAvatarDataUrl(charAvatarDraft.avatar);
    if (!res || !res.ok) return showToast("err", (res && res.error) || "Avatar okunamadı.");
    await applyCroppedAvatar("char", res.dataUrl, charAvatarDraft.avatar, charAvatarDraft.avatarCrop);
  };
  $("btnClearCharAvatar").onclick = () => {
    charAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null };
    $("ceAvatar").value = "";
    $("ceAvatarThumb").value = "";
    updateCharAvatarPreviews();
  };

  $("btnNewChar").onclick = () => openCharModal(null);
  $("btnEditChar").onclick = () => openCharModal(activeCharacter);
  $("btnCloseChar").onclick = () => $("charModal").classList.add("hidden");
  $("btnCancelChar").onclick = () => $("charModal").classList.add("hidden");

  $("btnSaveChar").onclick = async () => {
    const bgPayload = charBgDraft
      ? {
          mode: charBgDraft.mode,
          solidTone: charBgDraft.solidTone,
          presetId: charBgDraft.presetId,
          fileName: charBgDraft.fileName || "",
          focusX: charBgDraft.focusX,
          focusY: charBgDraft.focusY,
          zoom: charBgDraft.zoom,
          dim: charBgDraft.dim,
          blur: charBgDraft.blur,
        }
      : undefined;
    const existingId = $("ceId").value || "";
    const existingObj = existingId ? characters.find((c) => c.id === existingId) : null;
    const forkFromPackInstance = Boolean(existingObj && existingObj.isPackInstance);
    const saved = await window.heyst.saveCharacter({
      id: forkFromPackInstance ? undefined : (existingId || undefined),
      isPackInstance: false,
      savedToLibraryExplicitly: true,
      sourcePackId: forkFromPackInstance ? existingObj.sourcePackId : undefined,
      sourceLang: forkFromPackInstance ? existingObj.sourceLang : undefined,
      alternateGreetings: forkFromPackInstance ? existingObj.alternateGreetings : undefined,
      greetingTranslations: forkFromPackInstance ? existingObj.greetingTranslations : undefined,
      mesExample: forkFromPackInstance ? existingObj.mesExample : undefined,
      avatar: $("ceAvatar").value,
      avatarThumb: $("ceAvatarThumb").value,
      avatarCrop: charAvatarDraft.avatarCrop,
      name: $("ceName").value,
      tagline: $("ceTagline").value,
      tags: $("ceTags").value,
      description: $("ceDesc").value,
      personality: $("cePers").value,
      scenario: $("ceScen").value,
      firstMessage: $("ceFirst").value,
      systemPrompt: $("ceSysPrompt").value,
      defaultAuthorsNote: {
        text: $("ceDefaultAnText").value,
        depth: Number.isFinite(Number.parseInt($("ceDefaultAnDepth").value, 10))
          ? Number.parseInt($("ceDefaultAnDepth").value, 10)
          : 2,
        enabled: true,
      },
      background: bgPayload,
    });
    $("charModal").classList.add("hidden");
    await touchRecentCharacter(saved.id);
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(saved.id, activeChat ? activeChat.id : null);
    showToast("ok", forkFromPackInstance ? `Yeni karakter oluşturuldu: ${saved.name}` : `Karakter kaydedildi: ${saved.name}`);
  };

  $("btnDeleteChar").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    await window.heyst.deleteCharacter(id);
    $("charModal").classList.add("hidden");
    await removeRecentCharacter(id);
    if (activeCharacter && activeCharacter.id === id) activeCharacter = null;
    if (activeChat && activeChat.characterId === id) {
      activeChat = null;
      await window.heyst.saveConfig({ lastChatId: "" });
    }
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    showToast("ok", "Karakter silindi.");
  };

  // Persona Olaylari
  $("personaSelect").onchange = async () => {
    const id = $("personaSelect").value;
    if (!id) return;
    await window.heyst.setActivePersona(id);
    await refreshPersonas();
    renderMessages(false);
    showToast("ok", `Aktif persona: ${activePersona ? activePersona.name : ""}`);
  };
  $("btnNewPersona").onclick = () => openPersonaModal(null);
  $("btnEditPersona").onclick = () => openPersonaModal(activePersona);
  $("btnClosePersona").onclick = () => $("personaModal").classList.add("hidden");
  $("btnCancelPersona").onclick = () => $("personaModal").classList.add("hidden");

  $("btnPickPersonaGallery").onclick = () => {
    openAvatarGallery((dataUrl) => applyCroppedAvatar("persona", dataUrl));
  };
  $("btnPickPersonaAvatar").onclick = async () => {
    const res = await window.heyst.pickImageData({ title: "Persona Portre Görseli Seç (832×1216 önerilir)" });
    if (!res || !res.ok) return;
    await applyCroppedAvatar("persona", res.dataUrl);
  };
  $("btnCropPersonaAvatar").onclick = async () => {
    if (!personaAvatarDraft.avatar) return;
    const res = await window.heyst.readAvatarDataUrl(personaAvatarDraft.avatar);
    if (!res || !res.ok) return showToast("err", (res && res.error) || "Avatar okunamadı.");
    await applyCroppedAvatar("persona", res.dataUrl, personaAvatarDraft.avatar, personaAvatarDraft.avatarCrop);
  };
  $("btnClearPersonaAvatar").onclick = () => {
    personaAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null };
    $("peAvatar").value = "";
    $("peAvatarThumb").value = "";
    updatePersonaAvatarPreviews();
  };

  $("btnSavePersona").onclick = async () => {
    const saved = await window.heyst.savePersona({
      id: $("peId").value || undefined,
      name: $("peName").value,
      description: $("peDesc").value,
      avatar: $("peAvatar").value,
      avatarThumb: $("peAvatarThumb").value,
      avatarCrop: personaAvatarDraft.avatarCrop,
    });
    await window.heyst.setActivePersona(saved.id);
    $("personaModal").classList.add("hidden");
    await refreshPersonas();
    renderMessages(false);
    showToast("ok", `Persona kaydedildi: ${saved.name}`);
  };

  $("btnDeletePersona").onclick = async () => {
    if (!activePersona) return;
    const res = await window.heyst.deletePersona(activePersona.id);
    if (!res || !res.ok) {
      showToast("warn", (res && res.error) || "Persona silinemedi.");
      return;
    }
    await refreshPersonas();
    renderMessages(false);
    showToast("ok", "Persona silindi.");
  };

  // Author's Note
  $("btnSaveAuthorsNote").onclick = () => saveAuthorsNote(true);
  $("anEnabled").onchange = () => saveAuthorsNote(false);

  // Sahne Ozeti (Hafiza)
  if ($("btnSaveMemory")) $("btnSaveMemory").onclick = () => saveMemorySummary(true);
  if ($("memEnabled")) $("memEnabled").onchange = () => saveMemorySummary(false);
  if ($("btnAutoSummarize")) $("btnAutoSummarize").onclick = () => autoSummarizeActiveChat();

  // Lorebook
  $("btnNewLore").onclick = () => openLoreModal(null);
  $("btnCloseLore").onclick = () => $("loreModal").classList.add("hidden");
  $("btnCancelLore").onclick = () => $("loreModal").classList.add("hidden");

  $("btnSaveLore").onclick = async () => {
    await window.heyst.saveLoreEntry({
      id: $("leId").value || undefined,
      title: $("leTitle").value,
      order: Number($("leOrder").value) || 100,
      keys: $("leKeys").value,
      characterId: $("leScope").value === "char" && activeCharacter ? activeCharacter.id : "",
      content: $("leContent").value,
      enabled: $("leEnabled").checked,
      constant: $("leConstant").checked,
    });
    $("loreModal").classList.add("hidden");
    await refreshLorebook();
    showToast("ok", "Lorebook kaydı kaydedildi.");
  };

  $("btnDeleteLore").onclick = async () => {
    const id = $("leId").value;
    if (!id) return;
    await window.heyst.deleteLoreEntry(id);
    $("loreModal").classList.add("hidden");
    await refreshLorebook();
    showToast("ok", "Lorebook kaydı silindi.");
  };

  $("btnImportLore").onclick = async () => {
    const res = await window.heyst.importLoreDialog("");
    if (!res || res.canceled) return;
    if (!res.ok) {
      showToast("err", res.error || "Lorebook içe aktarılamadı.", 3500);
      return;
    }
    await refreshLorebook();
    showToast("ok", `${res.count} Lorebook kaydı içe aktarıldı.`);
  };

  $("btnExportLore").onclick = async () => {
    const res = await window.heyst.exportLoreDialog("");
    if (!res || res.canceled) return;
    if (!res.ok) {
      showToast("err", res.error || "Lorebook dışa aktarılamadı.", 3500);
      return;
    }
    showToast("ok", `${res.count} Lorebook kaydı dışa aktarıldı.`);
  };

  // Ceviri Ayarlari & Yerel Model
  $("trProvider").onchange = () => updateTranslationProviderFields();

  $("btnSaveTranslation").onclick = async () => {
    await window.heyst.saveConfig(readTranslationForm());
    showToast("ok", "Çeviri ayarları kaydedildi.");
  };

  $("btnDownloadLocalTr").onclick = async () => {
    const res = await window.heyst.downloadLocalTranslator();
    if (res && res.ok) {
      showToast("ok", "Yerel EN↔TR çeviri modeli kuruldu (Çevrimdışı hazır).", 3500);
    } else if (res && res.error) {
      showToast("err", `İndirme hatası: ${res.error}`, 4500);
    }
  };

  $("btnDeleteLocalTr").onclick = async () => {
    const res = await window.heyst.deleteLocalTranslator();
    if (res && res.ok) {
      showToast("ok", "Yerel çeviri modeli silindi.");
    } else if (res && res.error) {
      showToast("err", res.error, 3500);
    }
  };

  window.heyst.onTranslateLocalProgress((st) => {
    renderLocalTranslatorStatus(st);
  });

  // Composer
  $("msgInput").addEventListener("input", autoGrowInput);
  $("msgInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendUserMessage();
    }
  });
  $("btnSend").onclick = () => sendUserMessage();
  $("btnContinue").onclick = () => continueLast();
  $("btnAbort").onclick = () => window.heyst.abortChat();

  // Sag cekmece Ayarlar sekmesi
  $("cfgTemp").oninput = () => { $("valTemp").textContent = Number($("cfgTemp").value).toFixed(2); };
  $("cfgMinP").oninput = () => { $("valMinP").textContent = Number($("cfgMinP").value).toFixed(2); };
  $("cfgRep").oninput = () => { $("valRep").textContent = Number($("cfgRep").value).toFixed(2); };
  if ($("cfgPresence")) $("cfgPresence").oninput = () => { $("valPresence").textContent = Number($("cfgPresence").value).toFixed(2); };
  if ($("cfgFrequency")) $("cfgFrequency").oninput = () => { $("valFrequency").textContent = Number($("cfgFrequency").value).toFixed(2); };
  if ($("cfgDryMult")) $("cfgDryMult").oninput = () => { $("valDryMult").textContent = Number($("cfgDryMult").value).toFixed(2); };
  if ($("cfgDryBase")) $("cfgDryBase").oninput = () => { $("valDryBase").textContent = Number($("cfgDryBase").value).toFixed(2); };

  $("btnApplyRtxRecommended").onclick = async () => {
    const rec = await window.heyst.recommendModelSettings();
    if (!rec || !rec.ok) {
      return showToast("err", "Önerilen ayarlar hesaplanamadı.");
    }
    $("cfgCtx").value = rec.runtime.ctxSize;
    $("cfgNgl").value = rec.runtime.gpuLayers;
    $("cfgThreads").value = rec.runtime.threads;
    $("cfgKv").value = rec.runtime.kvCacheQuant;
    $("cfgFlashAttn").checked = Boolean(rec.runtime.flashAttn);
    if ($("cfgChatTemplate")) {
      $("cfgChatTemplate").value = rec.runtime.chatTemplate || "";
      if ($("cfgCustomTemplateWrap")) {
        $("cfgCustomTemplateWrap").classList.toggle("hidden", $("cfgChatTemplate").value !== "custom");
      }
    }

    $("cfgTemp").value = rec.sampling.temperature;
    $("valTemp").textContent = Number(rec.sampling.temperature).toFixed(2);
    $("cfgMinP").value = rec.sampling.minP;
    $("valMinP").textContent = Number(rec.sampling.minP).toFixed(2);
    $("cfgTopP").value = rec.sampling.topP;
    $("cfgRep").value = rec.sampling.repeatPenalty;
    $("valRep").textContent = Number(rec.sampling.repeatPenalty).toFixed(2);
    if ($("cfgPresence")) {
      $("cfgPresence").value = rec.sampling.presencePenalty ?? 0;
      $("valPresence").textContent = Number(rec.sampling.presencePenalty ?? 0).toFixed(2);
    }
    if ($("cfgFrequency")) {
      $("cfgFrequency").value = rec.sampling.frequencyPenalty ?? 0;
      $("valFrequency").textContent = Number(rec.sampling.frequencyPenalty ?? 0).toFixed(2);
    }
    if ($("cfgDryMult")) {
      $("cfgDryMult").value = rec.sampling.dryMultiplier ?? 0;
      $("valDryMult").textContent = Number(rec.sampling.dryMultiplier ?? 0).toFixed(2);
    }
    if ($("cfgDryBase")) {
      $("cfgDryBase").value = rec.sampling.dryBase ?? 1.75;
      $("valDryBase").textContent = Number(rec.sampling.dryBase ?? 1.75).toFixed(2);
    }
    if ($("cfgDryLen")) $("cfgDryLen").value = rec.sampling.dryAllowedLength ?? 2;
    $("cfgMaxTokens").value = rec.sampling.maxTokens;

    showToast("ok", `${rec.note} Değişikliği uygulamak için 'Kaydet ve Motoru Yenile'ye tıkla.`, 4200);
  };

  $("btnResetProfile").onclick = async () => {
    const res = await window.heyst.resetCurrentModelProfile();
    if (!res || !res.ok) {
      return showToast("warn", (res && res.error) || "Profil sıfırlanamadı.");
    }
    if (res.state) renderAppState(res.state);
    await refreshLocalModels();
    showToast("ok", "Model profili sıfırlandı.");
  };

  if ($("cfgChatTemplate")) {
    $("cfgChatTemplate").addEventListener("change", () => {
      if ($("cfgCustomTemplateWrap")) {
        $("cfgCustomTemplateWrap").classList.toggle("hidden", $("cfgChatTemplate").value !== "custom");
      }
    });
  }
  $("btnSaveSettings").onclick = async () => {
    const form = readSettingsForm();
    if (activePersona && form.general.userName && form.general.userName !== activePersona.name) {
      await window.heyst.savePersona({ ...activePersona, name: form.general.userName });
      await refreshPersonas();
    }
    const nextState = await window.heyst.saveConfig({ ...form, _saveProfile: true });
    renderAppState(nextState);
    await refreshLocalModels();
    renderMessages(false);
    showToast(
      "ok",
      nextState.activeModelHasProfile
        ? "Ayarlar ve model profili kaydedildi."
        : "Ayarlar kaydedildi.",
      2800
    );
  };

  $("btnApplyReload").onclick = async () => {
    const form = readSettingsForm();
    if (activePersona && form.general.userName && form.general.userName !== activePersona.name) {
      await window.heyst.savePersona({ ...activePersona, name: form.general.userName });
      await refreshPersonas();
    }
    const nextState = await window.heyst.saveConfig({ ...form, _saveProfile: true });
    renderAppState(nextState);
    await refreshLocalModels();
    showToast("ok", "Ayarlar ve model profili kaydedildi, motor yenileniyor...", 2800);
    await window.heyst.startModel();
  };

  // Canli IPC olaylari
  window.heyst.onStateChange((st) => {
    renderAppState(st);
    rerenderModelViews();
  });

  window.heyst.onDownloadQueue((q) => {
    downloadQueue = Array.isArray(q) ? q : [];
    rerenderModelViews();
  });

  window.heyst.onDownloadComplete(async (info) => {
    await refreshLocalModels();
    showModalNotice("ok", `Model indirildi: ${info.fileName}`);
    if (info && info.autoSelected && appState && !appState.llmRunning) {
      await window.heyst.startModel(info.storedPath);
    }
  });

  window.heyst.onChatDelta((d) => {
    if (!activeRequest || d.requestId !== activeRequest.requestId || !activeChat) return;
    const msg = activeChat.messages.find((m) => m.id === activeRequest.msgId);
    if (!msg) return;

    const combined =
      activeRequest.mode === "continue" && activeRequest.baseText
        ? activeRequest.baseText + (d.fullText.startsWith(" ") ? "" : " ") + d.fullText
        : d.fullText;

    const prev = normalizeSwipe(msg.swipes[activeRequest.swipeIndex]);
    msg.swipes[activeRequest.swipeIndex] = {
      ...prev,
      original: combined,
      showTranslated: false,
    };
    $("speedMeter").textContent = d.liveTps ? `${d.liveTps.toFixed(1)} tok/s` : "";

    const bodyEl = document.querySelector(`.msg[data-msg-id="${msg.id}"] .msg-body`);
    if (bodyEl) {
      bodyEl.innerHTML = formatRoleplayText(combined) + '<span class="cursor-blink"></span>';
      const list = $("messageList");
      list.scrollTop = list.scrollHeight;
    }
  });

  window.heyst.onChatDone(async (d) => {
    if (!activeRequest || d.requestId !== activeRequest.requestId || !activeChat) return;
    const req = activeRequest;
    const targetChatId = activeChat.id;
    const msg = activeChat.messages.find((m) => m.id === req.msgId);
    let finalOriginal = d.fullText || "";

    if (msg) {
      finalOriginal =
        req.mode === "continue" && req.baseText
          ? req.baseText + (d.fullText && !d.fullText.startsWith(" ") ? " " : "") + d.fullText
          : d.fullText || "";

      const prev = normalizeSwipe(msg.swipes[req.swipeIndex]);
      msg.swipes[req.swipeIndex] = {
        ...prev,
        original: finalOriginal,
        translated: "",
        showTranslated: false,
      };
      msg.meta = { tokPerSec: d.tokPerSec, tokens: d.completionTokens };
      if (!finalOriginal.trim()) {
        cleanupEmptySwipe(msg, req.swipeIndex);
      }
    }

    activeRequest = null;
    lastContextTrimmedCount = Number(d.contextTrimmedCount) || 0;
    $("speedMeter").textContent = d.tokPerSec ? `Son yanıt: ${d.tokPerSec} tok/s` : "";
    await window.heyst.saveChat(activeChat);
    renderMessages(true);
    updateContextMeter();

    // Otomatik gelen yanit cevirisi (both veya incoming)
    const tr = getTranslationConfig();
    if (
      msg &&
      finalOriginal.trim() &&
      (tr.mode === "both" || tr.mode === "incoming") &&
      tr.userLang !== tr.modelLang
    ) {
      translatingMsgIds.add(msg.id);
      $("speedMeter").textContent = "Yanıt çevriliyor...";
      renderMessages(false);
      try {
        const res = await window.heyst.translateText({
          text: finalOriginal,
          sourceLang: tr.modelLang,
          targetLang: tr.userLang,
        });
        if (!activeChat || activeChat.id !== targetChatId) return;
        if (res && res.ok && res.text) {
          if (Array.isArray(msg.swipes) && msg.swipes[req.swipeIndex]) {
            const cur = normalizeSwipe(msg.swipes[req.swipeIndex]);
            if (cur.original === finalOriginal) {
              msg.swipes[req.swipeIndex] = {
                ...cur,
                originalLang: tr.modelLang,
                translatedLang: tr.userLang,
                translated: res.text,
                showTranslated: true,
              };
              await window.heyst.saveChat(activeChat);
            }
          }
        } else {
          showToast("warn", `Otomatik çeviri başarısız: ${(res && res.error) || ""}`, 3800);
        }
      } catch (err) {
        if (activeChat && activeChat.id === targetChatId) {
          showToast("warn", `Otomatik çeviri hatası: ${err.message || err}`, 3800);
        }
      } finally {
        translatingMsgIds.delete(msg.id);
        if (!activeRequest && activeChat && activeChat.id === targetChatId) {
          $("speedMeter").textContent = d.tokPerSec ? `Son yanıt: ${d.tokPerSec} tok/s` : "";
          renderMessages(false);
        }
      }
    }
  });

  window.heyst.onChatError(async (e) => {
    if (!activeRequest || e.requestId !== activeRequest.requestId) return;
    const req = activeRequest;
    activeRequest = null;
    if (activeChat && req) {
      const msgIdx = activeChat.messages.findIndex((m) => m.id === req.msgId);
      if (msgIdx >= 0) {
        const msg = activeChat.messages[msgIdx];
        if (
          msg.role === "assistant" &&
          Array.isArray(msg.swipes) &&
          msg.swipes.length === 1 &&
          !String((msg.swipes[0] && msg.swipes[0].original) || "").trim()
        ) {
          activeChat.messages.splice(msgIdx, 1);
          await window.heyst.saveChat(activeChat);
        } else {
          cleanupEmptySwipe(msg, req.swipeIndex);
        }
      }
    }
    renderMessages(false);
    showBanner("err", e.error || "Yanıt üretilirken hata oluştu.", "Loglar", () => window.heyst.openLogs());
  });
}

// --- Otomatik Guncelleyici UI ---
let currentUpdateState = null;

function renderUpdateState(u) {
  if (!u) return;
  currentUpdateState = u;
  const pill = $("btnUpdatePill");
  const pillText = $("btnUpdatePillText");
  const verBadge = $("appVersionBadge");
  if (verBadge && u.currentVersion) {
    verBadge.textContent = `Sürüm: v${u.currentVersion}`;
  }

  if (pill) {
    const showPill = Boolean(u.hasUpdate && (u.state === "available" || u.state === "downloading" || u.state === "installing"));
    pill.classList.toggle("hidden", !showPill);
    if (pillText) {
      if (u.state === "downloading") pillText.textContent = `İndiriliyor %${u.percent || 0}`;
      else if (u.state === "installing") pillText.textContent = "Kuruluyor...";
      else pillText.textContent = u.latestVersion ? `v${u.latestVersion} Hazır` : "Güncelleme Hazır";
    }
  }

  if ($("updCurrentVer")) $("updCurrentVer").textContent = `v${u.currentVersion || "0.1.1"}`;
  if ($("updLatestVer")) $("updLatestVer").textContent = `v${u.latestVersion || u.currentVersion || "0.1.1"}`;
  if ($("updNotesBox")) {
    $("updNotesBox").textContent = (u.releaseNotes || "Bu sürüm için sürüm notu eklenmemiş.").trim();
  }

  const progWrap = $("updProgressWrap");
  const progFill = $("updProgressFill");
  const progLabel = $("updProgressLabel");
  const errEl = $("updErrorText");
  const btnStart = $("btnStartUpdate");

  if (progWrap) progWrap.classList.toggle("hidden", u.state !== "downloading" && u.state !== "installing");
  if (progFill) progFill.style.width = `${u.percent || 0}%`;
  if (progLabel) {
    if (u.state === "installing") {
      progLabel.textContent = "Kurulum başlatılıyor, uygulama yeniden açılacak...";
    } else if (u.totalBytes > 0) {
      const dlMb = (u.downloadedBytes / (1024 * 1024)).toFixed(1);
      const totMb = (u.totalBytes / (1024 * 1024)).toFixed(1);
      progLabel.textContent = `İndiriliyor: ${dlMb} / ${totMb} MB (%${u.percent || 0})`;
    } else {
      progLabel.textContent = `İndiriliyor (%${u.percent || 0})...`;
    }
  }
  if (errEl) {
    const showErr = u.state === "error" && Boolean(u.error);
    errEl.classList.toggle("hidden", !showErr);
    if (showErr) errEl.textContent = u.error;
  }
  if (btnStart) {
    const busy = u.state === "downloading" || u.state === "installing";
    btnStart.disabled = busy || !u.assetUrl;
    btnStart.textContent = u.state === "installing" ? "Başlatılıyor..." : busy ? `İndiriliyor %${u.percent || 0}` : "İndir ve Güncelle";
  }
}

function bindUpdaterUi() {
  if (!window.heyst || typeof window.heyst.onUpdateStatus !== "function") return;
  window.heyst.onUpdateStatus((u) => renderUpdateState(u));

  const openModal = () => {
    if (currentUpdateState) renderUpdateState(currentUpdateState);
    if ($("updateModal")) $("updateModal").classList.remove("hidden");
  };
  const closeModal = () => {
    if (currentUpdateState && (currentUpdateState.state === "downloading" || currentUpdateState.state === "installing")) return;
    if ($("updateModal")) $("updateModal").classList.add("hidden");
  };

  if ($("btnUpdatePill")) $("btnUpdatePill").addEventListener("click", openModal);
  if ($("btnCloseUpdateModal")) $("btnCloseUpdateModal").addEventListener("click", closeModal);
  if ($("btnUpdateLater")) $("btnUpdateLater").addEventListener("click", closeModal);

  if ($("btnStartUpdate")) {
    $("btnStartUpdate").addEventListener("click", async () => {
      const res = await window.heyst.downloadAndInstallUpdate();
      if (res && !res.ok) {
        showToast("err", res.error || "Güncelleme başlatılamadı.", 4000);
      }
    });
  }

  if ($("btnCheckUpdates")) {
    $("btnCheckUpdates").addEventListener("click", async () => {
      const btn = $("btnCheckUpdates");
      btn.disabled = true;
      btn.textContent = "Denetleniyor...";
      try {
        const u = await window.heyst.checkUpdates();
        renderUpdateState(u);
        if (u && u.state === "available") {
          openModal();
        } else if (u && u.state === "up-to-date") {
          showToast("ok", `Uygulama güncel (v${u.currentVersion}).`, 2800);
        } else if (u && u.state === "error") {
          showToast("warn", u.error || "Güncelleme denetlenemedi.", 3500);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = "Güncellemeleri Denetle";
      }
    });
  }

  window.heyst.getUpdateStatus().then((u) => renderUpdateState(u)).catch(() => {});
}

// --- Baslangic ---
(async () => {
  hydrateStaticIcons();
  bindEvents();
  bindUpdaterUi();
  const [st, gpu, queue, isMax, localTr] = await Promise.all([
    window.heyst.getState(),
    window.heyst.getGpuInfo(),
    window.heyst.getDownloadQueue(),
    window.heyst.getMaximized(),
    window.heyst.getLocalTranslatorStatus(),
  ]);

  await refreshBuiltinAssets();
  if (Icons) $("winMax").innerHTML = Icons.svg(isMax ? "restore" : "maximize", 12);
  else $("winMax").textContent = isMax ? "❐" : "□";
  downloadQueue = Array.isArray(queue) ? queue : [];
  renderLocalTranslatorStatus(localTr);
  await refreshPersonas();
  renderAppState(st);
  fillAppearanceForm();
  await refreshLocalModels();
  await refreshRoleplayPacks();
  await refreshCharactersAndChats(null, null);

  gpuInfo = gpu;
  if (gpu && gpu.detected) {
    $("gpuFooter").textContent = `${gpu.name} · ${(gpu.totalMb / 1024).toFixed(1)} GB VRAM`;
  } else {
    $("gpuFooter").textContent = "NVIDIA RTX algılanamadı";
  }
})();
