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
const { pathToFileURL } = require("url");

const { createPaths, ensureRuntimeDirs, applyNotContentIndexed, isFile } = require("./paths");
const { loadConfig, toStorablePath, resolveStoredPath } = require("./config");
const { Store } = require("./store");
const { LlmHost } = require("./llm-host");
const {
  getGpuInfo,
  listLocalModels,
  searchHuggingFace,
  listRepoGgufFiles,
  ModelDownloader,
} = require("./model-downloader");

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
let llm = null;
let downloader = null;
let gpuInfoCache = null;
let isQuitting = false;
let quitPromise = null;

function buildTrayIcon() {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const corner =
        (x === 0 && (y === 0 || y === size - 1)) ||
        (x === size - 1 && (y === 0 || y === size - 1));
      if (corner) {
        buf[idx + 3] = 0;
        continue;
      }
      const isH =
        ((x === 4 || x === 11) && y >= 3 && y <= 12) ||
        (y === 7 && x >= 4 && x <= 11);
      if (isH) {
        buf[idx] = 255;
        buf[idx + 1] = 255;
        buf[idx + 2] = 255;
        buf[idx + 3] = 255;
      } else {
        buf[idx] = 255;
        buf[idx + 1] = 140;
        buf[idx + 2] = 91;
        buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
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

function broadcastState(snapshot) {
  const snap = snapshot || llm.getSnapshot();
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

function mergeConfig(partial) {
  const cur = llm.config;
  return {
    ...cur,
    ...(partial || {}),
    general: { ...cur.general, ...((partial && partial.general) || {}) },
    runtime: { ...cur.runtime, ...((partial && partial.runtime) || {}) },
    sampling: { ...cur.sampling, ...((partial && partial.sampling) || {}) },
  };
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
  ipcMain.handle("app:get-state", guard(() => llm.getSnapshot()));
  ipcMain.handle("app:save-config", guard((partial) => llm.updateConfig(mergeConfig(partial))));
  ipcMain.handle("llm:start", guard((modelPath) => llm.startModel(modelPath !== undefined ? modelPath : null)));
  ipcMain.handle("llm:stop", guard(() => llm.stopModel()));
  ipcMain.handle("llm:tokenize", guard((text) => llm.countTokens(text)));

  // Karakter & Sohbet
  ipcMain.handle("store:list-characters", guard(() => store.listCharacters()));
  ipcMain.handle("store:save-character", guard((charObj) => store.saveCharacter(charObj)));
  ipcMain.handle("store:delete-character", guard((id) => store.deleteCharacter(id)));
  ipcMain.handle("store:list-chats", guard((charId) => store.listChats(charId)));
  ipcMain.handle("store:get-chat", guard((chatId) => store.getChat(chatId)));
  ipcMain.handle("store:create-chat", guard((charId) => store.createChat(charId, llm.config.general.userName)));
  ipcMain.handle("store:save-chat", guard((chat) => store.saveChat(chat)));
  ipcMain.handle("store:delete-chat", guard((chatId) => store.deleteChat(chatId)));

  // Canli sohbet akisi
  ipcMain.handle("chat:send", guard((payload) => {
    llm.streamChat(payload, {
      onDelta: (d) => sendMain("chat:delta", d),
      onDone: (d) => sendMain("chat:done", d),
      onError: (e) => sendMain("chat:error", e),
    });
    return { ok: true };
  }));
  ipcMain.handle("chat:abort", guard(() => {
    llm.abortGeneration();
    return { ok: true };
  }));

  // GPU, Modeller & HF
  ipcMain.handle("gpu:get-info", guard(async () => {
    if (!gpuInfoCache) gpuInfoCache = await getGpuInfo();
    return gpuInfoCache;
  }));

  ipcMain.handle("models:list-local", guard(() => {
    const dir = resolveStoredPath(llm.config.general.modelsDir, paths.appRoot, "models");
    return { modelsDir: llm.config.general.modelsDir, items: listLocalModels(dir, paths.appRoot) };
  }));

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
  llm = new LlmHost(paths, initialConfig);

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
