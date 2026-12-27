"use strict";

const $ = (id) => document.getElementById(id);
const RING_CIRC = 2 * Math.PI * 13;

let appState = null;
let characters = [];
let chats = [];
let activeCharacter = null;
let activeChat = null;

let downloadQueue = [];
let localModels = [];
let localModelsByName = new Map();
let currentHfRepos = [];
let currentHfFiles = [];
let currentDirectFiles = [];

let activeRequest = null; // { requestId, msgId, swipeIndex, mode, baseText }
let editingMsgId = null;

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

// --- Durum & Baslik Cubugu ---
function renderAppState(st) {
  appState = st;
  const dot = $("modelDot");
  dot.className = "status-dot " + (st.phase === "ready" ? "ready" : st.phase === "loading" ? "loading" : st.phase === "error" ? "error" : "idle");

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
  updateContextMeter();
}

function fillSettingsForm(cfg) {
  if (!cfg) return;
  $("cfgUserName").value = cfg.general.userName || "Kullanici";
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
  renderChatList();
  renderChatHeader();
  renderMessages();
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
    av.style.background = c.color || "#5b8cff";
    av.textContent = (c.name || "?").slice(0, 1).toUpperCase();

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
  $("chatAvatar").textContent = (activeCharacter.name || "?").slice(0, 1).toUpperCase();
  $("chatAvatar").style.background = activeCharacter.color || "#5b8cff";
  $("chatCharName").textContent = activeCharacter.name;
  $("chatCharTag").textContent = activeCharacter.tagline || "";
}

function getActiveText(msg) {
  if (!msg) return "";
  if (Array.isArray(msg.swipes) && msg.swipes.length > 0) {
    const idx = Math.max(0, Math.min(msg.swipes.length - 1, msg.activeSwipe || 0));
    return msg.swipes[idx] || "";
  }
  return msg.content || "";
}

function renderMessages(scrollBottom = true) {
  const list = $("messageList");
  list.innerHTML = "";
  if (!activeChat || !Array.isArray(activeChat.messages)) return;

  const userName = (appState && appState.config && appState.config.general.userName) || "Kullanici";
  const charName = (activeCharacter && activeCharacter.name) || "Karakter";

  activeChat.messages.forEach((msg, idx) => {
    const isLast = idx === activeChat.messages.length - 1;
    const isStreamingThis = Boolean(activeRequest && activeRequest.msgId === msg.id);

    const card = document.createElement("div");
    card.className = "msg " + (msg.role === "user" ? "user" : "assistant");
    card.dataset.msgId = msg.id;

    const head = document.createElement("div");
    head.className = "msg-head";

    const author = document.createElement("div");
    author.className = "msg-author";
    author.textContent = msg.role === "user" ? userName : charName;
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
      btnCopy.onclick = () => navigator.clipboard.writeText(getActiveText(msg));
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
      ta.value = getActiveText(msg);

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
        if (!Array.isArray(msg.swipes) || msg.swipes.length === 0) {
          msg.swipes = [ta.value];
          msg.activeSwipe = 0;
        } else {
          msg.swipes[msg.activeSwipe] = ta.value;
        }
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
      body.innerHTML = formatRoleplayText(getActiveText(msg)) + (isStreamingThis ? '<span class="cursor-blink"></span>' : "");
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
  const combined = activeChat.messages.map((m) => getActiveText(m)).join("\n");
  const approx = await window.heyst.countTokens(combined);
  $("ctxMeter").textContent = `Bağlam: ~${approx} / ${maxCtx} token`;
}

// --- Mesaj Gonderme, Yeniden Uretme, Devam Et ---
function buildHistoryPayload(excludeLastAssistant = false) {
  const msgs = activeChat ? activeChat.messages : [];
  const slice = excludeLastAssistant ? msgs.slice(0, -1) : msgs;
  return slice.map((m) => ({
    role: m.role,
    content: getActiveText(m),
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

  const userMsg = {
    id: `m_${Date.now()}_u`,
    role: "user",
    swipes: [text],
    activeSwipe: 0,
    createdAt: Date.now(),
    meta: {},
  };
  const aiMsg = {
    id: `m_${Date.now()}_a`,
    role: "assistant",
    swipes: [""],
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
    mode: "chat",
  });
}

async function regenerateLast() {
  if (activeRequest || !activeChat || activeChat.messages.length === 0) return;
  const last = activeChat.messages[activeChat.messages.length - 1];
  if (last.role !== "assistant") return;

  if (!Array.isArray(last.swipes)) last.swipes = [getActiveText(last)];
  last.swipes.push("");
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
    mode: "chat",
  });
}

async function continueLast() {
  if (activeRequest || !activeChat || activeChat.messages.length === 0) return;
  if (!appState || !appState.modelExists) {
    openModelsModal("hf");
    return;
  }

  let last = activeChat.messages[activeChat.messages.length - 1];
  if (last.role !== "assistant") {
    const aiMsg = {
      id: `m_${Date.now()}_a`,
      role: "assistant",
      swipes: [""],
      activeSwipe: 0,
      createdAt: Date.now(),
      meta: {},
    };
    activeChat.messages.push(aiMsg);
    last = aiMsg;
  }

  const baseText = getActiveText(last);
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
    mode: "continue",
  });
}

// --- Model Yoneticisi & Kuyruk ---
function switchModelTab(name) {
  for (const k of ["local", "hf", "url"]) {
    $("mtab_" + k).classList.toggle("active", k === name);
    $("mpane_" + k).classList.toggle("hidden", k !== name);
  }
}

function openModelsModal(tab = "local") {
  showModalNotice("", "");
  $("modelsModal").classList.remove("hidden");
  switchModelTab(tab);
  refreshLocalModels();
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

// --- Karakter Modali ---
function openCharModal(charObj = null) {
  $("charModalTitle").textContent = charObj ? "Karakteri Düzenle" : "Yeni Karakter";
  $("ceId").value = charObj ? charObj.id : "";
  $("ceName").value = charObj ? charObj.name : "";
  $("ceTagline").value = charObj ? charObj.tagline || "" : "";
  $("ceDesc").value = charObj ? charObj.description || "" : "";
  $("cePers").value = charObj ? charObj.personality || "" : "";
  $("ceScen").value = charObj ? charObj.scenario || "" : "";
  $("ceFirst").value = charObj ? charObj.firstMessage || "" : "";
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
  $("tbDownloadBadge").onclick = () => openModelsModal("hf");
  $("btnOpenLogs").onclick = () => window.heyst.openLogs();
  $("btnStopVram").onclick = () => window.heyst.stopModel();

  $("btnCloseModels").onclick = () => $("modelsModal").classList.add("hidden");
  $("mtab_local").onclick = () => switchModelTab("local");
  $("mtab_hf").onclick = () => switchModelTab("hf");
  $("mtab_url").onclick = () => switchModelTab("url");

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

  $("btnNewChar").onclick = () => openCharModal(null);
  $("btnEditChar").onclick = () => openCharModal(activeCharacter);
  $("btnCloseChar").onclick = () => $("charModal").classList.add("hidden");
  $("btnCancelChar").onclick = () => $("charModal").classList.add("hidden");

  $("btnSaveChar").onclick = async () => {
    const saved = await window.heyst.saveCharacter({
      id: $("ceId").value || undefined,
      name: $("ceName").value,
      tagline: $("ceTagline").value,
      description: $("ceDesc").value,
      personality: $("cePers").value,
      scenario: $("ceScen").value,
      firstMessage: $("ceFirst").value,
    });
    $("charModal").classList.add("hidden");
    await window.heyst.saveConfig({ lastCharacterId: saved.id });
    await refreshCharactersAndChats(saved.id, null);
  };

  $("btnDeleteChar").onclick = async () => {
    const id = $("ceId").value;
    if (!id) return;
    await window.heyst.deleteCharacter(id);
    $("charModal").classList.add("hidden");
    activeCharacter = null;
    activeChat = null;
    await refreshCharactersAndChats();
  };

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

  // Sag cekmece ayarlari
  $("cfgTemp").oninput = () => { $("valTemp").textContent = Number($("cfgTemp").value).toFixed(2); };
  $("cfgMinP").oninput = () => { $("valMinP").textContent = Number($("cfgMinP").value).toFixed(2); };
  $("cfgRep").oninput = () => { $("valRep").textContent = Number($("cfgRep").value).toFixed(2); };

  $("btnSaveSettings").onclick = async () => {
    await window.heyst.saveConfig(readSettingsForm());
    renderMessages(false);
    showBanner("ok", "Ayarlar kaydedildi.");
    setTimeout(() => showBanner("", ""), 2200);
  };

  $("btnApplyReload").onclick = async () => {
    await window.heyst.saveConfig(readSettingsForm());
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

    msg.swipes[activeRequest.swipeIndex] = combined;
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
    const msg = activeChat.messages.find((m) => m.id === activeRequest.msgId);
    if (msg) {
      const combined =
        activeRequest.mode === "continue" && activeRequest.baseText
          ? activeRequest.baseText + (d.fullText && !d.fullText.startsWith(" ") ? " " : "") + d.fullText
          : d.fullText;
      msg.swipes[activeRequest.swipeIndex] = combined;
      msg.meta = { tokPerSec: d.tokPerSec, tokens: d.completionTokens };
    }
    activeRequest = null;
    $("speedMeter").textContent = d.tokPerSec ? `Son yanıt: ${d.tokPerSec} tok/s` : "";
    await window.heyst.saveChat(activeChat);
    renderMessages(true);
    updateContextMeter();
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
  const [st, gpu, queue, isMax] = await Promise.all([
    window.heyst.getState(),
    window.heyst.getGpuInfo(),
    window.heyst.getDownloadQueue(),
    window.heyst.getMaximized(),
  ]);

  $("winMax").textContent = isMax ? "❐" : "□";
  downloadQueue = Array.isArray(queue) ? queue : [];
  renderAppState(st);
  await refreshLocalModels();
  await refreshCharactersAndChats();

  if (gpu && gpu.detected) {
    $("gpuFooter").textContent = `${gpu.name} · ${(gpu.totalMb / 1024).toFixed(1)} GB VRAM`;
  } else {
    $("gpuFooter").textContent = "NVIDIA RTX algılanamadı";
  }
})();
