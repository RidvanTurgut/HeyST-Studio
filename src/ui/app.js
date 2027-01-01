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
let pendingCardImportMeta = null;
let charAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null, color: "" };
let personaAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null };
let appearanceDraft = null;
let avatarGalleryCallback = null;

let downloadQueue = [];
let localModels = [];
let directorRecItems = [];
let directorPostBusy = false;
let lastQueueStructKey = "";

function getQueueStructKey(queue) {
  return (Array.isArray(queue) ? queue : [])
    .map((q) => `${q.id}:${q.status}:${q.queueIndex || 0}`)
    .join("|");
}

function updateDownloadProgressInPlace() {
  renderTitlebarDownloadBadge();
  const byId = new Map((Array.isArray(downloadQueue) ? downloadQueue : []).map((q) => [q.id, q]));

  document.querySelectorAll("[data-dl-ring-id]").forEach((wrap) => {
    const q = byId.get(wrap.dataset.dlRingId);
    if (!q) return;
    const pct = Math.max(0, Math.min(100, Math.round(q.percent || 0)));
    const fg = wrap.querySelector(".ring-fg");
    if (fg) fg.setAttribute("stroke-dashoffset", String(RING_CIRC * (1 - pct / 100)));
    const lbl = wrap.querySelector(".ring-label");
    if (lbl) lbl.textContent = q.status === "verifying" ? "✓" : `${pct}%`;
  });

  document.querySelectorAll("[data-dl-meta-id]").forEach((meta) => {
    const q = byId.get(meta.dataset.dlMetaId);
    if (!q || q.status !== "downloading") return;
    const sp = fmtSpeed(q.speedBps);
    if (meta.dataset.dlMetaKind === "queue") {
      meta.textContent = T("js_0092", {
        v0: fmtSize(q.downloaded),
        v1: fmtSize(q.total),
        v2: sp ? " · " + sp : "",
      });
    } else if (meta.dataset.dlMetaKind === "file") {
      meta.textContent = `${fmtSize(q.downloaded)} / ${fmtSize(q.total)}${sp ? " · " + sp : ""}`;
    }
  });

  document.querySelectorAll("[data-dl-dir-id]").forEach((btn) => {
    const q = byId.get(btn.dataset.dlDirId);
    if (!q || q.status !== "downloading") return;
    const pct = Math.max(0, Math.min(100, Math.round(q.percent || 0)));
    btn.textContent = T("dir_btn_downloading", { pct });
  });
}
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

const activeRequests = new Map(); // requestId -> { requestId, msgId, swipeIndex, mode, baseText }
let chatSaveChain = Promise.resolve();
function saveChatSerialized(chatObj) {
  const snapshot = chatObj;
  chatSaveChain = chatSaveChain
    .then(() => (snapshot ? window.heyst.saveChat(snapshot) : null))
    .catch(() => null);
  return chatSaveChain;
}
function hasActiveRequests() {
  return activeRequests.size > 0;
}
function isMsgStreaming(msgId) {
  for (const r of activeRequests.values()) {
    if (r.msgId === msgId) return true;
  }
  return false;
}
let isSendingMessage = false;
let isPostReplyBusy = false;
function isChatBusy() {
  return Boolean(activeRequests.size > 0 || isSendingMessage || isPostReplyBusy);
}
function resetTransientChatUi() {
  editingMsgId = null;
  closeMsgSearch();
}
function hasOpenModal() {
  const modalIds = [
    "avatarCropModal",
    "cardImportModeModal",
    "avatarGalleryModal",
    "packVisualModal",
    "charQuickModal",
    "packPreviewModal",
    "loreModal",
    "personaModal",
    "charModal",
    "backupModal",
    "modelsModal",
    "newChatModal",
    "groupChatModal",
    "updateModal",
  ];
  return modalIds.some((id) => {
    const el = $(id);
    return Boolean(el && !el.classList.contains("hidden"));
  });
}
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

function repairUnpairedAsterisks(line) {
  if (!line || !line.includes("*")) return line;
  // Count lone '*' excluding '**'
  const singlePositions = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "*") {
      if (line[i + 1] === "*") {
        i++; // skip bold '**'
      } else {
        singlePositions.push(i);
      }
    }
  }
  if (singlePositions.length % 2 === 0) return line;

  // Case A: trailing lone '*' (e.g. '..."Hello." She waits for your answer.*')
  const trimmedEnd = line.trimEnd();
  if (trimmedEnd.endsWith("*") && !trimmedEnd.endsWith("**")) {
    const endIdx = trimmedEnd.length - 1;
    const before = trimmedEnd.slice(0, endIdx);
    const lastQuoteClose = Math.max(
      before.lastIndexOf('"'),
      before.lastIndexOf("”"),
      before.lastIndexOf("»")
    );
    const boundary = lastQuoteClose >= 0 ? lastQuoteClose + 1 : 0;
    const seg = before.slice(boundary);
    if (!seg.includes("*") && seg.trim().length > 0) {
      const leadWs = (seg.match(/^\s*/) || [""])[0];
      const tailText = seg.slice(leadWs.length);
      return (
        trimmedEnd.slice(0, boundary) +
        leadWs +
        "*" +
        tailText +
        "*" +
        line.slice(trimmedEnd.length)
      );
    }
    if (/[.!?…]$/.test(before)) {
      return before + line.slice(trimmedEnd.length);
    }
  }

  // Case B: leading lone '*' (e.g. '*She smiles. "Hello."')
  const leadSpaces = (line.match(/^\s*/) || [""])[0];
  const afterLead = line.slice(leadSpaces.length);
  if (afterLead.startsWith("*") && !afterLead.startsWith("**")) {
    const rest = afterLead.slice(1);
    const qMatches = [rest.indexOf('"'), rest.indexOf("“"), rest.indexOf("«")].filter((n) => n >= 0);
    const boundary = qMatches.length ? Math.min(...qMatches) : rest.length;
    const seg = rest.slice(0, boundary);
    if (!seg.includes("*") && seg.trim().length > 0) {
      const trimmedSeg = seg.trimEnd();
      const trailWs = seg.slice(trimmedSeg.length);
      return leadSpaces + "*" + trimmedSeg + "*" + trailWs + rest.slice(boundary);
    }
  }

  return line;
}

function formatRoleplayText(raw, isStreaming = false) {
  let text = String(raw || "");
  if (!isStreaming && text.includes("*")) {
    text = text.split("\n").map(repairUnpairedAsterisks).join("\n");
  }
  let html = escapeHtml(text);

  // 1) Inline kod bloklarini koru (icindeki * ve " isaretleri bicimlendirilmesin)
  const codeSlots = [];
  html = html.replace(/`([^`\n]+)`/g, (_m, inner) => {
    const key = `\u0001C${codeSlots.length}\u0001`;
    codeSlots.push(`<code>${inner}</code>`);
    return key;
  });

  const applyInlineMd = (str) =>
    str
      .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+?)\*/g, "<em>$1</em>");

  // 2) Konusma tirnaklarini ("...", “...”, «...») ayristir; &amp;/&lt;/&gt; ve ic italikleri destekle
  const quoteRe = /(&quot;(?:(?!&quot;)[^\n])+?&quot;|“[^”\n]+?”|«[^»\n]+?»)/g;
  const parts = html.split(quoteRe);
  html = parts
    .map((part, idx) => {
      if (!part) return "";
      if (idx % 2 === 1) {
        return `<span class="quote">${applyInlineMd(part)}</span>`;
      }
      return applyInlineMd(part);
    })
    .join("");

  // 3) Kod bloklarini geri koy
  if (codeSlots.length > 0) {
    html = html.replace(/\u0001C(\d+)\u0001/g, (_m, idx) => codeSlots[Number(idx)] || "");
  }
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
  const tc = (raw.textColors && typeof raw.textColors === "object") ? raw.textColors : {};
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
    textColors: {
      quote: String(tc.quote || "").trim(),
      italic: String(tc.italic || "").trim(),
      narration: String(tc.narration || "").trim(),
    },
  };
}

function getComputedThemeColorHex(varName) {
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
    const short = raw.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
    if (short) {
      return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
    }
    const rgb = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (rgb) {
      const toHex = (n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0");
      return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
    }
  } catch {}
  return "#e9eef8";
}

function syncTextColorsUI() {
  if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
  const tc = appearanceDraft.textColors || {};
  const map = [
    { key: "quote", inputId: "cfgColorQuote", labelId: "valColorQuote", cssVar: "--text-quote" },
    { key: "italic", inputId: "cfgColorItalic", labelId: "valColorItalic", cssVar: "--text-em" },
    { key: "narration", inputId: "cfgColorNarration", labelId: "valColorNarration", cssVar: "--text-narration" },
  ];
  for (const item of map) {
    const customHex = /^#[0-9a-f]{6}$/i.test(tc[item.key] || "") ? tc[item.key].toLowerCase() : "";
    const effHex = customHex || getComputedThemeColorHex(item.cssVar);
    const inp = $(item.inputId);
    const lbl = $(item.labelId);
    if (inp) inp.value = effHex;
    if (lbl) lbl.textContent = customHex ? customHex.toUpperCase() : T("textColorsReset");
  }
  const preview = $("textColorPreview");
  if (preview) {
    preview.innerHTML = formatRoleplayText(T("textColorPreviewSample"));
  }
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
    imgEl.style.transformOrigin = "center center";
    delete imgEl.dataset.bgUrl;
    dimEl.style.background = "transparent";
    return;
  }

  if (eff.mode === "ambient") {
    const avUrl = getPortraitAvatarUrl(charInfo);
    const col = (charInfo && charInfo.color) || "var(--accent)";
    if (avUrl) {
      containerEl.style.background = "var(--bg)";
      imgEl.style.backgroundImage = `url("${avUrl.replace(/"/g, '\\"')}")`;
      imgEl.dataset.bgUrl = avUrl;
      imgEl.style.backgroundPosition = "50% 30%";
      imgEl.style.transformOrigin = "center center";
      imgEl.style.transform = "scale(1.22)";
      imgEl.style.filter = "blur(38px) saturate(1.25)";
      imgEl.style.opacity = "0.55";
      dimEl.style.background = `radial-gradient(ellipse at center, rgba(6,8,12,0.45) 0%, rgba(6,8,12,0.78) 100%)`;
    } else {
      containerEl.style.background = `radial-gradient(ellipse at 20% 20%, ${col}33, transparent 55%), radial-gradient(ellipse at 80% 80%, ${col}22, transparent 55%), var(--bg)`;
      imgEl.style.opacity = "0";
      imgEl.style.backgroundImage = "none";
      imgEl.style.transformOrigin = "center center";
      delete imgEl.dataset.bgUrl;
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
    imgEl.style.transformOrigin = "center center";
    delete imgEl.dataset.bgUrl;
    dimEl.style.background = "transparent";
    return;
  }

  containerEl.style.background = "var(--bg)";
  if (imgEl.dataset.bgUrl !== imageUrl) {
    imgEl.style.backgroundImage = `url("${String(imageUrl).replace(/"/g, '\\"')}")`;
    imgEl.dataset.bgUrl = imageUrl;
  }
  imgEl.style.backgroundPosition = `${eff.focusX}% ${eff.focusY}%`;
  imgEl.style.transformOrigin = `${eff.focusX}% ${eff.focusY}%`;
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
  const tc = (ap.textColors && typeof ap.textColors === "object") ? ap.textColors : {};
  if (/^#[0-9a-f]{6}$/i.test(tc.quote || "")) {
    document.documentElement.style.setProperty("--text-quote", tc.quote);
  } else {
    document.documentElement.style.removeProperty("--text-quote");
  }
  if (/^#[0-9a-f]{6}$/i.test(tc.italic || "")) {
    document.documentElement.style.setProperty("--text-em", tc.italic);
  } else {
    document.documentElement.style.removeProperty("--text-em");
  }
  if (/^#[0-9a-f]{6}$/i.test(tc.narration || "")) {
    document.documentElement.style.setProperty("--text-narration", tc.narration);
  } else {
    document.documentElement.style.removeProperty("--text-narration");
  }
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

function T(key, varsOrFallback) {
  if (!I18n) {
    return typeof varsOrFallback === "string" ? varsOrFallback : key;
  }
  return I18n.t(getEffectiveAppLang(), key, varsOrFallback);
}

function getPackCategoryLabel(catId, fallback = "") {
  const key = `pack_cat_${catId}`;
  return T(key, fallback || catId);
}

let appliedUiLang = "";

function getUiLocaleTag() {
  return I18n ? I18n.getLocaleTag(getEffectiveAppLang()) : undefined;
}

function getVramFitLabel(fit) {
  if (!fit) return T("vram_fit_unknown");
  const lvl = String(fit.level || "unknown").toLowerCase();
  if (lvl === "good") return T("vram_fit_good");
  if (lvl === "tight") return T("vram_fit_tight");
  if (lvl === "over") return T("vram_fit_over");
  if (lvl === "mmproj") return T("vram_fit_mmproj");
  return T("vram_fit_unknown");
}

const REC_TAG_KEY_MAP = {
  "Yaratıcı RP": "rec_tag_creative_rp",
  "Hızlı": "rec_tag_fast",
  "Çok Dilli / TR": "rec_tag_multilingual",
  "Dengeli": "rec_tag_balanced",
  "Yüksek Hız": "rec_tag_high_speed",
  "Ultra Hızlı": "rec_tag_ultra_fast",
  "Düşük VRAM": "rec_tag_low_vram",
  "RP Favorisi": "rec_tag_rp_fav",
  "Yaratıcı": "rec_tag_creative",
  "Karakter Sadakati": "rec_tag_char_faithful",
  "Modern": "rec_tag_modern",
  "Uzun Bağlam": "rec_tag_long_ctx",
  "Yüksek Kalite": "rec_tag_high_quality",
  "Akıllı": "rec_tag_smart",
  "Üst Düzey": "rec_tag_top_tier",
  "Derin RP": "rec_tag_deep_rp",
  "24 GB Önerilen": "rec_tag_24gb_rec",
};

function localizeRecTag(tag) {
  const key = REC_TAG_KEY_MAP[tag];
  return key ? T(key, tag) : tag;
}

function rerenderAllLocalizedUi() {
  const cfg = appState ? appState.config : null;
  const lang = getEffectiveAppLang(cfg);
  packSelectedLang = lang === "tr" ? "tr" : "en";
  if (I18n) {
    appliedUiLang = lang;
    I18n.applyTranslations(lang);
  }
  populateLanguageSelects(cfg);
  renderThemeGrid();
  syncTextColorsUI();
  if (appState) {
    renderAppState(appState);
    renderActiveModelProfile(appState);
  }
  renderGpuFooter();
  renderBackendPill();
  renderPersonaPanel();
  renderLoreList();
  fillAppearanceForm();
  renderTitlebarDownloadBadge();

  renderCharacterList();
  renderChatList();
  if (activeChat && activeCharacter) {
    renderChatHeader();
    renderMessages(false);
    if (activeChat.isGroup) renderGroupSpeakerBar();
  }
  renderLocalTranslatorStatus(localTrStatus);
  if (showcaseOpen) {
    if (showcaseTab === "mine") renderShowcase();
    else renderRoleplayPacks();
  } else {
    renderRoleplayPacks();
  }
  if ($("packPreviewModal") && !$("packPreviewModal").classList.contains("hidden")) {
    renderPackPreview();
  }
  if ($("groupChatModal") && !$("groupChatModal").classList.contains("hidden")) {
    renderGroupSelectedChips();
    renderGroupModalCharList();
    renderGroupCharModels();
  }
  if ($("newChatModal") && !$("newChatModal").classList.contains("hidden")) {
    renderNewChatModalCharList();
  }
  if ($("charModal") && !$("charModal").classList.contains("hidden")) {
    refreshCharBgUI();
  }
  if ($("modelsModal") && !$("modelsModal").classList.contains("hidden")) {
    renderLocalModelsList();
    renderRecommendedModels();
    renderQueueBox();
  }
  if ($("backupModal") && !$("backupModal").classList.contains("hidden")) {
    refreshBackupStats();
  }
  if (currentUpdateState) {
    renderUpdateState(currentUpdateState);
  }
  updateContextMeter();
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
    nm.textContent = t.nameKey ? T(t.nameKey, t.name) : t.name;
    btn.append(sw, nm);
    btn.onclick = () => {
      if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
      appearanceDraft.theme = t.id;
      applyAppearance(appearanceDraft);
      renderThemeGrid();
      syncTextColorsUI();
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
    nm.textContent = tone.nameKey ? T(tone.nameKey, tone.name) : tone.name;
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
    customName.textContent = bgObj.fileName || T("ui_0108");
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
  syncTextColorsUI();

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
      textColors: {
        quote: (appearanceDraft.textColors && appearanceDraft.textColors.quote) || "",
        italic: (appearanceDraft.textColors && appearanceDraft.textColors.italic) || "",
        narration: (appearanceDraft.textColors && appearanceDraft.textColors.narration) || "",
      },
    },
  };
  const next = await window.heyst.saveConfig(payload);
  renderAppState(next);
  if (showNotification) showToast("ok", T("js_0001"));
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
          showToast("err", (res && res.error) || T("js_0002"));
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
    color: charAvatarDraft.color || "var(--accent)",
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
    title: kind === "persona" ? T("crop_persona_title") : T("js_0003"),
  });
  if (!cropped) return;

  const saved = await window.heyst.saveAvatarPair({
    kind,
    originalDataUrl: existingAvatarFile ? "" : sourceDataUrl,
    existingAvatarFile,
    thumbDataUrl: cropped.thumbDataUrl,
  });
  if (!saved || !saved.ok) {
    showToast("err", (saved && saved.error) || T("err_avatar_save"));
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

function renderPackCircleAvatar(el, pack, fallbackName) {
  if (!el) return;
  el.innerHTML = "";
  const name = fallbackName || (pack && pack.name) || "?";
  el.style.background = (pack && pack.color) || "var(--accent)";
  const vis = (pack && pack.visuals) || {};
  const thumbUrl = vis.avatarThumbUrl || "";
  const srcUrl = thumbUrl || getPackPortraitUrl(pack);
  if (srcUrl) {
    const img = document.createElement("img");
    img.className = "avatar-img";
    img.src = srcUrl;
    img.alt = name;
    if (!thumbUrl) {
      const crop = vis.avatarCrop || {};
      const fx = Number.isFinite(Number(crop.x)) ? Number(crop.x) : 50;
      const fy = Number.isFinite(Number(crop.y)) ? Number(crop.y) : 24;
      img.style.objectPosition = `${fx}% ${fy}%`;
    }
    img.onerror = () => {
      el.innerHTML = "";
      el.textContent = name.slice(0, 1).toUpperCase();
    };
    el.appendChild(img);
  } else {
    el.textContent = name.slice(0, 1).toUpperCase();
  }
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
    showToast("err", T("js_0004", { v0: err.message || err }));
  }
  renderRoleplayPacks();
}

function renderRoleplayPacks() {
  const catBar = $("packsCategoryBar");
  const grid = $("packsGrid");
  if (!catBar || !grid) return;

  const displayLang = getEffectiveAppLang() === "tr" ? "tr" : "en";
  packSelectedLang = displayLang;

  catBar.innerHTML = "";
  const cats =
    packCategories.length > 0
      ? packCategories
      : [{ id: "all", label: T("pack_cat_all") }];
  for (const cat of cats) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn chip" + (packCategoryFilter === cat.id ? " active" : "");
    b.textContent = getPackCategoryLabel(cat.id, cat.label);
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
    const loc = (pack.locales && pack.locales[displayLang]) || {};
    const hay = [
      loc.name,
      loc.tagline,
      loc.description,
      getPackCategoryLabel(pack.category, pack.categoryLabel),
      (loc.tags || []).join(" "),
    ]
      .join(" ")
      .toLocaleLowerCase("tr-TR");
    return hay.includes(q);
  });

  grid.innerHTML = "";
  if (!filtered.length) {
    grid.innerHTML = `<div class="muted" style="padding:18px;font-size:13px">${escapeHtml(T("empty_packs_search"))}</div>`;
    return;
  }

  for (const pack of filtered) {
    const loc = (pack.locales && pack.locales[displayLang]) || (pack.locales && pack.locales.en) || {};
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
    catBadge.textContent = getPackCategoryLabel(pack.category, pack.categoryLabel || "");
    badgeTop.appendChild(catBadge);
    if (installedLangs.length > 0) {
      const instBadge = document.createElement("span");
      instBadge.className = "pack-installed-badge";
      instBadge.textContent = T("js_0005", { v0: installedLangs.map((x) => x.toUpperCase()).join("/") });
      badgeTop.appendChild(instBadge);
    } else if (pack.hasUserOverride) {
      const ovBadge = document.createElement("span");
      ovBadge.className = "pack-override-badge";
      ovBadge.textContent = T("js_0006");
      badgeTop.appendChild(ovBadge);
    }
    portrait.appendChild(badgeTop);

    const overlay = document.createElement("div");
    overlay.className = "char-card-overlay";
    overlay.innerHTML = `<div class="char-card-name">${escapeHtml(loc.name || "")}</div>${loc.tagline ? `<div class="char-card-tagline">${escapeHtml(loc.tagline)}</div>` : ""}`;
    portrait.appendChild(overlay);
    portrait.onclick = () => openPackPreview(pack.id);

    const body = document.createElement("div");
    body.className = "char-card-body";

    const metaLine = document.createElement("div");
    metaLine.className = "pack-meta-line";
    metaLine.textContent = T("js_0007", { v0: greetCount, v1: loreCount, v2: pack.recommendedModels || "8B–24B" });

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
    btnVis.title = T("ui_0264");
    btnVis.innerHTML = Icons ? Icons.svg("palette", 13) : T("js_0008");
    btnVis.onclick = () => openPackVisualModal(pack.id);
    const btnPrev = document.createElement("button");
    btnPrev.className = "btn sm";
    btnPrev.textContent = T("js_0009");
    btnPrev.onclick = () => openPackPreview(pack.id);
    const btnStart = document.createElement("button");
    btnStart.className = "btn sm primary full";
    btnStart.textContent = T("js_0010");
    btnStart.onclick = () => installPackAction(pack.id, "en", true, false);
    actions.append(btnVis, btnPrev, btnStart);

    body.append(metaLine, tagsDiv, actions);
    card.append(portrait, body);
    grid.appendChild(card);
  }
}

function openPackPreview(packId) {
  const pack = roleplayPacks.find((p) => p.id === packId);
  if (!pack) return;
  previewPackId = pack.id;
  previewPackLang = "en";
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
  const displayLang = getEffectiveAppLang() === "tr" ? "tr" : "en";
  const loc = (pack.locales && pack.locales[displayLang]) || (pack.locales && pack.locales.en);
  if (!loc) return;

  $("ppTitle").textContent = loc.name || "";
  $("ppCategoryBadge").textContent = getPackCategoryLabel(pack.category, pack.categoryLabel || "");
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
    instRow.innerHTML = `<span class="pack-installed-badge">${escapeHtml(T("pack_in_library", { langs: installedLangs.map((x) => x.toUpperCase()).join(", ") }))}</span>`;
  } else {
    instRow.classList.add("hidden");
    instRow.innerHTML = "";
  }

  $("ppDescription").textContent = loc.description || "";
  $("ppPersonality").textContent = loc.personality || "";
  $("ppScenario").textContent = loc.scenario || "";

  const greetings = [loc.firstMessage, ...(loc.alternateGreetings || [])].filter(Boolean);
  if (previewGreetingIdx >= greetings.length) previewGreetingIdx = 0;
  if (previewGreetingIdx < 0) previewGreetingIdx = Math.max(0, greetings.length - 1);

  $("ppGreetCounter").textContent = `${greetings.length ? previewGreetingIdx + 1 : 0}/${greetings.length}`;
  $("ppGreetPrev").disabled = previewGreetingIdx <= 0;
  $("ppGreetNext").disabled = previewGreetingIdx >= greetings.length - 1;

  const activeGreetRaw = greetings[previewGreetingIdx] || "";
  const userName = (activePersona && activePersona.name) || T("ui_0074");
  const resolvedGreet = activeGreetRaw
    .replace(/\{\{char\}\}/gi, loc.name || T("char_default_label"))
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
    : T("js_0011");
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
  if (isChatBusy() && startChat) {
    showToast("warn", T("js_0012"));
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
    showToast("err", (res && res.error) || T("js_0013"), 3800);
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
    showToast("ok", T("js_0014", { v0: ch.name, v1: String(res.lang || lang).toUpperCase(), v2: extrasTxt }), 3400);
  } else {
    await touchRecentCharacter(ch.id);
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    showToast("ok", T("js_0015", { v0: ch.name, v1: String(res.lang || lang).toUpperCase(), v2: extrasTxt }), 3400);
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
  $("pvTitle").textContent = T("js_0016", { v0: trLoc.name || pack.id });
  $("pvPackCounter").textContent = `${idx + 1}/${roleplayPacks.length}`;
  $("btnPvPrevPack").disabled = idx <= 0;
  $("btnPvNextPack").disabled = idx >= roleplayPacks.length - 1;

  const badge = $("pvStatusBadge");
  if (pvDraft.hasUserOverride) {
    badge.className = "tag tag-profile";
    badge.textContent = T("js_0017");
  } else {
    badge.className = "tag";
    badge.textContent = T("profile_default");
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
    ? T("js_0018")
    : pvDraft.avatarAsset
    ? T("js_0019", { v0: pvDraft.avatarAsset })
    : T("js_0020");
  $("pvAvatarSourceText").textContent = srcText;
  $("btnPvCropAvatar").classList.toggle("hidden", !(pvDraft.avatarFile || pvDraft.avatarAsset));

  const bg = pvDraft.background;
  $("pvBgMode").value = bg.mode || "solid";
  $("pvBgSolidBlock").classList.toggle("hidden", bg.mode !== "solid");
  $("pvBgPresetBlock").classList.toggle("hidden", bg.mode !== "preset");
  $("pvBgCustomBlock").classList.toggle("hidden", bg.mode !== "custom");
  $("pvBgAdjustBlock").classList.toggle("hidden", bg.mode !== "preset" && bg.mode !== "custom");
  $("pvBgCustomName").textContent = bg.fileName || T("ui_0108");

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
    allBtn.textContent = T("ui_0208");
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
      ? T("js_0021")
      : T("js_0022");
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
    btnChat.textContent = T("newChat");
    btnChat.onclick = async () => {
      if (isChatBusy()) return;
      const ch = await window.heyst.createChat(c.id);
      await touchRecentCharacter(c.id);
      await window.heyst.saveConfig({ lastCharacterId: c.id, lastChatId: ch.id });
      await refreshCharactersAndChats(c.id, ch.id);
      toggleShowcase(false);
    };
    const btnEdit = document.createElement("button");
    btnEdit.className = "btn sm";
    btnEdit.title = T("editBtn");
    btnEdit.innerHTML = Icons ? Icons.svg("edit", 13) : T("editBtn");
    btnEdit.onclick = () => openCharModal(c);
    const btnDel = document.createElement("button");
    btnDel.className = "btn sm danger";
    btnDel.title = T("char_delete_title");
    btnDel.innerHTML = Icons ? Icons.svg("trash", 13) : T("ui_0160");
    btnDel.onclick = async () => {
      await window.heyst.deleteCharacter(c.id);
      await removeRecentCharacter(c.id);
      if (activeCharacter && activeCharacter.id === c.id) activeCharacter = null;
      if (activeChat && (activeChat.characterId === c.id || (activeChat.isGroup && Array.isArray(activeChat.characterIds) && activeChat.characterIds.includes(c.id)))) {
        activeChat = null;
        activeCharacter = null;
        await window.heyst.saveConfig({ lastChatId: "" });
      }
      await refreshRoleplayPacks();
      await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
      showToast("ok", T("toast_item_deleted", { name: c.name }));
    };
    actions.append(btnChat, btnEdit, btnDel);

    body.append(tagsDiv, actions);
    card.append(portrait, body);
    grid.appendChild(card);
  }
}

function getDateGroupLabel(ts) {
  if (!ts) return T("date_older", "Daha Eski");
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400000;
  const startWeek = startToday - 6 * 86400000;
  if (ts >= startToday) return T("date_today", "Bugün");
  if (ts >= startYesterday) return T("date_yesterday", "Dün");
  if (ts >= startWeek) return T("date_week", "Son 7 Gün");
  return T("date_older", "Daha Eski");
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
      modelEn: String(raw.modelEn || ""),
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
  if ((tr.mode === "both" || tr.mode === "incoming") && tr.modelLang === "en" && sw.modelEn) {
    return sw.modelEn;
  }
  if (tr.mode === "both" && tr.userLang !== tr.modelLang) {
    if (sw.originalLang === tr.modelLang && sw.original) return sw.original;
    if (sw.translatedLang === tr.modelLang && sw.translated) return sw.translated;
  }
  return sw.original;
}

function createProgressRing(percent, mode = "downloading", mini = false, dlId = "") {
  const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
  const offset = RING_CIRC * (1 - pct / 100);
  const wrap = document.createElement("div");
  wrap.className = "ring-wrap" + (mini ? " mini" : "");
  if (dlId) wrap.dataset.dlRingId = dlId;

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

  const extraSlots = Array.isArray(st.extraSlots) ? st.extraSlots : [];
  const loadingExtra = extraSlots.find((s) => s.loading);
  const readyExtras = extraSlots.filter((s) => s.ready);
  const anyReady = Boolean(st.anySlotReady || (st.llmRunning && st.phase === "ready"));

  if (loadingExtra && st.phase !== "loading") {
    $("modelDot").className = "status-dot loading";
    $("modelPillText").textContent = T("llm_status_loading", { name: loadingExtra.modelName });
  } else if (st.phase === "ready" && st.loadedModelName) {
    $("modelPillText").textContent =
      readyExtras.length > 0 ? `${st.loadedModelName} (+${readyExtras.length})` : st.loadedModelName;
  } else if (st.phase === "loading") {
    $("modelPillText").textContent = st.statusText || T("model_loading", "Model yükleniyor...");
  } else if (readyExtras.length > 0) {
    $("modelDot").className = "status-dot ready";
    $("modelPillText").textContent =
      readyExtras.length > 1
        ? `${readyExtras[0].modelName} (+${readyExtras.length - 1})`
        : readyExtras[0].modelName;
  } else if (st.config && st.config.lastModelPath && !st.modelExists) {
    $("modelPillText").textContent = T("model_not_found", "Model bulunamadı");
  } else {
    $("modelPillText").textContent = T("model_none_selected", "Model seçilmedi");
  }

  const activeBackends = Array.isArray(st.activeBackends)
    ? st.activeBackends
    : st.activeBackend
    ? [st.activeBackend]
    : [];
  const hasCpu = activeBackends.includes("cpu");
  const hasGpu = activeBackends.some((b) => b === "cuda" || b === "vulkan");
  if (hasCpu && hasGpu) {
    $("btnStopVram").textContent = T("stop_mem_btn");
    $("btnStopVram").title = T("stop_mem_title");
  } else if (hasCpu) {
    $("btnStopVram").textContent = T("stop_ram_btn");
    $("btnStopVram").title = T("stop_ram_title");
  } else {
    $("btnStopVram").textContent = T("ui_0068");
    $("btnStopVram").title = T("ui_0003");
  }
  $("btnStopVram").classList.toggle("hidden", !anyReady);
  $("btnSend").classList.toggle("hidden", Boolean(st.generating));
  $("btnAbort").classList.toggle("hidden", !st.generating);
  $("btnContinue").disabled = Boolean(st.generating);

  // Kalici motor/model uyarilari (Toast'lari kesinlikle silmez)
  if (!st.engineReady) {
    showBanner("err", T("js_0023"));
  } else if (st.phase === "error" && st.errorDetail) {
    if (st.errorCode === "vram_oom") {
      showBanner("err", st.errorDetail, T("js_0024"), async () => {
        const rec = await window.heyst.recommendModelSettings();
        if (!rec || !rec.ok) {
          showToast("err", T("js_0025"));
          return;
        }
        await window.heyst.saveConfig({
          runtime: { ...st.config.runtime, ...(rec.runtime || {}) },
          sampling: { ...st.config.sampling, ...(rec.sampling || {}) },
        });
        showToast("ok", T("js_0026"), 3500);
        await window.heyst.startModel();
      });
    } else if (st.errorCode === "corrupt_gguf") {
      showBanner("err", st.errorDetail, T("js_0027"), () => openModelsModal("local"));
    } else {
      showBanner("err", st.errorDetail, T("logs"), () => window.heyst.openLogs());
    }
  } else if (!st.modelExists && st.phase !== "loading") {
    showBanner(
      "warn",
      st.config.lastModelPath
        ? T("js_0028")
        : T("js_0029"),
      T("js_0030"),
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
  renderDirectorState(st);
  if ($("groupChatModal") && !$("groupChatModal").classList.contains("hidden")) {
    syncGroupParallelCheckbox();
  }
  renderGpuFooter();
  renderBackendPill();
  updateContextMeter();
}

function formatBackendName(code) {
  if (code === "cuda") return "NVIDIA CUDA";
  if (code === "vulkan") return "Vulkan";
  if (code === "cpu") return "CPU";
  return String(code || "").toUpperCase();
}

function renderBackendPill() {
  const pill = $("backendPill");
  if (!pill) return;
  const activeList =
    appState && Array.isArray(appState.activeBackends) ? appState.activeBackends : [];
  let eff = "";
  let label = "";
  if (activeList.length > 1) {
    eff = activeList.includes("cuda") ? "cuda" : activeList[0];
    label = activeList.map((b) => b.toUpperCase()).join("+");
  } else if (activeList.length === 1) {
    eff = activeList[0];
    label = eff.toUpperCase();
  } else if (appState && (appState.llmRunning || appState.phase === "loading") && appState.activeBackend) {
    eff = appState.activeBackend;
    label = eff.toUpperCase();
  } else {
    const cfgBackend =
      (appState && appState.config && appState.config.runtime && appState.config.runtime.engineBackend) ||
      "auto";
    eff = cfgBackend === "auto" ? ((gpuInfo && gpuInfo.recommendedBackend) || "") : cfgBackend;
    label = eff ? eff.toUpperCase() : "";
  }
  if (!eff) {
    pill.classList.add("hidden");
    pill.classList.remove("cuda", "vulkan", "cpu");
    pill.textContent = "";
    return;
  }
  pill.classList.remove("hidden", "cuda", "vulkan", "cpu");
  pill.classList.add(eff);
  pill.textContent = label;
  const slotNames =
    appState && Array.isArray(appState.extraSlots) && appState.extraSlots.length > 0
      ? [
          ...(appState.loadedModelName ? [`${appState.loadedModelName} (${(appState.activeBackend || "").toUpperCase()})`] : []),
          ...appState.extraSlots.map((s) => `${s.modelName} (${(s.backend || "").toUpperCase()})`),
        ].join(" · ")
      : formatBackendName(eff);
  pill.title = `${slotNames} — ${T("backend_pill_title")}`;
}

function renderGpuFooter() {
  const el = $("gpuFooter");
  if (!el) return;
  let text = T("gpu_footer_cpu");
  if (appState && appState.llmRunning && appState.activeBackend === "cpu") {
    text = gpuInfo && gpuInfo.detected ? `CPU · ${gpuInfo.name}` : T("gpu_footer_cpu");
  } else if (gpuInfo && gpuInfo.detected) {
    const backendTag = (
      (appState && appState.activeBackend) ||
      gpuInfo.recommendedBackend ||
      ""
    ).toUpperCase();
    text = `${gpuInfo.name} · ${(gpuInfo.totalMb / 1024).toFixed(1)} GB${backendTag ? ` · ${backendTag}` : ""}`;
  }
  el.textContent = text;
  el.title = text;
}

function syncEngineBackendUI() {
  const sel = $("cfgEngineBackend");
  const hint = $("engineBackendHint");
  if (!sel) return;

  const avail = (appState && appState.availableBackends) || { cuda: true, vulkan: false, cpu: true };
  const baseLabels = {
    auto: T("engine_backend_auto"),
    cuda: T("engine_backend_cuda"),
    vulkan: T("engine_backend_vulkan"),
    cpu: T("engine_backend_cpu"),
  };

  for (const opt of sel.options) {
    const val = opt.value;
    if (val === "cuda" || val === "vulkan") {
      const ok = Boolean(avail[val]);
      opt.disabled = !ok;
      opt.textContent = ok
        ? baseLabels[val]
        : `${baseLabels[val]} (${T("engine_backend_not_installed")})`;
    } else {
      opt.disabled = false;
      opt.textContent = baseLabels[val] || opt.textContent;
    }
  }

  const chosen = sel.value || "auto";
  const isCpu = chosen === "cpu";
  if ($("cfgNgl")) $("cfgNgl").disabled = isCpu;
  if ($("cfgFlashAttn")) $("cfgFlashAttn").disabled = isCpu;

  if (hint) {
    if (chosen === "auto") {
      const rec = (gpuInfo && gpuInfo.recommendedBackend) || "cpu";
      if (rec === "cpu") {
        hint.textContent = `${T("engine_hint_auto", { backend: formatBackendName(rec) })} ${T("engine_cpu_perf_warn")}`;
        hint.classList.add("warn-hint");
        hint.classList.remove("muted");
      } else {
        hint.textContent = T("engine_hint_auto", { backend: formatBackendName(rec) });
        hint.classList.remove("warn-hint");
        hint.classList.add("muted");
      }
    } else if (chosen === "cpu") {
      hint.textContent = T("engine_hint_cpu");
      hint.classList.add("warn-hint");
      hint.classList.remove("muted");
    } else if (chosen === "vulkan") {
      hint.textContent = T("engine_hint_vulkan");
      hint.classList.remove("warn-hint");
      hint.classList.add("muted");
    } else if (chosen === "cuda") {
      hint.textContent = T("engine_hint_cuda");
      hint.classList.remove("warn-hint");
      hint.classList.add("muted");
    }
  }
  renderBackendPill();
}

function renderActiveModelProfile(st) {
  const nameEl = $("activeProfileModel");
  const badgeEl = $("activeProfileBadge");
  const noteEl = $("activeProfileNote");
  const resetBtn = $("btnResetProfile");
  if (!nameEl || !badgeEl || !noteEl || !resetBtn) return;

  if (!st || !st.config || !st.config.lastModelPath || !st.modelExists) {
    nameEl.textContent = T("model_none_selected", "Model seçilmedi");
    badgeEl.className = "tag";
    badgeEl.textContent = T("profile_default", "Varsayılan");
    noteEl.textContent = T("profile_auto_note", "Model seçildiğinde dosya imzalı ayarlar otomatik hatırlanır.");
    resetBtn.classList.add("hidden");
    return;
  }

  const baseName = st.config.lastModelPath.split(/[\\/]/).pop();
  nameEl.textContent = baseName;
  nameEl.title = baseName;

  if (st.activeModelHasProfile) {
    badgeEl.className = "tag tag-ok";
    badgeEl.textContent = T("js_0031");
    const dt = st.activeModelProfileUpdatedAt
      ? new Date(st.activeModelProfileUpdatedAt).toLocaleDateString(getUiLocaleTag())
      : "";
    noteEl.textContent = dt
      ? T("js_0032", { v0: dt })
      : T("js_0033");
    resetBtn.classList.remove("hidden");
  } else {
    badgeEl.className = "tag";
    badgeEl.textContent = T("profile_default");
    noteEl.textContent = T("js_0034");
    resetBtn.classList.add("hidden");
  }
}

const I18n = window.HeystI18n;

function getEffectiveAppLang(cfg = appState && appState.config) {
  const sysLang = (appState && appState.systemLang) || "en";
  const raw = cfg && cfg.general && cfg.general.appLang;
  if (raw && I18n && I18n.STRINGS[raw]) return raw;
  return I18n && I18n.STRINGS[sysLang] ? sysLang : "en";
}

function getEffectiveChatLang(cfg = appState && appState.config) {
  const raw = cfg && cfg.general && cfg.general.chatLang;
  if (raw) return raw;
  const tr = (cfg && cfg.translation) || {};
  if (tr.mode === "off") return "en";
  return tr.userLang || ((appState && appState.systemLang) || "en");
}

function populateLanguageSelects(cfg = appState && appState.config) {
  if (!I18n) return;
  const sysLang = (appState && appState.systemLang) || "en";
  const appLang = getEffectiveAppLang(cfg);
  const chatLang = getEffectiveChatLang(cfg);
  const appMeta = I18n.getLangMeta(appLang);

  // 1) Uygulama Dili: sistem dili en ustte (Onerilen)
  const appSel = $("cfgAppLang");
  if (appSel) {
    appSel.innerHTML = "";
    const orderedApp = [...I18n.APP_LANGUAGES].sort((a, b) => {
      if (a.code === sysLang) return -1;
      if (b.code === sysLang) return 1;
      return 0;
    });
    for (const item of orderedApp) {
      const opt = document.createElement("option");
      opt.value = item.code;
      opt.textContent = item.code === sysLang ? `${item.name} (${item.recommended})` : item.name;
      appSel.appendChild(opt);
    }
    appSel.value = appLang;
  }

  // 2) Sohbet Dili: English (Native) ilk sirada, sistem dili 2. sirada, ardindan Online + Offline ve en altta Other (Online)
  const chatSel = $("cfgChatLang");
  const otherWrap = $("cfgChatOtherLangWrap");
  const otherSel = $("cfgChatOtherLang");
  if (!chatSel) return;

  const isOtherSelected =
    chatLang !== "en" && !I18n.CHAT_ONLINE_OFFLINE_LANGS.some((x) => x.code === chatLang);
  const otherMeta = I18n.CHAT_OTHER_ONLINE_LANGS.find((x) => x.code === chatLang);

  chatSel.innerHTML = "";
  const sysMeta = I18n.getLangMeta(sysLang);

  const enOpt = document.createElement("option");
  enOpt.value = "en";
  enOpt.textContent =
    sysLang === "en"
      ? `English (${sysMeta.native} · ${sysMeta.recommended})`
      : `English (${appMeta.native})`;
  chatSel.appendChild(enOpt);

  // Sistem dili Online+Offline listesinde ise 2. siraya al
  const orderedOO = [...I18n.CHAT_ONLINE_OFFLINE_LANGS].sort((a, b) => {
    if (a.code === sysLang) return -1;
    if (b.code === sysLang) return 1;
    return 0;
  });
  for (const item of orderedOO) {
    const opt = document.createElement("option");
    opt.value = item.code;
    const itemMeta = I18n.getLangMeta(item.code);
    const recSuffix = item.code === sysLang ? ` · ${itemMeta.recommended}` : "";
    opt.textContent = `${item.name} (EN → ${item.short} · Online + Offline${recSuffix})`;
    chatSel.appendChild(opt);
  }

  const otherOpt = document.createElement("option");
  otherOpt.value = "other";
  if (isOtherSelected && otherMeta) {
    otherOpt.textContent = `${appMeta.other} (EN → ${otherMeta.short} · Online)`;
  } else {
    otherOpt.textContent = `${appMeta.other} (Online)`;
  }
  chatSel.appendChild(otherOpt);

  chatSel.value = isOtherSelected ? "other" : chatLang;

  if (otherSel) {
    otherSel.innerHTML = "";
    for (const item of I18n.CHAT_OTHER_ONLINE_LANGS) {
      const opt = document.createElement("option");
      opt.value = item.code;
      opt.textContent = `${item.name} (EN → ${item.short} · Online)`;
      otherSel.appendChild(opt);
    }
    if (otherMeta) otherSel.value = otherMeta.code;
  }
  if (otherWrap) {
    otherWrap.classList.toggle("hidden", chatSel.value !== "other");
  }
}

async function applyChatLangSelection(code) {
  const chosen = String(code || "en").trim() || "en";
  if (chosen === "en") {
    const snap = await window.heyst.saveConfig({
      general: { chatLang: "en" },
      translation: { mode: "off", modelLang: "en" },
    });
    if (snap) {
      appState = snap;
      fillTranslationForm(snap.config);
      populateLanguageSelects(snap.config);
    }
    return;
  }
  const snap = await window.heyst.saveConfig({
    general: { chatLang: chosen },
    translation: { mode: "both", modelLang: "en", userLang: chosen },
  });
  if (snap) {
    appState = snap;
    fillTranslationForm(snap.config);
    populateLanguageSelects(snap.config);
    const st = await window.heyst.getLocalTranslatorStatus(chosen);
    renderLocalTranslatorStatus(st);
    if (activeChat) {
      ensureGreetingTranslated(activeChat);
    }
  }
}

function fillSettingsForm(cfg) {
  if (!cfg) return;
  populateLanguageSelects(cfg);
  const nextAppLang = getEffectiveAppLang(cfg);
  if (I18n && nextAppLang !== appliedUiLang) {
    appliedUiLang = nextAppLang;
    I18n.applyTranslations(nextAppLang);
  }
  $("cfgUserName").value = (activePersona && activePersona.name) || cfg.general.userName || "User";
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
  if ($("cfgForcePostHistoryAtEnd")) {
    $("cfgForcePostHistoryAtEnd").checked = Boolean(cfg.sampling.forcePostHistoryAtEnd);
  }

  if ($("backendPill")) {
    $("backendPill").onclick = () => {
      if ($("rightDrawer")) $("rightDrawer").classList.remove("collapsed");
      switchDrawerTab("settings");
      const sel = $("cfgEngineBackend");
      if (sel) {
        sel.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => { try { sel.focus(); } catch {} }, 120);
      }
    };
  }

  if ($("cfgEngineBackend")) {
    $("cfgEngineBackend").value = cfg.runtime.engineBackend || "auto";
    syncEngineBackendUI();
  }
  $("cfgCtx").value = cfg.runtime.ctxSize;
  $("cfgNgl").value = cfg.runtime.gpuLayers;
  $("cfgThreads").value = cfg.runtime.threads;
  $("cfgKv").value = cfg.runtime.kvCacheQuant || "";
  if ($("cfgParallelSlots")) {
    $("cfgParallelSlots").value = String(cfg.runtime.parallelSlots || 1);
    updateParallelSlotsHint();
  }
  $("cfgFlashAttn").checked = Boolean(cfg.runtime.flashAttn);
  if ($("cfgChatTemplate")) {
    $("cfgChatTemplate").value = cfg.runtime.chatTemplate || "";
    if ($("cfgCustomTemplateWrap")) {
      $("cfgCustomTemplateWrap").classList.toggle("hidden", $("cfgChatTemplate").value !== "custom");
    }
  }
  if ($("cfgCustomTemplate")) $("cfgCustomTemplate").value = cfg.runtime.customChatTemplate || "";
  $("cfgExtraArgs").value = cfg.runtime.extraArgs || "";

  const dir = cfg.director || {};
  if ($("cfgDirectorEnabled")) $("cfgDirectorEnabled").checked = Boolean(dir.enabled);
  if ($("cfgDirectorThreads")) $("cfgDirectorThreads").value = dir.threads || 4;
  if ($("cfgDirectorSummarizeEvery")) $("cfgDirectorSummarizeEvery").value = dir.summarizeEvery || 10;
  if ($("cfgDirectorRouteGroup")) $("cfgDirectorRouteGroup").checked = dir.routeGroupSpeakers !== false;
  if ($("cfgDirectorAutoSummarize")) $("cfgDirectorAutoSummarize").checked = dir.autoSummarize !== false;
  if ($("cfgDirectorSceneCue")) $("cfgDirectorSceneCue").checked = dir.sceneCue !== false;
  renderDirectorModelSelect();
  renderMainModelSelect();
  updateDirectorHeavyWarning();
}

function readSettingsForm() {
  return {
    general: {
      userName: $("cfgUserName").value.trim() || "User",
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
      forcePostHistoryAtEnd: $("cfgForcePostHistoryAtEnd") ? $("cfgForcePostHistoryAtEnd").checked : false,
      systemPrompt: $("cfgSysPrompt").value,
    },
    runtime: {
      engineBackend: $("cfgEngineBackend") ? $("cfgEngineBackend").value : "auto",
      ctxSize: Number($("cfgCtx").value),
      gpuLayers: Number($("cfgNgl").value),
      threads: Number($("cfgThreads").value),
      kvCacheQuant: $("cfgKv").value,
      parallelSlots: $("cfgParallelSlots") ? Math.min(4, Math.max(1, Number($("cfgParallelSlots").value) || 1)) : 1,
      flashAttn: $("cfgFlashAttn").checked,
      chatTemplate: $("cfgChatTemplate") ? $("cfgChatTemplate").value : "",
      customChatTemplate: $("cfgCustomTemplate") ? $("cfgCustomTemplate").value : "",
      extraArgs: $("cfgExtraArgs").value.trim(),
    },
    director: {
      enabled: $("cfgDirectorEnabled") ? $("cfgDirectorEnabled").checked : false,
      modelPath: $("cfgDirectorModel") ? $("cfgDirectorModel").value : "",
      threads: $("cfgDirectorThreads") ? Number($("cfgDirectorThreads").value) || 4 : 4,
      routeGroupSpeakers: $("cfgDirectorRouteGroup") ? $("cfgDirectorRouteGroup").checked : true,
      autoSummarize: $("cfgDirectorAutoSummarize") ? $("cfgDirectorAutoSummarize").checked : true,
      summarizeEvery: $("cfgDirectorSummarizeEvery") ? Number($("cfgDirectorSummarizeEvery").value) || 10 : 10,
      sceneCue: $("cfgDirectorSceneCue") ? $("cfgDirectorSceneCue").checked : true,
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
  const infoEl = $("localTrInfo");
  const progWrap = $("localTrProgressWrap");
  const btnDl = $("btnDownloadLocalTr");
  const btnDel = $("btnDeleteLocalTr");
  const langUpper = String(st.lang || "tr").toUpperCase();

  if (st.supported === false) {
    badge.className = "tag";
    badge.textContent = T("tr_online_only_badge", "Yalnızca Çevrimiçi");
    sizeEl.textContent = "";
    if (infoEl) {
      infoEl.textContent = T("tr_online_only_info", { lang: langUpper });
    }
    progWrap.classList.add("hidden");
    btnDl.disabled = true;
    btnDl.textContent = T("tr_local_unsupported", "Yerel Model Desteklenmiyor");
    btnDel.classList.add("hidden");
    return;
  }

  if (infoEl) {
    infoEl.innerHTML = T("tr_local_info_dyn", { lang: escapeHtml(langUpper) });
  }

  if (st.downloading) {
    badge.className = "tag tag-queue";
    badge.textContent = T("tr_downloading", "İndiriliyor...");
    progWrap.classList.remove("hidden");
    const p = st.progress || {};
    $("localTrStage").textContent = p.stage || T("tr_downloading", "İndiriliyor...");
    $("localTrPct").textContent = `${p.percent || 0}%`;
    $("localTrBar").style.width = `${p.percent || 0}%`;
    $("localTrFile").textContent = p.file || "\u00a0";
    btnDl.disabled = true;
    btnDl.textContent = `${T("tr_downloading", "İndiriliyor...")} (${p.percent || 0}%)`;
    btnDel.classList.add("hidden");
  } else if (st.installed) {
    badge.className = "tag tag-ok";
    badge.textContent = T("tr_offline_ready", "✓ Çevrimdışı Hazır");
    sizeEl.textContent = st.sizeBytes ? fmtSize(st.sizeBytes) : "";
    progWrap.classList.add("hidden");
    btnDl.disabled = false;
    btnDl.textContent = T("tr_verify_update", "Modeli Doğrula / Güncelle");
    btnDel.classList.remove("hidden");
  } else {
    badge.className = "tag";
    badge.textContent = T("ui_0196", "Kurulu Değil");
    sizeEl.textContent = st.sizeBytes > 1024 ? fmtSize(st.sizeBytes) : "";
    progWrap.classList.add("hidden");
    btnDl.disabled = false;
    btnDl.textContent = T("ui_0198", "Yerel Çeviri Modelini İndir");
    btnDel.classList.toggle("hidden", !(st.sizeBytes > 1024));
  }
}

async function refreshLocalTranslatorStatus(langOverride = "") {
  try {
    const tr = getTranslationConfig();
    const target = langOverride || ($("trUserLang") && $("trUserLang").value) || tr.userLang || "tr";
    const st = await window.heyst.getLocalTranslatorStatus(target);
    renderLocalTranslatorStatus(st);
  } catch {}
}

let greetingTrInFlight = new Set();
function getActiveProtectedNames(chatObj = activeChat) {
  const names = [];
  const uName =
    (activePersona && activePersona.name) ||
    (appState && appState.config && appState.config.general && appState.config.general.userName) ||
    "User";
  if (uName) names.push(uName);
  if (activeCharacter && activeCharacter.name) names.push(activeCharacter.name);
  if (chatObj && chatObj.isGroup && typeof getGroupParticipants === "function") {
    for (const p of getGroupParticipants(chatObj)) {
      if (p && p.name) names.push(p.name);
    }
  }
  return names;
}

async function ensureGreetingTranslated(chat) {
  if (!chat || !Array.isArray(chat.messages) || !chat.messages.length) return;
  const tr = getTranslationConfig();
  if ((tr.mode !== "both" && tr.mode !== "incoming") || !tr.userLang || tr.userLang === tr.modelLang) {
    return;
  }
  const first = chat.messages[0];
  if (!first || first.role !== "assistant" || !Array.isArray(first.swipes)) return;
  const swIdx = first.activeSwipe || 0;
  const sw = normalizeSwipe(first.swipes[swIdx]);
  const origText = String(sw.original || "").trim();
  if (!origText) return;
  if (sw.translated && sw.translatedLang === tr.userLang) return;

  const lockKey = `${chat.id}:${first.id}:${swIdx}:${tr.userLang}`;
  if (greetingTrInFlight.has(lockKey)) return;
  greetingTrInFlight.add(lockKey);

  try {
    const res = await window.heyst.translateText({
      text: origText,
      sourceLang: tr.provider === "local" ? tr.modelLang : "auto",
      targetLang: tr.userLang,
      protectedNames: getActiveProtectedNames(chat),
    });
    if (!activeChat || activeChat.id !== chat.id) return;
    if (res && res.ok && res.text && res.text.trim()) {
      const cur = normalizeSwipe(first.swipes[swIdx]);
      first.swipes[swIdx] = {
        ...cur,
        translated: res.text.trim(),
        translatedLang: tr.userLang,
        showTranslated: true,
      };
      await window.heyst.saveChat(activeChat);
      if (!hasActiveRequests()) renderMessages(false);
    }
  } catch {
  } finally {
    greetingTrInFlight.delete(lockKey);
  }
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
    $("activePersonaDesc").textContent = activePersona.description || T("js_0035");
    $("cfgUserName").value = activePersona.name;
    renderAvatarElement($("sidebarPersonaAvatar"), activePersona);
    $("sidebarPersonaName").textContent = activePersona.name;
    $("sidebarPersonaDesc").textContent = activePersona.description || T("ui_0076");
  }
  $("btnDeletePersona").disabled = personas.length <= 1;
}

function openPersonaModal(personaObj = null) {
  $("personaModalTitle").textContent = personaObj ? T("persona_modal_edit") : T("persona_modal_new");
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
    showToast("ok", T("js_0036"));
  }
}

async function autoSummarizeActiveChat() {
  if (hasActiveRequests() || isSendingMessage) {
    showToast("warn", T("js_0037"));
    return;
  }
  if (!activeChat || !Array.isArray(activeChat.messages) || activeChat.messages.length < 2) {
    showToast("warn", T("js_0038"));
    return;
  }
  const btn = $("btnAutoSummarize");
  if (btn) {
    btn.disabled = true;
    btn.textContent = T("js_0039");
  }
  try {
    const res = await window.heyst.summarizeChat({
      character: activeCharacter,
      existingSummary: activeChat.memorySummary ? activeChat.memorySummary.text : "",
      messages: buildHistoryPayload(false),
    });
    if (!res || !res.ok) {
      showToast("err", (res && res.error) || T("js_0040"), 3800);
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
    showToast("ok", T("js_0041"));
  } catch (err) {
    showToast("err", String(err.message || err), 3800);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = T("ui_0171");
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
    showToast("ok", T("toast_an_saved"));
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
    box.innerHTML = `<div class="muted" style="font-size:11.5px;padding:6px 2px">${escapeHtml(T("empty_lore"))}</div>`;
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
    chk.title = T("lore_toggle_title");
    chk.onchange = async () => {
      await window.heyst.saveLoreEntry({ ...entry, enabled: chk.checked });
      await refreshLorebook();
    };

    const title = document.createElement("span");
    title.className = "lore-title";
    title.textContent = entry.title || T("js_0042");
    titleWrap.append(chk, title);

    const actions = document.createElement("div");
    actions.className = "btn-row-tight";
    const btnEd = document.createElement("button");
    btnEd.className = "msg-tool";
    btnEd.textContent = T("editBtn");
    btnEd.onclick = () => openLoreModal(entry);
    actions.appendChild(btnEd);

    top.append(titleWrap, actions);
    card.appendChild(top);

    const keysRow = document.createElement("div");
    keysRow.className = "lore-keys";
    if (entry.constant) {
      const chip = document.createElement("span");
      chip.className = "lore-key-chip const";
      chip.textContent = T("lore_constant_badge");
      keysRow.appendChild(chip);
    }
    if (entry.characterId) {
      const chip = document.createElement("span");
      chip.className = "lore-key-chip";
      chip.textContent = T("char_default_label");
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
  $("loreModalTitle").textContent = entry ? T("lore_modal_edit") : T("ui_0245");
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

let editingGroupChatId = "";
let groupModalSelectedIds = [];
let groupModalTab = "mine"; // "mine" | "packs"
let groupModalPackLang = "tr"; // "tr" | "en"
let returnToGroupModalOnCharSave = false;
let newChatModalTab = "mine"; // "mine" | "packs"
let newChatSelectedKey = "";
let returnToNewChatModalOnCharSave = false;
let selectedGroupManualSpeakerId = "";
let pendingGroupQueue = [];
let groupModalCharModels = {}; // key (charId | pack:...) -> { modelPath, backend }

const GROUP_STOPWORDS = new Set([
  "bir", "iki", "daha", "cok", "ama", "fakat", "ile", "icin", "gibi", "kadar", "olan", "olarak",
  "ben", "sen", "biz", "siz", "onlar", "bunu", "sunu", "onu", "bana", "sana", "ona", "beni",
  "seni", "bize", "size", "here", "what", "that", "this", "with", "from", "have", "your", "you",
  "are", "the", "and", "for", "not", "but", "how", "who", "when", "where", "why", "will", "can",
  "ne", "mi", "mu", "mi", "de", "da", "ve", "ya", "ki", "bu", "su", "o", "var", "yok", "nasil",
  "neden", "kim", "hangi", "hanginiz", "simdi", "burada", "orada", "evet", "hayir", "tamam",
  "merhaba", "selam", "iyi", "guzel", "peki", "lutfen", "biliyor", "misin", "musun", "yapiyorsun",
  "yapiyorsunuz", "oldu", "olur", "degil", "sey", "seyler", "biri", "hepsi", "herkes",
]);

function normalizeGroupMatchText(str) {
  return String(str || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ş/g, "s")
    .replace(/ü/g, "u");
}

function escapeRegExp(s) {
  return String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingSpeakerPrefixUi(text, speakerName) {
  let out = String(text || "");
  const full = String(speakerName || "").trim();
  if (!full) return out;
  const fullRe = new RegExp(`^\\s*${escapeRegExp(full)}\\s*:\\s*`, "i");
  if (fullRe.test(out)) return out.replace(fullRe, "");
  const first = full.split(/\s+/)[0] || "";
  if (first && first.length >= 2) {
    const firstRe = new RegExp(`^\\s*${escapeRegExp(first)}\\s*:\\s*`, "i");
    if (firstRe.test(out)) return out.replace(firstRe, "");
  }
  return out;
}

function getGroupSelectionDisplay(selKey) {
  if (selKey.startsWith("pack:")) {
    const [, packId, lang] = selKey.split(":");
    const pack = roleplayPacks.find((p) => p.id === packId);
    if (!pack) return { name: packId, color: "#5b8cff", isPack: true, lang: lang || "tr" };
    const loc = (pack.locales && pack.locales[lang || "tr"]) || (pack.locales && pack.locales.tr) || {};
    return {
      name: `${loc.name || packId} (${String(lang || "tr").toUpperCase()})`,
      color: pack.color || "#5b8cff",
      isPack: true,
      lang: lang || "tr",
    };
  }
  const c = characters.find((x) => x.id === selKey);
  return {
    name: (c && c.name) || T("char_default_label"),
    color: (c && c.color) || "#5b8cff",
    isPack: false,
  };
}

const GROUP_TITLE_STOPWORDS = new Set([
  "dr", "mr", "mrs", "ms", "prof", "sir", "lady", "lord",
  "capt", "captain", "inspector", "komiser", "detective", "dedektif",
  "bay", "bayan",
]);

function extractGroupNameCandidates(name) {
  const fullName = normalizeGroupMatchText(name || "").trim();
  const candidates = [];
  if (fullName && fullName.length >= 2) candidates.push({ term: fullName, weight: 2 });
  const rawTokens = fullName
    .replace(/[().,:;!?"'[\]{}]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (const tok of rawTokens) {
    if (tok.length >= 3 && tok !== fullName && !GROUP_TITLE_STOPWORDS.has(tok)) {
      candidates.push({ term: tok, weight: 1 });
    }
  }
  return candidates;
}

function pickGroupSpeakerForMessage(userOrigText, userTranslatedText = "", advance = false) {
  const parts = getGroupParticipants(activeChat);
  if (!parts.length) return "";
  const gs = activeChat.groupSettings || { turnOrder: "natural", nextIndex: 0 };
  const mode = gs.turnOrder || "natural";

  if (mode === "manual") {
    const found = parts.find((p) => p.id === selectedGroupManualSpeakerId);
    return (found || parts[0]).id;
  }

  const combinedRaw = `${userOrigText || ""} ${userTranslatedText || ""}`.trim();
  const hayNorm = normalizeGroupMatchText(combinedRaw);

  // 1) Dogrudan isim/hitap algilama (mode !== "manual" iken her zaman oncelikli)
  if (hayNorm) {
    let bestMatch = null;
    for (const p of parts) {
      const candidates = extractGroupNameCandidates(p.name);
      for (const cand of candidates) {
        const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(cand.term)}(?:$|[^a-z0-9])`, "i");
        const m = re.exec(hayNorm);
        if (m) {
          const score = cand.weight * 1000 - m.index;
          if (!bestMatch || score > bestMatch.score) {
            bestMatch = { id: p.id, score };
          }
        }
      }
    }
    if (bestMatch) {
      if (advance && activeChat.groupSettings) {
        const idx = parts.findIndex((p) => p.id === bestMatch.id);
        if (idx >= 0) activeChat.groupSettings.nextIndex = (idx + 1) % parts.length;
      }
      return bestMatch.id;
    }
  }

  // 2) Konu / ilgi puanlama (natural modda, son konusana tekel cezasi ile)
  if (mode === "natural" && hayNorm) {
    const words = hayNorm
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !GROUP_STOPWORDS.has(w));
    const uniqueWords = [...new Set(words)];
    if (uniqueWords.length > 0) {
      let lastAiCharacterId = "";
      let lastAiStreak = 0;
      for (let i = (activeChat.messages || []).length - 1; i >= 0; i--) {
        const m = activeChat.messages[i];
        if (!m || m.role !== "assistant" || !m.characterId) continue;
        if (!lastAiCharacterId) {
          lastAiCharacterId = m.characterId;
          lastAiStreak = 1;
        } else if (m.characterId === lastAiCharacterId) {
          lastAiStreak += 1;
        } else {
          break;
        }
      }

      const scores = new Map();
      for (const p of parts) {
        const lastAiMsg = [...(activeChat.messages || [])]
          .reverse()
          .find((m) => m.role === "assistant" && m.characterId === p.id);
        const profileRaw = [
          p.name,
          p.tagline,
          Array.isArray(p.tags) ? p.tags.join(" ") : p.tags,
          p.personality,
          p.description,
          p.scenario,
          lastAiMsg ? getModelText(lastAiMsg) : "",
        ].join(" ");
        const profileNorm = normalizeGroupMatchText(profileRaw);
        let pts = 0;
        for (const w of uniqueWords) {
          if (profileNorm.includes(w)) {
            pts += 1;
          }
        }
        if (p.id === lastAiCharacterId) {
          pts -= lastAiStreak >= 2 ? 3 : 1.5;
        }
        scores.set(p.id, pts);
      }
      const maxPts = Math.max(...scores.values());
      if (maxPts >= 1) {
        const winners = parts.filter((p) => scores.get(p.id) === maxPts);
        if (winners.length === 1) {
          const chosen = winners[0];
          if (advance && activeChat.groupSettings) {
            const idx = parts.findIndex((p) => p.id === chosen.id);
            if (idx >= 0) activeChat.groupSettings.nextIndex = (idx + 1) % parts.length;
          }
          return chosen.id;
        }
      }
    }
  }

  // 3) Varsayilan yedek: random veya sequential
  return getNextGroupSpeakerId(advance);
}

function pickGroupSpeakersForMessage(userOrigText, userTranslatedText = "", advance = true) {
  const parts = getGroupParticipants(activeChat);
  if (!parts.length) return [];
  const gs = activeChat.groupSettings || { turnOrder: "natural", repliesPerTurn: "smart", nextIndex: 0 };
  const repliesMode = gs.repliesPerTurn || "smart";

  if (repliesMode === "one") {
    const one = pickGroupSpeakerForMessage(userOrigText, userTranslatedText, advance);
    return one ? [one] : [];
  }

  // Mesajda adi gecen tum katilimcilari gecis sirasina gore bul
  const combinedRaw = `${userOrigText || ""} ${userTranslatedText || ""}`.trim();
  const hayNorm = normalizeGroupMatchText(combinedRaw);
  const mentioned = [];
  if (hayNorm) {
    for (const p of parts) {
      const candidates = extractGroupNameCandidates(p.name).map((c) => c.term);
      let firstPos = Infinity;
      for (const term of candidates) {
        const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(term)}(?:$|[^a-z0-9])`, "i");
        const m = re.exec(hayNorm);
        if (m && m.index < firstPos) firstPos = m.index;
      }
      if (firstPos < Infinity) {
        mentioned.push({ id: p.id, pos: firstPos });
      }
    }
    mentioned.sort((a, b) => a.pos - b.pos);
  }
  const mentionedIds = mentioned.map((x) => x.id);

  if (repliesMode === "all") {
    const startIdx = Math.max(0, Math.min(parts.length - 1, Number(gs.nextIndex) || 0));
    const ordered = [...mentionedIds];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[(startIdx + i) % parts.length];
      if (!ordered.includes(p.id)) ordered.push(p.id);
    }
    if (advance && activeChat.groupSettings && ordered.length > 0) {
      const lastIdx = parts.findIndex((p) => p.id === ordered[ordered.length - 1]);
      if (lastIdx >= 0) activeChat.groupSettings.nextIndex = (lastIdx + 1) % parts.length;
    }
    return ordered;
  }

  // "smart": 2+ kisiye hitap edildiyse hepsi; 1 kisiye hitap edildiyse sadece o; ortaya konusuluyorsa ilk 2 ilgili kisi
  if (mentionedIds.length >= 2) {
    if (advance && activeChat.groupSettings) {
      const lastIdx = parts.findIndex((p) => p.id === mentionedIds[mentionedIds.length - 1]);
      if (lastIdx >= 0) activeChat.groupSettings.nextIndex = (lastIdx + 1) % parts.length;
    }
    return mentionedIds;
  }
  if (mentionedIds.length === 1) {
    if (advance && activeChat.groupSettings) {
      const idx = parts.findIndex((p) => p.id === mentionedIds[0]);
      if (idx >= 0) activeChat.groupSettings.nextIndex = (idx + 1) % parts.length;
    }
    return mentionedIds;
  }

  // Ortaya konusuldu: en ilgili ilk 2 katilimciyi (veya 2 kisi varsa ikisini) sec
  const firstPick = pickGroupSpeakerForMessage(userOrigText, userTranslatedText, advance);
  const result = firstPick ? [firstPick] : [];
  if (parts.length >= 2) {
    const remaining = parts.filter((p) => !result.includes(p.id));
    if (remaining.length > 0) {
      result.push(remaining[0].id);
    }
  }
  if (advance && activeChat.groupSettings && result.length > 0) {
    const lastIdx = parts.findIndex((p) => p.id === result[result.length - 1]);
    if (lastIdx >= 0) activeChat.groupSettings.nextIndex = (lastIdx + 1) % parts.length;
  }
  return result;
}

function isActiveGroupChat() {
  return Boolean(activeChat && activeChat.isGroup && Array.isArray(activeChat.characterIds) && activeChat.characterIds.length >= 2);
}

function getGroupParticipants(chatObj = activeChat) {
  if (!chatObj || !chatObj.isGroup || !Array.isArray(chatObj.characterIds)) return [];
  const byId = new Map(characters.map((c) => [c.id, c]));
  return chatObj.characterIds.map((id) => byId.get(id)).filter(Boolean);
}

function getSpeakerCharForMessage(msg) {
  if (msg && msg.characterId) {
    const found = characters.find((c) => c.id === msg.characterId);
    if (found) return found;
  }
  if (isActiveGroupChat()) {
    const parts = getGroupParticipants(activeChat);
    if (parts.length > 0) return parts[0];
  }
  return activeCharacter || { name: T("char_default_label"), color: "#5b8cff" };
}

function getNextGroupSpeakerId(advance = false) {
  const parts = getGroupParticipants(activeChat);
  if (!parts.length) return "";
  const gs = activeChat.groupSettings || { turnOrder: "sequential", nextIndex: 0 };
  const mode = gs.turnOrder || "sequential";

  if (mode === "manual") {
    const found = parts.find((p) => p.id === selectedGroupManualSpeakerId);
    return (found || parts[0]).id;
  }

  if (mode === "random") {
    let lastSpeakerId = "";
    for (let i = (activeChat.messages || []).length - 1; i >= 0; i--) {
      const m = activeChat.messages[i];
      if (m.role === "assistant" && m.characterId) {
        lastSpeakerId = m.characterId;
        break;
      }
    }
    const pool = parts.length > 1 ? parts.filter((p) => p.id !== lastSpeakerId) : parts;
    const pick = pool[Math.floor(Math.random() * pool.length)] || parts[0];
    if (advance && activeChat.groupSettings) {
      const nextIdx = parts.findIndex((p) => p.id === pick.id);
      activeChat.groupSettings.nextIndex = (nextIdx + 1) % parts.length;
    }
    return pick.id;
  }

  // sequential
  const idx = Math.max(0, Math.min(parts.length - 1, Number(gs.nextIndex) || 0));
  const chosen = parts[idx];
  if (advance && activeChat.groupSettings) {
    activeChat.groupSettings.nextIndex = (idx + 1) % parts.length;
  }
  return chosen.id;
}

function renderGroupSpeakerBar() {
  const bar = $("groupSpeakerBar");
  const chips = $("groupSpeakerChips");
  if (!bar || !chips) return;
  if (!isActiveGroupChat()) {
    bar.classList.add("hidden");
    chips.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  chips.innerHTML = "";

  const parts = getGroupParticipants(activeChat);
  const gs = activeChat.groupSettings || { turnOrder: "natural", nextIndex: 0 };
  const mode = gs.turnOrder || "natural";
  const nextSeqId =
    mode === "sequential" || mode === "natural"
      ? (parts[Math.max(0, Math.min(parts.length - 1, Number(gs.nextIndex) || 0))] || parts[0]).id
      : mode === "manual"
      ? selectedGroupManualSpeakerId || parts[0].id
      : "";

  for (const p of parts) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "group-speaker-chip" + (p.id === nextSeqId ? " next-up" : "");
    btn.title = T("js_0043", { v0: p.name });

    const av = document.createElement("span");
    av.className = "chip-av";
    renderAvatarElement(av, p);
    btn.appendChild(av);

    const nm = document.createElement("span");
    nm.textContent = p.name || T("char_default_label");
    btn.appendChild(nm);

    if (p.id === nextSeqId && mode !== "random") {
      const tag = document.createElement("span");
      tag.className = "chip-tag";
      tag.textContent = mode === "manual" ? T("group_tag_selected") : mode === "natural" ? T("group_tag_smart") : T("js_0044");
      btn.appendChild(tag);
    }

    const cm = activeChat.groupSettings && activeChat.groupSettings.characterModels && activeChat.groupSettings.characterModels[p.id];
    if (cm && (cm.modelPath || cm.backend)) {
      const mTag = document.createElement("span");
      mTag.className = "chip-model-tag";
      const baseName = cm.modelPath ? cm.modelPath.split(/[\\/]/).pop().replace(/\.gguf$/i, "") : "";
      const shortModel = baseName ? baseName.slice(0, 14) : "";
      const bTag = cm.backend ? cm.backend.toUpperCase() : "";
      mTag.textContent = shortModel || bTag;
      btn.title += ` (${[baseName || T("group_model_default"), bTag].filter(Boolean).join(" · ")})`;
      btn.appendChild(mTag);
    }

    btn.onclick = () => triggerGroupSpeaker(p.id);
    chips.appendChild(btn);
  }
}

function applyModelEnUpdates(chatObj, updates) {
  if (!chatObj || !updates || typeof updates !== "object" || !Array.isArray(chatObj.messages)) {
    return;
  }
  for (const [msgId, enText] of Object.entries(updates)) {
    if (!msgId || !enText) continue;
    const msg = chatObj.messages.find((m) => m && m.id === msgId);
    if (!msg || !Array.isArray(msg.swipes)) continue;
    const swIdx = msg.activeSwipe || 0;
    const cur = msg.swipes[swIdx];
    if (cur && typeof cur === "object") {
      cur.modelEn = enText;
    } else if (typeof cur === "string") {
      msg.swipes[swIdx] = {
        original: cur,
        translated: "",
        showTranslated: false,
        originalLang: "",
        translatedLang: "",
        modelEn: enText,
      };
    }
  }
}

function isDirectorReadyFor(taskKey) {
  const dirCfg = (appState && appState.config && appState.config.director) || {};
  const slot = (appState && appState.director) || {};
  if (!dirCfg.enabled) return false;
  if (taskKey && dirCfg[taskKey] === false) return false;
  return Boolean(slot.phase === "ready" && slot.running && Number(slot.port) > 0);
}

function getDirectorModelSizeBytes(modelPath) {
  if (!modelPath) return 0;
  const targetLower = String(modelPath).replace(/\\/g, "/").toLowerCase();
  const match = localModels.find((m) => String(m.path || "").replace(/\\/g, "/").toLowerCase() === targetLower);
  return match ? Number(match.size || 0) : 0;
}

function updateDirectorHeavyWarning() {
  const warnEl = $("directorHeavyWarn");
  if (!warnEl) return;
  const selPath =
    ($("cfgDirectorModel") && $("cfgDirectorModel").value) ||
    (appState && appState.config && appState.config.director && appState.config.director.modelPath) ||
    "";
  const bytes = getDirectorModelSizeBytes(selPath);
  warnEl.classList.toggle("hidden", !(bytes > 3 * 1024 * 1024 * 1024));
}

function renderDirectorModelSelect() {
  const sel = $("cfgDirectorModel");
  if (!sel) return;
  const savedPath =
    (appState && appState.config && appState.config.director && appState.config.director.modelPath) || "";
  const curVal = sel.value || savedPath;
  sel.innerHTML = "";
  const emptyOpt = document.createElement("option");
  emptyOpt.value = "";
  emptyOpt.textContent = T("dir_model_none");
  sel.appendChild(emptyOpt);

  let foundSaved = false;
  for (const m of localModels) {
    const opt = document.createElement("option");
    opt.value = m.path;
    const gb = m.size ? (m.size / 1073741824).toFixed(2) : "?";
    opt.textContent = `${m.name} (${gb} GB)`;
    if (savedPath && m.path.toLowerCase() === savedPath.toLowerCase()) foundSaved = true;
    sel.appendChild(opt);
  }
  if (savedPath && !foundSaved) {
    const opt = document.createElement("option");
    opt.value = savedPath;
    opt.textContent = savedPath.split(/[\\/]/).pop() || savedPath;
    sel.appendChild(opt);
  }
  sel.value = savedPath || curVal || "";
  updateDirectorHeavyWarning();
}

function renderMainModelSelect() {
  const sel = $("cfgMainModel");
  if (!sel) return;
  const savedPath = (appState && appState.config && appState.config.lastModelPath) || "";
  sel.innerHTML = "";
  const emptyOpt = document.createElement("option");
  emptyOpt.value = "";
  emptyOpt.textContent = T("dir_model_none");
  sel.appendChild(emptyOpt);

  let foundSaved = false;
  for (const m of localModels) {
    const opt = document.createElement("option");
    opt.value = m.path;
    const gb = m.size ? (m.size / 1073741824).toFixed(2) : "?";
    opt.textContent = `${m.name} (${gb} GB)`;
    if (savedPath && m.path.toLowerCase() === savedPath.toLowerCase()) foundSaved = true;
    sel.appendChild(opt);
  }
  if (savedPath && !foundSaved) {
    const opt = document.createElement("option");
    opt.value = savedPath;
    opt.textContent = savedPath.split(/[\\/]/).pop() || savedPath;
    sel.appendChild(opt);
  }
  sel.value = savedPath || "";
}

function renderMainRecommendedModelsInSettings() {
  const box = $("mainRecModels");
  if (!box) return;
  box.innerHTML = "";
  const allItems = (recommendedData && Array.isArray(recommendedData.items)) ? recommendedData.items : [];
  if (!allItems.length) return;
  const detectedTier = (recommendedData && recommendedData.detectedTier) || "all";
  const pool =
    detectedTier !== "all"
      ? allItems.filter((it) => it.tier === detectedTier)
      : allItems;
  const items = (pool.length ? pool : allItems).slice(0, 4);
  const selectedPath = (appState && appState.config && appState.config.lastModelPath) || "";

  for (const item of items) {
    const card = document.createElement("div");
    card.className = "dir-rec-card";
    const gb = item.approxBytes ? (item.approxBytes / 1000000000).toFixed(1) : "?";
    const q = findQueueForRecommended(item);
    const local = findLocalModelForRecommended(item);
    const isResolving = resolvingRecIds.has(item.id);
    const isSelected = Boolean(
      local && local.path && selectedPath && local.path.toLowerCase() === selectedPath.toLowerCase()
    );

    const top = document.createElement("div");
    top.className = "dir-rec-top";
    const nameEl = document.createElement("span");
    nameEl.className = "dir-rec-name";
    nameEl.textContent = item.name;
    const badgeEl = document.createElement("span");
    badgeEl.className = "tag";
    badgeEl.textContent = item.preferredQuant || item.tierLabel || "";
    top.appendChild(nameEl);
    top.appendChild(badgeEl);

    const descEl = document.createElement("div");
    descEl.className = "dir-rec-desc";
    descEl.textContent = item.descKey ? T(item.descKey, item.desc) : item.desc;

    const meta = document.createElement("div");
    meta.className = "dir-rec-meta";
    const sizeSpan = document.createElement("span");
    sizeSpan.textContent = `${item.tierLabel || ""} · ~${gb} GB`.replace(/^ · /, "");
    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "btn sm";

    if (q) {
      if (q.status === "queued") {
        actBtn.textContent = T("js_0089", { v0: q.queueIndex || 1 });
      } else if (q.status === "paused") {
        actBtn.textContent = T("js_0087");
      } else if (q.status === "verifying") {
        actBtn.textContent = T("js_0093");
      } else {
        const pct = Math.max(0, Math.min(100, Math.round(q.percent || 0)));
        actBtn.textContent = T("dir_btn_downloading", { pct });
        actBtn.dataset.dlDirId = q.id;
      }
      actBtn.disabled = true;
    } else if (local && local.path) {
      if (isSelected) {
        actBtn.textContent = T("dir_btn_selected");
        actBtn.disabled = true;
      } else {
        actBtn.textContent = T("dir_btn_select");
        actBtn.onclick = async () => {
          await window.heyst.startModel(local.path);
        };
      }
    } else {
      actBtn.textContent = isResolving
        ? T("js_0084")
        : downloadQueue.length > 0
        ? T("js_0085")
        : T("dir_btn_download");
      actBtn.disabled = isResolving;
      if (!isResolving) actBtn.classList.add("primary");
      actBtn.onclick = () => startRecommendedDownload(item);
    }

    meta.appendChild(sizeSpan);
    meta.appendChild(actBtn);
    card.appendChild(top);
    card.appendChild(descEl);
    card.appendChild(meta);
    box.appendChild(card);
  }
}

function renderDirectorState(st) {
  const badge = $("directorStatusBadge");
  const info = $("directorStatusInfo");
  const btn = $("btnDirectorToggle");
  const pill = $("directorPill");
  const pillDot = $("directorDot");
  const pillText = $("directorPillText");
  const slot = (st && st.director) || {};
  const dirCfg = (st && st.config && st.config.director) || {};
  const phase = slot.phase || "idle";

  if (pill && pillDot && pillText) {
    const showPill = Boolean(
      dirCfg.enabled ||
      dirCfg.modelPath ||
      slot.running ||
      phase === "loading" ||
      phase === "ready" ||
      phase === "error"
    );
    pill.classList.toggle("hidden", !showPill);
    pillDot.className =
      "status-dot " +
      (phase === "ready" && slot.running
        ? "ready"
        : phase === "loading"
        ? "loading"
        : phase === "error"
        ? "error"
        : "idle");
    if (phase === "ready" && slot.running) {
      pillText.textContent = slot.modelName || T("dir_status_ready");
    } else if (phase === "loading") {
      pillText.textContent = T("dir_status_loading");
    } else if (phase === "error") {
      pillText.textContent = T("dir_status_error");
    } else {
      pillText.textContent = T("dir_status_idle");
    }
    if (!pill.dataset.bound) {
      pill.dataset.bound = "1";
      pill.onclick = () => {
        if ($("rightDrawer")) $("rightDrawer").classList.remove("collapsed");
        switchDrawerTab("settings");
        const blk = $("directorSettingsBlock");
        if (blk) blk.scrollIntoView({ behavior: "smooth", block: "start" });
      };
    }
  }

  if (!badge || !info || !btn) return;

  if (phase === "ready" && slot.running) {
    badge.textContent = T("dir_status_ready");
    badge.className = "tag ok";
    info.textContent = T("dir_info_ready", { name: slot.modelName || "model", port: slot.port || "-" });
    btn.textContent = T("dir_btn_stop");
    btn.disabled = false;
  } else if (phase === "loading") {
    badge.textContent = T("dir_status_loading");
    badge.className = "tag warn";
    info.textContent = T("dir_info_loading", { name: slot.modelName || "model" });
    btn.textContent = T("dir_btn_stop");
    btn.disabled = false;
  } else if (phase === "error") {
    badge.textContent = T("dir_status_error");
    badge.className = "tag err";
    info.textContent = slot.errorDetail || T("dir_info_idle");
    btn.textContent = T("dir_btn_start");
    btn.disabled = false;
  } else {
    badge.textContent = T("dir_status_idle");
    badge.className = "tag";
    info.textContent = T("dir_info_idle");
    btn.textContent = T("dir_btn_start");
    btn.disabled = false;
  }
}

async function refreshDirectorRecommendedModels() {
  if (!window.heyst || typeof window.heyst.getDirectorRecommendedModels !== "function") return;
  try {
    const res = await window.heyst.getDirectorRecommendedModels();
    if (res && res.ok && Array.isArray(res.items)) {
      directorRecItems = res.items;
      renderDirectorRecommendedModels();
    }
  } catch {}
}

function renderDirectorRecommendedModels() {
  const box = $("directorRecModels");
  if (!box) return;
  box.innerHTML = "";
  const selectedPath =
    (appState && appState.config && appState.config.director && appState.config.director.modelPath) || "";

  for (const item of directorRecItems) {
    const card = document.createElement("div");
    card.className = "dir-rec-card";
    const gb = item.approxBytes ? (item.approxBytes / 1000000000).toFixed(1) : "?";
    const isSelected = Boolean(
      item.isLocal &&
      item.localPath &&
      selectedPath &&
      item.localPath.toLowerCase() === selectedPath.toLowerCase()
    );
    const activeDl = downloadQueue.find(
      (q) =>
        (q.repoId === item.repoId || (q.fileName && (item.fileHints || []).some((h) => q.fileName.toLowerCase().includes(h)))) &&
        (q.status === "downloading" || q.status === "verifying" || q.status === "queued" || q.status === "paused")
    );

    const top = document.createElement("div");
    top.className = "dir-rec-top";
    const nameEl = document.createElement("span");
    nameEl.className = "dir-rec-name";
    nameEl.textContent = item.name;
    const badgeEl = document.createElement("span");
    badgeEl.className = "tag";
    badgeEl.textContent = T(item.badgeKey);
    top.appendChild(nameEl);
    top.appendChild(badgeEl);

    const descEl = document.createElement("div");
    descEl.className = "dir-rec-desc";
    descEl.textContent = T(item.descKey);

    const meta = document.createElement("div");
    meta.className = "dir-rec-meta";
    const sizeSpan = document.createElement("span");
    sizeSpan.textContent = `${item.preferredQuant} · ~${gb} GB`;
    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "btn sm";

    if (activeDl) {
      if (activeDl.status === "queued") {
        actBtn.textContent = T("js_0089", { v0: activeDl.queueIndex || 1 });
      } else if (activeDl.status === "paused") {
        actBtn.textContent = T("js_0087");
      } else if (activeDl.status === "verifying") {
        actBtn.textContent = T("js_0093");
      } else {
        const pct = Math.max(0, Math.min(100, Math.round(activeDl.percent || 0)));
        actBtn.textContent = T("dir_btn_downloading", { pct });
        actBtn.dataset.dlDirId = activeDl.id;
      }
      actBtn.disabled = true;
    } else if (item.isLocal && item.localPath) {
      if (isSelected) {
        actBtn.textContent = T("dir_btn_selected");
        actBtn.disabled = true;
      } else {
        actBtn.textContent = T("dir_btn_select");
        actBtn.onclick = async () => {
          const next = await window.heyst.saveConfig({
            director: { modelPath: item.localPath },
          });
          renderAppState(next);
          renderDirectorRecommendedModels();
          showToast("ok", T("dir_toast_model_selected", { name: item.name }));
        };
      }
    } else {
      const isResolving = resolvingRecIds.has(item.id);
      actBtn.textContent = isResolving
        ? T("js_0084")
        : downloadQueue.length > 0
        ? T("js_0085")
        : T("dir_btn_download");
      actBtn.disabled = isResolving;
      if (!isResolving) actBtn.classList.add("primary");
      actBtn.onclick = async () => {
        if (resolvingRecIds.has(item.id)) return;
        resolvingRecIds.add(item.id);
        actBtn.disabled = true;
        actBtn.textContent = T("js_0084");
        try {
          const res = await window.heyst.downloadRecommendedModel({
            itemId: item.id,
            modelsDir: ($("modelsDirInput") && $("modelsDirInput").value.trim()) || "models",
          });
          if (!res || !res.ok) {
            showToast("err", (res && res.error) || T("js_0160"), 3800);
            return;
          }
          if (res.enqueueResult && res.enqueueResult.alreadyExists) {
            await refreshLocalModels();
            showToast("ok", T("model_already_exists", { name: res.enqueueResult.fileName }));
          } else {
            showToast("ok", T("dir_toast_dl_queued", { name: item.name }));
          }
        } catch (err) {
          showToast("err", String(err.message || err), 3800);
        } finally {
          resolvingRecIds.delete(item.id);
          renderDirectorRecommendedModels();
        }
      };
    }

    meta.appendChild(sizeSpan);
    meta.appendChild(actBtn);
    card.appendChild(top);
    card.appendChild(descEl);
    card.appendChild(meta);
    box.appendChild(card);
  }
}

async function runDirectorPostReplyBg(targetChatId) {
  if (directorPostBusy || !activeChat || activeChat.id !== targetChatId) return;
  if (!isDirectorReadyFor("autoSummarize") && !isDirectorReadyFor("sceneCue")) return;
  const dirCfg = (appState && appState.config && appState.config.director) || {};
  const msgCount = Array.isArray(activeChat.messages) ? activeChat.messages.length : 0;
  const summarizeEvery = Math.max(4, Number.parseInt(dirCfg.summarizeEvery, 10) || 10);
  const lastSumCount = Number(activeChat.directorLastSummaryCount || 0);

  directorPostBusy = true;
  try {
    // 1) Otomatik arka plan sahne ozeti
    if (
      isDirectorReadyFor("autoSummarize") &&
      msgCount >= summarizeEvery &&
      msgCount - lastSumCount >= summarizeEvery
    ) {
      const sumRes = await window.heyst.autoSummarizeDirector({
        character: activeCharacter,
        existingSummary: activeChat.memorySummary ? activeChat.memorySummary.text : "",
        messages: buildHistoryPayload(false),
      });
      if (sumRes && sumRes.ok && sumRes.summary && activeChat && activeChat.id === targetChatId) {
        activeChat.memorySummary = {
          enabled: activeChat.memorySummary ? activeChat.memorySummary.enabled !== false : true,
          text: sumRes.summary,
          updatedAt: Date.now(),
        };
        activeChat.directorLastSummaryCount = msgCount;
        await saveChatSerialized(activeChat);
        fillMemorySummaryForm();
        updateContextMeter();
      }
    }

    // 2) Sahne devamlilik ipucu (sonraki tur icin 1 cumle)
    if (isDirectorReadyFor("sceneCue") && activeChat && activeChat.id === targetChatId && msgCount >= 2) {
      const isGrp = isActiveGroupChat();
      const parts = isGrp ? getGroupParticipants(activeChat) : [];
      const cueRes = await window.heyst.generateSceneCueDirector({
        character: activeCharacter,
        participants: parts,
        recentMessages: buildHistoryPayload(false).slice(-4),
        userName: (activePersona && activePersona.name) || (appState.config && appState.config.general && appState.config.general.userName) || "User",
        memorySummary: (activeChat.memorySummary && activeChat.memorySummary.text) || "",
      });
      if (cueRes && cueRes.ok && cueRes.cue && activeChat && activeChat.id === targetChatId) {
        activeChat.directorSceneCue = {
          text: cueRes.cue,
          updatedAt: Date.now(),
        };
        await saveChatSerialized(activeChat);
      }
    }
  } catch {} finally {
    directorPostBusy = false;
  }
}

async function dispatchSendChat(payload) {
  try {
    const useCue = Boolean(
      appState &&
      appState.config &&
      appState.config.director &&
      appState.config.director.enabled &&
      appState.config.director.sceneCue !== false &&
      activeChat &&
      activeChat.directorSceneCue &&
      activeChat.directorSceneCue.text
    );
    const enrichedPayload = useCue
      ? { ...payload, directorSceneCue: activeChat.directorSceneCue.text }
      : payload;
    const res = await window.heyst.sendChat(enrichedPayload);
    if (
      res &&
      res.ok &&
      res.modelEnUpdates &&
      activeChat &&
      activeChat.id === payload.chatId
    ) {
      applyModelEnUpdates(activeChat, res.modelEnUpdates);
    }
    if (!res || !res.ok) {
      const errMsg = (res && res.error) || T("js_0160");
      const req = activeRequests.get(payload.requestId);
      if (req) {
        activeRequests.delete(payload.requestId);
        pendingGroupQueue = [];
        if (activeChat) {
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
              await saveChatSerialized(activeChat);
            } else {
              cleanupEmptySwipe(msg, req.swipeIndex);
            }
          }
        }
        renderMessages(false);
        showBanner("err", errMsg, T("logs"), () => window.heyst.openLogs());
      }
    }
  } catch (err) {
    const errMsg = String((err && err.message) || err || T("js_0160"));
    const req = activeRequests.get(payload.requestId);
    if (req) {
      activeRequests.delete(payload.requestId);
      pendingGroupQueue = [];
      if (activeChat) {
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
            await saveChatSerialized(activeChat);
          } else {
            cleanupEmptySwipe(msg, req.swipeIndex);
          }
        }
      }
      renderMessages(false);
      showBanner("err", errMsg, T("logs"), () => window.heyst.openLogs());
    }
  }
}

async function triggerGroupSpeaker(characterId) {
  if (isChatBusy() || !isActiveGroupChat()) return;
  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }
  editingMsgId = null;
  const parts = getGroupParticipants(activeChat);
  const speaker = parts.find((p) => p.id === characterId) || parts[0];
  if (!speaker) return;

  selectedGroupManualSpeakerId = speaker.id;
  if (activeChat.groupSettings && activeChat.groupSettings.turnOrder === "sequential") {
    const idx = parts.findIndex((p) => p.id === speaker.id);
    if (idx >= 0) activeChat.groupSettings.nextIndex = (idx + 1) % parts.length;
  }

  const tr = getTranslationConfig();
  const aiMsg = {
    id: `m_${Date.now()}_a`,
    role: "assistant",
    characterId: speaker.id,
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
  await window.heyst.saveChat(activeChat);
  renderGroupSpeakerBar();

  const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  activeRequests.set(requestId, { requestId, msgId: aiMsg.id, swipeIndex: 0, mode: "chat", baseText: "" });
  renderMessages(true);

  await dispatchSendChat({
    requestId,
    chatId: activeChat.id,
    character: speaker,
    characterId: speaker.id,
    messages: buildHistoryPayload(true),
    authorsNote: activeChat.authorsNote,
    memorySummary: activeChat.memorySummary,
    mode: "chat",
  });
}

function formatBytesCompact(bytes) {
  const b = Number(bytes || 0);
  if (!b) return "";
  return `${(b / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function getGroupParticipantDisplay(key) {
  if (String(key).startsWith("pack:")) {
    const [, packId] = key.split(":");
    const pack = roleplayPacks.find((p) => p.id === packId);
    return {
      name: (pack && (pack.name || pack.title)) || packId,
      charObj: pack || { name: packId },
      isPack: true,
    };
  }
  const c = characters.find((x) => x.id === key);
  return {
    name: (c && c.name) || T("char_default_label"),
    charObj: c || { name: T("char_default_label") },
    isPack: false,
  };
}

function renderGroupMemoryEstimate() {
  const el = $("gmMemoryEstimate");
  if (!el) return;
  const activeModelPath = (appState && appState.config && appState.config.lastModelPath) || "";
  const cfgBackend =
    (appState && appState.config && appState.config.runtime && appState.config.runtime.engineBackend) ||
    "auto";
  const recBackend = (gpuInfo && gpuInfo.recommendedBackend) || "cpu";

  const sizeByPath = new Map();
  for (const m of localModels || []) {
    sizeByPath.set(String(m.path || "").toLowerCase(), Number(m.size || 0));
  }

  const uniqueSlots = new Map();
  for (const key of groupModalSelectedIds) {
    const assign = groupModalCharModels[key] || {};
    const mPath = assign.modelPath || activeModelPath;
    const rawB = assign.backend || cfgBackend;
    const effB = rawB === "auto" ? recBackend : rawB;
    if (!mPath) continue;
    const slotKey = `${mPath.toLowerCase()}::${effB}`;
    if (!uniqueSlots.has(slotKey)) {
      uniqueSlots.set(slotKey, {
        sizeBytes: sizeByPath.get(mPath.toLowerCase()) || 0,
        backend: effB,
      });
    }
  }

  el.classList.remove("fit-good", "fit-tight", "fit-over");
  if (uniqueSlots.size <= 1) {
    el.classList.add("muted");
    el.textContent = T("group_mem_single");
    return;
  }

  let gpuBytes = 0;
  let ramBytes = 0;
  for (const slot of uniqueSlots.values()) {
    if (slot.backend === "cpu") ramBytes += slot.sizeBytes * 1.15;
    else gpuBytes += slot.sizeBytes * 1.18;
  }

  const gpuGb = (gpuBytes / (1024 * 1024 * 1024)).toFixed(1);
  const ramGb = (ramBytes / (1024 * 1024 * 1024)).toFixed(1);
  const totalVramMb = (gpuInfo && gpuInfo.totalMb) || 0;

  if (gpuBytes > 0 && totalVramMb > 0) {
    const vramGb = (totalVramMb / 1024).toFixed(1);
    const ratio = (gpuBytes / (1024 * 1024)) / totalVramMb;
    const fitKey = ratio <= 0.78 ? "vram_fit_good" : ratio <= 0.96 ? "vram_fit_tight" : "vram_fit_over";
    el.classList.remove("muted");
    el.classList.add(ratio <= 0.78 ? "fit-good" : ratio <= 0.96 ? "fit-tight" : "fit-over");
    let txt = T("group_mem_summary", {
      count: uniqueSlots.size,
      gpuGb,
      vramGb,
      fit: T(fitKey),
    });
    if (ramBytes > 0) txt += T("group_mem_cpu_extra", { ramGb });
    el.textContent = txt;
  } else {
    el.classList.add("muted");
    el.textContent = T("group_mem_summary_nogpu", {
      count: uniqueSlots.size,
      ramGb: ramBytes > 0 ? ramGb : gpuGb,
    });
  }
}

function renderGroupCharModels() {
  const sec = $("gmCharModelsSection");
  const list = $("gmCharModelsList");
  if (!sec || !list) return;

  if (groupModalSelectedIds.length < 2) {
    sec.classList.add("hidden");
    list.innerHTML = "";
    return;
  }
  sec.classList.remove("hidden");
  list.innerHTML = "";

  const avail = (appState && appState.availableBackends) || { cuda: true, vulkan: false, cpu: true };
  for (const key of groupModalSelectedIds) {
    const info = getGroupParticipantDisplay(key);
    const assign = groupModalCharModels[key] || { modelPath: "", backend: "" };

    const row = document.createElement("div");
    row.className = "group-model-row";

    const charCell = document.createElement("div");
    charCell.className = "group-model-char";
    const av = document.createElement("span");
    av.className = "mini-avatar sm circle";
    if (info.isPack) renderPackCircleAvatar(av, info.charObj);
    else renderAvatarElement(av, info.charObj);
    const nm = document.createElement("span");
    nm.className = "name";
    nm.textContent = info.name;
    charCell.append(av, nm);

    const modelSel = document.createElement("select");
    const defM = document.createElement("option");
    defM.value = "";
    defM.textContent = T("group_model_default");
    modelSel.appendChild(defM);
    for (const m of localModels || []) {
      const opt = document.createElement("option");
      opt.value = m.path;
      const sz = formatBytesCompact(m.size);
      opt.textContent = sz ? `${m.name} (${sz})` : m.name;
      modelSel.appendChild(opt);
    }
    modelSel.value = assign.modelPath || "";
    modelSel.onchange = () => {
      const cur = groupModalCharModels[key] || { modelPath: "", backend: "" };
      cur.modelPath = modelSel.value;
      if (cur.modelPath || cur.backend) groupModalCharModels[key] = cur;
      else delete groupModalCharModels[key];
      renderGroupMemoryEstimate();
    };

    const backendSel = document.createElement("select");
    const bOpts = [
      ["", T("group_backend_default"), false],
      ["auto", T("engine_backend_auto"), false],
      ["cuda", "CUDA", !avail.cuda],
      ["vulkan", "Vulkan", !avail.vulkan],
      ["cpu", "CPU", false],
    ];
    for (const [val, label, disabled] of bOpts) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = disabled ? `${label} (${T("engine_backend_not_installed")})` : label;
      opt.disabled = Boolean(disabled);
      backendSel.appendChild(opt);
    }
    backendSel.value = assign.backend || "";
    backendSel.onchange = () => {
      const cur = groupModalCharModels[key] || { modelPath: "", backend: "" };
      cur.backend = backendSel.value;
      if (cur.modelPath || cur.backend) groupModalCharModels[key] = cur;
      else delete groupModalCharModels[key];
      renderGroupMemoryEstimate();
    };

    row.append(charCell, modelSel, backendSel);
    list.appendChild(row);
  }
  renderGroupMemoryEstimate();
}

function renderGroupSelectedChips() {
  const wrap = $("gmSelectedChips");
  const countEl = $("gmSelectedCount");
  if (countEl) {
    countEl.textContent = T("js_0045", { v0: groupModalSelectedIds.length });
  }
  if (!wrap) return;
  wrap.innerHTML = "";
  if (!groupModalSelectedIds.length) {
    wrap.classList.add("hidden");
    return;
  }
  wrap.classList.remove("hidden");
  groupModalSelectedIds.forEach((key, idx) => {
    const info = getGroupSelectionDisplay(key);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "group-selected-chip";
    chip.title = T("js_0046");
    chip.textContent = `${idx + 1}. ${info.name} ✕`;
    chip.onclick = () => {
      groupModalSelectedIds = groupModalSelectedIds.filter((x) => x !== key);
      renderGroupModalCharList();
    };
    wrap.appendChild(chip);
  });
  renderGroupCharModels();
}

function findSelectedPackEntryIndex(packId) {
  return groupModalSelectedIds.findIndex((key) => {
    if (key.startsWith(`pack:${packId}:`)) return true;
    if (key.startsWith(`packinst_${packId}_`)) return true;
    const ch = characters.find((c) => c.id === key);
    return Boolean(ch && ch.isPackInstance && ch.sourcePackId === packId);
  });
}

function toggleGroupSelectionKey(selKey) {
  const pos = groupModalSelectedIds.indexOf(selKey);
  if (pos >= 0) {
    groupModalSelectedIds.splice(pos, 1);
  } else {
    if (groupModalSelectedIds.length >= 4) {
      return showToast("warn", T("group_max_4"));
    }
    groupModalSelectedIds.push(selKey);
  }
  renderGroupModalCharList();
}

function renderGroupModalCharList() {
  const box = $("gmCharList");
  const tabMine = $("gmTabMine");
  const tabPacks = $("gmTabPacks");
  if (tabMine) tabMine.classList.toggle("active", groupModalTab === "mine");
  if (tabPacks) tabPacks.classList.toggle("active", groupModalTab === "packs");

  renderGroupSelectedChips();
  if (!box) return;
  box.innerHTML = "";

  if (groupModalTab === "mine") {
    const userChars = characters.filter((c) => !c.isPackInstance);
    if (!userChars.length) {
      const empty = document.createElement("div");
      empty.className = "group-char-empty";
      empty.textContent = T("js_0047");
      box.appendChild(empty);
      return;
    }
    for (const c of userChars) {
      const orderIdx = groupModalSelectedIds.indexOf(c.id);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "group-char-option" + (orderIdx >= 0 ? " selected" : "");

      const av = document.createElement("span");
      av.className = "mini-avatar";
      av.style.width = "30px";
      av.style.height = "30px";
      renderAvatarElement(av, c);

      const info = document.createElement("div");
      info.className = "opt-info";
      info.innerHTML = `<div class="opt-name">${escapeHtml(c.name || T("char_default_label"))}</div><div class="opt-tag">${escapeHtml(c.tagline || T("char_default_label"))}</div>`;

      btn.append(av, info);
      if (orderIdx >= 0) {
        const ord = document.createElement("span");
        ord.className = "opt-order";
        ord.textContent = String(orderIdx + 1);
        btn.appendChild(ord);
      }

      btn.onclick = () => toggleGroupSelectionKey(c.id);
      box.appendChild(btn);
    }
    return;
  }

  // Hazir Karakterler (Roleplay Paketleri)
  if (!roleplayPacks.length) {
    const empty = document.createElement("div");
    empty.className = "group-char-empty";
    empty.textContent = T("js_0048");
    box.appendChild(empty);
    return;
  }
  for (const pack of roleplayPacks) {
    const selKey = `pack:${pack.id}:${groupModalPackLang}`;
    const orderIdx = findSelectedPackEntryIndex(pack.id);
    const loc = (pack.locales && pack.locales[groupModalPackLang]) || (pack.locales && pack.locales.tr) || {};

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "group-char-option" + (orderIdx >= 0 ? " selected" : "");

    const av = document.createElement("span");
    av.className = "mini-avatar";
    av.style.width = "30px";
    av.style.height = "30px";
    renderPackCircleAvatar(av, pack, loc.name || pack.id);

    const info = document.createElement("div");
    info.className = "opt-info";
    info.innerHTML = `<div class="opt-name">${escapeHtml(loc.name || pack.id)} <span class="group-badge">${escapeHtml(T("pack_ready_badge"))}</span></div><div class="opt-tag">${escapeHtml(loc.tagline || pack.categoryLabel || "")}</div>`;

    btn.append(av, info);
    if (orderIdx >= 0) {
      const ord = document.createElement("span");
      ord.className = "opt-order";
      ord.textContent = String(orderIdx + 1);
      btn.appendChild(ord);
    }

    btn.onclick = () => {
      const existingIdx = findSelectedPackEntryIndex(pack.id);
      if (existingIdx >= 0) {
        groupModalSelectedIds.splice(existingIdx, 1);
        renderGroupModalCharList();
      } else {
        toggleGroupSelectionKey(selKey);
      }
    };
    box.appendChild(btn);
  }
  syncGroupParallelCheckbox();
}

function renderNewChatModalCharList() {
  const box = $("ncCharList");
  const tabMine = $("ncTabMine");
  const tabPacks = $("ncTabPacks");
  if (tabMine) tabMine.classList.toggle("active", newChatModalTab === "mine");
  if (tabPacks) tabPacks.classList.toggle("active", newChatModalTab === "packs");
  if (!box) return;
  box.innerHTML = "";

  const rawQ = ($("ncSearch") ? $("ncSearch").value : "").trim();
  const qLower = rawQ.toLowerCase();
  const qTr = rawQ.toLocaleLowerCase("tr-TR");
  const matches = (parts) => {
    if (!rawQ) return true;
    const hay = parts.filter(Boolean).join(" ");
    return hay.toLowerCase().includes(qLower) || hay.toLocaleLowerCase("tr-TR").includes(qTr);
  };

  if (newChatModalTab === "mine") {
    const userChars = characters
      .filter((c) => !c.isPackInstance)
      .filter((c) => matches([c.name, c.tagline, Array.isArray(c.tags) ? c.tags.join(" ") : ""]));
    if (!userChars.length) {
      const empty = document.createElement("div");
      empty.className = "group-char-empty";
      empty.textContent = rawQ ? T("chat_no_match") : T("js_0047");
      box.appendChild(empty);
      return;
    }
    for (const c of userChars) {
      const isSelected = newChatSelectedKey === c.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "group-char-option" + (isSelected ? " selected" : "");

      const av = document.createElement("span");
      av.className = "mini-avatar";
      av.style.width = "30px";
      av.style.height = "30px";
      renderAvatarElement(av, c);

      const info = document.createElement("div");
      info.className = "opt-info";
      info.innerHTML = `<div class="opt-name">${escapeHtml(c.name || T("char_default_label"))}</div><div class="opt-tag">${escapeHtml(c.tagline || T("char_default_label"))}</div>`;

      btn.append(av, info);
      btn.onclick = () => {
        newChatSelectedKey = c.id;
        renderNewChatModalCharList();
      };
      btn.ondblclick = () => {
        newChatSelectedKey = c.id;
        confirmStartNewChat();
      };
      box.appendChild(btn);
    }
    return;
  }

  const packLang = getEffectiveAppLang() === "tr" ? "tr" : "en";
  const visiblePacks = roleplayPacks.filter((pack) => {
    const loc = (pack.locales && pack.locales[packLang]) || (pack.locales && pack.locales.tr) || {};
    return matches([loc.name, loc.tagline, pack.categoryLabel, Array.isArray(pack.tags) ? pack.tags.join(" ") : ""]);
  });
  if (!visiblePacks.length) {
    const empty = document.createElement("div");
    empty.className = "group-char-empty";
    empty.textContent = rawQ ? T("chat_no_match") : T("js_0048");
    box.appendChild(empty);
    return;
  }
  for (const pack of visiblePacks) {
    const selKey = `pack:${pack.id}:${packLang}`;
    const isSelected = newChatSelectedKey === selKey || newChatSelectedKey.startsWith(`pack:${pack.id}:`);
    const loc = (pack.locales && pack.locales[packLang]) || (pack.locales && pack.locales.tr) || {};

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "group-char-option" + (isSelected ? " selected" : "");

    const av = document.createElement("span");
    av.className = "mini-avatar";
    av.style.width = "30px";
    av.style.height = "30px";
    renderPackCircleAvatar(av, pack, loc.name || pack.id);

    const info = document.createElement("div");
    info.className = "opt-info";
    info.innerHTML = `<div class="opt-name">${escapeHtml(loc.name || pack.id)} <span class="group-badge">${escapeHtml(T("pack_ready_badge"))}</span></div><div class="opt-tag">${escapeHtml(loc.tagline || pack.categoryLabel || "")}</div>`;

    btn.append(av, info);
    btn.onclick = () => {
      newChatSelectedKey = selKey;
      renderNewChatModalCharList();
    };
    btn.ondblclick = () => {
      newChatSelectedKey = selKey;
      confirmStartNewChat();
    };
    box.appendChild(btn);
  }
}

function openNewChatModal() {
  if ($("ncTitle")) $("ncTitle").value = "";
  if ($("ncSearch")) $("ncSearch").value = "";
  const userChars = characters.filter((c) => !c.isPackInstance);
  newChatModalTab = userChars.length > 0 ? "mine" : "packs";
  if (activeCharacter && !activeCharacter.isPackInstance && userChars.some((c) => c.id === activeCharacter.id)) {
    newChatSelectedKey = activeCharacter.id;
  } else {
    newChatSelectedKey = "";
  }
  renderNewChatModalCharList();
  if ($("newChatModal")) $("newChatModal").classList.remove("hidden");
  if ($("ncSearch")) setTimeout(() => $("ncSearch").focus(), 40);
}

async function confirmStartNewChat() {
  if (isChatBusy()) return;
  if (!newChatSelectedKey) {
    return showToast("warn", T("new_chat_select_warn"));
  }
  const title = ($("ncTitle") ? $("ncTitle").value : "").trim();
  const startBtn = $("btnStartNewChat");
  if (startBtn) startBtn.disabled = true;
  try {
    if (newChatSelectedKey.startsWith("pack:")) {
      const [, packId] = newChatSelectedKey.split(":");
      const pack = roleplayPacks.find((p) => p.id === packId);
      const thumbDataUrl = await computePackThumbDataUrl(pack);
      const res = await window.heyst.installRoleplayPack({
        packId,
        lang: "en",
        startChat: true,
        saveToLibrary: false,
        thumbDataUrl,
        title,
      });
      if (!res || !res.ok || !res.chat || !res.character) {
        return showToast("err", (res && res.error) || T("js_0129"), 3800);
      }
      if ($("newChatModal")) $("newChatModal").classList.add("hidden");
      await refreshRoleplayPacks();
      await touchRecentCharacter(res.character.id);
      await refreshCharactersAndChats(res.character.id, res.chat.id);
      toggleShowcase(false);
    } else {
      const ch = await window.heyst.createChat(newChatSelectedKey, { title });
      if ($("newChatModal")) $("newChatModal").classList.add("hidden");
      await touchRecentCharacter(newChatSelectedKey);
      await window.heyst.saveConfig({ lastCharacterId: newChatSelectedKey, lastChatId: ch.id });
      await refreshCharactersAndChats(newChatSelectedKey, ch.id);
      toggleShowcase(false);
    }
  } finally {
    if (startBtn) startBtn.disabled = false;
  }
}

function updateParallelSlotsHint() {
  const hint = $("parallelSlotsHint");
  if (!hint) return;
  const backendSel = ($("cfgEngineBackend") && $("cfgEngineBackend").value) || "auto";
  const effBackend =
    backendSel === "auto" ? ((gpuInfo && gpuInfo.recommendedBackend) || "cpu") : backendSel;
  if (effBackend === "cpu") {
    hint.textContent = T("parallel_slots_hint_tight");
    return;
  }
  const vramMb =
    effBackend === "cuda"
      ? ((gpuInfo && gpuInfo.cudaDevice && gpuInfo.cudaDevice.totalMb) || (gpuInfo && gpuInfo.totalMb) || 0)
      : ((gpuInfo && gpuInfo.vulkanDevice && gpuInfo.vulkanDevice.totalMb) || (gpuInfo && gpuInfo.totalMb) || 0);
  const modelPath = (appState && appState.config && appState.config.lastModelPath) || "";
  const modelBytes = getDirectorModelSizeBytes(modelPath);
  const fileMb = modelBytes > 0 ? modelBytes / (1024 * 1024) : 0;
  if (!vramMb || !fileMb) {
    hint.textContent = T("parallel_slots_hint_balanced");
    return;
  }
  const availForKvMb = vramMb - fileMb - 600;
  if (availForKvMb >= 4800) hint.textContent = T("parallel_slots_hint_wide");
  else if (availForKvMb >= 2200) hint.textContent = T("parallel_slots_hint_balanced");
  else hint.textContent = T("parallel_slots_hint_tight");
}

function getRequiredParallelSlotsForGroupModal() {
  return Math.min(4, Math.max(2, groupModalSelectedIds.length || 2));
}

function syncGroupParallelCheckbox() {
  const chk = $("gmParallelReplies");
  const rpt = $("gmRepliesPerTurn");
  const warn = $("gmParallelSlotWarn");
  const warnText = $("gmParallelSlotWarnText");
  const btn = $("btnGmApplyParallelSlot");
  const badge = $("gmParallelCostBadge");
  if (!chk || !rpt) return;
  chk.disabled = rpt.value === "one";

  const reqNp = getRequiredParallelSlotsForGroupModal();
  if (badge) {
    badge.textContent = T("group_parallel_cost_badge", { extra: Math.max(1, reqNp - 1) });
  }
  if (!warn || !warnText || !btn) return;

  const activeParallel = chk.checked && !chk.disabled;
  if (!activeParallel) {
    warn.classList.add("hidden");
    return;
  }
  const cfgNp = Number((appState && appState.config && appState.config.runtime && appState.config.runtime.parallelSlots) || 1);
  const running = Boolean(appState && (appState.llmRunning || appState.phase === "loading"));
  const loadedNp = Number((appState && appState.loadedParallelSlots) || cfgNp);
  btn.dataset.reqNp = String(reqNp);

  if (cfgNp < reqNp) {
    warn.classList.remove("hidden");
    warnText.textContent = running
      ? T("group_parallel_warn_enable_reload", { np: cfgNp, req: reqNp })
      : T("group_parallel_warn_enable", { np: cfgNp, req: reqNp });
    btn.textContent = running
      ? T("group_parallel_btn_enable_reload", { req: reqNp })
      : T("group_parallel_btn_enable", { req: reqNp });
    btn.dataset.action = running ? "enable-reload" : "enable";
  } else if (running && loadedNp > 0 && loadedNp < reqNp) {
    warn.classList.remove("hidden");
    warnText.textContent = T("group_parallel_warn_need_reload", { np: loadedNp, req: reqNp });
    btn.textContent = T("group_parallel_btn_reload");
    btn.dataset.action = "reload";
  } else {
    warn.classList.add("hidden");
  }
}

async function openGroupChatModal(editChat = null) {
  editingGroupChatId = editChat && editChat.isGroup ? editChat.id : "";
  groupModalPackLang = getEffectiveAppLang() === "tr" ? "tr" : "en";
  if (editingGroupChatId) {
    $("groupModalTitle").textContent = T("editGroupBtn");
    $("btnSaveGroupModal").textContent = T("js_0049");
    $("gmTitle").value = editChat.title || "";
    $("gmTurnOrder").value = (editChat.groupSettings && editChat.groupSettings.turnOrder) || "natural";
    if ($("gmRepliesPerTurn")) {
      $("gmRepliesPerTurn").value = (editChat.groupSettings && editChat.groupSettings.repliesPerTurn) || "smart";
    }
    if ($("gmParallelReplies")) {
      $("gmParallelReplies").checked = Boolean(editChat.groupSettings && editChat.groupSettings.parallelReplies);
    }
    $("gmScenario").value = (editChat.groupSettings && editChat.groupSettings.scenario) || "";
    groupModalSelectedIds = [...(editChat.characterIds || [])];
    groupModalCharModels = { ...((editChat.groupSettings && editChat.groupSettings.characterModels) || {}) };
    groupModalTab = "mine";
  } else {
    const userChars = characters.filter((c) => !c.isPackInstance);
    $("groupModalTitle").textContent = T("group_modal_new");
    $("btnSaveGroupModal").textContent = T("startGroupBtn");
    $("gmTitle").value = "";
    $("gmTurnOrder").value = "natural";
    if ($("gmRepliesPerTurn")) $("gmRepliesPerTurn").value = "smart";
    if ($("gmParallelReplies")) $("gmParallelReplies").checked = false;
    $("gmScenario").value = "";
    groupModalSelectedIds = activeCharacter && !activeCharacter.isPackInstance ? [activeCharacter.id] : [];
    groupModalCharModels = {};
    groupModalTab = userChars.length >= 2 ? "mine" : "packs";
  }
  syncGroupParallelCheckbox();
  renderGroupModalCharList();
  $("groupChatModal").classList.remove("hidden");

  if (!roleplayPacks.length) {
    try {
      await refreshRoleplayPacks();
      if (!$("groupChatModal").classList.contains("hidden")) {
        renderGroupModalCharList();
      }
    } catch {}
  }
}

function syncChatEmptyState() {
  const hasChat = Boolean(activeChat && activeCharacter);
  if ($("chatEmptyState")) $("chatEmptyState").classList.toggle("hidden", hasChat);
  if ($("chatActiveWrap")) $("chatActiveWrap").classList.toggle("hidden", !hasChat);
  if (!hasChat) {
    if ($("messageList")) $("messageList").innerHTML = "";
    closeMsgSearch();
    renderGroupSpeakerBar();
    renderChatStageBackground();
  }
}

async function refreshCharactersAndChats(selectCharId = null, selectChatId = null) {
  const prevChatId = activeChat ? activeChat.id : "";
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

  const nextChatId = activeChat ? activeChat.id : "";
  if (prevChatId !== nextChatId) {
    resetTransientChatUi();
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
  if (activeChat) ensureGreetingTranslated(activeChat);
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
    list.innerHTML = `<div class="recent-char-empty">${escapeHtml(T("empty_recent_chars"))}</div>`;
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
    del.title = T("js_0050");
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
  const rawQuery = ($("chatSearchInput") ? $("chatSearchInput").value : "").trim();
  const qLower = rawQuery.toLowerCase();
  const qTr = rawQuery.toLocaleLowerCase("tr-TR");
  const filtered = rawQuery
    ? chats.filter((ch) => {
        const names = ch.isGroup && Array.isArray(ch.characterIds)
          ? ch.characterIds.map((id) => (byId.get(id) && byId.get(id).name) || "").join(" ")
          : (byId.get(ch.characterId) && byId.get(ch.characterId).name) || "";
        const hay = `${ch.title || ""} ${names}`;
        return hay.toLowerCase().includes(qLower) || hay.toLocaleLowerCase("tr-TR").includes(qTr);
      })
    : chats;

  if ($("chatHistoryCount")) {
    $("chatHistoryCount").textContent = chats.length ? String(chats.length) : "";
  }

  if (!filtered.length) {
    list.innerHTML = `<div class="muted" style="font-size:11.5px;padding:8px">${escapeHtml(rawQuery ? T("chat_no_match") : T("chat_no_history"))}</div>`;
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

    const c = byId.get(ch.characterId) || { name: T("char_default_label"), color: "#5b8cff" };
    const isGrp = Boolean(ch.isGroup && Array.isArray(ch.characterIds) && ch.characterIds.length >= 2);
    const grpNames = isGrp
      ? ch.characterIds.map((id) => (byId.get(id) && byId.get(id).name) || "").filter(Boolean).join(", ")
      : "";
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
    lbl.textContent = ch.title || T("chat_default_label");
    const sub = document.createElement("span");
    sub.className = "chat-nav-char";
    if (isGrp) {
      sub.innerHTML = `${escapeHtml(grpNames || T("group_label"))} <span class="group-badge">${escapeHtml(T("group_badge_count", { count: ch.characterIds.length }))}</span>`;
    } else {
      sub.textContent = c.name || T("char_default_label");
    }
    textWrap.append(lbl, sub);

    main.append(av, textWrap);

    const actions = document.createElement("div");
    actions.className = "nav-actions";

    const editBtn = document.createElement("button");
    editBtn.className = "nav-edit";
    editBtn.innerHTML = Icons ? Icons.svg("edit", 11) : "✎";
    editBtn.title = T("chat_rename_title");
    const beginRename = (e) => {
      e.stopPropagation();
      if (item.querySelector(".nav-rename-input")) return;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "nav-rename-input";
      inp.value = ch.title || "";
      inp.maxLength = 120;
      let done = false;
      const finish = async (save) => {
        if (done) return;
        done = true;
        const nextTitle = inp.value.trim();
        if (save && nextTitle && nextTitle !== (ch.title || "")) {
          const updated = await window.heyst.renameChat(ch.id, nextTitle);
          if (updated) {
            ch.title = updated.title;
            if (activeChat && activeChat.id === ch.id) {
              activeChat.title = updated.title;
              renderChatHeader();
            }
            showToast("ok", T("chat_renamed_toast"));
          }
        }
        renderChatList();
      };
      inp.onclick = (ev) => ev.stopPropagation();
      inp.ondblclick = (ev) => ev.stopPropagation();
      inp.onkeydown = (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          finish(true);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          finish(false);
        }
      };
      inp.onblur = () => finish(true);
      lbl.replaceWith(inp);
      inp.focus();
      inp.select();
    };
    editBtn.onclick = beginRename;
    lbl.ondblclick = beginRename;

    const del = document.createElement("button");
    del.className = "nav-del";
    del.innerHTML = Icons ? Icons.svg("close", 12) : "✕";
    del.title = T("chat_delete_title");
    del.onclick = async (e) => {
      e.stopPropagation();
      if (isChatBusy()) return;
      await window.heyst.deleteChat(ch.id);
      if (activeChat && activeChat.id === ch.id) {
        activeChat = null;
        activeCharacter = null;
        resetTransientChatUi();
        await window.heyst.saveConfig({ lastChatId: "" });
      }
      await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
      showToast("ok", T("toast_chat_deleted"));
    };

    actions.append(editBtn, del);
    item.appendChild(main);
    item.appendChild(actions);
    item.onclick = async () => {
      if (isChatBusy()) return;
      pendingGroupQueue = [];
      const loaded = await window.heyst.getChat(ch.id);
      if (loaded) {
        resetTransientChatUi();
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
        if (window.heyst && window.heyst.syncGroupSlots) {
          window.heyst.syncGroupSlots(loaded.isGroup ? loaded.id : "").catch(() => {});
        }

  renderCharacterList();
        renderChatList();
        renderChatHeader();
        renderChatStageBackground();
        renderMessages();
        ensureGreetingTranslated(activeChat);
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
  $("cqTagline").textContent = c.tagline || T("js_0051");
  $("cqDesc").textContent = c.description || T("js_0052");
  $("cqChatCount").textContent = charChats.length
    ? T("js_0053", { v0: charChats.length })
    : T("js_0054");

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
  const isGrp = isActiveGroupChat();
  if ($("btnEditGroup")) $("btnEditGroup").classList.toggle("hidden", !isGrp);
  if ($("btnEditChar")) $("btnEditChar").classList.toggle("hidden", isGrp);

  if (isGrp) {
    const parts = getGroupParticipants(activeChat);
    const avWrap = $("chatAvatar");
    avWrap.innerHTML = "";
    avWrap.className = "group-avatar-stack";
    avWrap.style.background = "transparent";
    for (const p of parts.slice(0, 4)) {
      const s = document.createElement("span");
      s.className = "stack-av";
      renderAvatarElement(s, p);
      avWrap.appendChild(s);
    }
    const modeLabelMap = { natural: T("js_0055"), sequential: T("js_0056"), manual: T("group_mode_manual"), random: T("group_mode_random") };
    const modeLabel = modeLabelMap[(activeChat.groupSettings && activeChat.groupSettings.turnOrder) || "natural"] || T("js_0055");
    $("chatCharName").innerHTML = `${escapeHtml(activeChat.title || T("groupChat"))} <span class="exp-badge compact" style="margin-left:6px">${escapeHtml(T("experimental"))}</span>`;
    $("chatCharTag").textContent = `${parts.map((p) => p.name).join(" · ")} (${modeLabel})`;
  } else {
    const avWrap = $("chatAvatar");
    avWrap.className = "avatar circle";
    renderAvatarElement(avWrap, activeCharacter);
    $("chatCharName").textContent = activeCharacter.name;
    $("chatCharTag").textContent = activeCharacter.tagline || "";
  }
  renderGroupSpeakerBar();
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
  let sourceLang = tr.provider === "local" ? (tr.modelLang || "en") : "auto";
  let targetLang = tr.userLang || "tr";

  if (msg.role === "user") {
    if (sw.originalLang === tr.userLang || !sw.originalLang) {
      sourceLang = tr.provider === "local" ? (tr.userLang || "tr") : "auto";
      targetLang = tr.modelLang || "en";
    }
  } else {
    sourceLang = tr.provider === "local" ? (tr.modelLang || "en") : "auto";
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
      protectedNames: getActiveProtectedNames(activeChat),
    });
    if (!activeChat || activeChat.id !== targetChatId) return;
    if (!res || !res.ok) {
      showToast("err", (res && res.error) || T("js_0057"), 3500);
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
    if (!hasActiveRequests() && activeChat && activeChat.id === targetChatId) {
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
    "User";
  const charName = (activeCharacter && activeCharacter.name) || T("char_default_label");

  activeChat.messages.forEach((msg, idx) => {
    const isLast = idx === activeChat.messages.length - 1;
    const isStreamingThis = isMsgStreaming(msg.id);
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
    const speakerChar = msg.role === "user" ? null : getSpeakerCharForMessage(msg);
    if (msg.role === "user") {
      renderAvatarElement(av, activePersona || { name: userName, color: "#3b82f6" });
    } else {
      renderAvatarElement(av, speakerChar || { name: charName, color: "#5b8cff" });
    }
    author.appendChild(av);

    const nameSpan = document.createElement("span");
    nameSpan.textContent = msg.role === "user" ? userName : (speakerChar && speakerChar.name) || charName;
    author.appendChild(nameSpan);

    if (sw.translated) {
      const badge = document.createElement("span");
      badge.className = "tr-badge" + (sw.showTranslated ? "" : " orig");
      badge.textContent = sw.showTranslated ? T("badge_translated", "Çeviri") : T("badge_original", "Orijinal");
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
      prev.disabled = msg.activeSwipe <= 0 || hasActiveRequests();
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
      next.disabled = msg.activeSwipe >= msg.swipes.length - 1 || hasActiveRequests();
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
        btnToggleTr.innerHTML = `${Icons ? Icons.svg("translate", 12) : ""}<span>${escapeHtml(sw.showTranslated ? T("badge_original") : T("badge_translated"))}</span>`;
        btnToggleTr.title = sw.showTranslated ? T("msg_view_original") : T("js_0058");
        btnToggleTr.onclick = async () => {
          updateActiveSwipe(msg, (cur) => ({ ...cur, showTranslated: !cur.showTranslated }));
          await window.heyst.saveChat(activeChat);
          renderMessages(false);
        };
        tools.appendChild(btnToggleTr);

        const btnReTr = document.createElement("button");
        btnReTr.className = "msg-tool";
        btnReTr.innerHTML = isTranslatingThis ? "..." : Icons ? Icons.svg("refresh", 12) : "↻";
        btnReTr.title = T("js_0059");
        btnReTr.disabled = isTranslatingThis;
        btnReTr.onclick = () => translateSingleMessage(msg);
        tools.appendChild(btnReTr);
      } else {
        const btnTr = document.createElement("button");
        btnTr.className = "msg-tool";
        btnTr.innerHTML = isTranslatingThis ? `<span>${escapeHtml(T("msg_translating"))}</span>` : `${Icons ? Icons.svg("translate", 12) : ""}<span>${escapeHtml(T("msg_translate"))}</span>`;
        btnTr.title = T("js_0060");
        btnTr.disabled = isTranslatingThis;
        btnTr.onclick = () => translateSingleMessage(msg);
        tools.appendChild(btnTr);
      }

      // Sohbet Dallandirma (Branch)
      const btnBranch = document.createElement("button");
      btnBranch.className = "msg-tool";
      btnBranch.innerHTML = Icons ? Icons.svg("branch", 12) : T("js_0061");
      btnBranch.title = T("js_0062");
      btnBranch.onclick = async () => {
        if (isChatBusy()) {
          showToast("warn", T("js_0063"));
          return;
        }
        if (translatingMsgIds.size > 0) {
          showToast("warn", T("js_0064"));
          return;
        }
        try {
          const branched = await window.heyst.branchChat(activeChat.id, idx);
          await window.heyst.saveConfig({ lastChatId: branched.id });
          await refreshCharactersAndChats(activeCharacter.id, branched.id);
          showToast("ok", T("js_0065"));
        } catch (err) {
          showToast("err", String(err.message || err), 3200);
        }
      };
      tools.appendChild(btnBranch);

      if (msg.role === "assistant" && isLast && idx > 0) {
        const btnRegen = document.createElement("button");
        btnRegen.className = "msg-tool";
        btnRegen.innerHTML = `${Icons ? Icons.svg("refresh", 12) : ""}<span>${escapeHtml(T("resetBtn"))}</span>`;
        btnRegen.title = T("js_0066");
        btnRegen.onclick = () => regenerateLast();
        tools.appendChild(btnRegen);
      }

      const btnEdit = document.createElement("button");
      btnEdit.className = "msg-tool";
      btnEdit.innerHTML = Icons ? Icons.svg("edit", 12) : T("editBtn");
      btnEdit.title = T("editBtn");
      btnEdit.onclick = () => {
        editingMsgId = msg.id;
        renderMessages(false);
      };
      tools.appendChild(btnEdit);

      const btnCopy = document.createElement("button");
      btnCopy.className = "msg-tool";
      btnCopy.innerHTML = Icons ? Icons.svg("copy", 12) : T("msg_copy");
      btnCopy.title = T("msg_copy");
      btnCopy.onclick = () => {
        navigator.clipboard.writeText(getDisplayText(msg));
        showToast("ok", T("js_0067"));
      };
      tools.appendChild(btnCopy);

      const btnDel = document.createElement("button");
      btnDel.className = "msg-tool danger";
      btnDel.innerHTML = Icons ? Icons.svg("trash", 12) : T("ui_0160");
      btnDel.title = T("ui_0160");
      btnDel.onclick = async () => {
        if (isChatBusy()) return;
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
      btnCancel.textContent = T("cancel");
      btnCancel.onclick = () => {
        editingMsgId = null;
        renderMessages(false);
      };
      const btnSave = document.createElement("button");
      btnSave.className = "btn sm primary";
      btnSave.textContent = T("ui_0170");
      btnSave.onclick = async () => {
        updateActiveSwipe(msg, (cur) => ({
          ...cur,
          original: ta.value,
          translated: "",
          showTranslated: false,
          modelEn: "",
        }));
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
        formatRoleplayText(getDisplayText(msg), isStreamingThis) +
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
    if (textEl) textEl.textContent = T("js_0068", { v0: maxCtx });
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
    lastContextTrimmedCount > 0 ? ` · ${T("ctx_trimmed", { count: lastContextTrimmedCount })}` : "";
  if (textEl) textEl.textContent = T("ctx_meter", { used: approx, max: maxCtx, pct }) + trimSuffix;
  if (fillEl) {
    fillEl.style.width = `${pct}%`;
    fillEl.className = "ctx-fill " + (pct >= 85 ? "err" : pct >= 60 ? "warn" : "ok");
  }
}

// --- Mesaj Gonderme, Yeniden Uretme, Devam Et ---
function buildHistoryPayload(excludeLastAssistant = false, excludeMsgIds = null) {
  const msgs = activeChat ? activeChat.messages : [];
  let slice = excludeLastAssistant ? msgs.slice(0, -1) : msgs;
  if (excludeMsgIds && excludeMsgIds.size > 0) {
    slice = slice.filter((m) => m && !excludeMsgIds.has(m.id));
  }
  const isGrp = isActiveGroupChat();
  const userName =
    (activePersona && activePersona.name) ||
    (appState && appState.config && appState.config.general.userName) ||
    "User";
  return slice.map((m) => {
    const item = {
      msgId: m.id,
      role: m.role,
      content: getModelText(m),
    };
    if (isGrp) {
      if (m.role === "user") {
        item.speakerName = userName;
      } else {
        const sp = getSpeakerCharForMessage(m);
        if (sp && sp.name) item.speakerName = sp.name;
      }
    }
    return item;
  });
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
  if (isChatBusy() || !activeChat) return;
  const input = $("msgInput");
  const text = input.value.trim();
  if (!text) return;

  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }

  isSendingMessage = true;
  editingMsgId = null;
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
      $("speedMeter").textContent = T("js_0069");
      const trRes = await window.heyst.translateText({
        text,
        sourceLang: tr.provider === "local" ? tr.userLang : "auto",
        targetLang: tr.modelLang,
        protectedNames: getActiveProtectedNames(activeChat),
      });
      if (!activeChat || activeChat.id !== targetChatId) return;
      if (trRes && trRes.ok && trRes.text) {
        userSwipe.translated = trRes.text;
      } else {
        showToast(
          "warn",
          T("js_0070", { v0: (trRes && trRes.error) || "" }),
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

    const isGrp = isActiveGroupChat();
    const grpMode = isGrp ? ((activeChat.groupSettings && activeChat.groupSettings.turnOrder) || "sequential") : "";

    if (activeChat.messages.length <= 1 && !isGrp) {
      activeChat.title = text.slice(0, 42) + (text.length > 42 ? "..." : "");
    }

    // Grup manuel modda kullanici mesajini ekle ve secim yapilmasini bekle
    if (isGrp && grpMode === "manual") {
      activeChat.messages.push(userMsg);
      await window.heyst.saveChat(activeChat);
      chats = await window.heyst.listChats("");
      renderChatList();
      renderMessages(true);
      renderGroupSpeakerBar();
      showToast("ok", T("js_0071"));
      return;
    }

    let speakerIds;
    if (isGrp) {
      const gs = activeChat.groupSettings || {};
      const repliesMode = gs.repliesPerTurn || "smart";
      let routedByDirector = null;
      if (grpMode === "natural" && isDirectorReadyFor("routeGroupSpeakers")) {
        let lastSpeakerId = "";
        let lastSpeakerStreak = 0;
        for (let i = (activeChat.messages || []).length - 1; i >= 0; i--) {
          const m = activeChat.messages[i];
          if (!m || m.role !== "assistant" || !m.characterId) continue;
          if (!lastSpeakerId) {
            lastSpeakerId = m.characterId;
            lastSpeakerStreak = 1;
          } else if (m.characterId === lastSpeakerId) {
            lastSpeakerStreak += 1;
          } else {
            break;
          }
        }
        const recentHistory = [
          ...buildHistoryPayload(false),
          {
            role: "user",
            speakerName: (activePersona && activePersona.name) || (appState.config && appState.config.general && appState.config.general.userName) || "User",
            content: userSwipe.translated || text,
          },
        ].slice(-4);
        const dirRoute = await window.heyst.routeGroupSpeakersDirector({
          participants: getGroupParticipants(activeChat),
          recentMessages: recentHistory,
          repliesMode,
          userName: (activePersona && activePersona.name) || (appState.config && appState.config.general && appState.config.general.userName) || "User",
          scenario: gs.scenario || "",
          lastSpeakerId,
          lastSpeakerStreak,
          latestUserText: `${text} ${userSwipe.translated || ""}`.trim(),
        });
        if (dirRoute && dirRoute.ok && Array.isArray(dirRoute.speakerIds) && dirRoute.speakerIds.length > 0) {
          routedByDirector = dirRoute.speakerIds;
          const parts = getGroupParticipants(activeChat);
          const lastIdx = parts.findIndex((p) => p.id === routedByDirector[routedByDirector.length - 1]);
          if (lastIdx >= 0 && activeChat.groupSettings) {
            activeChat.groupSettings.nextIndex = (lastIdx + 1) % parts.length;
          }
        }
      }
      speakerIds = routedByDirector || pickGroupSpeakersForMessage(text, userSwipe.translated || "", true);
    } else {
      speakerIds = [activeCharacter ? activeCharacter.id : ""];
    }
    const useParallel = Boolean(
      isGrp &&
        activeChat.groupSettings &&
        activeChat.groupSettings.parallelReplies &&
        speakerIds.length > 1
    );

    if (useParallel) {
      pendingGroupQueue = [];
      const now = Date.now();
      const parts = getGroupParticipants(activeChat);
      const aiMsgs = [];
      const jobs = [];
      speakerIds.forEach((sid, idx) => {
        const spChar = parts.find((p) => p.id === sid) || activeCharacter;
        const aiMsg = {
          id: `m_${now}_a_${idx}`,
          role: "assistant",
          characterId: spChar ? spChar.id : undefined,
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
          createdAt: now + idx,
          meta: {},
        };
        const reqId = `req_${now}_${idx}`;
        aiMsgs.push(aiMsg);
        activeRequests.set(reqId, { requestId: reqId, msgId: aiMsg.id, swipeIndex: 0, mode: "chat", baseText: "" });
        jobs.push({ reqId, speakerChar: spChar });
      });

      activeChat.messages.push(userMsg, ...aiMsgs);
      await saveChatSerialized(activeChat);
      chats = await window.heyst.listChats("");
      renderChatList();
      renderGroupSpeakerBar();
      renderMessages(true);

      const excludeSet = new Set(aiMsgs.map((m) => m.id));
      const sharedHistory = buildHistoryPayload(false, excludeSet);

      await Promise.all(
        jobs.map(({ reqId, speakerChar }) =>
          dispatchSendChat({
            requestId: reqId,
            chatId: activeChat.id,
            character: speakerChar,
            characterId: speakerChar ? speakerChar.id : "",
            messages: sharedHistory,
            authorsNote: activeChat.authorsNote,
            memorySummary: activeChat.memorySummary,
            mode: "chat",
            allowConcurrent: true,
          })
        )
      );
      return;
    }

    const firstSpeakerId = speakerIds[0] || (activeCharacter ? activeCharacter.id : "");
    pendingGroupQueue = isGrp ? speakerIds.slice(1) : [];

    const speakerChar = isGrp
      ? (getGroupParticipants(activeChat).find((p) => p.id === firstSpeakerId) || activeCharacter)
      : activeCharacter;

    const aiMsg = {
      id: `m_${Date.now()}_a`,
      role: "assistant",
      characterId: isGrp && speakerChar ? speakerChar.id : undefined,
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

    activeChat.messages.push(userMsg, aiMsg);
    await saveChatSerialized(activeChat);
    chats = await window.heyst.listChats("");
    renderChatList();
    if (isGrp) renderGroupSpeakerBar();

    const requestId = `req_${Date.now()}`;
    activeRequests.set(requestId, { requestId, msgId: aiMsg.id, swipeIndex: 0, mode: "chat", baseText: "" });
    renderMessages(true);

    await dispatchSendChat({
      requestId,
      chatId: activeChat.id,
      character: speakerChar,
      characterId: speakerChar ? speakerChar.id : "",
      messages: buildHistoryPayload(true),
      authorsNote: activeChat.authorsNote,
      memorySummary: activeChat.memorySummary,
      mode: "chat",
    });
  } finally {
    isSendingMessage = false;
    if (!hasActiveRequests() && $("speedMeter") && $("speedMeter").textContent === T("js_0069")) {
      $("speedMeter").textContent = "";
    }
  }
}

async function regenerateLast() {
  if (isChatBusy() || !activeChat || activeChat.messages.length === 0) return;
  const last = activeChat.messages[activeChat.messages.length - 1];
  if (last.role !== "assistant") return;
  editingMsgId = null;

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
  activeRequests.set(requestId, {
    requestId,
    msgId: last.id,
    swipeIndex: last.activeSwipe,
    mode: "chat",
    baseText: "",
  });
  renderMessages(true);

  const speakerChar = isActiveGroupChat() ? getSpeakerCharForMessage(last) : activeCharacter;
  await dispatchSendChat({
    requestId,
    chatId: activeChat.id,
    character: speakerChar,
    characterId: speakerChar ? speakerChar.id : "",
    messages: buildHistoryPayload(true),
    authorsNote: activeChat.authorsNote,
    memorySummary: activeChat.memorySummary,
    mode: "chat",
  });
}

async function continueLast() {
  if (isChatBusy() || !activeChat || activeChat.messages.length === 0) return;
  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }
  editingMsgId = null;

  const tr = getTranslationConfig();
  let last = activeChat.messages[activeChat.messages.length - 1];
  const wasNewAssistant = last.role !== "assistant";
  if (wasNewAssistant) {
    const nextChar = isActiveGroupChat()
      ? (getGroupParticipants(activeChat).find((p) => p.id === getNextGroupSpeakerId(true)) || activeCharacter)
      : activeCharacter;
    const aiMsg = {
      id: `m_${Date.now()}_a`,
      role: "assistant",
      characterId: isActiveGroupChat() && nextChar ? nextChar.id : undefined,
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

  const speakerChar = isActiveGroupChat() ? getSpeakerCharForMessage(last) : activeCharacter;
  const reqMode = wasNewAssistant ? "chat" : "continue";
  const baseText = wasNewAssistant ? "" : getActiveSwipe(last).original;
  const requestId = `req_${Date.now()}`;
  activeRequests.set(requestId, {
    requestId,
    msgId: last.id,
    swipeIndex: last.activeSwipe || 0,
    mode: reqMode,
    baseText,
  });
  renderMessages(true);

  await dispatchSendChat({
    requestId,
    chatId: activeChat.id,
    character: speakerChar,
    characterId: speakerChar ? speakerChar.id : "",
    messages: buildHistoryPayload(wasNewAssistant),
    authorsNote: activeChat.authorsNote,
    memorySummary: activeChat.memorySummary,
    mode: reqMode,
  });
}

// --- Kart Ice / Disa Aktarim ---
async function handleCardImportResult(res) {
  if (!res || res.canceled) return;
  if (!res.ok) {
    showToast("err", res.error || T("js_0072"), 3800);
    return;
  }
  const ch = res.character;
  $("charModal").classList.add("hidden");
  await touchRecentCharacter(ch.id);
  await refreshCharactersAndChats(ch.id, activeChat ? activeChat.id : null);
  const loreNote = res.importedLoreCount ? T("js_0073", { v0: res.importedLoreCount }) : "";
  showToast("ok", T("js_0074", { v0: ch.name, v1: loreNote }), 3200);
}

function askCardImportMode(cardName, currentCharName) {
  const modal = $("cardImportModeModal");
  const desc = $("cardImportModeDesc");
  const btnReplace = $("btnCardImportReplace");
  const btnNew = $("btnCardImportCreateNew");
  const btnCancel = $("btnCancelCardImportMode");
  const btnClose = $("btnCloseCardImportMode");
  if (!modal || !btnReplace || !btnNew || !btnCancel || !btnClose) {
    return Promise.resolve("replace");
  }
  if (desc) {
    desc.textContent = T("card_import_mode_desc", {
      card: cardName || T("store_unnamed_char"),
      current: currentCharName || T("store_unnamed_char"),
    });
  }
  return new Promise((resolve) => {
    const finish = (choice) => {
      modal.classList.add("hidden");
      btnReplace.removeEventListener("click", onReplace);
      btnNew.removeEventListener("click", onNew);
      btnCancel.removeEventListener("click", onCancel);
      btnClose.removeEventListener("click", onCancel);
      resolve(choice);
    };
    const onReplace = () => finish("replace");
    const onNew = () => finish("new");
    const onCancel = () => finish(null);
    btnReplace.addEventListener("click", onReplace);
    btnNew.addEventListener("click", onNew);
    btnCancel.addEventListener("click", onCancel);
    btnClose.addEventListener("click", onCancel);
    modal.classList.remove("hidden");
  });
}

async function applyParsedCardToCharModal(parsed) {
  if (!parsed || !parsed.character) return;
  const c = parsed.character;
  $("ceName").value = c.name || "";
  $("ceTagline").value = c.tagline || "";
  $("ceTags").value = Array.isArray(c.tags) ? c.tags.join(", ") : "";
  $("ceDesc").value = c.description || "";
  $("cePers").value = c.personality || "";
  $("ceScen").value = c.scenario || "";
  $("ceFirst").value = c.firstMessage || "";
  $("ceSysPrompt").value = c.systemPrompt || "";
  if ($("ceMesExample")) $("ceMesExample").value = c.mesExample || "";
  if ($("cePostHistory")) $("cePostHistory").value = c.postHistoryInstructions || "";
  if ($("ceCreatorNotes")) $("ceCreatorNotes").value = c.creatorNotes || "";
  renderAltGreetingsEditor(Array.isArray(c.alternateGreetings) ? c.alternateGreetings : []);
  updateCharAdvBadge();
  pendingCardImportMeta = {
    creator: c.creator || "",
    creatorNotes: c.creatorNotes || "",
    mesExample: c.mesExample || "",
    postHistoryInstructions: c.postHistoryInstructions || "",
    alternateGreetings: Array.isArray(c.alternateGreetings) ? c.alternateGreetings : [],
    loreEntries: Array.isArray(parsed.loreEntries) ? parsed.loreEntries : [],
  };

  if (parsed.isPng && parsed.avatarDataUrl) {
    const savedAvatar = await window.heyst.saveAvatarPair({
      kind: "char",
      originalDataUrl: parsed.avatarDataUrl,
      thumbDataUrl: "",
    });
    if (savedAvatar && savedAvatar.ok) {
      charAvatarDraft = {
        avatar: savedAvatar.avatar || "",
        avatarUrl: savedAvatar.avatarUrl || "",
        avatarThumb: "",
        avatarThumbUrl: "",
        avatarCrop: null,
        color: charAvatarDraft.color || "",
      };
      $("ceAvatar").value = savedAvatar.avatar || "";
      $("ceAvatarThumb").value = "";
    }
    updateCharAvatarPreviews();
    refreshCharBgUI();
  } else {
    updateCharAvatarPreviews();
  }

  showToast("ok", T("card_import_filled_toast", { name: c.name || "" }), 3200);
}

async function handleDroppedCardFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.(png|json)$/i.test(f.name));
  if (!files.length) {
    showToast("warn", T("js_0075"));
    return;
  }
  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      const b64 = arrayBufferToBase64(buf);
      const res = await window.heyst.importCardBuffer({ fileName: file.name, data: b64 });
      await handleCardImportResult(res);
    } catch (err) {
      showToast("err", T("js_0076", { v0: file.name, v1: err.message || err }), 3800);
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
    renderMainRecommendedModelsInSettings();
  } catch (err) {
    showModalNotice("err", T("js_0077", { v0: err.message || err }));
  }
}

async function startRecommendedDownload(item) {
  if (!item || resolvingRecIds.has(item.id)) return;
  showModalNotice("", "");
  resolvingRecIds.add(item.id);
  renderRecommendedModels();
  renderMainRecommendedModelsInSettings();
  try {
    const res = await window.heyst.downloadRecommendedModel({
      itemId: item.id,
      modelsDir: $("modelsDirInput").value.trim() || "models",
    });
    if (!res || !res.ok) {
      showModalNotice("err", (res && res.error) || T("js_0078"));
      return;
    }
    if (res.enqueueResult && res.enqueueResult.alreadyExists) {
      await refreshLocalModels();
      showModalNotice("ok", T("model_already_exists", { name: res.enqueueResult.fileName }));
    } else if (res.file) {
      showToast("ok", T("js_0079", { v0: res.file.fileName }));
    }
  } catch (err) {
    showModalNotice("err", String(err.message || err));
  } finally {
    resolvingRecIds.delete(item.id);
    renderRecommendedModels();
    renderMainRecommendedModelsInSettings();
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
      gpuSummary.textContent = T("js_0080", { v0: gb, v1: tierTxt });
    } else {
      gpuSummary.textContent = T("js_0081");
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
    list.innerHTML = `<div class="muted" style="font-size:12px;padding:8px">${escapeHtml(T("empty_rec_filter"))}</div>`;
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
      span.textContent = localizeRecTag(tg);
      tags.appendChild(span);
    }

    const desc = document.createElement("div");
    desc.className = "rec-card-desc";
    desc.textContent = item.descKey ? T(item.descKey, item.desc) : item.desc;

    const meta = document.createElement("div");
    meta.className = "rec-meta-row";
    const sizeSpan = document.createElement("span");
    sizeSpan.textContent = `~${fmtSize(item.approxBytes)}`;
    const fitSpan = document.createElement("span");
    const fitLevel = (item.fit && item.fit.level) || "unknown";
    fitSpan.className =
      fitLevel === "good" ? "fit-good" : fitLevel === "tight" ? "fit-tight" : fitLevel === "over" ? "fit-over" : "";
    fitSpan.textContent = getVramFitLabel(item.fit);
    meta.append(sizeSpan, fitSpan);

    const actions = document.createElement("div");
    actions.className = "rec-actions";

    const q = findQueueForRecommended(item);
    const local = findLocalModelForRecommended(item);
    const isResolving = resolvingRecIds.has(item.id);

    if (q) {
      if (q.status === "downloading" || q.status === "verifying" || q.status === "paused") {
        actions.appendChild(createProgressRing(q.percent, q.status, true, q.id));
      }
      appendQueueControls(actions, q);
    } else if (local) {
      const tag = document.createElement("span");
      tag.className = "tag tag-ok";
      tag.textContent = T("js_0082");
      const btnUse = document.createElement("button");
      btnUse.className = "btn sm primary";
      btnUse.textContent = T("js_0083");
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
        ? T("js_0084")
        : downloadQueue.length > 0
        ? T("js_0085")
        : T("js_0086");
      btnDl.onclick = () => startRecommendedDownload(item);
      actions.appendChild(btnDl);
    }

    const btnVers = document.createElement("button");
    btnVers.className = "btn sm";
    btnVers.textContent = T("js_0087");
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
    bP.textContent = T("dl_pause");
    bP.onclick = () => window.heyst.pauseDownload(q.id);
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = T("cancel");
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(bP, bC);
  } else if (q.status === "verifying") {
    const tag = document.createElement("span");
    tag.className = "tag tag-ok";
    tag.textContent = T("js_0088");
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = T("cancel");
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(tag, bC);
  } else if (q.status === "queued") {
    const tag = document.createElement("span");
    tag.className = "tag tag-queue";
    tag.textContent = T("js_0089", { v0: q.queueIndex });
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = T("cancel");
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(tag, bC);
  } else if (q.status === "paused") {
    const bR = document.createElement("button");
    bR.className = "btn sm primary";
    bR.textContent = T("continueBtn");
    bR.onclick = () => window.heyst.resumeDownload(q.id);
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = T("cancel");
    bC.onclick = () => window.heyst.cancelDownload(q.id);
    container.append(bR, bC);
  } else {
    const bR = document.createElement("button");
    bR.className = "btn sm primary";
    bR.textContent = T("dl_retry");
    bR.onclick = () => window.heyst.resumeDownload(q.id);
    const bC = document.createElement("button");
    bC.className = "btn sm danger";
    bC.textContent = T("ui_0107");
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
  if (queued) parts.push(T("js_0090", { v0: queued }));
  if (paused) parts.push(T("js_0091", { v0: paused }));
  $("queueSummary").textContent = parts.join(" · ");

  const order = { downloading: 0, verifying: 0, queued: 1, paused: 2, error: 3 };
  const sorted = [...downloadQueue].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

  for (const q of sorted) {
    const row = document.createElement("div");
    row.className = "list-item";
    const left = document.createElement("div");
    left.className = "list-left";
    if (q.status === "downloading" || q.status === "verifying" || q.status === "paused") {
      left.appendChild(createProgressRing(q.percent, q.status, false, q.id));
    }
    const text = document.createElement("div");
    text.className = "list-text";
    const nm = document.createElement("div");
    nm.className = "list-name";
    nm.textContent = q.fileName;
    const meta = document.createElement("div");
    meta.className = "list-meta";
    if (q.status === "downloading") {
      meta.dataset.dlMetaId = q.id;
      meta.dataset.dlMetaKind = "queue";
      const sp = fmtSpeed(q.speedBps);
      meta.textContent = T("js_0092", { v0: fmtSize(q.downloaded), v1: fmtSize(q.total), v2: sp ? " · " + sp : "" });
    } else if (q.status === "verifying") {
      meta.textContent = T("js_0093");
    } else if (q.status === "queued") {
      meta.textContent = T("js_0094", { v0: q.queueIndex, v1: fmtSize(q.total) });
    } else if (q.status === "paused") {
      meta.textContent = T("js_0095", { v0: fmtSize(q.downloaded), v1: fmtSize(q.total) });
    } else {
      meta.textContent = T("dl_error_prefix", { error: q.error });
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
    box.innerHTML = `<div class="list-item"><span class="muted">${escapeHtml(T("empty_local_models"))}</span></div>`;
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
      metaParts.push(m.ggufMeta.hasJinjaTemplate ? "Jinja" : T("js_0096"));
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
      pTag.title = T("js_0097");
      pTag.textContent = T("profile_badge");
      right.appendChild(pTag);
    }

    const isLoaded = appState && appState.llmRunning && loadedPath.toLowerCase() === m.path.toLowerCase();
    if (isLoaded) {
      const tag = document.createElement("span");
      tag.className = "tag tag-ok";
      tag.textContent = T("js_0098");
      right.appendChild(tag);
    } else {
      const btn = document.createElement("button");
      btn.className = "btn sm primary";
      btn.textContent = activePath.toLowerCase() === m.path.toLowerCase() ? T("btn_start") : T("js_0099");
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
      left.appendChild(createProgressRing(qState.percent, qState.status, false, qState.id));
    }
    const text = document.createElement("div");
    text.className = "list-text";
    text.innerHTML = `<div class="list-name">${escapeHtml(item.id)}</div><div class="list-meta">${escapeHtml(T("hf_meta_stats", { downloads: item.downloads.toLocaleString(getUiLocaleTag()), likes: item.likes.toLocaleString(getUiLocaleTag()) }))}</div>`;
    left.appendChild(text);

    const right = document.createElement("div");
    right.className = "list-right";
    if (qState && qState.status === "queued") {
      const tag = document.createElement("span");
      tag.className = "tag tag-queue";
      tag.textContent = T("js_0089", { v0: qState.queueIndex });
      right.appendChild(tag);
    }
    const btn = document.createElement("button");
    btn.className = "btn sm";
    btn.textContent = T("js_0100");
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
    container.innerHTML = `<div class="list-item"><span class="muted">${escapeHtml(T("empty_repo_gguf"))}</span></div>`;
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
      left.appendChild(createProgressRing(q.percent, q.status, false, q.id));
    }

    const text = document.createElement("div");
    text.className = "list-text";
    const title = document.createElement("div");
    title.className = "list-name";
    title.textContent = f.fileName;
    const meta = document.createElement("div");
    meta.className = "list-meta";

    if (q && q.status === "downloading") {
      meta.dataset.dlMetaId = q.id;
      meta.dataset.dlMetaKind = "file";
      const sp = fmtSpeed(q.speedBps);
      meta.textContent = `${fmtSize(q.downloaded)} / ${fmtSize(q.total || f.size)}${sp ? " · " + sp : ""}`;
    } else if (q && q.status === "paused") {
      meta.textContent = T("js_0095", { v0: fmtSize(q.downloaded), v1: fmtSize(q.total || f.size) });
    } else {
      const fitCls = f.fit.level === "good" ? "fit-good" : f.fit.level === "tight" ? "fit-tight" : f.fit.level === "over" ? "fit-over" : "";
      meta.innerHTML = `${fmtSize(f.size)} · <span class="${fitCls}">${escapeHtml(getVramFitLabel(f.fit))}</span>`;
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
      tag.textContent = T("js_0082");
      const btnUse = document.createElement("button");
      btnUse.className = "btn sm";
      btnUse.textContent = T("js_0083");
      btnUse.onclick = async () => {
        $("modelsModal").classList.add("hidden");
        await window.heyst.startModel(local.path);
      };
      right.append(tag, btnUse);
    } else {
      const btn = document.createElement("button");
      btn.className = "btn sm primary";
      btn.textContent = downloadQueue.length > 0 ? T("js_0085") : T("js_0086");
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
  renderMainModelSelect();
  renderMainRecommendedModelsInSettings();
  renderDirectorModelSelect();
  renderDirectorRecommendedModels();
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
  await refreshDirectorRecommendedModels();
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
  box.innerHTML = `<div class="list-item"><span class="muted">${escapeHtml(T("hf_searching"))}</span></div>`;

  const res = await window.heyst.hfSearch(q);
  if (!res.ok) {
    box.classList.add("hidden");
    return showModalNotice("err", res.error);
  }
  if (!res.items.length) {
    box.innerHTML = `<div class="list-item"><span class="muted">${escapeHtml(T("hf_no_match"))}</span></div>`;
    return;
  }
  currentHfRepos = res.items;
  renderHfRepos();
}

async function loadRepoFiles(repoId, targetEl, kind) {
  showModalNotice("", "");
  targetEl.classList.remove("hidden");
  targetEl.innerHTML = `<div class="list-item"><span class="muted">${escapeHtml(T("hf_listing_files"))}</span></div>`;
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
  if (!res.ok) return showModalNotice("err", res.error || T("js_0078"));
  if (res.alreadyExists) {
    await refreshLocalModels();
    showModalNotice("ok", T("model_already_exists", { name: res.fileName }));
  } else {
    showToast("ok", T("js_0079", { v0: res.fileName || f.fileName || "" }));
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
    $("bakStatProfiles").textContent = T("js_0101", { v0: stats.modelProfiles || 0 });
    $("bakStatChars").textContent = T("backup_stat_chars_full", { chars: stats.characters || 0, chats: stats.chats || 0, avatars: stats.avatars || 0, bgs: stats.backgrounds || 0 });
    $("bakStatPersonas").textContent = T("js_0102", { v0: stats.personas || 0, v1: stats.loreEntries || 0 });
  } catch {}
}

function openBackupModal(tab = "create") {
  inspectedBackup = null;
  $("restorePreview").classList.add("hidden");
  $("restoreFileLabel").textContent = T("ui_0292");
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
  const dateTxt = info.createdAt ? new Date(info.createdAt).toLocaleString(getUiLocaleTag()) : "-";
  $("restoreMetaInfo").textContent = `${dateTxt} · ${fmtSize(info.fileSize)} · HeyST v${info.appVersion || "1.0.0"}`;

  const counts = info.counts || {};
  const setModRow = (key, wrapId, chkId, statId, presentText) => {
    const present = Boolean(info.modules && info.modules[key]);
    $(wrapId).classList.toggle("disabled", !present);
    $(chkId).disabled = !present;
    $(chkId).checked = present;
    $(statId).textContent = present ? presentText : T("js_0103");
  };

  setModRow("settings", "resWrapSettings", "resModSettings", "resStatSettings", T("js_0104"));
  setModRow("modelProfiles", "resWrapProfiles", "resModProfiles", "resStatProfiles", T("js_0101", { v0: counts.modelProfiles || 0 }));
  setModRow(
    "charactersAndChats",
    "resWrapChars",
    "resModChars",
    "resStatChars",
    T("backup_stat_chars_short", { chars: counts.characters || 0, chats: counts.chats || 0 })
  );
  setModRow(
    "personasAndLore",
    "resWrapPersonas",
    "resModPersonas",
    "resStatPersonas",
    T("js_0102", { v0: counts.personas || 0, v1: counts.loreEntries || 0 })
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

function renderAltGreetingsEditor(list = []) {
  const container = $("ceAltGreetingsList");
  if (!container) return;
  container.innerHTML = "";
  const items = Array.isArray(list) ? list : [];
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.style.fontSize = "11px";
    empty.textContent = T("char_alt_greetings_empty");
    container.appendChild(empty);
    return;
  }
  items.forEach((text, idx) => {
    const row = document.createElement("div");
    row.className = "alt-greeting-row";

    const head = document.createElement("div");
    head.className = "alt-greeting-head";

    const lbl = document.createElement("span");
    lbl.textContent = `#${idx + 1}`;
    head.appendChild(lbl);

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "btn sm danger";
    btnDel.textContent = T("char_alt_greeting_delete");
    btnDel.onclick = () => {
      const next = collectAltGreetingsFromEditorRaw();
      next.splice(idx, 1);
      renderAltGreetingsEditor(next);
      updateCharAdvBadge();
    };
    head.appendChild(btnDel);

    const ta = document.createElement("textarea");
    ta.rows = 2;
    ta.value = String(text || "");
    ta.placeholder = T("char_alt_greeting_ph");
    ta.addEventListener("input", updateCharAdvBadge);

    row.appendChild(head);
    row.appendChild(ta);
    container.appendChild(row);
  });
}

function collectAltGreetingsFromEditorRaw() {
  const container = $("ceAltGreetingsList");
  if (!container) return [];
  return Array.from(container.querySelectorAll("textarea")).map((ta) => String(ta.value || ""));
}

function collectAltGreetingsFromEditor() {
  return collectAltGreetingsFromEditorRaw()
    .map((s) => s.trim())
    .filter(Boolean);
}

function updateCharAdvBadge() {
  const badge = $("ceAdvBadge");
  if (!badge) return;
  let filled = 0;
  if (collectAltGreetingsFromEditor().length > 0) filled++;
  if ($("ceMesExample") && $("ceMesExample").value.trim()) filled++;
  if ($("cePostHistory") && $("cePostHistory").value.trim()) filled++;
  if ($("ceCreatorNotes") && $("ceCreatorNotes").value.trim()) filled++;
  if (filled > 0) {
    badge.textContent = `${filled}/4`;
    badge.classList.remove("hidden");
  } else {
    badge.textContent = "";
    badge.classList.add("hidden");
  }
}

function openCharModal(charObj = null) {
  pendingCardImportMeta = null;
  $("charModalTitle").textContent = charObj ? T("char_modal_edit") : T("char_modal_new");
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
  if ($("ceMesExample")) $("ceMesExample").value = charObj ? charObj.mesExample || "" : "";
  if ($("cePostHistory")) $("cePostHistory").value = charObj ? charObj.postHistoryInstructions || "" : "";
  if ($("ceCreatorNotes")) $("ceCreatorNotes").value = charObj ? charObj.creatorNotes || "" : "";
  renderAltGreetingsEditor(charObj && Array.isArray(charObj.alternateGreetings) ? charObj.alternateGreetings : []);
  if ($("ceAdvancedDetails")) $("ceAdvancedDetails").open = false;
  updateCharAdvBadge();
  const defAn = (charObj && charObj.defaultAuthorsNote) || { text: "", depth: 2 };
  $("ceDefaultAnText").value = defAn.text || "";
  $("ceDefaultAnDepth").value = Number.isFinite(Number(defAn.depth)) ? Number(defAn.depth) : 2;
  charAvatarDraft = {
    avatar: charObj ? charObj.avatar || "" : "",
    avatarUrl: charObj ? charObj.avatarUrl || "" : "",
    avatarThumb: charObj ? charObj.avatarThumb || "" : "",
    avatarThumbUrl: charObj ? charObj.avatarThumbUrl || "" : "",
    avatarCrop: charObj ? charObj.avatarCrop || null : null,
    color: (charObj && charObj.color) || "",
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
  $("btnSaveChar").textContent = charObj && charObj.isPackInstance ? T("char_save_as_new") : T("ui_0170");
  $("charModalTitle").textContent = charObj
    ? (charObj.isPackInstance ? T("char_modal_customize_pack") : T("js_0105"))
    : T("char_modal_new");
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
  $("btnClosePackPreview").onclick = () => $("packPreviewModal").classList.add("hidden");
  $("ppGreetPrev").onclick = () => {
    previewGreetingIdx = Math.max(0, previewGreetingIdx - 1);
    renderPackPreview();
  };
  $("ppGreetNext").onclick = () => {
    previewGreetingIdx += 1;
    renderPackPreview();
  };
  $("btnPackAddOnly").onclick = () => {
    if (previewPackId) installPackAction(previewPackId, "en", false, true);
  };
  $("btnPackAddAndChat").onclick = () => {
    if (previewPackId) installPackAction(previewPackId, "en", true, false);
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
    if (isChatBusy() || !charQuickTargetId) return;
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
    if (isChatBusy() || !charQuickTargetId) return;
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
        title: T("js_0106"),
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
        if (!savedPair || !savedPair.ok) return showToast("err", T("err_avatar_save"));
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
    const res = await window.heyst.pickImageData({ title: T("js_0107") });
    if (!res || !res.ok) return;
    const cropped = await Cropper.openAvatarCropper({
      dataUrl: res.dataUrl,
      initialCrop: pvDraft.avatarCrop,
      title: T("js_0106"),
    });
    if (!cropped) return;
    const savedPair = await window.heyst.saveAvatarPair({
      kind: "char",
      originalDataUrl: res.dataUrl,
      thumbDataUrl: cropped.thumbDataUrl,
    });
    if (!savedPair || !savedPair.ok) return showToast("err", T("err_avatar_save"));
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
    if (!dataUrl) return showToast("err", T("js_0108"));
    const cropped = await Cropper.openAvatarCropper({
      dataUrl,
      initialCrop: pvDraft.avatarCrop,
      title: T("js_0106"),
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
    if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0109"));
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    if (!$("packPreviewModal").classList.contains("hidden") && previewPackId === pvPackId) {
      renderPackPreview();
    }
    pvDraft.hasUserOverride = true;
    refreshPackVisualModalUI();
    const extra = res.updatedChars ? T("js_0110", { v0: res.updatedChars }) : "";
    showToast("ok", T("js_0111", { v0: extra }));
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
    if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0112"));
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    if (!$("packPreviewModal").classList.contains("hidden") && previewPackId === pvPackId) {
      renderPackPreview();
    }
    openPackVisualModal(pvPackId);
    showToast("ok", T("js_0113"));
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
    if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0114"), 4200);
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    if (!$("packPreviewModal").classList.contains("hidden") && previewPackId === pvPackId) {
      renderPackPreview();
    }
    openPackVisualModal(pvPackId);
    showToast("ok", T("js_0115"));
  };

  $("btnResetCharToPackDefault").onclick = async () => {
    const id = $("ceId").value;
    const ch = characters.find((x) => x.id === id);
    if (!ch || !ch.sourcePackId) return;
    await refreshRoleplayPacks();
    const pack = roleplayPacks.find((p) => p.id === ch.sourcePackId);
    if (!pack || !pack.defaultVisuals) {
      return showToast("warn", T("js_0116"));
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
    if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0112"));
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    const updated = characters.find((x) => x.id === id);
    if (updated) openCharModal(updated);
    showToast("ok", T("js_0117"));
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
      if (hasOpenModal()) return;
      e.preventDefault();
      const s = $("chatSearchInput");
      if (s) { s.focus(); s.select(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && keyLower === "f") {
      if (hasOpenModal() || showcaseOpen) return;
      if (activeChat) {
        e.preventDefault();
        openMsgSearch();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && keyLower === "n") {
      if (hasOpenModal()) return;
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
      "cardImportModeModal",
      "avatarGalleryModal",
      "packVisualModal",
      "charQuickModal",
      "packPreviewModal",
      "loreModal",
      "personaModal",
      "charModal",
      "backupModal",
      "modelsModal",
      "newChatModal",
      "groupChatModal",
      "updateModal",
    ];
    for (const id of modalIds) {
      const el = $(id);
      if (el && !el.classList.contains("hidden")) {
        if (id === "avatarCropModal") $("btnCropCancel").click();
        else if (id === "cardImportModeModal") $("btnCancelCardImportMode").click();
        else if (id === "newChatModal") {
          el.classList.add("hidden");
          returnToNewChatModalOnCharSave = false;
        } else if (id === "groupChatModal") {
          el.classList.add("hidden");
          editingGroupChatId = "";
          returnToGroupModalOnCharSave = false;
        } else if (id === "charModal") {
          el.classList.add("hidden");
          returnToGroupModalOnCharSave = false;
        } else el.classList.add("hidden");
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
  for (const [id, key] of [
    ["cfgColorQuote", "quote"],
    ["cfgColorItalic", "italic"],
    ["cfgColorNarration", "narration"],
  ]) {
    const el = $(id);
    if (!el) continue;
    const onColorChange = () => {
      if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
      if (!appearanceDraft.textColors) {
        appearanceDraft.textColors = { quote: "", italic: "", narration: "" };
      }
      appearanceDraft.textColors[key] = String(el.value || "").trim().toLowerCase();
      applyAppearance(appearanceDraft);
      syncTextColorsUI();
    };
    el.oninput = onColorChange;
    el.onchange = onColorChange;
  }
  if ($("btnResetTextColors")) {
    $("btnResetTextColors").onclick = () => {
      if (!appearanceDraft) appearanceDraft = getCurrentAppearance();
      appearanceDraft.textColors = { quote: "", italic: "", narration: "" };
      applyAppearance(appearanceDraft);
      syncTextColorsUI();
    };
  }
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
      return showBackupNotice("warn", T("js_0118"));
    }
    const res = await window.heyst.createBackupDialog(selectedModules);
    if (!res || res.canceled) return;
    if (!res.ok) return showBackupNotice("err", res.error || T("js_0119"));
    showBackupNotice("ok", T("js_0120", { v0: res.fileName, v1: fmtSize(res.sizeBytes) }));
    showToast("ok", T("js_0121", { v0: res.fileName }), 3200);
  };

  $("btnPickRestoreFile").onclick = async () => {
    showBackupNotice("", "");
    const res = await window.heyst.inspectBackupDialog();
    if (!res || res.canceled) return;
    if (!res.ok) {
      inspectedBackup = null;
      $("restorePreview").classList.add("hidden");
      $("btnRunRestore").disabled = true;
      return showBackupNotice("err", res.error || T("js_0122"));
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
        return showBackupNotice("err", (res && res.error) || T("js_0123"));
      }
      const nextState = res.state || (await window.heyst.getState());
      renderAppState(nextState);
      await refreshPersonas();
      await refreshLocalModels();
      await refreshCharactersAndChats();
      await refreshBackupStats();
      showBackupNotice(
        "ok",
        T("js_0124", { v0: res.safetyBackupName })
      );
      showToast("ok", T("js_0125"), 3600);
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
  $("btnNewChat").onclick = () => {
    if (isChatBusy()) return;
    openNewChatModal();
  };

  if ($("btnNewChatCreateChar")) {
    $("btnNewChatCreateChar").onclick = () => {
      returnToNewChatModalOnCharSave = true;
      if ($("newChatModal")) $("newChatModal").classList.add("hidden");
      openCharModal(null);
    };
  }
  const closeNewChatModal = () => {
    if ($("newChatModal")) $("newChatModal").classList.add("hidden");
    returnToNewChatModalOnCharSave = false;
  };
  if ($("btnCloseNewChatModal")) $("btnCloseNewChatModal").onclick = closeNewChatModal;
  if ($("btnCancelNewChatModal")) $("btnCancelNewChatModal").onclick = closeNewChatModal;
  if ($("btnStartNewChat")) $("btnStartNewChat").onclick = () => confirmStartNewChat();
  if ($("ncTabMine")) {
    $("ncTabMine").onclick = () => {
      newChatModalTab = "mine";
      renderNewChatModalCharList();
    };
  }
  if ($("ncTabPacks")) {
    $("ncTabPacks").onclick = () => {
      newChatModalTab = "packs";
      renderNewChatModalCharList();
    };
  }
  if ($("ncSearch")) $("ncSearch").oninput = () => renderNewChatModalCharList();

  if ($("btnNewGroupChat")) {
    $("btnNewGroupChat").onclick = () => {
      if (isChatBusy()) return;
      openGroupChatModal(null);
    };
  }
  if ($("btnEditGroup")) {
    $("btnEditGroup").onclick = () => {
      if (isChatBusy() || !isActiveGroupChat()) return;
      openGroupChatModal(activeChat);
    };
  }
  if ($("btnGroupNextTurn")) {
    $("btnGroupNextTurn").onclick = async () => {
      if (isChatBusy() || !isActiveGroupChat()) return;
      const nextId = getNextGroupSpeakerId(true);
      if (nextId) await triggerGroupSpeaker(nextId);
    };
  }
  if ($("gmTabMine")) {
    $("gmTabMine").onclick = () => {
      groupModalTab = "mine";
      renderGroupModalCharList();
    };
  }
  if ($("gmTabPacks")) {
    $("gmTabPacks").onclick = async () => {
      groupModalTab = "packs";
      renderGroupModalCharList();
      if (!roleplayPacks.length) {
        await refreshRoleplayPacks();
        renderGroupModalCharList();
      }
    };
  }
  if ($("btnGroupNewChar")) {
    $("btnGroupNewChar").onclick = () => {
      returnToGroupModalOnCharSave = true;
      $("groupChatModal").classList.add("hidden");
      openCharModal(null);
    };
  }
  const closeGroupModal = () => {
    $("groupChatModal").classList.add("hidden");
    editingGroupChatId = "";
    returnToGroupModalOnCharSave = false;
  };
  if ($("btnCloseGroupModal")) $("btnCloseGroupModal").onclick = closeGroupModal;
  if ($("btnCancelGroupModal")) $("btnCancelGroupModal").onclick = closeGroupModal;
  if ($("btnResetGroupModels")) {
    $("btnResetGroupModels").onclick = () => {
      groupModalCharModels = {};
      renderGroupCharModels();
    };
  }
  if ($("gmRepliesPerTurn")) $("gmRepliesPerTurn").onchange = () => syncGroupParallelCheckbox();
  if ($("gmParallelReplies")) $("gmParallelReplies").onchange = () => syncGroupParallelCheckbox();
  if ($("btnGmApplyParallelSlot")) {
    $("btnGmApplyParallelSlot").onclick = async () => {
      const btn = $("btnGmApplyParallelSlot");
      const action = btn.dataset.action || "enable";
      const targetNp = Math.min(4, Math.max(2, Number(btn.dataset.reqNp) || getRequiredParallelSlotsForGroupModal()));
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = T("model_loading");
      try {
        if (action === "enable" || action === "enable-reload") {
          const nextSt = await window.heyst.saveConfig({
            runtime: { parallelSlots: targetNp },
            _saveProfile: true,
          });
          renderAppState(nextSt);
        }
        if (action === "enable-reload" || action === "reload") {
          showToast("warn", T("group_parallel_np_auto_reloading", { req: targetNp }), 4000);
          await window.heyst.startModel();
        } else {
          showToast("ok", T("group_parallel_np_enabled_ok", { req: targetNp }));
        }
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
        syncGroupParallelCheckbox();
      }
    };
  }
  if ($("btnSaveGroupModal")) {
    $("btnSaveGroupModal").onclick = async () => {
      if (groupModalSelectedIds.length < 2) {
        return showToast("warn", T("js_0127"));
      }

      const saveBtn = $("btnSaveGroupModal");
      saveBtn.disabled = true;
      const prevBtnText = saveBtn.textContent;
      try {
        // Secili hazir paketler varsa arka planda kurup gercek karakter ID'sine donustur
        const resolvedIds = [];
        const resolvedCharModels = {};
        for (const key of groupModalSelectedIds) {
          let finalCharId = key;
          if (key.startsWith("pack:")) {
            const [, packId, lang] = key.split(":");
            saveBtn.textContent = T("js_0128");
            const pack = roleplayPacks.find((p) => p.id === packId);
            const thumbDataUrl = await computePackThumbDataUrl(pack);
            const inst = await window.heyst.installRoleplayPack({
              packId,
              lang: "en",
              startChat: false,
              saveToLibrary: false,
              thumbDataUrl,
            });
            if (!inst || !inst.ok || !inst.character) {
              return showToast("err", (inst && inst.error) || T("js_0129"), 3800);
            }
            finalCharId = inst.character.id;
          }
          resolvedIds.push(finalCharId);
          const cm = groupModalCharModels[key];
          if (cm && (cm.modelPath || cm.backend)) {
            resolvedCharModels[finalCharId] = {
              modelPath: cm.modelPath || "",
              backend: cm.backend || "",
            };
          }
        }

        const uniqueIds = [...new Set(resolvedIds)].slice(0, 4);
        if (uniqueIds.length < 2) {
          return showToast("warn", T("js_0130"));
        }

        const payload = {
          title: $("gmTitle").value.trim(),
          characterIds: uniqueIds,
          turnOrder: $("gmTurnOrder").value || "natural",
          repliesPerTurn: ($("gmRepliesPerTurn") && $("gmRepliesPerTurn").value) || "smart",
          parallelReplies: Boolean(
            $("gmParallelReplies") &&
              $("gmParallelReplies").checked &&
              (!$("gmRepliesPerTurn") || $("gmRepliesPerTurn").value !== "one")
          ),
          characterModels: resolvedCharModels,
          scenario: $("gmScenario").value.trim(),
        };
        if (editingGroupChatId) {
          const res = await window.heyst.updateGroupChat(editingGroupChatId, payload);
          if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0131"), 3500);
          closeGroupModal();
          await refreshRoleplayPacks();
          await refreshCharactersAndChats(res.chat.characterId, res.chat.id);
          if (window.heyst && window.heyst.syncGroupSlots) {
            window.heyst.syncGroupSlots(res.chat.id).catch(() => {});
          }
          showToast("ok", T("js_0132"));
        } else {
          const res = await window.heyst.createGroupChat(payload);
          if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0133"), 3500);
          closeGroupModal();
          await refreshRoleplayPacks();
          await window.heyst.saveConfig({ lastCharacterId: res.chat.characterId, lastChatId: res.chat.id });
          await refreshCharactersAndChats(res.chat.characterId, res.chat.id);
          toggleShowcase(false);
          showToast("ok", T("js_0134"));
        }
        const curNp = Number((appState && appState.config && appState.config.runtime && appState.config.runtime.parallelSlots) || 1);
        const reqNp = Math.min(4, Math.max(2, uniqueIds.length || 2));
        if (payload.parallelReplies && curNp < reqNp) {
          const wasRunning = Boolean(appState && (appState.llmRunning || appState.phase === "loading"));
          const nextSt = await window.heyst.saveConfig({ runtime: { parallelSlots: reqNp }, _saveProfile: true });
          renderAppState(nextSt);
          showToast("warn", T("group_parallel_np_auto_reloading", { req: reqNp }), 4000);
          if (wasRunning && nextSt && nextSt.modelExists) {
            await window.heyst.startModel();
          }
        }
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = prevBtnText;
      }
    };
  }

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
        showToast("err", res.error || T("js_0135"), 3500);
        return;
      }
      showToast("ok", T("js_0136"));
    };
  }
  if ($("msgSearchInput")) $("msgSearchInput").oninput = () => runMsgSearch($("msgSearchInput").value);
  if ($("btnMsgSearchPrev")) $("btnMsgSearchPrev").onclick = () => stepMsgSearch(-1);
  if ($("btnMsgSearchNext")) $("btnMsgSearchNext").onclick = () => stepMsgSearch(1);
  if ($("btnMsgSearchClose")) $("btnMsgSearchClose").onclick = () => closeMsgSearch();

  $("btnResetChat").onclick = async () => {
    if (isChatBusy() || !activeCharacter) return;
    if (isActiveGroupChat()) {
      const gs = activeChat.groupSettings || {};
      const res = await window.heyst.createGroupChat({
        title: activeChat.title,
        characterIds: activeChat.characterIds,
        turnOrder: gs.turnOrder || "natural",
        repliesPerTurn: gs.repliesPerTurn || "smart",
        scenario: gs.scenario || "",
      });
      if (!res || !res.ok || !res.chat) {
        return showToast("err", (res && res.error) || T("js_0133"), 3500);
      }
      await window.heyst.saveConfig({ lastCharacterId: res.chat.characterId, lastChatId: res.chat.id });
      await refreshCharactersAndChats(res.chat.characterId, res.chat.id);
      return;
    }
    const ch = await window.heyst.createChat(activeCharacter.id);
    await touchRecentCharacter(activeCharacter.id);
    await window.heyst.saveConfig({ lastCharacterId: activeCharacter.id, lastChatId: ch.id });
    await refreshCharactersAndChats(activeCharacter.id, ch.id);
  };

  $("btnImportCardSidebar").onclick = async () => {
    const res = await window.heyst.importCardDialog();
    await handleCardImportResult(res);
  };
  if ($("btnAddAltGreeting")) {
    $("btnAddAltGreeting").onclick = () => {
      const next = collectAltGreetingsFromEditorRaw();
      next.push("");
      renderAltGreetingsEditor(next);
      const tas = $("ceAltGreetingsList") ? $("ceAltGreetingsList").querySelectorAll("textarea") : [];
      if (tas.length > 0) tas[tas.length - 1].focus();
      updateCharAdvBadge();
    };
  }
  ["ceMesExample", "cePostHistory", "ceCreatorNotes"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("input", updateCharAdvBadge);
  });
  $("btnImportCardModal").onclick = async () => {
    const parsed = await window.heyst.pickParseCardDialog();
    if (!parsed || parsed.canceled) return;
    if (!parsed.ok) {
      showToast("err", parsed.error || T("js_0072"), 3800);
      return;
    }
    const isEditingExisting = Boolean(($("ceId").value || "").trim());
    if (isEditingExisting) {
      const choice = await askCardImportMode(
        (parsed.character && parsed.character.name) || "",
        ($("ceName").value || "").trim()
      );
      if (!choice) return;
      if (choice === "new") {
        const res = await window.heyst.importParsedCard({
          character: parsed.character,
          loreEntries: parsed.loreEntries || [],
          avatarDataUrl: parsed.isPng ? parsed.avatarDataUrl : "",
        });
        pendingCardImportMeta = null;
        await handleCardImportResult(res);
        return;
      }
      await applyParsedCardToCharModal(parsed);
      return;
    }
    await applyParsedCardToCharModal(parsed);
  };

  $("btnExportCardPng").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    const res = await window.heyst.exportCardDialog({ characterId: id, format: "png" });
    if (res && res.ok) showToast("ok", T("js_0137"));
    else if (res && !res.canceled) showToast("err", res.error || T("js_0138"), 3500);
  };
  $("btnExportCardJson").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    const res = await window.heyst.exportCardDialog({ characterId: id, format: "json" });
    if (res && res.ok) showToast("ok", T("js_0139"));
    else if (res && !res.canceled) showToast("err", res.error || T("js_0138"), 3500);
  };

  $("btnPickCharGallery").onclick = () => {
    openAvatarGallery((dataUrl) => applyCroppedAvatar("char", dataUrl));
  };
  $("btnPickCharAvatar").onclick = async () => {
    const res = await window.heyst.pickImageData({ title: T("js_0140") });
    if (!res || !res.ok) return;
    await applyCroppedAvatar("char", res.dataUrl);
  };
  $("btnCropCharAvatar").onclick = async () => {
    if (!charAvatarDraft.avatar) return;
    const res = await window.heyst.readAvatarDataUrl(charAvatarDraft.avatar);
    if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0141"));
    await applyCroppedAvatar("char", res.dataUrl, charAvatarDraft.avatar, charAvatarDraft.avatarCrop);
  };
  $("btnClearCharAvatar").onclick = () => {
    charAvatarDraft = { avatar: "", avatarUrl: "", avatarThumb: "", avatarThumbUrl: "", avatarCrop: null, color: charAvatarDraft.color || "" };
    $("ceAvatar").value = "";
    $("ceAvatarThumb").value = "";
    updateCharAvatarPreviews();
  };

  $("btnNewChar").onclick = () => openCharModal(null);
  $("btnEditChar").onclick = () => openCharModal(activeCharacter);
  $("btnCloseChar").onclick = () => {
    pendingCardImportMeta = null;
    $("charModal").classList.add("hidden");
    returnToGroupModalOnCharSave = false;
    returnToNewChatModalOnCharSave = false;
  };
  $("btnCancelChar").onclick = () => {
    pendingCardImportMeta = null;
    $("charModal").classList.add("hidden");
    if (returnToGroupModalOnCharSave) {
      returnToGroupModalOnCharSave = false;
      $("groupChatModal").classList.remove("hidden");
    } else if (returnToNewChatModalOnCharSave) {
      returnToNewChatModalOnCharSave = false;
      if ($("newChatModal")) $("newChatModal").classList.remove("hidden");
    }
  };

  if ($("cfgAppLang")) {
    $("cfgAppLang").onchange = async () => {
      const nextApp = $("cfgAppLang").value || "en";
      const snap = await window.heyst.saveConfig({ general: { appLang: nextApp } });
      if (snap) appState = snap;
      packSelectedLang = nextApp === "tr" ? "tr" : "en";
      rerenderAllLocalizedUi();
    };
  }
  if ($("cfgChatLang")) {
    $("cfgChatLang").onchange = async () => {
      const val = $("cfgChatLang").value;
      const otherWrap = $("cfgChatOtherLangWrap");
      if (val === "other") {
        if (otherWrap) otherWrap.classList.remove("hidden");
        const otherSel = $("cfgChatOtherLang");
        if (otherSel && otherSel.value) {
          await applyChatLangSelection(otherSel.value);
        }
      } else {
        if (otherWrap) otherWrap.classList.add("hidden");
        await applyChatLangSelection(val);
      }
    };
  }
  if ($("cfgChatOtherLang")) {
    $("cfgChatOtherLang").onchange = async () => {
      if ($("cfgChatLang") && $("cfgChatLang").value === "other") {
        await applyChatLangSelection($("cfgChatOtherLang").value);
      }
    };
  }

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
    const importMeta = pendingCardImportMeta;
    const saved = await window.heyst.saveCharacter({
      id: forkFromPackInstance ? undefined : (existingId || undefined),
      isPackInstance: false,
      savedToLibraryExplicitly: true,
      sourcePackId: forkFromPackInstance ? existingObj.sourcePackId : undefined,
      sourceLang: forkFromPackInstance ? existingObj.sourceLang : undefined,
      creator: importMeta ? importMeta.creator : undefined,
      creatorNotes: $("ceCreatorNotes") ? $("ceCreatorNotes").value : undefined,
      alternateGreetings: collectAltGreetingsFromEditor(),
      greetingTranslations: forkFromPackInstance ? existingObj.greetingTranslations : undefined,
      mesExample: $("ceMesExample") ? $("ceMesExample").value : undefined,
      postHistoryInstructions: $("cePostHistory") ? $("cePostHistory").value : undefined,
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
    if (importMeta && Array.isArray(importMeta.loreEntries) && importMeta.loreEntries.length > 0) {
      await window.heyst.importLoreEntries(importMeta.loreEntries, saved.id);
    }
    pendingCardImportMeta = null;
    $("charModal").classList.add("hidden");
    await touchRecentCharacter(saved.id);
    await refreshRoleplayPacks();
    await refreshCharactersAndChats(saved.id, activeChat ? activeChat.id : null);
    if (returnToGroupModalOnCharSave) {
      returnToGroupModalOnCharSave = false;
      if (groupModalSelectedIds.length < 4 && !groupModalSelectedIds.includes(saved.id)) {
        groupModalSelectedIds.push(saved.id);
      }
      groupModalTab = "mine";
      renderGroupModalCharList();
      $("groupChatModal").classList.remove("hidden");
    } else if (returnToNewChatModalOnCharSave) {
      returnToNewChatModalOnCharSave = false;
      newChatModalTab = "mine";
      newChatSelectedKey = saved.id;
      renderNewChatModalCharList();
      if ($("newChatModal")) $("newChatModal").classList.remove("hidden");
    }
    showToast("ok", forkFromPackInstance ? T("js_0142", { v0: saved.name }) : T("toast_char_saved", { name: saved.name }));
  };

  $("btnDeleteChar").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    await window.heyst.deleteCharacter(id);
    $("charModal").classList.add("hidden");
    await removeRecentCharacter(id);
    if (activeCharacter && activeCharacter.id === id) activeCharacter = null;
    if (activeChat && (activeChat.characterId === id || (activeChat.isGroup && Array.isArray(activeChat.characterIds) && activeChat.characterIds.includes(id)))) {
      activeChat = null;
      activeCharacter = null;
      await window.heyst.saveConfig({ lastChatId: "" });
    }
    await refreshCharactersAndChats(null, activeChat ? activeChat.id : null);
    showToast("ok", T("toast_char_deleted"));
  };

  // Persona Olaylari
  $("personaSelect").onchange = async () => {
    const id = $("personaSelect").value;
    if (!id) return;
    await window.heyst.setActivePersona(id);
    await refreshPersonas();
    renderMessages(false);
    showToast("ok", T("toast_active_persona", { name: activePersona ? activePersona.name : "" }));
  };
  $("btnNewPersona").onclick = () => openPersonaModal(null);
  $("btnEditPersona").onclick = () => openPersonaModal(activePersona);
  $("btnClosePersona").onclick = () => $("personaModal").classList.add("hidden");
  $("btnCancelPersona").onclick = () => $("personaModal").classList.add("hidden");

  $("btnPickPersonaGallery").onclick = () => {
    openAvatarGallery((dataUrl) => applyCroppedAvatar("persona", dataUrl));
  };
  $("btnPickPersonaAvatar").onclick = async () => {
    const res = await window.heyst.pickImageData({ title: T("js_0143") });
    if (!res || !res.ok) return;
    await applyCroppedAvatar("persona", res.dataUrl);
  };
  $("btnCropPersonaAvatar").onclick = async () => {
    if (!personaAvatarDraft.avatar) return;
    const res = await window.heyst.readAvatarDataUrl(personaAvatarDraft.avatar);
    if (!res || !res.ok) return showToast("err", (res && res.error) || T("js_0141"));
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
    showToast("ok", T("toast_persona_saved", { name: saved.name }));
  };

  $("btnDeletePersona").onclick = async () => {
    if (!activePersona) return;
    const res = await window.heyst.deletePersona(activePersona.id);
    if (!res || !res.ok) {
      showToast("warn", (res && res.error) || T("err_persona_delete"));
      return;
    }
    await refreshPersonas();
    renderMessages(false);
    showToast("ok", T("toast_persona_deleted"));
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
    showToast("ok", T("js_0144"));
  };

  $("btnDeleteLore").onclick = async () => {
    const id = $("leId").value;
    if (!id) return;
    await window.heyst.deleteLoreEntry(id);
    $("loreModal").classList.add("hidden");
    await refreshLorebook();
    showToast("ok", T("js_0145"));
  };

  $("btnImportLore").onclick = async () => {
    const res = await window.heyst.importLoreDialog("");
    if (!res || res.canceled) return;
    if (!res.ok) {
      showToast("err", res.error || T("js_0146"), 3500);
      return;
    }
    await refreshLorebook();
    showToast("ok", T("js_0147", { v0: res.count }));
  };

  $("btnExportLore").onclick = async () => {
    const res = await window.heyst.exportLoreDialog("");
    if (!res || res.canceled) return;
    if (!res.ok) {
      showToast("err", res.error || T("js_0148"), 3500);
      return;
    }
    showToast("ok", T("js_0149", { v0: res.count }));
  };

  // Ceviri Ayarlari & Yerel Model
  $("trProvider").onchange = () => updateTranslationProviderFields();
  if ($("trUserLang")) {
    $("trUserLang").onchange = () => refreshLocalTranslatorStatus($("trUserLang").value);
  }

  $("btnSaveTranslation").onclick = async () => {
    const form = readTranslationForm();
    const nextChatLang = form.translation.mode === "off" ? "en" : form.translation.userLang;
    const snap = await window.heyst.saveConfig({
      ...form,
      general: { chatLang: nextChatLang },
    });
    if (snap) {
      appState = snap;
      populateLanguageSelects(snap.config);
    }
    await refreshLocalTranslatorStatus(form.translation.userLang);
    if (activeChat) ensureGreetingTranslated(activeChat);
    showToast("ok", T("js_0150"));
  };

  $("btnDownloadLocalTr").onclick = async () => {
    const lang = ($("trUserLang") && $("trUserLang").value) || getEffectiveChatLang() || "tr";
    const res = await window.heyst.downloadLocalTranslator(lang);
    if (res && res.ok) {
      showToast("ok", T("js_0151", { v0: lang.toUpperCase() }), 3500);
    } else if (res && res.error) {
      showToast("err", T("js_0152", { v0: res.error }), 4500);
    }
  };

  $("btnDeleteLocalTr").onclick = async () => {
    const lang = ($("trUserLang") && $("trUserLang").value) || getEffectiveChatLang() || "tr";
    const res = await window.heyst.deleteLocalTranslator(lang);
    if (res && res.ok) {
      showToast("ok", T("js_0153"));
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
  $("btnAbort").onclick = () => {
    pendingGroupQueue = [];
    window.heyst.abortChat();
  };

  // Sag cekmece Ayarlar sekmesi
  $("cfgTemp").oninput = () => { $("valTemp").textContent = Number($("cfgTemp").value).toFixed(2); };
  $("cfgMinP").oninput = () => { $("valMinP").textContent = Number($("cfgMinP").value).toFixed(2); };
  $("cfgRep").oninput = () => { $("valRep").textContent = Number($("cfgRep").value).toFixed(2); };
  if ($("cfgPresence")) $("cfgPresence").oninput = () => { $("valPresence").textContent = Number($("cfgPresence").value).toFixed(2); };
  if ($("cfgFrequency")) $("cfgFrequency").oninput = () => { $("valFrequency").textContent = Number($("cfgFrequency").value).toFixed(2); };
  if ($("cfgDryMult")) $("cfgDryMult").oninput = () => { $("valDryMult").textContent = Number($("cfgDryMult").value).toFixed(2); };
  if ($("cfgDryBase")) $("cfgDryBase").oninput = () => { $("valDryBase").textContent = Number($("cfgDryBase").value).toFixed(2); };

  if ($("backendPill")) {
    $("backendPill").onclick = () => {
      if ($("rightDrawer")) $("rightDrawer").classList.remove("collapsed");
      switchDrawerTab("settings");
      const sel = $("cfgEngineBackend");
      if (sel) {
        sel.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => { try { sel.focus(); } catch {} }, 120);
      }
    };
  }

  if ($("cfgEngineBackend")) {
    $("cfgEngineBackend").onchange = () => syncEngineBackendUI();
  }

  $("btnApplyRtxRecommended").onclick = async () => {
    const reqBackend = $("cfgEngineBackend") ? $("cfgEngineBackend").value : "auto";
    const rec = await window.heyst.recommendModelSettings({ engineBackend: reqBackend });
    if (!rec || !rec.ok) {
      return showToast("err", T("js_0025"));
    }
    $("cfgCtx").value = rec.runtime.ctxSize;
    $("cfgNgl").value = rec.runtime.gpuLayers;
    $("cfgThreads").value = rec.runtime.threads;
    $("cfgKv").value = rec.runtime.kvCacheQuant;
    if ($("cfgParallelSlots")) {
      $("cfgParallelSlots").value = String(rec.runtime.parallelSlots || 1);
      const hint = $("parallelSlotsHint");
      if (hint) {
        if ((rec.maxSafeParallelSlots || 1) >= 4) hint.textContent = T("parallel_slots_hint_wide");
        else if ((rec.maxSafeParallelSlots || 1) >= 2) hint.textContent = T("parallel_slots_hint_balanced");
        else hint.textContent = T("parallel_slots_hint_tight");
      }
    }
    $("cfgFlashAttn").checked = Boolean(rec.runtime.flashAttn);
    syncEngineBackendUI();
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

    showToast("ok", T("js_0154", { v0: rec.note }), 4200);
  };

  $("btnResetProfile").onclick = async () => {
    const res = await window.heyst.resetCurrentModelProfile();
    if (!res || !res.ok) {
      return showToast("warn", (res && res.error) || T("js_0155"));
    }
    if (res.state) renderAppState(res.state);
    await refreshLocalModels();
    showToast("ok", T("js_0156"));
  };

  if ($("cfgChatTemplate")) {
    $("cfgChatTemplate").addEventListener("change", () => {
      if ($("cfgCustomTemplateWrap")) {
        $("cfgCustomTemplateWrap").classList.toggle("hidden", $("cfgChatTemplate").value !== "custom");
      }
    });
  }
  $("btnSaveSettings").onclick = async () => {
    const prevBackendCfg =
      (appState && appState.config && appState.config.runtime && appState.config.runtime.engineBackend) ||
      "auto";
    const prevActiveBackend = (appState && appState.activeBackend) || "";
    const wasActive = Boolean(appState && (appState.llmRunning || appState.phase === "loading"));

    const form = readSettingsForm();
    if (activePersona && form.general.userName && form.general.userName !== activePersona.name) {
      await window.heyst.savePersona({ ...activePersona, name: form.general.userName });
      await refreshPersonas();
    }
    const nextState = await window.heyst.saveConfig({ ...form, _saveProfile: true });
    renderAppState(nextState);
    await refreshLocalModels();
    renderMessages(false);

    const nextBackendCfg = (form.runtime && form.runtime.engineBackend) || "auto";
    const prevEffective =
      prevActiveBackend ||
      (prevBackendCfg === "auto"
        ? (gpuInfo && gpuInfo.recommendedBackend) || "cpu"
        : prevBackendCfg);
    const nextEffective =
      nextBackendCfg === "auto"
        ? (gpuInfo && gpuInfo.recommendedBackend) || "cpu"
        : nextBackendCfg;
    const backendChanged = prevEffective !== nextEffective;

    if (backendChanged && wasActive) {
      if (nextState.modelExists) {
        showToast("ok", T("toast_backend_reloading"), 3500);
        await window.heyst.startModel();
      } else {
        await window.heyst.stopModel();
      }
      return;
    }

    showToast(
      "ok",
      nextState.activeModelHasProfile
        ? "Ayarlar ve model profili kaydedildi."
        : "Ayarlar kaydedildi.",
      2800
    );
  };

  $("btnApplyReload").onclick = async () => {
    const wasActive = Boolean(appState && (appState.llmRunning || appState.phase === "loading"));
    const form = readSettingsForm();
    if (activePersona && form.general.userName && form.general.userName !== activePersona.name) {
      await window.heyst.savePersona({ ...activePersona, name: form.general.userName });
      await refreshPersonas();
    }
    const nextState = await window.heyst.saveConfig({ ...form, _saveProfile: true });
    renderAppState(nextState);
    await refreshLocalModels();
    showToast("ok", T("toast_settings_profile_reloading"), 2800);
    await window.heyst.startModel();
  };

  // Ana Model (Ayarlar icinden secim & oneri) kontrolleri
  if ($("cfgMainModel")) {
    $("cfgMainModel").onchange = async () => {
      const modelPath = $("cfgMainModel").value || "";
      if (!modelPath) {
        const next = await window.heyst.saveConfig({ lastModelPath: "" });
        renderAppState(next);
        renderMainRecommendedModelsInSettings();
        return;
      }
      await window.heyst.startModel(modelPath);
    };
  }
  if ($("btnPickMainModel")) {
    $("btnPickMainModel").onclick = async () => {
      const picked = await window.heyst.pickModelFile();
      if (!picked) return;
      await window.heyst.startModel(picked);
    };
  }
  if ($("btnOpenAllModelsFromSettings")) {
    $("btnOpenAllModelsFromSettings").onclick = () => openModelsModal("recommended");
  }

  // CPU Yonetmen (Director) kontrolleri
  if ($("btnDirectorToggle")) {
    $("btnDirectorToggle").onclick = async () => {
      const slot = (appState && appState.director) || {};
      if (slot.running || slot.phase === "loading") {
        await window.heyst.stopDirector();
        showToast("ok", T("dir_toast_stopped"));
        return;
      }
      const modelPath = ($("cfgDirectorModel") && $("cfgDirectorModel").value) || "";
      if (!modelPath) {
        showToast("warn", T("dir_toast_pick_model"));
        return;
      }
      const threads = ($("cfgDirectorThreads") && Number($("cfgDirectorThreads").value)) || 4;
      const res = await window.heyst.startDirector({ modelPath, threads });
      if (!res || !res.ok) {
        showToast("err", (res && res.error) || T("js_0160"), 4000);
      } else {
        showToast("ok", T("dir_toast_started", { name: res.modelName || "" }));
      }
    };
  }
  if ($("cfgDirectorEnabled")) {
    $("cfgDirectorEnabled").onchange = async () => {
      const enabled = $("cfgDirectorEnabled").checked;
      const next = await window.heyst.saveConfig({ director: { enabled } });
      renderAppState(next);
      if (!enabled && appState && appState.director && appState.director.running) {
        await window.heyst.stopDirector();
      }
    };
  }
  if ($("cfgDirectorModel")) {
    $("cfgDirectorModel").onchange = async () => {
      const modelPath = $("cfgDirectorModel").value || "";
      const next = await window.heyst.saveConfig({ director: { modelPath } });
      renderAppState(next);
      updateDirectorHeavyWarning();
      renderDirectorRecommendedModels();
    };
  }
  if ($("btnPickDirectorModel")) {
    $("btnPickDirectorModel").onclick = async () => {
      const picked = await window.heyst.pickModelFile();
      if (!picked) return;
      const next = await window.heyst.saveConfig({ director: { modelPath: picked } });
      renderAppState(next);
      updateDirectorHeavyWarning();
      renderDirectorRecommendedModels();
    };
  }
  if ($("btnApplyDirectorRecommended")) {
    $("btnApplyDirectorRecommended").onclick = async () => {
      const modelPath = ($("cfgDirectorModel") && $("cfgDirectorModel").value) || "";
      const rec = await window.heyst.recommendDirectorSettings(modelPath);
      if (!rec || !rec.ok) return;
      if ($("cfgDirectorThreads")) $("cfgDirectorThreads").value = rec.threads;
      if ($("cfgDirectorSummarizeEvery")) $("cfgDirectorSummarizeEvery").value = rec.summarizeEvery;
      const note = $("directorRecNote");
      if (note) {
        note.textContent = T("dir_rec_note", {
          cores: rec.physicalCores,
          ram: rec.totalRamGb,
          threads: rec.threads,
          every: rec.summarizeEvery,
        });
      }
      const next = await window.heyst.saveConfig({
        director: { threads: rec.threads, summarizeEvery: rec.summarizeEvery },
      });
      renderAppState(next);
      showToast("ok", T("dir_toast_rec_applied"));
    };
  }

  // Canli IPC olaylari
  window.heyst.onStateChange((st) => {
    renderAppState(st);
    rerenderModelViews();
  });

  window.heyst.onDownloadQueue((q) => {
    downloadQueue = Array.isArray(q) ? q : [];
    const nextKey = getQueueStructKey(downloadQueue);
    if (nextKey === lastQueueStructKey) {
      updateDownloadProgressInPlace();
    } else {
      lastQueueStructKey = nextKey;
      rerenderModelViews();
    }
  });

  window.heyst.onDownloadComplete(async (info) => {
    await refreshLocalModels();
    showModalNotice("ok", T("toast_model_downloaded", { name: info.fileName }));
    if (info && info.autoSelected && appState && !appState.llmRunning) {
      await window.heyst.startModel(info.storedPath);
    }
  });

  const translateCompletedMessageBg = async (targetChatId, msgId, swipeIndex, finalOriginal, tokPerSec) => {
    const tr = getTranslationConfig();
    if (
      !finalOriginal ||
      !finalOriginal.trim() ||
      !(tr.mode === "both" || tr.mode === "incoming") ||
      tr.userLang === tr.modelLang
    ) {
      return;
    }
    translatingMsgIds.add(msgId);
    if (!hasActiveRequests()) $("speedMeter").textContent = T("js_0157");
    try {
      const res = await window.heyst.translateText({
        text: finalOriginal,
        sourceLang: tr.provider === "local" ? tr.modelLang : "auto",
        targetLang: tr.userLang,
        protectedNames: getActiveProtectedNames(activeChat),
      });
      if (!activeChat || activeChat.id !== targetChatId) return;
      const liveMsg = activeChat.messages.find((m) => m && m.id === msgId);
      if (!liveMsg) return;
      if (res && res.ok && res.text) {
        if (Array.isArray(liveMsg.swipes) && liveMsg.swipes[swipeIndex]) {
          const cur = normalizeSwipe(liveMsg.swipes[swipeIndex]);
          if (cur.original === finalOriginal) {
            liveMsg.swipes[swipeIndex] = {
              ...cur,
              originalLang: tr.modelLang,
              translatedLang: tr.userLang,
              translated: res.text,
              showTranslated: true,
            };
            await saveChatSerialized(activeChat);
            if (hasActiveRequests()) {
              const cardEl = document.querySelector(`.msg[data-msg-id="${msgId}"]`);
              const bodyEl = cardEl && cardEl.querySelector(".msg-body");
              if (bodyEl && !isMsgStreaming(msgId)) {
                bodyEl.innerHTML = formatRoleplayText(res.text, false);
              }
            }
          }
        }
      } else {
        showToast("warn", T("js_0158", { v0: (res && res.error) || "" }), 3800);
      }
    } catch (err) {
      if (activeChat && activeChat.id === targetChatId) {
        showToast("warn", T("js_0159", { v0: err.message || err }), 3800);
      }
    } finally {
      translatingMsgIds.delete(msgId);
      if (!hasActiveRequests() && activeChat && activeChat.id === targetChatId) {
        $("speedMeter").textContent = tokPerSec ? T("speed_last_reply", { tps: tokPerSec }) : "";
        renderMessages(false);
      }
    }
  };

  window.heyst.onChatDelta((d) => {
    const req = activeRequests.get(d.requestId);
    if (!req || !activeChat) return;
    const msg = activeChat.messages.find((m) => m.id === req.msgId);
    if (!msg) return;

    let combined =
      req.mode === "continue" && req.baseText
        ? req.baseText + (d.fullText.startsWith(" ") ? "" : " ") + d.fullText
        : d.fullText;

    if (isActiveGroupChat() && req.mode !== "continue") {
      const sp = getSpeakerCharForMessage(msg);
      if (sp && sp.name) {
        combined = stripLeadingSpeakerPrefixUi(combined, sp.name);
      }
    }

    const prev = normalizeSwipe(msg.swipes[req.swipeIndex]);
    msg.swipes[req.swipeIndex] = {
      ...prev,
      original: combined,
      showTranslated: false,
    };
    $("speedMeter").textContent = d.liveTps ? `${d.liveTps.toFixed(1)} tok/s` : "";

    const bodyEl = document.querySelector(`.msg[data-msg-id="${msg.id}"] .msg-body`);
    if (bodyEl) {
      bodyEl.innerHTML = formatRoleplayText(combined, true) + '<span class="cursor-blink"></span>';
      const list = $("messageList");
      list.scrollTop = list.scrollHeight;
    }
  });

  window.heyst.onChatDone(async (d) => {
    const req = activeRequests.get(d.requestId);
    if (!req || !activeChat) return;
    const targetChatId = activeChat.id;
    const msgIdx = activeChat.messages.findIndex((m) => m.id === req.msgId);
    let msg = msgIdx >= 0 ? activeChat.messages[msgIdx] : null;
    let finalOriginal = d.fullText || "";

    if (d.aborted) {
      pendingGroupQueue = [];
    }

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
        if (msg.role === "assistant" && Array.isArray(msg.swipes) && msg.swipes.length === 1) {
          activeChat.messages.splice(msgIdx, 1);
          msg = null;
        } else {
          cleanupEmptySwipe(msg, req.swipeIndex);
        }
      }
    }

    isPostReplyBusy = true;
    activeRequests.delete(d.requestId);
    lastContextTrimmedCount = Number(d.contextTrimmedCount) || 0;
    $("speedMeter").textContent = d.tokPerSec ? T("speed_last_reply", { tps: d.tokPerSec }) : "";
    try {
      await saveChatSerialized(activeChat);
      if (hasActiveRequests()) {
        // Diger paralel balonlar hala yazarken sadece biten balonu guncelle (titremeden)
        if (msg) {
          const bodyEl = document.querySelector(`.msg[data-msg-id="${msg.id}"] .msg-body`);
          if (bodyEl) bodyEl.innerHTML = formatRoleplayText(finalOriginal, false);
        }
      } else {
        renderMessages(true);
      }
      updateContextMeter();
    } finally {
      isPostReplyBusy = false;
    }

    // Otomatik gelen yanit cevirisini arka planda baslat (siradaki grup karakterini bekletmez!)
    if (msg && finalOriginal.trim()) {
      translateCompletedMessageBg(targetChatId, msg.id, req.swipeIndex, finalOriginal, d.tokPerSec);
    }

    // Grup sohbetinde sirada bekleyen baska konusmacilar varsa aninda zincirle
    if (
      !d.aborted &&
      activeChat &&
      activeChat.id === targetChatId &&
      isActiveGroupChat() &&
      pendingGroupQueue.length > 0 &&
      !isChatBusy()
    ) {
      const nextSpeakerId = pendingGroupQueue.shift();
      setTimeout(() => {
        if (!isChatBusy() && activeChat && activeChat.id === targetChatId && nextSpeakerId) {
          triggerGroupSpeaker(nextSpeakerId);
        }
      }, 40);
    } else if (!d.aborted && !hasActiveRequests() && pendingGroupQueue.length === 0) {
      runDirectorPostReplyBg(targetChatId);
    }
  });

  window.heyst.onChatError(async (e) => {
    const req = activeRequests.get(e.requestId);
    if (!req) return;
    pendingGroupQueue = [];
    activeRequests.delete(e.requestId);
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
    showBanner("err", e.error || T("js_0160"), T("logs"), () => window.heyst.openLogs());
  });
}

// --- Otomatik Guncelleyici UI ---
let currentUpdateState = null;

function parseReleaseNotes(rawNotes, releaseName, latestVersion) {
  const lines = String(rawNotes || "")
    .replace(/\r\n/g, "\n")
    .split("\n");

  let headline = "";
  const bullets = [];
  const plainLines = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    // GitHub'in otomatik urettigi "Full Changelog" ve ham compare URL satirlarini atla
    if (/^\*{0,2}Full Changelog\*{0,2}\s*:/i.test(line)) continue;
    if (/^https?:\/\/github\.com\/[^\s]+\/compare\/[^\s]+$/i.test(line)) continue;
    if (/^<!--[\s\S]*-->$/.test(line)) continue;

    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      const h = headingMatch[1].replace(/\*\*/g, "").trim();
      if (!headline && h && !/^v?\d+\.\d+\.\d+/i.test(h)) {
        headline = h;
      }
      continue;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (bulletMatch) {
      const body = bulletMatch[1].trim();
      const titledMatch = body.match(/^\*\*(.+?)\*\*\s*[:—–-]\s*(.+)$/);
      if (titledMatch) {
        bullets.push({
          title: titledMatch[1].replace(/:\s*$/, "").trim(),
          desc: titledMatch[2].replace(/\*\*/g, "").trim(),
        });
        continue;
      }
      const boldOnlyMatch = body.match(/^\*\*(.+?)\*\*$/);
      if (boldOnlyMatch) {
        bullets.push({ title: boldOnlyMatch[1].replace(/:\s*$/, "").trim(), desc: "" });
        continue;
      }
      bullets.push({ title: "", desc: body.replace(/\*\*/g, "").trim() });
      continue;
    }

    plainLines.push(line.replace(/\*\*/g, "").trim());
  }

  if (!headline && releaseName) {
    const cleanRel = String(releaseName).trim();
    const verClean = String(latestVersion || "").replace(/^v/i, "");
    const isGeneric =
      cleanRel === `v${verClean}` ||
      cleanRel === verClean ||
      cleanRel.toLowerCase() === `heyst studio v${verClean}`.toLowerCase() ||
      cleanRel.toLowerCase() === `heyst studio ${verClean}`.toLowerCase();
    if (!isGeneric) headline = cleanRel;
  }

  const items = bullets.length > 0
    ? bullets
    : plainLines.map((d) => ({ title: "", desc: d }));

  return { headline, items };
}

function renderUpdateNotes(box, u) {
  if (!box) return;
  box.innerHTML = "";
  const { headline, items } = parseReleaseNotes(u.releaseNotes, u.releaseName, u.latestVersion);

  if (headline) {
    const hEl = document.createElement("div");
    hEl.className = "update-headline";
    hEl.textContent = headline;
    box.appendChild(hEl);
  }

  if (items.length > 0) {
    const ul = document.createElement("ul");
    ul.className = "update-highlights";
    for (const item of items) {
      const li = document.createElement("li");
      li.className = "update-highlight-item";
      if (item.title) {
        const tEl = document.createElement("span");
        tEl.className = "update-highlight-title";
        tEl.textContent = item.title;
        li.appendChild(tEl);
      }
      if (item.desc) {
        const dEl = document.createElement("span");
        dEl.className = "update-highlight-desc";
        dEl.textContent = item.desc;
        li.appendChild(dEl);
      }
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }

  if (!headline && items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.textContent = T("js_0164");
    box.appendChild(empty);
  }
}

function renderUpdateState(u) {
  if (!u) return;
  currentUpdateState = u;
  const pill = $("btnUpdatePill");
  const pillText = $("btnUpdatePillText");
  const verBadge = $("appVersionBadge");
  if (verBadge && u.currentVersion) {
    verBadge.textContent = T("js_0161", { v0: u.currentVersion });
  }

  if (pill) {
    const showPill = Boolean(u.hasUpdate && (u.state === "available" || u.state === "downloading" || u.state === "installing"));
    pill.classList.toggle("hidden", !showPill);
    if (pillText) {
      if (u.state === "downloading") pillText.textContent = T("js_0162", { v0: u.percent || 0 });
      else if (u.state === "installing") pillText.textContent = T("upd_installing");
      else pillText.textContent = u.latestVersion ? T("js_0163", { v0: u.latestVersion }) : T("ui_0069");
    }
  }

  if ($("updCurrentVer")) $("updCurrentVer").textContent = `v${u.currentVersion || "0.1.1"}`;
  if ($("updLatestVer")) $("updLatestVer").textContent = `v${u.latestVersion || u.currentVersion || "0.1.1"}`;
  if ($("updAssetSize")) {
    $("updAssetSize").textContent =
      u.assetSize > 0 ? `~${(u.assetSize / (1024 * 1024)).toFixed(0)} MB` : "";
  }
  if ($("updNotesBox")) {
    renderUpdateNotes($("updNotesBox"), u);
  }
  if ($("updGithubLink")) {
    const link = $("updGithubLink");
    const hasUrl = /^https?:\/\//i.test(u.releaseUrl || "");
    link.classList.toggle("hidden", !hasUrl);
    if (hasUrl) link.href = u.releaseUrl;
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
      progLabel.textContent = T("js_0165");
    } else if (u.totalBytes > 0) {
      const dlMb = (u.downloadedBytes / (1024 * 1024)).toFixed(1);
      const totMb = (u.totalBytes / (1024 * 1024)).toFixed(1);
      progLabel.textContent = T("js_0166", { v0: dlMb, v1: totMb, v2: u.percent || 0 });
    } else {
      progLabel.textContent = T("js_0167", { v0: u.percent || 0 });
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
    btnStart.textContent = u.state === "installing" ? T("upd_starting") : busy ? T("js_0162", { v0: u.percent || 0 }) : T("ui_0297");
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
        showToast("err", res.error || T("js_0168"), 4000);
      }
    });
  }

  if ($("btnCheckUpdates")) {
    $("btnCheckUpdates").addEventListener("click", async () => {
      const btn = $("btnCheckUpdates");
      btn.disabled = true;
      btn.textContent = T("upd_checking");
      try {
        const u = await window.heyst.checkUpdates();
        renderUpdateState(u);
        if (u && u.state === "available") {
          openModal();
        } else if (u && u.state === "up-to-date") {
          showToast("ok", T("js_0169", { v0: u.currentVersion }), 2800);
        } else if (u && u.state === "error") {
          showToast("warn", u.error || T("js_0170"), 3500);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = T("ui_0117");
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

  appState = st;
  appliedUiLang = getEffectiveAppLang(st && st.config);
  if (I18n) I18n.applyTranslations(appliedUiLang);

  await refreshBuiltinAssets();
  if (Icons) $("winMax").innerHTML = Icons.svg(isMax ? "restore" : "maximize", 12);
  else $("winMax").textContent = isMax ? "❐" : "□";
  downloadQueue = Array.isArray(queue) ? queue : [];
  renderLocalTranslatorStatus(localTr);
  await refreshPersonas();
  renderAppState(st);
  fillAppearanceForm();
  await refreshLocalModels();
  loadRecommendedModels();
  await refreshRoleplayPacks();
  await refreshCharactersAndChats(null, null);

  gpuInfo = gpu;
  renderGpuFooter();
  renderBackendPill();
  syncEngineBackendUI();
})();
