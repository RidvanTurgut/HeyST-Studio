"use strict";

const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

function isFile(p) {
  try {
    return Boolean(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function isDir(p) {
  try {
    return Boolean(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function resolveSupervisorPath() {
  const raw = path.join(__dirname, "supervisor.js");
  if (raw.includes("app.asar" + path.sep)) {
    return raw.replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
  }
  return raw;
}

function resolveJobGuardPath(appRoot, isPackaged) {
  const candidates = isPackaged
    ? [
        path.join(process.resourcesPath || appRoot, "bin", "st-job-guard.exe"),
        path.join(appRoot, "bin", "st-job-guard.exe"),
      ]
    : [path.join(appRoot, "bin", "st-job-guard.exe")];

  for (const p of candidates) {
    if (isFile(p)) return p;
  }
  return "";
}

function resolveBundledEngineExe(appRoot, isPackaged) {
  const candidates = isPackaged
    ? [
        path.join(appRoot, "engine", "llama-server.exe"),
        path.join(process.resourcesPath || appRoot, "engine", "llama-server.exe"),
      ]
    : [
        path.join(appRoot, "engine", "llama-server.exe"),
        path.join(appRoot, "bundled-engine", "llama-server.exe"),
      ];

  for (const p of candidates) {
    if (isFile(p)) return p;
  }
  return "";
}

function createPaths(app) {
  const isPackaged = Boolean(app && app.isPackaged);
  const appRoot = isPackaged
    ? path.dirname(process.execPath)
    : path.resolve(__dirname, "..");

  const dataDir = path.join(appRoot, "data");
  const electronDir = path.join(dataDir, "electron");

  return {
    appRoot,
    isPackaged,
    modelsDir: path.join(appRoot, "models"),
    dataDir,
    chatsDir: path.join(dataDir, "chats"),
    avatarsDir: path.join(dataDir, "avatars"),
    backgroundsDir: path.join(dataDir, "backgrounds"),
    translatorDir: path.join(dataDir, "translator"),
    builtinAvatarsDir: path.join(__dirname, "ui", "assets", "avatars"),
    builtinBackgroundsDir: path.join(__dirname, "ui", "assets", "backgrounds"),
    charactersPath: path.join(dataDir, "characters.json"),
    personasPath: path.join(dataDir, "personas.json"),
    lorebooksPath: path.join(dataDir, "lorebooks.json"),
    modelProfilesPath: path.join(dataDir, "model-profiles.json"),
    packVisualsDefaultPath: path.join(__dirname, "roleplay-pack-visuals.json"),
    packVisualOverridesPath: path.join(dataDir, "pack-visual-overrides.json"),
    configPath: path.join(dataDir, "config.json"),
    logsDir: path.join(dataDir, "logs"),
    appLogPath: path.join(dataDir, "logs", "app.log"),
    llamaLogPath: path.join(dataDir, "logs", "llama.log"),
    electronDir,
    electronSessionDir: path.join(electronDir, "session"),
    electronCacheDir: path.join(electronDir, "cache"),
    crashDumpsDir: path.join(electronDir, "crashes"),
    backupsDir: path.join(appRoot, "backups"),
    stagingDir: path.join(appRoot, "_staging"),
    supervisorPath: resolveSupervisorPath(),
    jobGuardPath: resolveJobGuardPath(appRoot, isPackaged),
    bundledEngineExe: resolveBundledEngineExe(appRoot, isPackaged),
    indexHtmlPath: path.join(__dirname, "ui", "index.html"),
    logsHtmlPath: path.join(__dirname, "ui", "logs.html"),
    preloadPath: path.join(__dirname, "preload.js"),
  };
}

function ensureRuntimeDirs(paths) {
  const dirs = [
    paths.modelsDir,
    paths.dataDir,
    paths.chatsDir,
    paths.avatarsDir,
    paths.backgroundsDir,
    paths.translatorDir,
    paths.logsDir,
    paths.electronDir,
    paths.electronSessionDir,
    paths.electronCacheDir,
    paths.crashDumpsDir,
    paths.backupsDir,
    paths.stagingDir,
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function runAttrib(args) {
  return new Promise((resolve) => {
    execFile("attrib", args, { windowsHide: true }, () => resolve());
  });
}

// NTFS NOT_CONTENT_INDEXED: klasorler gorunur kalir, Windows Search icerigi indekslemez
async function applyNotContentIndexed(targetDirs) {
  if (process.platform !== "win32") return;
  for (const dir of targetDirs) {
    if (!isDir(dir)) continue;
    await runAttrib(["+I", dir]);
    await runAttrib(["+I", path.join(dir, "*"), "/S", "/D"]);
  }
}

module.exports = {
  createPaths,
  ensureRuntimeDirs,
  applyNotContentIndexed,
  isFile,
  isDir,
};
