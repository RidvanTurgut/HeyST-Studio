"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  shell,
} = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const { createPaths, ensureRuntimeDirs, applyNotContentIndexed, isFile } = require("./paths");
const { loadConfig, toStorablePath, resolveStoredPath, sanitizeBackgroundSettings } = require("./config");
const { tMain } = require("./i18n-main");
const { Store } = require("./store");
const { LlmHost } = require("./llm-host");
const { DirectorService, computeDirectorRecommendation } = require("./director");
const { readGgufChatMeta } = require("./gguf-meta");
const {
  isPngBuffer,
  parseCharacterCardBuffer,
  parseCharacterCardFile,
  exportCharacterCardPng,
  exportCharacterCardJson,
  parseLorebookJson,
  exportLorebookJson,
} = require("./card-io");
const { TranslatorService } = require("./translator");
const {
  getGpuInfo,
  listLocalModels,
  searchHuggingFace,
  listRepoGgufFiles,
  ModelDownloader,
} = require("./model-downloader");
const {
  getRecommendedModels,
  getDirectorRecommendedModels,
  resolveRecommendedDownload,
} = require("./recommended-models");
const {
  computeRecommendedSettings,
  ModelProfileStore,
} = require("./model-profiles");
const {
  formatTimestampCompact,
  getBackupStats,
  createBackupFile,
  inspectBackupFile,
  restoreBackupFile,
} = require("./backup");
const {
  getRoleplayPack,
  listRoleplayPacks,
  loadDefaultVisualsMap,
  saveDefaultVisualForPack,
  getEffectiveVisuals,
  buildPackInstallPayload,
} = require("./roleplay-packs");
const {
  checkForUpdates,
  downloadUpdate,
  launchUpdaterAndQuit,
} = require("./updater");

// 1) Tum Electron verisini kurulum klasorune izole et
const paths = createPaths(app);
ensureRuntimeDirs(paths);

try {
  app.setPath("userData", paths.electronDir);
  app.setPath("sessionData", paths.electronSessionDir);
  app.setPath("logs", paths.logsDir);
  app.setPath("crashDumps", paths.crashDumpsDir);
  app.commandLine.appendSwitch("disk-cache-dir", paths.electronCacheDir);
} catch {}

// 2) Tek ornek kilidi
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const TRUSTED_URLS = new Set([
  pathToFileURL(paths.indexHtmlPath).href.toLowerCase(),
  pathToFileURL(paths.logsHtmlPath).href.toLowerCase(),
]);

let mainWindow = null;
let logsWindow = null;
let tray = null;
let store = null;
let profileStore = null;
let llm = null;
let director = null;
let downloader = null;
let translator = null;
let gpuInfoCache = null;
let gpuInfoPromise = null;
let isQuitting = false;
let quitPromise = null;

function ensureGpuInfo() {
  if (gpuInfoCache) return Promise.resolve(gpuInfoCache);
  if (!gpuInfoPromise) {
    gpuInfoPromise = getGpuInfo(paths.engineBackends).then((info) => {
      gpuInfoCache = info;
      gpuInfoPromise = null;
      return info;
    });
  }
  return gpuInfoPromise;
}

function getAppIconPath() {
  return path.join(__dirname, "ui", "assets", "icon.png");
}

function buildTrayIcon() {
  const iconPath = getAppIconPath();
  if (isFile(iconPath)) {
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) {
      return img.resize({ width: 16, height: 16, quality: "best" });
    }
  }
  return nativeImage.createEmpty();
}

function isTrustedSender(event) {
  const raw = event && event.senderFrame ? String(event.senderFrame.url || "") : "";
  const clean = raw.split("#")[0].split("?")[0].toLowerCase();
  return TRUSTED_URLS.has(clean);
}

function sendMain(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

const SUPPORTED_APP_LANGS = ["en", "tr", "de", "es", "fr", "it", "pt", "ru", "zh-CN", "ja", "ko"];

function detectSystemLang() {
  try {
    const raw = String((app && app.getLocale && app.getLocale()) || "").trim().toLowerCase();
    if (raw.startsWith("zh")) return "zh-CN";
    const two = raw.slice(0, 2);
    if (SUPPORTED_APP_LANGS.includes(two)) return two;
  } catch {}
  return "en";
}

function enrichSnapshot(snapshot) {
  const snap = snapshot || (llm ? llm.getSnapshot() : null);
  if (!snap) return snap;
  const globalBgFile =
    snap.config &&
    snap.config.appearance &&
    snap.config.appearance.background &&
    snap.config.appearance.background.fileName;
  return {
    ...snap,
    systemLang: detectSystemLang(),
    globalBackgroundUrl: store && globalBgFile ? store.getBackgroundUrl(globalBgFile) : "",
  };
}

function broadcastState(snapshot) {
  const snap = enrichSnapshot(snapshot || llm.getSnapshot());
  sendMain("app:state", snap);
  if (logsWindow && !logsWindow.isDestroyed()) {
    logsWindow.webContents.send("app:state", snap);
  }
  refreshTrayMenu(snap);
}

function openLogsWindow() {
  if (logsWindow && !logsWindow.isDestroyed()) {
    if (logsWindow.isMinimized()) logsWindow.restore();
    logsWindow.focus();
    return;
  }

  logsWindow = new BrowserWindow({
    title: tMain(getUiLang(), "logs_win_title"),
    width: 840,
    height: 560,
    minWidth: 640,
    minHeight: 400,
    icon: getAppIconPath(),
    backgroundColor: "#0e1015",
    autoHideMenuBar: true,
    webPreferences: {
      preload: paths.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  logsWindow.on("closed", () => {
    logsWindow = null;
  });
  logsWindow.loadFile(paths.logsHtmlPath);
}

function getUiLang() {
  const cfgLang = llm && llm.config && llm.config.general && llm.config.general.appLang;
  if (cfgLang && SUPPORTED_APP_LANGS.includes(cfgLang)) return cfgLang;
  return detectSystemLang();
}

function refreshTrayMenu(snap) {
  if (!tray || isQuitting) return;
  const st = snap || llm.getSnapshot();
  const lang = getUiLang();
  const label = st.llmRunning
    ? `${tMain(lang, "tray_active")}: ${st.loadedModelName || "Model"}`
    : st.phase === "loading"
    ? tMain(lang, "model_loading")
    : tMain(lang, "tray_off");

  const menu = Menu.buildFromTemplate([
    { label: `HeyST Studio — ${label}`, enabled: false },
    { type: "separator" },
    {
      label: tMain(lang, "tray_show"),
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: (() => {
        const list = Array.isArray(st.activeBackends)
          ? st.activeBackends
          : st.activeBackend
          ? [st.activeBackend]
          : [];
        const hasCpu = list.includes("cpu");
        const hasGpu = list.some((b) => b === "cuda" || b === "vulkan");
        if (hasCpu && hasGpu) return tMain(lang, "tray_stop_mem");
        if (hasCpu) return tMain(lang, "tray_stop_ram");
        return tMain(lang, "tray_stop_vram");
      })(),
      enabled: Boolean(st.anySlotRunning || st.llmRunning),
      click: () => llm.stopModel(),
    },
    {
      label: tMain(lang, "tray_logs"),
      click: () => openLogsWindow(),
    },
    { type: "separator" },
    {
      label: tMain(lang, "tray_exit"),
      click: () => gracefulQuit(),
    },
  ]);

  tray.setContextMenu(menu);
}

function createTray() {
  tray = new Tray(buildTrayIcon());
  tray.setToolTip("HeyST Studio");
  tray.on("click", () => {
    if (tray) tray.popUpContextMenu();
  });
  refreshTrayMenu();
}

function createMainWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    title: "HeyST Studio",
    width: 1380,
    height: 860,
    minWidth: 980,
    minHeight: 640,
    icon: getAppIconPath(),
    frame: false,
    backgroundColor: "#0e1015",
    webPreferences: {
      preload: paths.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on("maximize", () => sendMain("win:maximized", true));
  mainWindow.on("unmaximize", () => sendMain("win:maximized", false));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  // X butonuna basinca tray'e gizlenmez, tamamen kapanir
  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      gracefulQuit();
    }
  });

  mainWindow.loadFile(paths.indexHtmlPath);
}

function gracefulQuit() {
  if (quitPromise) return quitPromise;
  isQuitting = true;

  quitPromise = (async () => {
    if (downloader) downloader.shutdown();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
    if (logsWindow && !logsWindow.isDestroyed()) {
      logsWindow.destroy();
      logsWindow = null;
    }
    if (tray) {
      tray.destroy();
      tray = null;
    }
    try {
      await llm.shutdown();
    } catch {}
    app.exit(0);
  })();

  return quitPromise;
}

const IMAGE_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const EXT_BY_IMAGE_MIME = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

function fileToDataUrl(filePath) {
  if (!filePath || !isFile(filePath)) return "";
  const ext = path.extname(filePath).toLowerCase();
  const mime = IMAGE_MIME_BY_EXT[ext] || "image/png";
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function dataUrlToBuffer(dataUrl) {
  const raw = String(dataUrl || "");
  const m = raw.match(/^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const ext = EXT_BY_IMAGE_MIME[mime] || ".png";
  const buffer = Buffer.from(m[2], "base64");
  if (!buffer.length) return null;
  return { mime, ext, buffer };
}

function scanBuiltinDir(dirPath, prefix) {
  const out = [];
  try {
    if (!fs.existsSync(dirPath)) return out;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_MIME_BY_EXT[ext]) continue;
      const full = path.join(dirPath, entry.name);
      const baseName = path.basename(entry.name, ext).replace(/[_-]+/g, " ").trim();
      out.push({
        id: `${prefix}:${entry.name}`,
        name: baseName || entry.name,
        fileName: entry.name,
        url: pathToFileURL(full).href,
      });
    }
    out.sort((a, b) => a.name.localeCompare(b.name, "tr-TR"));
  } catch {}
  return out;
}

function mergeConfig(partial) {
  const cur = llm.config;
  const pApp = (partial && partial.appearance) || {};
  const curApp = cur.appearance || {};
  return {
    ...cur,
    ...(partial || {}),
    general: { ...cur.general, ...((partial && partial.general) || {}) },
    runtime: { ...cur.runtime, ...((partial && partial.runtime) || {}) },
    sampling: { ...cur.sampling, ...((partial && partial.sampling) || {}) },
    translation: { ...cur.translation, ...((partial && partial.translation) || {}) },
    appearance: {
      ...curApp,
      ...pApp,
      background: {
        ...(curApp.background || {}),
        ...(pApp.background || {}),
      },
      textColors: {
        ...(curApp.textColors || {}),
        ...(pApp.textColors || {}),
      },
    },
    director: {
      ...(cur.director || {}),
      ...((partial && partial.director) || {}),
    },
  };
}

function getActivePersona() {
  if (!store || !llm) return null;
  return store.getPersona(llm.config.activePersonaId);
}

function getActiveUserName() {
  const p = getActivePersona();
  return (p && p.name) || (llm && llm.config.general.userName) || "User";
}

function safeFileStem(name, fallback = "karakter") {
  const clean = String(name || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 64)
    .trim();
  return clean || fallback;
}

function importParsedCard(parsed) {
  let avatarFile = "";
  if (parsed.avatarBuffer) {
    avatarFile = store.saveAvatarBuffer(parsed.avatarBuffer, parsed.avatarExt || ".png", "char");
  }
  const saved = store.saveCharacter({
    ...parsed.character,
    avatar: avatarFile,
  });
  let importedLoreCount = 0;
  if (Array.isArray(parsed.loreEntries) && parsed.loreEntries.length > 0) {
    const res = store.importLoreEntries(parsed.loreEntries, saved.id);
    importedLoreCount = res.count;
  }
  return { ok: true, character: saved, importedLoreCount };
}

function registerIpc() {
  const guard = (fn) => async (event, ...args) => {
    if (!isTrustedSender(event)) return { ok: false, error: "Yetkisiz cagri" };
    return fn(...args);
  };

  // Pencere
  ipcMain.handle("win:minimize", guard(() => { if (mainWindow) mainWindow.minimize(); }));
  ipcMain.handle("win:toggle-maximize", guard(() => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  }));
  ipcMain.handle("win:close", guard(() => { gracefulQuit(); }));
  ipcMain.handle("win:get-maximized", guard(() => Boolean(mainWindow && mainWindow.isMaximized())));

  // Uygulama & LLM
  ipcMain.handle("app:get-state", guard(() => enrichSnapshot(llm.getSnapshot())));
  ipcMain.handle("app:save-config", guard((partial) => {
    const cleanPartial = partial && typeof partial === "object" ? { ...partial } : {};
    const saveProfileFlag = Boolean(cleanPartial._saveProfile);
    delete cleanPartial._saveProfile;

    const oldBgFile =
      llm.config &&
      llm.config.appearance &&
      llm.config.appearance.background &&
      llm.config.appearance.background.fileName
        ? path.basename(String(llm.config.appearance.background.fileName))
        : "";

    const snap = llm.updateConfig(mergeConfig(cleanPartial));
    const newBgFile =
      snap.config &&
      snap.config.appearance &&
      snap.config.appearance.background &&
      snap.config.appearance.background.fileName
        ? path.basename(String(snap.config.appearance.background.fileName))
        : "";
    if (oldBgFile && oldBgFile !== newBgFile && store) {
      store._deleteUnusedBackground(oldBgFile);
    }

    if (
      (saveProfileFlag || cleanPartial.runtime || cleanPartial.sampling) &&
      profileStore &&
      snap.modelExists &&
      snap.modelResolved
    ) {
      profileStore.saveForModelFile(snap.modelResolved, {
        runtime: snap.config.runtime,
        sampling: snap.config.sampling,
      });
      const updatedSnap = enrichSnapshot(llm.getSnapshot());
      broadcastState(updatedSnap);
      return updatedSnap;
    }
    const enriched = enrichSnapshot(snap);
    broadcastState(enriched);
    return enriched;
  }));
  ipcMain.handle("llm:start", guard((modelPath) => llm.startModel(modelPath !== undefined ? modelPath : null)));
  ipcMain.handle("llm:stop", guard(() => llm.stopModel()));
  ipcMain.handle("llm:tokenize", guard((text) => llm.countTokens(text)));

  // Karakter & Sohbet
  ipcMain.handle("store:list-characters", guard(() => store.listCharacters()));
  ipcMain.handle("store:save-character", guard((charObj) => store.saveCharacter(charObj)));
  ipcMain.handle("store:delete-character", guard((id) => store.deleteCharacter(id)));
  ipcMain.handle("store:list-chats", guard((charId) => store.listChats(charId)));
  ipcMain.handle("store:get-chat", guard((chatId) => store.getChat(chatId)));
  ipcMain.handle("store:create-chat", guard((charId, opts = {}) => {
    const safeOpts = opts && typeof opts === "object" ? opts : {};
    return store.createChat(charId, getActiveUserName(), {
      translation: llm.config.translation,
      lang: getUiLang(),
      title: safeOpts.title || "",
    });
  }));
  const normalizeGroupCharacterModels = (raw) => {
    if (!raw || typeof raw !== "object") return {};
    const out = {};
    for (const [cid, val] of Object.entries(raw)) {
      if (!val || typeof val !== "object") continue;
      const modelPath = val.modelPath ? toStorablePath(val.modelPath, paths.appRoot) : "";
      const backend = String(val.backend || "").trim().toLowerCase();
      if (modelPath || backend) out[cid] = { modelPath, backend };
    }
    return out;
  };
  ipcMain.handle("store:create-group-chat", guard((opts) => {
    try {
      const cleanOpts = {
        ...(opts || {}),
        characterModels: normalizeGroupCharacterModels(opts && opts.characterModels),
      };
      const chat = store.createGroupChat(cleanOpts, getActiveUserName(), {
        translation: llm.config.translation,
        lang: getUiLang(),
      });
      return { ok: true, chat };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));
  ipcMain.handle("store:update-group-chat", guard((chatId, patch) => {
    try {
      const cleanPatch = { ...(patch || {}) };
      if (cleanPatch.characterModels !== undefined) {
        cleanPatch.characterModels = normalizeGroupCharacterModels(cleanPatch.characterModels);
      }
      const chat = store.updateGroupChat(chatId, cleanPatch);
      return { ok: true, chat };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));
  ipcMain.handle("llm:sync-group-slots", guard(async (chatId) => {
    const chatObj = chatId ? store.getChat(chatId) : null;
    const assignments = [];
    if (chatObj && chatObj.isGroup && chatObj.groupSettings && chatObj.groupSettings.characterModels) {
      for (const cid of chatObj.characterIds || []) {
        const a = chatObj.groupSettings.characterModels[cid];
        if (a && (a.modelPath || a.backend)) assignments.push(a);
      }
    }
    return llm.syncGroupSlots(assignments);
  }));
  ipcMain.handle("store:save-chat", guard((chat) => store.saveChat(chat)));
  ipcMain.handle("store:rename-chat", guard((chatId, title) => store.renameChat(chatId, title)));
  ipcMain.handle("store:delete-chat", guard((chatId) => store.deleteChat(chatId)));
  ipcMain.handle("store:branch-chat", guard((chatId, upToIndex) => store.branchChat(chatId, upToIndex, { lang: getUiLang() })));
  ipcMain.handle("store:export-chat", guard(async (chatId) => {
    const chat = store.getChat(chatId);
    if (!chat) return { ok: false, error: tMain(getUiLang(), "main_0001") };
    const char = store.getCharacter(chat.characterId);
    const persona = getActivePersona();
    const charName = (char && char.name) || "Karakter";
    const userName =
      (persona && persona.name && persona.name.trim()) ||
      llm.config.general.userName ||
      tMain(getUiLang(), "ui_0074");
    const safeBase = String(chat.title || charName || "sohbet")
      .replace(/[<>:"/\\|?*]+/g, "_")
      .trim()
      .slice(0, 48) || "sohbet";

    const res = await dialog.showSaveDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0002"),
      defaultPath: `${safeBase}.md`,
      filters: [
        { name: "Markdown (.md)", extensions: ["md"] },
        { name: tMain(getUiLang(), "main_0003"), extensions: ["txt"] },
        { name: "JSON (.json)", extensions: ["json"] },
      ],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };

    const ext = path.extname(res.filePath).toLowerCase();
    let out = "";
    if (ext === ".json") {
      out = JSON.stringify(chat, null, 2);
    } else {
      const getText = (m) => {
        if (!m) return "";
        const sw = Array.isArray(m.swipes) && m.swipes[m.activeSwipe || 0];
        if (!sw) return String(m.content || "");
        if (typeof sw === "string") return sw;
        return sw.showTranslated && sw.translated ? sw.translated : sw.original || "";
      };
      const charNameById = new Map();
      if (chat.isGroup && Array.isArray(chat.characterIds)) {
        for (const cid of chat.characterIds) {
          const cObj = store.getCharacter(cid);
          if (cObj) charNameById.set(cObj.id, cObj.name || "Karakter");
        }
      }
      const getSpeakerName = (m) => {
        if (m.role === "user") return userName;
        if (m.characterId && charNameById.has(m.characterId)) {
          return charNameById.get(m.characterId);
        }
        return charName;
      };
      if (ext === ".txt") {
        out = `${chat.title || charName}\n${"=".repeat(32)}\n\n`;
        for (const m of chat.messages || []) {
          out += `[${getSpeakerName(m)}]\n${getText(m)}\n\n`;
        }
      } else {
        out = `# ${chat.title || charName}\n\n`;
        for (const m of chat.messages || []) {
          out += `**${getSpeakerName(m)}:**\n\n${getText(m)}\n\n---\n\n`;
        }
      }
    }
    fs.writeFileSync(res.filePath, out, "utf-8");
    return { ok: true, filePath: res.filePath };
  }));

function readPackOverrides() {
  try {
    if (paths.packVisualOverridesPath && isFile(paths.packVisualOverridesPath)) {
      const parsed = JSON.parse(fs.readFileSync(paths.packVisualOverridesPath, "utf-8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch {}
  return {};
}

function writePackOverrides(map) {
  fs.mkdirSync(path.dirname(paths.packVisualOverridesPath), { recursive: true });
  const tmp = `${paths.packVisualOverridesPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map || {}, null, 2), "utf-8");
  fs.renameSync(tmp, paths.packVisualOverridesPath);
}

function hydratePackVisual(vis) {
  const src = vis && typeof vis === "object" ? vis : {};
  const avAsset = src.avatarAsset ? path.basename(String(src.avatarAsset).trim()) : "";
  let avatarAssetUrl = "";
  if (avAsset) {
    const full = path.join(paths.builtinAvatarsDir, avAsset);
    if (isFile(full)) avatarAssetUrl = pathToFileURL(full).href;
  }
  const avatarFile = src.avatarFile ? path.basename(String(src.avatarFile).trim()) : "";
  const avatarThumb = src.avatarThumb ? path.basename(String(src.avatarThumb).trim()) : "";
  const bg = sanitizeBackgroundSettings(src.background, true);
  return {
    ...src,
    avatarAsset: avAsset,
    avatarAssetUrl,
    avatarFile,
    avatarUrl: avatarFile ? store.getAvatarUrl(avatarFile) : "",
    avatarThumb,
    avatarThumbUrl: avatarThumb ? store.getAvatarUrl(avatarThumb) : "",
    background: {
      ...bg,
      fileUrl: bg.fileName ? store.getBackgroundUrl(bg.fileName) : "",
    },
  };
}

function cloneVisualForCharacter(effective, thumbDataUrl = "") {
  let avatarFile = "";
  let avatarThumb = "";
  if (effective.avatarFile) {
    const srcFull = store.resolveAvatarPath(effective.avatarFile);
    if (srcFull) avatarFile = store.saveAvatarFromFile(srcFull, "char");
  } else if (effective.avatarAsset) {
    const builtinFull = path.join(paths.builtinAvatarsDir, path.basename(effective.avatarAsset));
    if (isFile(builtinFull)) avatarFile = store.saveAvatarFromFile(builtinFull, "char");
  }

  if (thumbDataUrl) {
    const parsedThumb = dataUrlToBuffer(thumbDataUrl);
    if (parsedThumb) {
      avatarThumb = store.saveAvatarBuffer(parsedThumb.buffer, ".png", "char_thumb");
    }
  } else if (effective.avatarThumb) {
    const srcThumbFull = store.resolveAvatarPath(effective.avatarThumb);
    if (srcThumbFull) avatarThumb = store.saveAvatarFromFile(srcThumbFull, "char_thumb");
  }

  const nextBg = sanitizeBackgroundSettings(effective.background, true);
  if (nextBg.mode === "custom" && nextBg.fileName) {
    const srcBgFull = store.resolveBackgroundPath(nextBg.fileName);
    nextBg.fileName = srcBgFull ? store.saveBackgroundFromFile(srcBgFull, "bg") : "";
    if (!nextBg.fileName) nextBg.mode = "solid";
  }

  return {
    avatar: avatarFile,
    avatarThumb,
    avatarCrop: effective.avatarCrop ? { ...effective.avatarCrop } : null,
    background: nextBg,
  };
}

function applyVisualToInstalledPackChars(packId, effective, thumbDataUrl = "") {
  const matches = store.listCharacters().filter((c) => c.sourcePackId === packId);
  let updated = 0;
  for (const ch of matches) {
    const cloned = cloneVisualForCharacter(effective, thumbDataUrl);
    store.saveCharacter({
      id: ch.id,
      name: ch.name,
      avatar: cloned.avatar,
      avatarThumb: cloned.avatarThumb,
      avatarCrop: cloned.avatarCrop,
      background: cloned.background,
    });
    updated += 1;
  }
  return updated;
}

function cleanupOldOverrideMedia(oldOv) {
  if (!oldOv || typeof oldOv !== "object") return;
  if (oldOv.avatarFile) store._deleteUnusedAvatar(oldOv.avatarFile);
  if (oldOv.avatarThumb) store._deleteUnusedAvatar(oldOv.avatarThumb);
  if (oldOv.background && oldOv.background.fileName) {
    store._deleteUnusedBackground(oldOv.background.fileName);
  }
}

  // Hazir Roleplay Paketleri
  ipcMain.handle("packs:list", guard(() => {
    const { categories, items } = listRoleplayPacks();
    const defaultMap = loadDefaultVisualsMap(paths.packVisualsDefaultPath);
    const overrideMap = readPackOverrides();
    const installedByPack = {};
    for (const ch of store.listCharacters()) {
      if (!ch.sourcePackId || ch.isPackInstance) continue;
      if (!installedByPack[ch.sourcePackId]) installedByPack[ch.sourcePackId] = [];
      const lg = ch.sourceLang || "tr";
      if (!installedByPack[ch.sourcePackId].includes(lg)) {
        installedByPack[ch.sourcePackId].push(lg);
      }
    }

    const enriched = items.map((p) => {
      const { effective, defaults, hasUserOverride } = getEffectiveVisuals(
        p,
        defaultMap,
        overrideMap
      );
      return {
        ...p,
        visuals: hydratePackVisual(effective),
        defaultVisuals: hydratePackVisual(defaults),
        hasUserOverride,
        installedLangs: installedByPack[p.id] || [],
      };
    });

    return { ok: true, isDev: !paths.isPackaged, categories, items: enriched };
  }));

  ipcMain.handle("packs:install", guard((opts) => {
    try {
      const packId = String((opts && opts.packId) || "").trim();
      const lang = String((opts && opts.lang) || "en").toLowerCase() === "tr" ? "tr" : "en";
      const startChat = Boolean(opts && opts.startChat);
      const saveToLibrary = Boolean(opts && opts.saveToLibrary);
      const thumbDataUrl = String((opts && opts.thumbDataUrl) || "");
      const pack = getRoleplayPack(packId);
      if (!pack) {
        return { ok: false, error: tMain(getUiLang(), "main_0004") };
      }

      const defaultMap = loadDefaultVisualsMap(paths.packVisualsDefaultPath);
      const overrideMap = readPackOverrides();
      const { effective } = getEffectiveVisuals(pack, defaultMap, overrideMap);
      const payload = buildPackInstallPayload(packId, lang, effective);
      if (!payload) {
        return { ok: false, error: tMain(getUiLang(), "main_0004") };
      }

      const visualClone = cloneVisualForCharacter(effective, thumbDataUrl);
      let savedChar;
      let importedLoreCount = 0;

      if (saveToLibrary) {
        savedChar = store.saveCharacter({
          ...payload.character,
          isPackInstance: false,
          savedToLibraryExplicitly: true,
          avatar: visualClone.avatar,
          avatarThumb: visualClone.avatarThumb,
          avatarCrop: visualClone.avatarCrop,
          background: visualClone.background,
        });
        const importedLore = store.importLoreEntries(payload.loreEntries, savedChar.id);
        importedLoreCount = importedLore.count;
      } else {
        const instanceId = `packinst_${packId}_${lang}`;
        savedChar = store.saveCharacter({
          ...payload.character,
          id: instanceId,
          forceId: instanceId,
          isPackInstance: true,
          avatar: visualClone.avatar,
          avatarThumb: visualClone.avatarThumb,
          avatarCrop: visualClone.avatarCrop,
          background: visualClone.background,
        });
        const existingCharLore = store
          .listLoreEntries(instanceId)
          .filter((e) => e.characterId === instanceId);
        if (existingCharLore.length === 0) {
          const importedLore = store.importLoreEntries(payload.loreEntries, savedChar.id);
          importedLoreCount = importedLore.count;
        }
      }

      let chat = null;
      if (startChat) {
        chat = store.createChat(savedChar.id, getActiveUserName(), {
          translation: llm.config.translation,
          lang: getUiLang(),
          title: (opts && opts.title) || "",
        });
        const prevRecent = Array.isArray(llm.config.recentCharacterIds)
          ? llm.config.recentCharacterIds
          : [];
        const nextRecent = [savedChar.id, ...prevRecent.filter((id) => id !== savedChar.id)].slice(0, 10);
        llm.updateConfig(
          mergeConfig({
            lastCharacterId: savedChar.id,
            lastChatId: chat.id,
            recentCharacterIds: nextRecent,
          })
        );
      }

      return {
        ok: true,
        character: savedChar,
        chat,
        importedLoreCount,
        lang: payload.lang,
        savedToLibrary: saveToLibrary,
      };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("packs:save-visual-override", guard((opts) => {
    try {
      const packId = String((opts && opts.packId) || "").trim();
      const pack = getRoleplayPack(packId);
      if (!pack) return { ok: false, error: tMain(getUiLang(), "main_0005") };

      const overrides = readPackOverrides();
      const oldOv = overrides[packId] || null;
      const cleanBg = sanitizeBackgroundSettings(opts && opts.background, true);
      if (cleanBg.mode === "inherit") cleanBg.mode = "solid";
      const avatarCrop = opts && opts.avatarCrop ? opts.avatarCrop : null;
      const nextOv = {
        avatarAsset: opts && opts.avatarAsset ? path.basename(String(opts.avatarAsset)) : "",
        avatarFile: opts && opts.avatarFile ? path.basename(String(opts.avatarFile)) : "",
        avatarThumb: opts && opts.avatarThumb ? path.basename(String(opts.avatarThumb)) : "",
        avatarCrop,
        background: cleanBg,
        updatedAt: Date.now(),
      };
      overrides[packId] = nextOv;
      writePackOverrides(overrides);
      if (oldOv) cleanupOldOverrideMedia(oldOv);

      let updatedChars = 0;
      if (opts && opts.applyToInstalled) {
        const defaultMap = loadDefaultVisualsMap(paths.packVisualsDefaultPath);
        const { effective } = getEffectiveVisuals(pack, defaultMap, overrides);
        updatedChars = applyVisualToInstalledPackChars(packId, effective, "");
      }

      return { ok: true, updatedChars };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("packs:reset-visual-override", guard((opts) => {
    try {
      const packId = String((opts && opts.packId) || "").trim();
      const pack = getRoleplayPack(packId);
      if (!pack) return { ok: false, error: tMain(getUiLang(), "main_0005") };

      const overrides = readPackOverrides();
      const oldOv = overrides[packId] || null;
      if (oldOv) {
        delete overrides[packId];
        writePackOverrides(overrides);
        cleanupOldOverrideMedia(oldOv);
      }

      let updatedChars = 0;
      if (opts && opts.applyToInstalled) {
        const defaultMap = loadDefaultVisualsMap(paths.packVisualsDefaultPath);
        const { defaults } = getEffectiveVisuals(pack, defaultMap, {});
        const defaultThumbDataUrl = String((opts && opts.defaultThumbDataUrl) || "");
        updatedChars = applyVisualToInstalledPackChars(packId, defaults, defaultThumbDataUrl);
      }

      return { ok: true, updatedChars };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("packs:save-default-visual", guard((opts) => {
    try {
      if (paths.isPackaged) {
        return { ok: false, error: tMain(getUiLang(), "main_0006") };
      }
      const packId = String((opts && opts.packId) || "").trim();
      const pack = getRoleplayPack(packId);
      if (!pack) return { ok: false, error: tMain(getUiLang(), "main_0005") };
      if (opts && opts.avatarFile) {
        return {
          ok: false,
          error: tMain(getUiLang(), "main_0007"),
        };
      }
      const bg = sanitizeBackgroundSettings(opts && opts.background, true);
      if (bg.mode === "custom") {
        return {
          ok: false,
          error: tMain(getUiLang(), "main_0008"),
        };
      }
      if (bg.mode === "inherit") bg.mode = "solid";

      const saved = saveDefaultVisualForPack(paths.packVisualsDefaultPath, packId, {
        avatarAsset: (opts && opts.avatarAsset) || "",
        avatarFallbackSvg:
          (pack.visuals && pack.visuals.avatarFallbackSvg) || "svg_female",
        avatarCrop: opts && opts.avatarCrop ? opts.avatarCrop : null,
        background: bg,
      });

      // Varsayilan guncellendiyse gecici kullanici override'ini da temizle
      const overrides = readPackOverrides();
      if (overrides[packId]) {
        const oldOv = overrides[packId];
        delete overrides[packId];
        writePackOverrides(overrides);
        cleanupOldOverrideMedia(oldOv);
      }

      let updatedChars = 0;
      if (opts && opts.applyToInstalled) {
        const thumbDataUrl = String((opts && opts.thumbDataUrl) || "");
        updatedChars = applyVisualToInstalledPackChars(packId, saved, thumbDataUrl);
      }

      return { ok: true, visual: saved, updatedChars };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  // Avatar, Arka Plan, Hazir Varliklar & SillyTavern Kart IO
  ipcMain.handle("assets:list-builtin", guard(() => ({
    avatars: scanBuiltinDir(paths.builtinAvatarsDir, "asset"),
    backgrounds: scanBuiltinDir(paths.builtinBackgroundsDir, "asset"),
  })));

  ipcMain.handle("media:pick-image-data", guard(async (opts) => {
    const title = String((opts && opts.title) || tMain(getUiLang(), "ui_0106"));
    const res = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ["openFile"],
      filters: [{ name: tMain(getUiLang(), "main_0009"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    const fp = res.filePaths[0];
    try {
      return {
        ok: true,
        fileName: path.basename(fp),
        ext: path.extname(fp).toLowerCase() || ".png",
        dataUrl: fileToDataUrl(fp),
      };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("media:read-builtin-data-url", guard((opts) => {
    const kind = (opts && opts.kind) === "background" ? "background" : "avatar";
    const safeName = path.basename(String((opts && opts.fileName) || "").trim());
    if (!safeName) return { ok: false, error: tMain(getUiLang(), "main_0010") };
    const baseDir = kind === "background" ? paths.builtinBackgroundsDir : paths.builtinAvatarsDir;
    const full = path.join(baseDir, safeName);
    if (!isFile(full)) return { ok: false, error: tMain(getUiLang(), "main_0011") };
    try {
      return { ok: true, fileName: safeName, dataUrl: fileToDataUrl(full) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("avatar:read-data-url", guard((fileName) => {
    const full = store.resolveAvatarPath(fileName);
    if (!full) return { ok: false, error: tMain(getUiLang(), "main_0012") };
    try {
      return { ok: true, fileName: path.basename(full), dataUrl: fileToDataUrl(full) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("avatar:save-pair", guard((opts) => {
    try {
      const kind = (opts && opts.kind) === "persona" ? "persona" : "char";
      const existingAvatarFile = path.basename(String((opts && opts.existingAvatarFile) || "").trim());
      let avatarFile = existingAvatarFile;

      if (opts && opts.originalDataUrl) {
        const parsedOrig = dataUrlToBuffer(opts.originalDataUrl);
        if (!parsedOrig) return { ok: false, error: tMain(getUiLang(), "main_0013") };
        avatarFile = store.saveAvatarBuffer(parsedOrig.buffer, parsedOrig.ext, kind);
      }

      let thumbFile = "";
      if (opts && opts.thumbDataUrl) {
        const parsedThumb = dataUrlToBuffer(opts.thumbDataUrl);
        if (!parsedThumb) return { ok: false, error: tMain(getUiLang(), "main_0014") };
        thumbFile = store.saveAvatarBuffer(parsedThumb.buffer, ".png", `${kind}_thumb`);
      }

      const avatarUrl = store.getAvatarUrl(avatarFile);
      const avatarThumbUrl = store.getAvatarUrl(thumbFile) || avatarUrl;
      return {
        ok: true,
        avatar: avatarFile,
        avatarUrl,
        avatarThumb: thumbFile,
        avatarThumbUrl,
      };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("bg:pick-image", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0015"),
      properties: ["openFile"],
      filters: [{ name: tMain(getUiLang(), "main_0009"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      const fileName = store.saveBackgroundFromFile(res.filePaths[0], "bg");
      return { ok: true, fileName, fileUrl: store.getBackgroundUrl(fileName) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("bg:get-url", guard((fileName) => store.getBackgroundUrl(fileName)));

  ipcMain.handle("char:pick-avatar", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0016"),
      properties: ["openFile"],
      filters: [{ name: tMain(getUiLang(), "main_0009"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    const fileName = store.saveAvatarFromFile(res.filePaths[0], "char");
    return { ok: true, fileName, avatarUrl: store.getAvatarUrl(fileName) };
  }));

  ipcMain.handle("card:import-dialog", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0017"),
      properties: ["openFile"],
      filters: [
        { name: tMain(getUiLang(), "main_0018"), extensions: ["png", "json"] },
        { name: tMain(getUiLang(), "main_0019"), extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      const parsed = parseCharacterCardFile(res.filePaths[0]);
      return importParsedCard(parsed);
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("card:pick-parse-dialog", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0017"),
      properties: ["openFile"],
      filters: [
        { name: tMain(getUiLang(), "main_0018"), extensions: ["png", "json"] },
        { name: tMain(getUiLang(), "main_0019"), extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      const parsed = parseCharacterCardFile(res.filePaths[0]);
      return {
        ok: true,
        isPng: Boolean(parsed.avatarBuffer),
        avatarDataUrl: parsed.avatarBuffer
          ? `data:image/png;base64,${parsed.avatarBuffer.toString("base64")}`
          : "",
        character: parsed.character,
        loreEntries: parsed.loreEntries || [],
        spec: parsed.spec || "",
      };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("card:import-parsed", guard(async (payload) => {
    try {
      if (!payload || !payload.character || typeof payload.character !== "object") {
        return { ok: false, error: tMain(getUiLang(), "main_0020") };
      }
      let avatarBuffer = null;
      let avatarExt = "";
      if (payload.avatarDataUrl) {
        const decoded = dataUrlToBuffer(payload.avatarDataUrl);
        if (decoded && decoded.buffer) {
          avatarBuffer = decoded.buffer;
          avatarExt = decoded.ext || ".png";
        }
      }
      return importParsedCard({
        character: payload.character,
        loreEntries: Array.isArray(payload.loreEntries) ? payload.loreEntries : [],
        avatarBuffer,
        avatarExt,
      });
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("lore:import-entries", guard((entries, characterId = "") => {
    try {
      if (!Array.isArray(entries) || entries.length === 0) return { ok: true, count: 0 };
      const res = store.importLoreEntries(entries, characterId || "");
      return { ok: true, count: res.count };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("card:import-buffer", guard(async (opts) => {
    try {
      const fileName = String((opts && opts.fileName) || "");
      const rawData = opts && opts.data;
      const buf =
        typeof rawData === "string"
          ? Buffer.from(rawData, "base64")
          : Buffer.from(rawData || []);
      if (!buf.length) throw new Error(tMain(getUiLang(), "main_0020"));
      const parsed = parseCharacterCardBuffer(buf, fileName);
      return importParsedCard(parsed);
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("card:export-dialog", guard(async (opts) => {
    try {
      const charId = opts && opts.characterId;
      const format = String((opts && opts.format) || "png").toLowerCase() === "json" ? "json" : "png";
      const character = store.getCharacter(charId);
      if (!character) return { ok: false, error: tMain(getUiLang(), "main_0021") };

      const defaultName = `${safeFileStem(character.name)}.${format}`;
      const res = await dialog.showSaveDialog(mainWindow, {
        title: tMain(getUiLang(), "main_0022", { v0: format }),
        defaultPath: defaultName,
        filters:
          format === "png"
            ? [{ name: tMain(getUiLang(), "main_0023"), extensions: ["png"] }]
            : [{ name: tMain(getUiLang(), "main_0024"), extensions: ["json"] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };

      const charLore = store
        .listLoreEntries(character.id)
        .filter((e) => e.characterId === character.id);

      if (format === "json") {
        const jsonText = exportCharacterCardJson(character, charLore);
        fs.writeFileSync(res.filePath, jsonText, "utf-8");
        return { ok: true, filePath: res.filePath };
      }

      let basePng = null;
      const avatarFull = store.resolveAvatarPath(character.avatar);
      if (avatarFull) {
        const rawBuf = fs.readFileSync(avatarFull);
        if (isPngBuffer(rawBuf)) {
          basePng = rawBuf;
        } else {
          const img = nativeImage.createFromPath(avatarFull);
          if (!img.isEmpty()) basePng = img.toPNG();
        }
      }

      const outPng = exportCharacterCardPng(character, basePng, charLore);
      fs.writeFileSync(res.filePath, outPng);
      return { ok: true, filePath: res.filePath };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  // Personalalar
  ipcMain.handle("persona:list", guard(() => ({
    items: store.listPersonas(),
    activeId: (getActivePersona() || {}).id || "",
  })));

  ipcMain.handle("persona:save", guard((personaObj) => {
    const saved = store.savePersona(personaObj);
    const active = getActivePersona();
    if (!llm.config.activePersonaId || (active && active.id === saved.id)) {
      llm.updateConfig(
        mergeConfig({
          activePersonaId: saved.id,
          general: { userName: saved.name },
        })
      );
    }
    return saved;
  }));

  ipcMain.handle("persona:delete", guard((id) => {
    const res = store.deletePersona(id);
    if (!res.ok) return res;
    if (llm.config.activePersonaId === id) {
      const next = store.listPersonas()[0];
      if (next) {
        llm.updateConfig(
          mergeConfig({
            activePersonaId: next.id,
            general: { userName: next.name },
          })
        );
      }
    }
    return { ok: true };
  }));

  ipcMain.handle("persona:set-active", guard((id) => {
    const target = store.getPersona(id);
    if (!target) return { ok: false, error: tMain(getUiLang(), "main_0025") };
    llm.updateConfig(
      mergeConfig({
        activePersonaId: target.id,
        general: { userName: target.name },
      })
    );
    return { ok: true, persona: target };
  }));

  ipcMain.handle("persona:pick-avatar", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0026"),
      properties: ["openFile"],
      filters: [{ name: tMain(getUiLang(), "main_0009"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    const fileName = store.saveAvatarFromFile(res.filePaths[0], "persona");
    return { ok: true, fileName, avatarUrl: store.getAvatarUrl(fileName) };
  }));

  // Lorebook / World Info
  ipcMain.handle("lore:list", guard((charId) => store.listLoreEntries(charId || "")));
  ipcMain.handle("lore:save", guard((entry) => store.saveLoreEntry(entry)));
  ipcMain.handle("lore:delete", guard((id) => store.deleteLoreEntry(id)));

  ipcMain.handle("lore:import-dialog", guard(async (characterId = "") => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0027"),
      properties: ["openFile"],
      filters: [{ name: tMain(getUiLang(), "main_0028"), extensions: ["json"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      const text = fs.readFileSync(res.filePaths[0], "utf-8");
      const entries = parseLorebookJson(text);
      const imported = store.importLoreEntries(entries, characterId || "");
      return { ok: true, count: imported.count };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("lore:export-dialog", guard(async (characterId = "") => {
    const entries = store.listLoreEntries(characterId || "");
    const res = await dialog.showSaveDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0029"),
      defaultPath: "heyst-lorebook.json",
      filters: [{ name: tMain(getUiLang(), "main_0028"), extensions: ["json"] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      const jsonText = exportLorebookJson(entries);
      fs.writeFileSync(res.filePath, jsonText, "utf-8");
      return { ok: true, filePath: res.filePath, count: entries.length };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  // Ceviri (Online + Yerel CPU)
  ipcMain.handle("translate:text", guard(async (opts) => {
    try {
      const mergedCfg = {
        ...llm.config.translation,
        ...((opts && opts.configOverride) || {}),
      };
      const protectedNames = [
        getActiveUserName(),
        ...((opts && Array.isArray(opts.protectedNames)) ? opts.protectedNames : []),
      ].filter(Boolean);
      const translated = await translator.translate(opts && opts.text, {
        sourceLang: opts && opts.sourceLang,
        targetLang: opts && opts.targetLang,
        config: mergedCfg,
        protectedNames,
      });
      return { ok: true, text: translated };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("translate:local-status", guard((lang) => {
    const target = String(lang || (llm.config.translation && llm.config.translation.userLang) || "tr");
    return translator.getLocalStatus(target);
  }));
  ipcMain.handle("translate:local-download", guard(async (lang) => {
    const target = String(lang || (llm.config.translation && llm.config.translation.userLang) || "tr");
    return translator.downloadLocalModels((st) => sendMain("translate:local-progress", st), target);
  }));
  ipcMain.handle("translate:local-delete", guard(async (lang) => {
    const target = String(lang || (llm.config.translation && llm.config.translation.userLang) || "tr");
    const res = await translator.deleteLocalModels(target);
    sendMain("translate:local-progress", translator.getLocalStatus(target));
    return res;
  }));

  function looksNonEnglish(text) {
    const s = String(text || "");
    if (!s.trim()) return false;
    if (/[çğıöşüÇĞİÖŞÜäöüßÄÖÜéèêëàâîïôùûñáíóúА-Яа-яЁё一-龥ぁ-んァ-ン가-힣؀-ۿ]/.test(s)) {
      return true;
    }
    return /\b(ben|sen|ve|bir|bu|icin|ama|degil|merhaba|selam|nasil|neden|burada|orada)\b/i.test(s);
  }

  function hashCharPromptFields(c) {
    const payload = [
      c && c.description,
      c && c.personality,
      c && c.scenario,
      c && c.systemPrompt,
      c && c.mesExample,
      c && c.postHistoryInstructions,
    ].map((x) => String(x || "")).join("\n||\n");
    return crypto.createHash("sha256").update(payload, "utf-8").digest("hex").slice(0, 24);
  }

  async function resolveCharacterForModel(charObj, trCfg) {
    if (!charObj) return charObj;
    const needsEn =
      trCfg &&
      (trCfg.mode === "both" || trCfg.mode === "incoming") &&
      String(trCfg.modelLang || "en").toLowerCase() === "en";
    if (!needsEn) return charObj;

    // 1) Hazir paket karakteriyse dogrudan paketin EN surumunu kullan (sifir gecikme)
    if (charObj.sourcePackId) {
      const pack = getRoleplayPack(charObj.sourcePackId);
      const enLoc = pack && pack.locales && pack.locales.en;
      if (enLoc) {
        return {
          ...charObj,
          description: enLoc.description || charObj.description || "",
          personality: enLoc.personality || charObj.personality || "",
          scenario: enLoc.scenario || charObj.scenario || "",
          systemPrompt: enLoc.systemPrompt || charObj.systemPrompt || "",
          mesExample: enLoc.mesExample || charObj.mesExample || "",
          postHistoryInstructions: enLoc.postHistoryInstructions || charObj.postHistoryInstructions || "",
        };
      }
    }

    // 2) Ozel / kullanici karakteri: Ingilizce disi ise bir kez cevirip enCache altinda sakla
    const fields = ["description", "personality", "scenario", "systemPrompt", "mesExample", "postHistoryInstructions"];
    const combined = fields.map((f) => String(charObj[f] || "")).join("\n");
    if (!looksNonEnglish(combined)) return charObj;

    const hash = hashCharPromptFields(charObj);
    if (charObj.enCache && charObj.enCache.hash === hash) {
      const patched = { ...charObj };
      for (const f of fields) {
        if (typeof charObj.enCache[f] === "string" && charObj.enCache[f].trim()) {
          patched[f] = charObj.enCache[f];
        }
      }
      return patched;
    }

    const cache = { hash, updatedAt: Date.now() };
    const patched = { ...charObj };
    for (const f of fields) {
      const val = String(charObj[f] || "").trim();
      if (!val || !looksNonEnglish(val)) {
        cache[f] = val;
        continue;
      }
      try {
        const translated = await translator.translate(val, {
          sourceLang: "auto",
          targetLang: "en",
          config: trCfg,
          protectedNames: [getActiveUserName(), charObj && charObj.name].filter(Boolean),
        });
        if (translated && translated.trim()) {
          cache[f] = translated.trim();
          patched[f] = translated.trim();
        }
      } catch (err) {
        llm.log(`Karakter EN onbellek cevirisi basarisiz (${charObj.name}.${f}): ${err.message || err}`);
      }
    }
    try {
      store.saveCharacterEnCache(charObj.id, cache);
    } catch {}
    return patched;
  }

  function matchPackGreetingToEnglish(text, charObj, userName) {
    if (!charObj || !charObj.sourcePackId) return "";
    const pack = getRoleplayPack(charObj.sourcePackId);
    if (!pack || !pack.locales || !pack.locales.tr || !pack.locales.en) return "";
    const trList = [pack.locales.tr.firstMessage, ...(pack.locales.tr.alternateGreetings || [])].filter(Boolean);
    const enList = [pack.locales.en.firstMessage, ...(pack.locales.en.alternateGreetings || [])].filter(Boolean);
    const replaceVars = (s) =>
      String(s || "")
        .replace(/\{\{char\}\}/gi, charObj.name || "Character")
        .replace(/\{\{user\}\}/gi, userName || "User");
    const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const targetNorm = norm(text);
    for (let i = 0; i < trList.length && i < enList.length; i++) {
      if (norm(replaceVars(trList[i])) === targetNorm) {
        return replaceVars(enList[i]);
      }
    }
    return "";
  }

  async function normalizeHistoryMessagesForEnglish(rawMessages, chatObj, charCandidates, trCfg, userName) {
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
      return { messages: rawMessages, modelEnUpdates: {} };
    }
    const needsEn =
      trCfg &&
      (trCfg.mode === "both" || trCfg.mode === "incoming") &&
      String(trCfg.modelLang || "en").toLowerCase() === "en";
    if (!needsEn) {
      return { messages: rawMessages, modelEnUpdates: {} };
    }

    let chatDirty = false;
    const modelEnUpdates = {};
    const out = [];
    for (const m of rawMessages) {
      const item = { ...m };
      const content = String(item.content || "");
      if (content.trim() && looksNonEnglish(content)) {
        let enText = "";
        for (const c of charCandidates) {
          enText = matchPackGreetingToEnglish(content, c, userName);
          if (enText) break;
        }
        if (!enText) {
          try {
            const protectedNames = [
              userName,
              ...(Array.isArray(charCandidates) ? charCandidates.map((c) => c && c.name) : []),
            ].filter(Boolean);
            const trRes = await translator.translate(content, {
              sourceLang: "auto",
              targetLang: "en",
              config: trCfg,
              protectedNames,
            });
            if (trRes && trRes.trim()) enText = trRes.trim();
          } catch (err) {
            llm.log(`Gecmis mesaj EN cevirisi basarisiz: ${err.message || err}`);
          }
        }
        if (enText) {
          item.content = enText;
          if (item.msgId) {
            modelEnUpdates[item.msgId] = enText;
          }
          if (chatObj && item.msgId && Array.isArray(chatObj.messages)) {
            const targetMsg = chatObj.messages.find((x) => x && x.id === item.msgId);
            if (targetMsg && Array.isArray(targetMsg.swipes)) {
              const swIdx = targetMsg.activeSwipe || 0;
              const cur = targetMsg.swipes[swIdx];
              if (cur && typeof cur === "object") {
                cur.modelEn = enText;
                chatDirty = true;
              } else if (typeof cur === "string") {
                targetMsg.swipes[swIdx] = {
                  original: cur,
                  translated: "",
                  showTranslated: false,
                  originalLang: "",
                  translatedLang: "",
                  modelEn: enText,
                };
                chatDirty = true;
              }
            }
          }
        }
      }
      out.push(item);
    }

    if (chatDirty && chatObj) {
      try {
        store.saveChat(chatObj);
      } catch {}
    }
    return { messages: out, modelEnUpdates };
  }

  // Canli sohbet akisi
  ipcMain.handle("chat:send", guard(async (payload) => {
    try {
      const persona = getActivePersona();
      const userName = (persona && persona.name && persona.name.trim()) || llm.config.general.userName || "User";
      const trCfg = llm.config.translation || {};
      const chatId = payload && payload.chatId ? String(payload.chatId) : "";
      const chatObj = chatId ? store.getChat(chatId) : null;
      const isGroup = Boolean(chatObj && chatObj.isGroup && Array.isArray(chatObj.characterIds) && chatObj.characterIds.length >= 2);

      let activeChar = payload && payload.character ? payload.character : null;
      let groupContext = null;
      let loreEntries = [];
      let rawParticipants = [];

      if (isGroup) {
        rawParticipants = chatObj.characterIds.map((id) => store.getCharacter(id)).filter(Boolean);
        const requestedId = (activeChar && activeChar.id) || (payload && payload.characterId) || "";
        activeChar = rawParticipants.find((p) => p.id === requestedId) || rawParticipants[0] || activeChar;
        const seenLore = new Set();
        for (const cid of chatObj.characterIds) {
          for (const entry of store.listLoreEntries(cid)) {
            if (entry && entry.id && !seenLore.has(entry.id)) {
              seenLore.add(entry.id);
              loreEntries.push(entry);
            }
          }
        }
        const resolvedParticipants = await Promise.all(
          rawParticipants.map((p) => resolveCharacterForModel(p, trCfg))
        );
        activeChar = resolvedParticipants.find((p) => p && activeChar && p.id === activeChar.id) || resolvedParticipants[0] || activeChar;
        groupContext = {
          isGroup: true,
          participants: resolvedParticipants,
          scenario: (chatObj.groupSettings && chatObj.groupSettings.scenario) || "",
        };
      } else {
        const charId = activeChar ? activeChar.id : "";
        const freshChar = charId ? store.getCharacter(charId) : null;
        const charForModel = freshChar || activeChar;
        if (charForModel) rawParticipants = [charForModel];
        activeChar = await resolveCharacterForModel(charForModel, trCfg);
        loreEntries = store.listLoreEntries(charId);
      }

      const { messages: normalizedHistory, modelEnUpdates } = await normalizeHistoryMessagesForEnglish(
        payload && payload.messages,
        chatObj,
        rawParticipants,
        trCfg,
        userName
      );

      let modelOverride = null;
      if (isGroup && chatObj && chatObj.groupSettings && chatObj.groupSettings.characterModels) {
        const charModelsMap = chatObj.groupSettings.characterModels;
        const assign = activeChar ? charModelsMap[activeChar.id] : null;
        if (assign && (assign.modelPath || assign.backend)) {
          const groupAssignments = (chatObj.characterIds || []).map(
            (cid) => charModelsMap[cid] || { modelPath: "", backend: "" }
          );
          modelOverride = {
            modelPath: assign.modelPath || "",
            backend: assign.backend || "",
            groupAssignments,
          };
        }
      }

      llm.streamChat(
        {
          ...payload,
          character: activeChar,
          messages: normalizedHistory,
          persona,
          loreEntries,
          groupContext,
          modelOverride,
        },
        {
          onDelta: (d) => sendMain("chat:delta", d),
          onDone: (d) => sendMain("chat:done", d),
          onError: (e) => sendMain("chat:error", e),
        }
      ).catch((err) => {
        const msg = String((err && err.message) || err);
        sendMain("chat:error", { requestId: payload && payload.requestId, error: msg });
      });
      return { ok: true, modelEnUpdates };
    } catch (err) {
      const msg = String((err && err.message) || err);
      sendMain("chat:error", { requestId: payload && payload.requestId, error: msg });
      return { ok: false, error: msg };
    }
  }));
  ipcMain.handle("chat:abort", guard(() => {
    llm.abortGeneration();
    return { ok: true };
  }));
  ipcMain.handle("chat:summarize", guard(async (payload) => {
    const persona = getActivePersona();
    if (director && director.isReady()) {
      const dirRes = await director.summarizeScene({
        ...payload,
        persona,
        background: false,
      });
      if (dirRes && dirRes.ok) return dirRes;
    }
    return llm.summarizeChat({ ...payload, persona });
  }));

  // CPU Yonetmen (Director) Modeli
  ipcMain.handle("director:start", guard(async (opts = {}) => {
    const safeOpts = opts && typeof opts === "object" ? opts : {};
    const dirPatch = {};
    if (safeOpts.modelPath !== undefined) {
      dirPatch.modelPath = safeOpts.modelPath
        ? toStorablePath(resolveStoredPath(safeOpts.modelPath, paths.appRoot), paths.appRoot)
        : "";
    }
    if (safeOpts.threads !== undefined) {
      dirPatch.threads = Math.min(32, Math.max(1, Number.parseInt(safeOpts.threads, 10) || 4));
    }
    if (Object.keys(dirPatch).length > 0) {
      llm.updateConfig(mergeConfig({ director: { ...dirPatch, enabled: true } }));
    }
    return llm.startDirectorSlot(safeOpts);
  }));

  ipcMain.handle("director:stop", guard(() => llm.stopDirectorSlot()));

  ipcMain.handle("director:recommended-models", guard(() => {
    const rec = getDirectorRecommendedModels();
    const dir = resolveStoredPath(llm.config.general.modelsDir, paths.appRoot, "models");
    const localItems = listLocalModels(dir, paths.appRoot);
    const items = rec.items.map((item) => {
      const hints = Array.isArray(item.fileHints) ? item.fileHints : [];
      const match = localItems.find((lm) => {
        const lower = String(lm.name || "").toLowerCase();
        return hints.some((h) => lower.includes(String(h).toLowerCase()));
      });
      return {
        ...item,
        isLocal: Boolean(match),
        localPath: match ? match.path : "",
        localSize: match ? Number(match.size || 0) : 0,
      };
    });
    return { ok: true, items };
  }));

  ipcMain.handle("director:recommend-settings", guard((modelPath = "") => {
    const targetPath = modelPath || (llm.config.director && llm.config.director.modelPath) || "";
    return computeDirectorRecommendation({
      modelPath: targetPath,
      appRoot: paths.appRoot,
    });
  }));

  ipcMain.handle("director:route-group", guard((payload) => {
    if (!director) return { ok: false, fallback: true };
    return director.routeGroupSpeakers(payload || {});
  }));

  ipcMain.handle("director:auto-summarize", guard((payload) => {
    if (!director) return { ok: false, skipped: true };
    return director.summarizeScene({
      ...(payload || {}),
      persona: getActivePersona(),
      background: true,
    });
  }));

  ipcMain.handle("director:scene-cue", guard((payload) => {
    if (!director) return { ok: false, skipped: true };
    return director.generateSceneCue(payload || {});
  }));

  // GPU, Modeller & HF
  ipcMain.handle("gpu:get-info", guard(async () => ensureGpuInfo()));

  ipcMain.handle("models:list-local", guard(() => {
    const dir = resolveStoredPath(llm.config.general.modelsDir, paths.appRoot, "models");
    const items = listLocalModels(dir, paths.appRoot).map((m) => {
      const absPath = resolveStoredPath(m.path, paths.appRoot);
      const { info, profile } = profileStore ? profileStore.getForModelFile(absPath) : { info: null, profile: null };
      const gguf = readGgufChatMeta(absPath);
      return {
        ...m,
        signature: info ? info.signature : "",
        hasProfile: Boolean(profile),
        ggufMeta:
          gguf && gguf.ok
            ? {
                architecture: gguf.architecture || "",
                hasJinjaTemplate: Boolean(gguf.hasJinjaTemplate),
                contextLength: Number(gguf.contextLength || 0),
              }
            : null,
      };
    });
    return { modelsDir: llm.config.general.modelsDir, items };
  }));

  ipcMain.handle("models:recommended", guard(async () => {
    const gpu = await ensureGpuInfo();
    return getRecommendedModels(gpu.totalMb);
  }));

  ipcMain.handle("models:download-recommended", guard(async (opts) => {
    try {
      const itemId = String((opts && opts.itemId) || "").trim();
      const gpu = await ensureGpuInfo();
      const resolved = await resolveRecommendedDownload(
        itemId,
        gpu.totalMb,
        listRepoGgufFiles,
        getUiLang()
      );
      if (!resolved.ok) return resolved;

      const targetDir = resolveStoredPath(
        (opts && opts.modelsDir) || llm.config.general.modelsDir,
        paths.appRoot,
        "models"
      );
      const enqueueResult = downloader.enqueue({
        repoId: resolved.file.repoId,
        url: resolved.file.url,
        fileName: resolved.file.fileName,
        expectedSize: resolved.file.size,
        sha256: resolved.file.sha256,
        targetDir,
      });
      return { ok: true, item: resolved.item, file: resolved.file, enqueueResult };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  // Model Profilleri & Tek Tik RTX Onerisi
  ipcMain.handle("profile:get-current", guard(async () => {
    const gpu = await ensureGpuInfo();
    const modelResolved = llm.config.lastModelPath
      ? resolveStoredPath(llm.config.lastModelPath, paths.appRoot)
      : "";
    if (!modelResolved || !isFile(modelResolved)) {
      return { ok: true, modelExists: false, info: null, profile: null, gpu };
    }
    const { info, profile } = profileStore.getForModelFile(modelResolved);
    return { ok: true, modelExists: true, info, profile, gpu };
  }));

  ipcMain.handle("profile:list", guard(() => profileStore.listProfiles()));

  ipcMain.handle("profile:save-current", guard((payload) => {
    const modelResolved = llm.config.lastModelPath
      ? resolveStoredPath(llm.config.lastModelPath, paths.appRoot)
      : "";
    if (!modelResolved || !isFile(modelResolved)) {
      return { ok: false, error: tMain(getUiLang(), "main_0030") };
    }
    const nextCfg = mergeConfig({
      runtime: (payload && payload.runtime) || llm.config.runtime,
      sampling: (payload && payload.sampling) || llm.config.sampling,
    });
    const saved = profileStore.saveForModelFile(modelResolved, {
      runtime: nextCfg.runtime,
      sampling: nextCfg.sampling,
    });
    const snap = llm.updateConfig(nextCfg);
    return { ok: true, profile: saved, state: snap };
  }));

  ipcMain.handle("profile:reset-current", guard(() => {
    const modelResolved = llm.config.lastModelPath
      ? resolveStoredPath(llm.config.lastModelPath, paths.appRoot)
      : "";
    if (!modelResolved || !isFile(modelResolved)) {
      return { ok: false, error: tMain(getUiLang(), "main_0031") };
    }
    const deleted = profileStore.deleteForModelFile(modelResolved);
    const snap = llm.getSnapshot();
    broadcastState(snap);
    return { ok: true, deleted, state: snap };
  }));

  ipcMain.handle("profile:recommend-settings", guard(async (optsOrPath) => {
    const gpu = await ensureGpuInfo();
    const opts = optsOrPath && typeof optsOrPath === "object" ? optsOrPath : { modelPath: optsOrPath };
    const rawPath = opts.modelPath || llm.config.lastModelPath || "";
    const modelResolved = rawPath ? resolveStoredPath(rawPath, paths.appRoot) : "";
    const reqBackend = String(opts.engineBackend || (llm.config.runtime && llm.config.runtime.engineBackend) || "auto");
    const effectiveBackend = reqBackend === "auto" ? (gpu.recommendedBackend || "cpu") : reqBackend;
    let targetVramMb = 0;
    if (effectiveBackend === "cuda") {
      targetVramMb = (gpu.cudaDevice && gpu.cudaDevice.totalMb) || (gpu.vendor === "nvidia" ? gpu.totalMb : 0);
    } else if (effectiveBackend === "vulkan") {
      targetVramMb = (gpu.vulkanDevice && gpu.vulkanDevice.totalMb) || gpu.totalMb;
    }
    const rec = computeRecommendedSettings({
      filePath: modelResolved && isFile(modelResolved) ? modelResolved : "",
      fileName: modelResolved ? path.basename(modelResolved) : "",
      totalVramMb: targetVramMb,
      effectiveBackend,
      baseConfig: llm.config,
      lang: getUiLang(),
    });
    return { ok: true, ...rec };
  }));

  // Moduler .stbak Yedekleme & Geri Yukleme
  ipcMain.handle("backup:stats", guard(() => ({
    ...getBackupStats(paths, profileStore),
    backupsDir: paths.backupsDir,
  })));

  ipcMain.handle("backup:create-dialog", guard(async (selectedModules) => {
    const defaultName = `heyst-backup-${formatTimestampCompact()}.stbak`;
    const res = await dialog.showSaveDialog(mainWindow, {
      title: tMain(getUiLang(), "ui_0290"),
      defaultPath: path.join(paths.backupsDir, defaultName),
      filters: [{ name: tMain(getUiLang(), "main_0032"), extensions: ["stbak"] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    try {
      const target = res.filePath.toLowerCase().endsWith(".stbak")
        ? res.filePath
        : `${res.filePath}.stbak`;
      return createBackupFile(paths, target, selectedModules, app.getVersion());
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("backup:inspect-dialog", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "main_0033"),
      defaultPath: paths.backupsDir,
      properties: ["openFile"],
      filters: [
        { name: tMain(getUiLang(), "main_0032"), extensions: ["stbak"] },
        { name: tMain(getUiLang(), "main_0019"), extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    try {
      return inspectBackupFile(res.filePaths[0]);
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("backup:restore", guard(async (opts) => {
    if (llm.state.generating) {
      return { ok: false, error: tMain(getUiLang(), "main_0034") };
    }
    try {
      const filePath = String((opts && opts.filePath) || "");
      const selectedModules = opts && opts.selectedModules;
      const result = restoreBackupFile(paths, filePath, selectedModules, app.getVersion());
      profileStore.reload();
      const snap = enrichSnapshot(llm.reloadConfigFromDisk());
      broadcastState(snap);
      llm.log(`Yedek geri yuklendi (${path.basename(filePath)}). Guvenlik kopyasi: ${result.safetyBackupName}`);
      return { ...result, state: snap };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("backup:open-folder", guard(() => shell.openPath(paths.backupsDir)));

  ipcMain.handle("models:pick-file", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "dlg_pick_model"),
      properties: ["openFile"],
      filters: [{ name: tMain(getUiLang(), "dlg_filter_gguf"), extensions: ["gguf"] }, { name: tMain(getUiLang(), "main_0019"), extensions: ["*"] }],
    });
    return res.canceled || !res.filePaths[0] ? "" : toStorablePath(res.filePaths[0], paths.appRoot);
  }));

  ipcMain.handle("models:pick-dir", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: tMain(getUiLang(), "dlg_pick_models_dir"),
      properties: ["openDirectory"],
    });
    return res.canceled || !res.filePaths[0] ? "" : toStorablePath(res.filePaths[0], paths.appRoot);
  }));

  ipcMain.handle("hf:search", guard(async (q) => {
    try {
      return { ok: true, items: await searchHuggingFace(q) };
    } catch (err) {
      return { ok: false, error: String(err.message || err), items: [] };
    }
  }));

  ipcMain.handle("hf:list-files", guard(async (repoId) => {
    try {
      const gpu = await ensureGpuInfo();
      return { ok: true, files: await listRepoGgufFiles(repoId, gpu.totalMb) };
    } catch (err) {
      return { ok: false, error: String(err.message || err), files: [] };
    }
  }));

  ipcMain.handle("dl:get-queue", guard(() => downloader.getSnapshot()));
  ipcMain.handle("dl:enqueue", guard((opts) => {
    const targetDir = resolveStoredPath(
      (opts && opts.modelsDir) || llm.config.general.modelsDir,
      paths.appRoot,
      "models"
    );
    return downloader.enqueue({ ...opts, targetDir });
  }));
  ipcMain.handle("dl:pause", guard((id) => downloader.pause(id)));
  ipcMain.handle("dl:resume", guard((id) => downloader.resume(id)));
  ipcMain.handle("dl:cancel", guard((id) => downloader.cancel(id)));

  // Loglar
  ipcMain.handle("logs:open", guard(() => openLogsWindow()));
  ipcMain.handle("logs:open-folder", guard(() => shell.openPath(paths.logsDir)));
  ipcMain.handle("logs:get", guard(() => llm.getLogs(140)));

  // Otomatik Guncelleyici
  let updateState = {
    state: "idle",
    currentVersion: app.getVersion(),
    hasUpdate: false,
    latestVersion: app.getVersion(),
    releaseName: "",
    releaseNotes: "",
    releaseUrl: "",
    assetName: "",
    assetUrl: "",
    assetSize: 0,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    error: "",
  };
  let updateBusy = false;

  const setUpdateState = (patch) => {
    updateState = { ...updateState, ...patch };
    sendMain("updater:status", updateState);
    return updateState;
  };

  ipcMain.handle("updater:get-status", guard(() => updateState));

  ipcMain.handle("updater:check", guard(async () => {
    if (updateBusy) return updateState;
    setUpdateState({ state: "checking", error: "" });
    const res = await checkForUpdates(app.getVersion(), getUiLang());
    if (!res.ok) {
      return setUpdateState({
        state: "error",
        hasUpdate: false,
        error: res.error || tMain(getUiLang(), "main_0035"),
      });
    }
    return setUpdateState({
      state: res.hasUpdate ? "available" : "up-to-date",
      hasUpdate: res.hasUpdate,
      currentVersion: res.currentVersion,
      latestVersion: res.latestVersion,
      releaseName: res.releaseName || "",
      releaseNotes: res.releaseNotes || "",
      releaseUrl: res.releaseUrl || "",
      assetName: res.assetName || "",
      assetUrl: res.assetUrl || "",
      assetSize: res.assetSize || 0,
      error: "",
    });
  }));

  ipcMain.handle("updater:download-and-install", guard(async () => {
    if (updateBusy) return { ok: false, error: tMain(getUiLang(), "main_0036") };
    if (!updateState.hasUpdate || !updateState.assetUrl) {
      return { ok: false, error: tMain(getUiLang(), "main_0037") };
    }
    updateBusy = true;
    try {
      setUpdateState({ state: "downloading", percent: 0, downloadedBytes: 0, totalBytes: updateState.assetSize || 0, error: "" });
      const installerPath = await downloadUpdate(updateState.assetUrl, paths.stagingDir, (p) => {
        setUpdateState({
          state: "downloading",
          percent: p.percent,
          downloadedBytes: p.downloadedBytes,
          totalBytes: p.totalBytes || updateState.assetSize || 0,
        });
      }, getUiLang());
      setUpdateState({ state: "installing", percent: 100 });
      launchUpdaterAndQuit(installerPath, paths.appRoot, () => gracefulQuit());
      return { ok: true };
    } catch (err) {
      updateBusy = false;
      const msg = err.message || String(err);
      setUpdateState({ state: "error", error: msg });
      return { ok: false, error: msg };
    }
  }));

  // Acilista arka planda sessiz surum kontrolu
  setTimeout(async () => {
    if (isQuitting || updateBusy) return;
    try {
      const res = await checkForUpdates(app.getVersion(), getUiLang());
      if (res && res.ok && res.hasUpdate) {
        setUpdateState({
          state: "available",
          hasUpdate: true,
          currentVersion: res.currentVersion,
          latestVersion: res.latestVersion,
          releaseName: res.releaseName || "",
          releaseNotes: res.releaseNotes || "",
          releaseUrl: res.releaseUrl || "",
          assetName: res.assetName || "",
          assetUrl: res.assetUrl || "",
          assetSize: res.assetSize || 0,
          error: "",
        });
        if (llm) llm.log(`Yeni surum mevcut: v${res.latestVersion} (mevcut: v${res.currentVersion})`);
      }
    } catch {}
  }, 4000);
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("before-quit", (event) => {
  if (!isQuitting) {
    event.preventDefault();
    gracefulQuit();
  }
});

app.on("window-all-closed", () => gracefulQuit());
process.on("SIGINT", () => gracefulQuit());
process.on("SIGTERM", () => gracefulQuit());

app.whenReady().then(() => {
  const initialConfig = loadConfig(paths.configPath);
  store = new Store(paths);
  store.cleanupLegacyNarrator();
  store.cleanupLegacyPackCopies();
  profileStore = new ModelProfileStore(paths.modelProfilesPath);
  llm = new LlmHost(paths, initialConfig, profileStore, ensureGpuInfo);
  director = new DirectorService({ llmHost: llm, paths, getUiLang });
  translator = new TranslatorService(paths, (m) => llm.log(m), () => getUiLang());

  // Ilk acilista aktif persona yoksa varsayilan personayi sec
  const defaultPersona = store.getPersona(initialConfig.activePersonaId);
  if (defaultPersona && !initialConfig.activePersonaId) {
    const isDefaultPlaceholder =
      defaultPersona.name === "User" ||
      defaultPersona.name === "Kullanıcı" ||
      defaultPersona.name === "Kullanici" ||
      defaultPersona.name === tMain(getUiLang(), "ui_0074");
    const cfgUser = String(initialConfig.general.userName || "").trim();
    if (defaultPersona.id === "persona_default" && isDefaultPlaceholder) {
      const targetName =
        cfgUser && cfgUser !== "Kullanici" && cfgUser !== "Kullanıcı" ? cfgUser : "User";
      if (defaultPersona.name !== targetName) {
        store.savePersona({ ...defaultPersona, name: targetName });
      }
    }
    llm.updateConfig(mergeConfig({ activePersonaId: defaultPersona.id }));
  }

  downloader = new ModelDownloader(paths, (m) => llm.log(m), {
    onUpdate: (queue) => sendMain("dl:queue", queue),
    onComplete: (info) => {
      const stored = toStorablePath(info.filePath, paths.appRoot);
      const curResolved = llm.config.lastModelPath
        ? resolveStoredPath(llm.config.lastModelPath, paths.appRoot)
        : "";
      let autoSelected = false;
      if (!isFile(curResolved)) {
        llm.updateConfig(mergeConfig({ lastModelPath: stored }));
        autoSelected = true;
      }
      sendMain("dl:complete", { ...info, storedPath: stored, autoSelected });
    },
  });

  llm.on("change", (snap) => broadcastState(snap));

  registerIpc();
  createTray();
  createMainWindow();

  applyNotContentIndexed([paths.dataDir, paths.backupsDir]).catch(() => {});

  // Son model mevcutsa ve otomatik baslatma aciksa arka planda hemen yukle
  const snap = llm.getSnapshot();
  if (initialConfig.general.autoStart && snap.engineReady && snap.modelExists) {
    llm.startModel();
  }
  if (
    initialConfig.general.autoStart &&
    initialConfig.director &&
    initialConfig.director.enabled &&
    initialConfig.director.modelPath &&
    snap.engineReady
  ) {
    llm.startDirectorSlot().catch(() => {});
  }
});
