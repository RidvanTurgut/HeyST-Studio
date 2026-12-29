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
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const { createPaths, ensureRuntimeDirs, applyNotContentIndexed, isFile } = require("./paths");
const { loadConfig, toStorablePath, resolveStoredPath, sanitizeBackgroundSettings } = require("./config");
const { Store } = require("./store");
const { LlmHost } = require("./llm-host");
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
let downloader = null;
let translator = null;
let gpuInfoCache = null;
let isQuitting = false;
let quitPromise = null;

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
    title: "HeyST Studio — Loglar ve Durum",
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

function refreshTrayMenu(snap) {
  if (!tray || isQuitting) return;
  const st = snap || llm.getSnapshot();
  const label = st.llmRunning
    ? `Aktif: ${st.loadedModelName || "Model"}`
    : st.phase === "loading"
    ? "Model yukleniyor..."
    : "LLM kapali";

  const menu = Menu.buildFromTemplate([
    { label: `HeyST Studio — ${label}`, enabled: false },
    { type: "separator" },
    {
      label: "Pencereyi Goster",
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: "LLM Durdur (VRAM Bosalt)",
      enabled: st.llmRunning,
      click: () => llm.stopModel(),
    },
    {
      label: "Loglar ve Durum",
      click: () => openLogsWindow(),
    },
    { type: "separator" },
    {
      label: "Cikis",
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
    },
  };
}

function getActivePersona() {
  if (!store || !llm) return null;
  return store.getPersona(llm.config.activePersonaId);
}

function getActiveUserName() {
  const p = getActivePersona();
  return (p && p.name) || (llm && llm.config.general.userName) || "Kullanici";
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
  ipcMain.handle("store:create-chat", guard((charId) => store.createChat(charId, getActiveUserName(), { translation: llm.config.translation })));
  ipcMain.handle("store:save-chat", guard((chat) => store.saveChat(chat)));
  ipcMain.handle("store:delete-chat", guard((chatId) => store.deleteChat(chatId)));
  ipcMain.handle("store:branch-chat", guard((chatId, upToIndex) => store.branchChat(chatId, upToIndex)));
  ipcMain.handle("store:export-chat", guard(async (chatId) => {
    const chat = store.getChat(chatId);
    if (!chat) return { ok: false, error: "Sohbet bulunamadı." };
    const char = store.getCharacter(chat.characterId);
    const persona = getActivePersona();
    const charName = (char && char.name) || "Karakter";
    const userName =
      (persona && persona.name && persona.name.trim()) ||
      llm.config.general.userName ||
      "Kullanıcı";
    const safeBase = String(chat.title || charName || "sohbet")
      .replace(/[<>:"/\\|?*]+/g, "_")
      .trim()
      .slice(0, 48) || "sohbet";

    const res = await dialog.showSaveDialog(mainWindow, {
      title: "Sohbeti Dışa Aktar",
      defaultPath: `${safeBase}.md`,
      filters: [
        { name: "Markdown (.md)", extensions: ["md"] },
        { name: "Düz Metin (.txt)", extensions: ["txt"] },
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
      if (ext === ".txt") {
        out = `${chat.title || charName}\n${"=".repeat(32)}\n\n`;
        for (const m of chat.messages || []) {
          const speaker = m.role === "user" ? userName : charName;
          out += `[${speaker}]\n${getText(m)}\n\n`;
        }
      } else {
        out = `# ${chat.title || charName}\n\n`;
        for (const m of chat.messages || []) {
          const speaker = m.role === "user" ? userName : charName;
          out += `**${speaker}:**\n\n${getText(m)}\n\n---\n\n`;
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
      const lang = String((opts && opts.lang) || "tr").toLowerCase() === "en" ? "en" : "tr";
      const startChat = Boolean(opts && opts.startChat);
      const saveToLibrary = Boolean(opts && opts.saveToLibrary);
      const thumbDataUrl = String((opts && opts.thumbDataUrl) || "");
      const pack = getRoleplayPack(packId);
      if (!pack) {
        return { ok: false, error: "Roleplay paketi bulunamadı." };
      }

      const defaultMap = loadDefaultVisualsMap(paths.packVisualsDefaultPath);
      const overrideMap = readPackOverrides();
      const { effective } = getEffectiveVisuals(pack, defaultMap, overrideMap);
      const payload = buildPackInstallPayload(packId, lang, effective);
      if (!payload) {
        return { ok: false, error: "Roleplay paketi bulunamadı." };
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
      if (!pack) return { ok: false, error: "Paket bulunamadı." };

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
      if (!pack) return { ok: false, error: "Paket bulunamadı." };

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
        return { ok: false, error: "Yalnızca geliştirme modunda varsayılan paket görseli gömülebilir." };
      }
      const packId = String((opts && opts.packId) || "").trim();
      const pack = getRoleplayPack(packId);
      if (!pack) return { ok: false, error: "Paket bulunamadı." };
      if (opts && opts.avatarFile) {
        return {
          ok: false,
          error: "Varsayılan paket görseli olarak yalnızca yerleşik hazır galeri görseli gömülebilir.",
        };
      }
      const bg = sanitizeBackgroundSettings(opts && opts.background, true);
      if (bg.mode === "custom") {
        return {
          ok: false,
          error: "Varsayılan paket arka planı olarak yalnızca hazır sahne, ambiyans veya düz ton gömülebilir.",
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
    const title = String((opts && opts.title) || "Görsel Seç");
    const res = await dialog.showOpenDialog(mainWindow, {
      title,
      properties: ["openFile"],
      filters: [{ name: "Görseller", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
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
    if (!safeName) return { ok: false, error: "Geçersiz dosya adı." };
    const baseDir = kind === "background" ? paths.builtinBackgroundsDir : paths.builtinAvatarsDir;
    const full = path.join(baseDir, safeName);
    if (!isFile(full)) return { ok: false, error: "Hazır görsel bulunamadı." };
    try {
      return { ok: true, fileName: safeName, dataUrl: fileToDataUrl(full) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("avatar:read-data-url", guard((fileName) => {
    const full = store.resolveAvatarPath(fileName);
    if (!full) return { ok: false, error: "Avatar dosyası bulunamadı." };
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
        if (!parsedOrig) return { ok: false, error: "Geçersiz orijinal görsel verisi." };
        avatarFile = store.saveAvatarBuffer(parsedOrig.buffer, parsedOrig.ext, kind);
      }

      let thumbFile = "";
      if (opts && opts.thumbDataUrl) {
        const parsedThumb = dataUrlToBuffer(opts.thumbDataUrl);
        if (!parsedThumb) return { ok: false, error: "Geçersiz kırpılmış görsel verisi." };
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
      title: "Sahne Arka Plan Görseli Seç",
      properties: ["openFile"],
      filters: [{ name: "Görseller", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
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
      title: "Avatar Görseli Seç",
      properties: ["openFile"],
      filters: [{ name: "Görseller", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false, canceled: true };
    const fileName = store.saveAvatarFromFile(res.filePaths[0], "char");
    return { ok: true, fileName, avatarUrl: store.getAvatarUrl(fileName) };
  }));

  ipcMain.handle("card:import-dialog", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Karakter Kartı İçe Aktar (.png / .json)",
      properties: ["openFile"],
      filters: [
        { name: "SillyTavern Kartları", extensions: ["png", "json"] },
        { name: "Tüm Dosyalar", extensions: ["*"] },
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

  ipcMain.handle("card:import-buffer", guard(async (opts) => {
    try {
      const fileName = String((opts && opts.fileName) || "");
      const rawData = opts && opts.data;
      const buf =
        typeof rawData === "string"
          ? Buffer.from(rawData, "base64")
          : Buffer.from(rawData || []);
      if (!buf.length) throw new Error("Boş dosya bırakıldı.");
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
      if (!character) return { ok: false, error: "Dışa aktarılacak karakter bulunamadı." };

      const defaultName = `${safeFileStem(character.name)}.${format}`;
      const res = await dialog.showSaveDialog(mainWindow, {
        title: `Karakter Kartını Dışa Aktar (.${format})`,
        defaultPath: defaultName,
        filters:
          format === "png"
            ? [{ name: "PNG Karakter Kartı", extensions: ["png"] }]
            : [{ name: "JSON Karakter Kartı", extensions: ["json"] }],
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
    if (!target) return { ok: false, error: "Persona bulunamadı." };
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
      title: "Persona Avatarı Seç",
      properties: ["openFile"],
      filters: [{ name: "Görseller", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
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
      title: "Lorebook / World Info İçe Aktar (.json)",
      properties: ["openFile"],
      filters: [{ name: "JSON Dosyaları", extensions: ["json"] }],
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
      title: "Lorebook / World Info Dışa Aktar (.json)",
      defaultPath: "heyst-lorebook.json",
      filters: [{ name: "JSON Dosyaları", extensions: ["json"] }],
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
      const translated = await translator.translate(opts && opts.text, {
        sourceLang: opts && opts.sourceLang,
        targetLang: opts && opts.targetLang,
        config: mergedCfg,
      });
      return { ok: true, text: translated };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }));

  ipcMain.handle("translate:local-status", guard(() => translator.getLocalStatus()));
  ipcMain.handle("translate:local-download", guard(async () => {
    return translator.downloadLocalModels((st) => sendMain("translate:local-progress", st));
  }));
  ipcMain.handle("translate:local-delete", guard(async () => {
    const res = await translator.deleteLocalModels();
    sendMain("translate:local-progress", translator.getLocalStatus());
    return res;
  }));

  // Canli sohbet akisi
  ipcMain.handle("chat:send", guard((payload) => {
    const persona = getActivePersona();
    const charId = payload && payload.character ? payload.character.id : "";
    const loreEntries = store.listLoreEntries(charId);
    llm.streamChat(
      {
        ...payload,
        persona,
        loreEntries,
      },
      {
        onDelta: (d) => sendMain("chat:delta", d),
        onDone: (d) => sendMain("chat:done", d),
        onError: (e) => sendMain("chat:error", e),
      }
    );
    return { ok: true };
  }));
  ipcMain.handle("chat:abort", guard(() => {
    llm.abortGeneration();
    return { ok: true };
  }));
  ipcMain.handle("chat:summarize", guard(async (payload) => {
    const persona = getActivePersona();
    return llm.summarizeChat({ ...payload, persona });
  }));

  // GPU, Modeller & HF
  ipcMain.handle("gpu:get-info", guard(async () => {
    if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
    return gpuInfoCache;
  }));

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
    if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
    return getRecommendedModels(gpuInfoCache.totalMb);
  }));

  ipcMain.handle("models:download-recommended", guard(async (opts) => {
    try {
      const itemId = String((opts && opts.itemId) || "").trim();
      if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
      const resolved = await resolveRecommendedDownload(
        itemId,
        gpuInfoCache.totalMb,
        listRepoGgufFiles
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
    if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
    const modelResolved = llm.config.lastModelPath
      ? resolveStoredPath(llm.config.lastModelPath, paths.appRoot)
      : "";
    if (!modelResolved || !isFile(modelResolved)) {
      return { ok: true, modelExists: false, info: null, profile: null, gpu: gpuInfoCache };
    }
    const { info, profile } = profileStore.getForModelFile(modelResolved);
    return { ok: true, modelExists: true, info, profile, gpu: gpuInfoCache };
  }));

  ipcMain.handle("profile:list", guard(() => profileStore.listProfiles()));

  ipcMain.handle("profile:save-current", guard((payload) => {
    const modelResolved = llm.config.lastModelPath
      ? resolveStoredPath(llm.config.lastModelPath, paths.appRoot)
      : "";
    if (!modelResolved || !isFile(modelResolved)) {
      return { ok: false, error: "Kaydedilecek geçerli bir model dosyası seçili değil." };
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
      return { ok: false, error: "Seçili model dosyası bulunamadı." };
    }
    const deleted = profileStore.deleteForModelFile(modelResolved);
    const snap = llm.getSnapshot();
    broadcastState(snap);
    return { ok: true, deleted, state: snap };
  }));

  ipcMain.handle("profile:recommend-settings", guard(async (overridePath) => {
    if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
    const rawPath = overridePath || llm.config.lastModelPath || "";
    const modelResolved = rawPath ? resolveStoredPath(rawPath, paths.appRoot) : "";
    const rec = computeRecommendedSettings({
      filePath: modelResolved && isFile(modelResolved) ? modelResolved : "",
      fileName: modelResolved ? path.basename(modelResolved) : "",
      totalVramMb: gpuInfoCache.totalMb,
      baseConfig: llm.config,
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
      title: "Yedek Oluştur (.stbak)",
      defaultPath: path.join(paths.backupsDir, defaultName),
      filters: [{ name: "HeyST Studio Yedeği (.stbak)", extensions: ["stbak"] }],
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
      title: "Geri Yüklenecek Yedek Dosyasını Seç (.stbak)",
      defaultPath: paths.backupsDir,
      properties: ["openFile"],
      filters: [
        { name: "HeyST Studio Yedeği (.stbak)", extensions: ["stbak"] },
        { name: "Tüm Dosyalar", extensions: ["*"] },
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
      return { ok: false, error: "Yanıt üretilirken geri yükleme yapılamaz. Önce durdurun." };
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
      title: "LLM Modeli (.gguf) Sec",
      properties: ["openFile"],
      filters: [{ name: "GGUF Modelleri", extensions: ["gguf"] }, { name: "Tum Dosyalar", extensions: ["*"] }],
    });
    return res.canceled || !res.filePaths[0] ? "" : toStorablePath(res.filePaths[0], paths.appRoot);
  }));

  ipcMain.handle("models:pick-dir", guard(async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "Model Indirme Klasorunu Sec",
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
      if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
      return { ok: true, files: await listRepoGgufFiles(repoId, gpuInfoCache.totalMb) };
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
    const res = await checkForUpdates(app.getVersion());
    if (!res.ok) {
      return setUpdateState({
        state: "error",
        hasUpdate: false,
        error: res.error || "Güncelleme kontrol edilemedi.",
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
    if (updateBusy) return { ok: false, error: "Güncelleme zaten indiriliyor." };
    if (!updateState.hasUpdate || !updateState.assetUrl) {
      return { ok: false, error: "İndirilecek güncelleme paketi bulunamadı." };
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
      });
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
      const res = await checkForUpdates(app.getVersion());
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
  llm = new LlmHost(paths, initialConfig, profileStore);
  translator = new TranslatorService(paths, (m) => llm.log(m));

  // Ilk acilista aktif persona yoksa varsayilan personayi sec
  const defaultPersona = store.getPersona(initialConfig.activePersonaId);
  if (defaultPersona && !initialConfig.activePersonaId) {
    if (initialConfig.general.userName && defaultPersona.id === "persona_default" && defaultPersona.name === "Kullanıcı" && initialConfig.general.userName !== "Kullanici") {
      store.savePersona({ ...defaultPersona, name: initialConfig.general.userName });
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
});
