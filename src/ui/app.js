"use strict";

const $ = (id) => document.getElementById(id);
const RING_CIRC = 2 * Math.PI * 13;

let appState = null;
let characters = [];
let chats = [];
let personas = [];
let activePersona = null;
let loreEntries = [];
let activeCharacter = null;
let activeChat = null;
let localTrStatus = null;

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

// --- Avatar Yardimcisi ---
function renderAvatarElement(el, info) {
  if (!el) return;
  el.innerHTML = "";
  const name = (info && info.name) || "?";
  const color = (info && info.color) || "#5b8cff";
  const avatarUrl = (info && info.avatarUrl) || "";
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
  for (const k of ["settings", "roleplay", "translate"]) {
    $("dtab_" + k).classList.toggle("active", k === name);
    $("dpane_" + k).classList.toggle("hidden", k !== name);
  }
  if (name === "translate") {
    refreshLocalTranslatorStatus();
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
    showBanner("err", st.errorDetail, "Loglar", () => window.heyst.openLogs());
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
  $("cfgMaxTokens").value = cfg.sampling.maxTokens;
  $("cfgTopP").value = cfg.sampling.topP;
  $("cfgSysPrompt").value = cfg.sampling.systemPrompt || "";

  $("cfgCtx").value = cfg.runtime.ctxSize;
  $("cfgNgl").value = cfg.runtime.gpuLayers;
  $("cfgThreads").value = cfg.runtime.threads;
  $("cfgKv").value = cfg.runtime.kvCacheQuant || "";
  $("cfgFlashAttn").checked = Boolean(cfg.runtime.flashAttn);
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
      maxTokens: Number($("cfgMaxTokens").value),
      systemPrompt: $("cfgSysPrompt").value,
    },
    runtime: {
      ctxSize: Number($("cfgCtx").value),
      gpuLayers: Number($("cfgNgl").value),
      threads: Number($("cfgThreads").value),
      kvCacheQuant: $("cfgKv").value,
      flashAttn: $("cfgFlashAttn").checked,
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
  }
  $("btnDeletePersona").disabled = personas.length <= 1;
}

function openPersonaModal(personaObj = null) {
  $("personaModalTitle").textContent = personaObj ? "Personayı Düzenle" : "Yeni Persona";
  $("peId").value = personaObj ? personaObj.id : "";
  $("peAvatar").value = personaObj ? personaObj.avatar || "" : "";
  $("peName").value = personaObj ? personaObj.name || "" : "";
  $("peDesc").value = personaObj ? personaObj.description || "" : "";
  renderAvatarElement($("peAvatarPreview"), {
    name: (personaObj && personaObj.name) || "K",
    color: (personaObj && personaObj.color) || "#3b82f6",
    avatarUrl: (personaObj && personaObj.avatarUrl) || "",
  });
  $("personaModal").classList.remove("hidden");
}

// --- Author's Note (Sohbet Bazli) ---
function fillAuthorsNoteForm() {
  const an = (activeChat && activeChat.authorsNote) || { text: "", depth: 2, enabled: true };
  $("anEnabled").checked = an.enabled !== false;
  $("anDepth").value = Number.isFinite(Number(an.depth)) ? Number(an.depth) : 2;
  $("anText").value = an.text || "";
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
async function refreshCharactersAndChats(selectCharId = null, selectChatId = null) {
  characters = await window.heyst.listCharacters();
  const targetCharId =
    selectCharId ||
    (activeCharacter && activeCharacter.id) ||
    (appState && appState.config && appState.config.lastCharacterId) ||
    (characters[0] && characters[0].id);

  activeCharacter = characters.find((c) => c.id === targetCharId) || characters[0] || null;
  renderCharacterList();

  if (!activeCharacter) return;
  chats = await window.heyst.listChats(activeCharacter.id);

  const targetChatId =
    selectChatId ||
    (activeChat && activeChat.characterId === activeCharacter.id && activeChat.id) ||
    (appState && appState.config && appState.config.lastChatId) ||
    (chats[0] && chats[0].id);

  let loaded = targetChatId ? await window.heyst.getChat(targetChatId) : null;
  if (!loaded || loaded.characterId !== activeCharacter.id) {
    if (chats[0]) {
      loaded = await window.heyst.getChat(chats[0].id);
    } else {
      loaded = await window.heyst.createChat(activeCharacter.id);
      chats = await window.heyst.listChats(activeCharacter.id);
    }
  }

  activeChat = loaded;
  fillAuthorsNoteForm();
  renderChatList();
  renderChatHeader();
  renderMessages();
  await refreshLorebook();
  updateContextMeter();
}

function renderCharacterList() {
  const list = $("charList");
  list.innerHTML = "";
  for (const c of characters) {
    const item = document.createElement("div");
    item.className = "nav-item" + (activeCharacter && activeCharacter.id === c.id ? " active" : "");

    const main = document.createElement("div");
    main.className = "nav-item-main";

    const av = document.createElement("span");
    av.className = "mini-avatar";
    renderAvatarElement(av, c);

    const lbl = document.createElement("span");
    lbl.className = "nav-label";
    lbl.textContent = c.name;

    main.appendChild(av);
    main.appendChild(lbl);
    item.appendChild(main);

    item.onclick = async () => {
      if (activeRequest) return;
      await window.heyst.saveConfig({ lastCharacterId: c.id });
      await refreshCharactersAndChats(c.id, null);
    };
    list.appendChild(item);
  }
}

function renderChatList() {
  const list = $("chatList");
  list.innerHTML = "";
  for (const ch of chats) {
    const item = document.createElement("div");
    item.className = "nav-item" + (activeChat && activeChat.id === ch.id ? " active" : "");

    const main = document.createElement("div");
    main.className = "nav-item-main";
    const lbl = document.createElement("span");
    lbl.className = "nav-label";
    lbl.textContent = ch.title || "Sohbet";
    main.appendChild(lbl);

    const del = document.createElement("button");
    del.className = "nav-del";
    del.textContent = "✕";
    del.title = "Sohbeti sil";
    del.onclick = async (e) => {
      e.stopPropagation();
      if (activeRequest) return;
      await window.heyst.deleteChat(ch.id);
      if (activeChat && activeChat.id === ch.id) activeChat = null;
      await refreshCharactersAndChats(activeCharacter.id, null);
    };

    item.appendChild(main);
    item.appendChild(del);
    item.onclick = async () => {
      if (activeRequest) return;
      const loaded = await window.heyst.getChat(ch.id);
      if (loaded) {
        activeChat = loaded;
        await window.heyst.saveConfig({ lastChatId: loaded.id });
        fillAuthorsNoteForm();
        renderChatList();
        renderMessages();
        updateContextMeter();
      }
    };
    list.appendChild(item);
  }
}

function renderChatHeader() {
  if (!activeCharacter) return;
  renderAvatarElement($("chatAvatar"), activeCharacter);
  $("chatCharName").textContent = activeCharacter.name;
  $("chatCharTag").textContent = activeCharacter.tagline || "";
}

// --- Mesaj Bazli Ceviri ---
async function translateSingleMessage(msg) {
  if (!msg || translatingMsgIds.has(msg.id)) return;
  const sw = getActiveSwipe(msg);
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
    if (!res || !res.ok) {
      showToast("err", (res && res.error) || "Çeviri başarısız oldu.", 3500);
      return;
    }
    updateActiveSwipe(msg, (cur) => ({
      ...cur,
      translated: res.text,
      originalLang: cur.originalLang || sourceLang,
      translatedLang: targetLang,
      showTranslated: true,
    }));
    await window.heyst.saveChat(activeChat);
  } catch (err) {
    showToast("err", String(err.message || err), 3500);
  } finally {
    translatingMsgIds.delete(msg.id);
    renderMessages(false);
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

    const card = document.createElement("div");
    card.className = "msg " + (msg.role === "user" ? "user" : "assistant");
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
    if (msg.role === "assistant" && Array.isArray(msg.swipes) && msg.swipes.length > 1) {
      const sb = document.createElement("span");
      sb.className = "swipe-bar";
      const prev = document.createElement("button");
      prev.className = "swipe-btn";
      prev.textContent = "◀";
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
      next.textContent = "▶";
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
        btnToggleTr.textContent = sw.showTranslated ? "Orijinali Gör" : "Çeviriyi Gör";
        btnToggleTr.onclick = async () => {
          updateActiveSwipe(msg, (cur) => ({ ...cur, showTranslated: !cur.showTranslated }));
          await window.heyst.saveChat(activeChat);
          renderMessages(false);
        };
        tools.appendChild(btnToggleTr);

        const btnReTr = document.createElement("button");
        btnReTr.className = "msg-tool";
        btnReTr.textContent = isTranslatingThis ? "..." : "↻";
        btnReTr.title = "Güncel sağlayıcıyla yeniden çevir";
        btnReTr.disabled = isTranslatingThis;
        btnReTr.onclick = () => translateSingleMessage(msg);
        tools.appendChild(btnReTr);
      } else {
        const btnTr = document.createElement("button");
        btnTr.className = "msg-tool";
        btnTr.textContent = isTranslatingThis ? "Çevriliyor..." : "Çevir";
        btnTr.disabled = isTranslatingThis;
        btnTr.onclick = () => translateSingleMessage(msg);
        tools.appendChild(btnTr);
      }

      // Sohbet Dallandirma (Branch)
      const btnBranch = document.createElement("button");
      btnBranch.className = "msg-tool";
      btnBranch.textContent = "Dallandır";
      btnBranch.title = "Bu mesaja kadar olan geçmişi yeni bir sohbet olarak kopyala";
      btnBranch.onclick = async () => {
        if (activeRequest) return;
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
        btnRegen.textContent = "Yeniden Üret";
        btnRegen.onclick = () => regenerateLast();
        tools.appendChild(btnRegen);
      }

      const btnEdit = document.createElement("button");
      btnEdit.className = "msg-tool";
      btnEdit.textContent = "Düzenle";
      btnEdit.onclick = () => {
        editingMsgId = msg.id;
        renderMessages(false);
      };
      tools.appendChild(btnEdit);

      const btnCopy = document.createElement("button");
      btnCopy.className = "msg-tool";
      btnCopy.textContent = "Kopyala";
      btnCopy.onclick = () => {
        navigator.clipboard.writeText(getDisplayText(msg));
        showToast("ok", "Mesaj kopyalandı.");
      };
      tools.appendChild(btnCopy);

      const btnDel = document.createElement("button");
      btnDel.className = "msg-tool danger";
      btnDel.textContent = "Sil";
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
  const maxCtx = (appState && appState.config && appState.config.runtime.ctxSize) || 8192;
  if (!activeChat) {
    $("ctxMeter").textContent = `Bağlam: 0 / ${maxCtx} token`;
    return;
  }
  const combined = activeChat.messages.map((m) => getModelText(m)).join("\n");
  const approx = await window.heyst.countTokens(combined);
  $("ctxMeter").textContent = `Bağlam: ~${approx} / ${maxCtx} token`;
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

async function sendUserMessage() {
  if (activeRequest || !activeChat) return;
  const input = $("msgInput");
  const text = input.value.trim();
  if (!text) return;

  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }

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
    mode: "chat",
  });
}

async function regenerateLast() {
  if (activeRequest || !activeChat || activeChat.messages.length === 0) return;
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
    mode: "chat",
  });
}

async function continueLast() {
  if (activeRequest || !activeChat || activeChat.messages.length === 0) return;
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
  await window.heyst.saveConfig({ lastCharacterId: ch.id });
  await refreshCharactersAndChats(ch.id, null);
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
    meta.textContent = `${fmtSize(m.size)} · ${m.path}`;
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
    $("bakStatChars").textContent = `${stats.characters || 0} karakter · ${stats.chats || 0} sohbet · ${stats.avatars || 0} avatar`;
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
function openCharModal(charObj = null) {
  $("charModalTitle").textContent = charObj ? "Karakteri Düzenle" : "Yeni Karakter";
  $("ceId").value = charObj ? charObj.id : "";
  $("ceAvatar").value = charObj ? charObj.avatar || "" : "";
  $("ceName").value = charObj ? charObj.name : "";
  $("ceTagline").value = charObj ? charObj.tagline || "" : "";
  $("ceDesc").value = charObj ? charObj.description || "" : "";
  $("cePers").value = charObj ? charObj.personality || "" : "";
  $("ceScen").value = charObj ? charObj.scenario || "" : "";
  $("ceFirst").value = charObj ? charObj.firstMessage || "" : "";
  $("ceSysPrompt").value = charObj ? charObj.systemPrompt || "" : "";
  renderAvatarElement($("ceAvatarPreview"), {
    name: (charObj && charObj.name) || "K",
    color: (charObj && charObj.color) || "#5b8cff",
    avatarUrl: (charObj && charObj.avatarUrl) || "",
  });
  $("ceExportRow").classList.toggle("hidden", !charObj);
  $("btnDeleteChar").classList.toggle("hidden", !charObj || characters.length <= 1);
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
    $("winMax").textContent = isMax ? "❐" : "□";
  });

  $("btnToggleLeft").onclick = () => $("leftSidebar").classList.toggle("collapsed");
  $("btnToggleRight").onclick = () => $("rightDrawer").classList.toggle("collapsed");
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
    if (activeRequest || !activeCharacter) return;
    const ch = await window.heyst.createChat(activeCharacter.id);
    await window.heyst.saveConfig({ lastChatId: ch.id });
    await refreshCharactersAndChats(activeCharacter.id, ch.id);
  };

  $("btnResetChat").onclick = async () => {
    if (activeRequest || !activeCharacter) return;
    const ch = await window.heyst.createChat(activeCharacter.id);
    await window.heyst.saveConfig({ lastChatId: ch.id });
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

  $("btnPickCharAvatar").onclick = async () => {
    const res = await window.heyst.pickCharacterAvatar();
    if (!res || !res.ok) return;
    $("ceAvatar").value = res.fileName;
    renderAvatarElement($("ceAvatarPreview"), {
      name: $("ceName").value || "K",
      avatarUrl: res.avatarUrl,
    });
  };
  $("btnClearCharAvatar").onclick = () => {
    $("ceAvatar").value = "";
    renderAvatarElement($("ceAvatarPreview"), { name: $("ceName").value || "K" });
  };

  $("btnNewChar").onclick = () => openCharModal(null);
  $("btnEditChar").onclick = () => openCharModal(activeCharacter);
  $("btnCloseChar").onclick = () => $("charModal").classList.add("hidden");
  $("btnCancelChar").onclick = () => $("charModal").classList.add("hidden");

  $("btnSaveChar").onclick = async () => {
    const saved = await window.heyst.saveCharacter({
      id: $("ceId").value || undefined,
      avatar: $("ceAvatar").value,
      name: $("ceName").value,
      tagline: $("ceTagline").value,
      description: $("ceDesc").value,
      personality: $("cePers").value,
      scenario: $("ceScen").value,
      firstMessage: $("ceFirst").value,
      systemPrompt: $("ceSysPrompt").value,
    });
    $("charModal").classList.add("hidden");
    await window.heyst.saveConfig({ lastCharacterId: saved.id });
    await refreshCharactersAndChats(saved.id, null);
    showToast("ok", `Karakter kaydedildi: ${saved.name}`);
  };

  $("btnDeleteChar").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    await window.heyst.deleteCharacter(id);
    $("charModal").classList.add("hidden");
    activeCharacter = null;
    activeChat = null;
    await refreshCharactersAndChats();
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

  $("btnPickPersonaAvatar").onclick = async () => {
    const res = await window.heyst.pickPersonaAvatar();
    if (!res || !res.ok) return;
    $("peAvatar").value = res.fileName;
    renderAvatarElement($("peAvatarPreview"), {
      name: $("peName").value || "K",
      color: "#3b82f6",
      avatarUrl: res.avatarUrl,
    });
  };
  $("btnClearPersonaAvatar").onclick = () => {
    $("peAvatar").value = "";
    renderAvatarElement($("peAvatarPreview"), { name: $("peName").value || "K", color: "#3b82f6" });
  };

  $("btnSavePersona").onclick = async () => {
    const saved = await window.heyst.savePersona({
      id: $("peId").value || undefined,
      name: $("peName").value,
      description: $("peDesc").value,
      avatar: $("peAvatar").value,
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

    $("cfgTemp").value = rec.sampling.temperature;
    $("valTemp").textContent = Number(rec.sampling.temperature).toFixed(2);
    $("cfgMinP").value = rec.sampling.minP;
    $("valMinP").textContent = Number(rec.sampling.minP).toFixed(2);
    $("cfgTopP").value = rec.sampling.topP;
    $("cfgRep").value = rec.sampling.repeatPenalty;
    $("valRep").textContent = Number(rec.sampling.repeatPenalty).toFixed(2);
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
    }

    activeRequest = null;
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
        if (res && res.ok && res.text) {
          const cur = normalizeSwipe(msg.swipes[req.swipeIndex]);
          msg.swipes[req.swipeIndex] = {
            ...cur,
            originalLang: tr.modelLang,
            translatedLang: tr.userLang,
            translated: res.text,
            showTranslated: true,
          };
          await window.heyst.saveChat(activeChat);
        } else {
          showToast("warn", `Otomatik çeviri başarısız: ${(res && res.error) || ""}`, 3800);
        }
      } catch (err) {
        showToast("warn", `Otomatik çeviri hatası: ${err.message || err}`, 3800);
      } finally {
        translatingMsgIds.delete(msg.id);
        $("speedMeter").textContent = d.tokPerSec ? `Son yanıt: ${d.tokPerSec} tok/s` : "";
        renderMessages(true);
      }
    }
  });

  window.heyst.onChatError((e) => {
    if (!activeRequest || e.requestId !== activeRequest.requestId) return;
    activeRequest = null;
    renderMessages(false);
    showBanner("err", e.error || "Yanıt üretilirken hata oluştu.", "Loglar", () => window.heyst.openLogs());
  });
}

// --- Baslangic ---
(async () => {
  bindEvents();
  const [st, gpu, queue, isMax, localTr] = await Promise.all([
    window.heyst.getState(),
    window.heyst.getGpuInfo(),
    window.heyst.getDownloadQueue(),
    window.heyst.getMaximized(),
    window.heyst.getLocalTranslatorStatus(),
  ]);

  $("winMax").textContent = isMax ? "❐" : "□";
  downloadQueue = Array.isArray(queue) ? queue : [];
  renderLocalTranslatorStatus(localTr);
  await refreshPersonas();
  renderAppState(st);
  await refreshLocalModels();
  await refreshCharactersAndChats();

  gpuInfo = gpu;
  if (gpu && gpu.detected) {
    $("gpuFooter").textContent = `${gpu.name} · ${(gpu.totalMb / 1024).toFixed(1)} GB VRAM`;
  } else {
    $("gpuFooter").textContent = "NVIDIA RTX algılanamadı";
  }
})();
