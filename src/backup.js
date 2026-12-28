"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { isFile, isDir } = require("./paths");
const { sanitizeConfig } = require("./config");

const BACKUP_FORMAT = "heyst-stbak";
const BACKUP_VERSION = 1;
const ALLOWED_AVATAR_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const MODULE_KEYS = ["settings", "modelProfiles", "charactersAndChats", "personasAndLore"];

function sha256Hex(str) {
  return crypto.createHash("sha256").update(str, "utf-8").digest("hex");
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf-8");
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (isFile(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, "utf-8"));
    }
  } catch {}
  return fallback;
}

function formatTimestampCompact(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function sanitizeSafeFileName(raw, allowedExts) {
  const rawStr = String(raw || "").trim();
  if (!rawStr || rawStr.includes("..")) return "";
  const base = path.basename(rawStr);
  if (!base || base === "." || base === ".." || base !== rawStr.replace(/^.*[\\/]/, "")) return "";
  const ext = path.extname(base).toLowerCase();
  if (allowedExts && !allowedExts.has(ext)) return "";
  return base;
}

function normalizeModules(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    settings: src.settings !== undefined ? Boolean(src.settings) : true,
    modelProfiles: src.modelProfiles !== undefined ? Boolean(src.modelProfiles) : true,
    charactersAndChats: src.charactersAndChats !== undefined ? Boolean(src.charactersAndChats) : true,
    personasAndLore: src.personasAndLore !== undefined ? Boolean(src.personasAndLore) : true,
  };
}

function readReferencedAvatars(avatarsDir, items) {
  const out = [];
  const seen = new Set();
  if (!isDir(avatarsDir) || !Array.isArray(items)) return out;

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    for (const rawName of [item.avatar, item.avatarThumb]) {
      const safeName = sanitizeSafeFileName(rawName, ALLOWED_AVATAR_EXTS);
      if (!safeName || seen.has(safeName)) continue;
      const full = path.join(avatarsDir, safeName);
      if (!isFile(full)) continue;
      try {
        const buf = fs.readFileSync(full);
        out.push({ fileName: safeName, base64: buf.toString("base64") });
        seen.add(safeName);
      } catch {}
    }
  }
  return out;
}

function readReferencedBackgrounds(backgroundsDir, fileNames) {
  const out = [];
  const seen = new Set();
  if (!backgroundsDir || !isDir(backgroundsDir) || !Array.isArray(fileNames)) return out;

  for (const rawName of fileNames) {
    const safeName = sanitizeSafeFileName(rawName, ALLOWED_AVATAR_EXTS);
    if (!safeName || seen.has(safeName)) continue;
    const full = path.join(backgroundsDir, safeName);
    if (!isFile(full)) continue;
    try {
      const buf = fs.readFileSync(full);
      out.push({ fileName: safeName, base64: buf.toString("base64") });
      seen.add(safeName);
    } catch {}
  }
  return out;
}

function writeBackgroundsSafe(backgroundsDir, bgList) {
  if (!backgroundsDir || !Array.isArray(bgList) || bgList.length === 0) return;
  fs.mkdirSync(backgroundsDir, { recursive: true });
  for (const bg of bgList) {
    const safeName = sanitizeSafeFileName(bg && bg.fileName, ALLOWED_AVATAR_EXTS);
    if (!safeName || !bg.base64) continue;
    const buf = Buffer.from(String(bg.base64), "base64");
    if (!buf.length) continue;
    const target = path.join(backgroundsDir, safeName);
    const tmp = target + ".tmp";
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
  }
}

function getBackupStats(paths, profileStore = null) {
  const chars = readJsonSafe(paths.charactersPath, []);
  const personas = readJsonSafe(paths.personasPath, []);
  const lorebooks = readJsonSafe(paths.lorebooksPath, []);

  let chatCount = 0;
  if (isDir(paths.chatsDir)) {
    try {
      chatCount = fs
        .readdirSync(paths.chatsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".json")).length;
    } catch {}
  }

  let avatarCount = 0;
  if (isDir(paths.avatarsDir)) {
    try {
      avatarCount = fs
        .readdirSync(paths.avatarsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && ALLOWED_AVATAR_EXTS.has(path.extname(e.name).toLowerCase())).length;
    } catch {}
  }

  let backgroundCount = 0;
  if (paths.backgroundsDir && isDir(paths.backgroundsDir)) {
    try {
      backgroundCount = fs
        .readdirSync(paths.backgroundsDir, { withFileTypes: true })
        .filter((e) => e.isFile() && ALLOWED_AVATAR_EXTS.has(path.extname(e.name).toLowerCase())).length;
    } catch {}
  }

  let profileCount = 0;
  if (profileStore && typeof profileStore.count === "function") {
    profileCount = profileStore.count();
  } else {
    const profData = readJsonSafe(paths.modelProfilesPath, { profiles: {} });
    if (profData && profData.profiles && typeof profData.profiles === "object") {
      profileCount = Object.keys(profData.profiles).length;
    }
  }

  return {
    characters: Array.isArray(chars) ? chars.length : 0,
    chats: chatCount,
    avatars: avatarCount,
    backgrounds: backgroundCount,
    personas: Array.isArray(personas) ? personas.length : 0,
    loreEntries: Array.isArray(lorebooks) ? lorebooks.length : 0,
    modelProfiles: profileCount,
  };
}

function createBackupFile(paths, destPath, selectedModules = null, appVersion = "1.0.0") {
  const modules = normalizeModules(selectedModules);
  if (!MODULE_KEYS.some((k) => modules[k])) {
    throw new Error("En az bir yedekleme modülü seçmelisiniz.");
  }

  const payload = {};
  const counts = {
    characters: 0,
    chats: 0,
    avatars: 0,
    backgrounds: 0,
    personas: 0,
    loreEntries: 0,
    modelProfiles: 0,
  };

  if (modules.settings) {
    const rawCfg = readJsonSafe(paths.configPath, null);
    const cleanCfg = sanitizeConfig(rawCfg || {});
    const globalBgFile =
      cleanCfg.appearance && cleanCfg.appearance.background && cleanCfg.appearance.background.fileName;
    const settingsBgs = globalBgFile
      ? readReferencedBackgrounds(paths.backgroundsDir, [globalBgFile])
      : [];
    payload.settings = {
      config: cleanCfg,
      backgrounds: settingsBgs,
    };
    counts.backgrounds += settingsBgs.length;
  }

  if (modules.modelProfiles) {
    const profData = readJsonSafe(paths.modelProfilesPath, { schemaVersion: 1, profiles: {} });
    const safeProf =
      profData && typeof profData === "object" && profData.profiles && typeof profData.profiles === "object"
        ? { schemaVersion: 1, profiles: profData.profiles }
        : { schemaVersion: 1, profiles: {} };
    payload.modelProfiles = { data: safeProf };
    counts.modelProfiles = Object.keys(safeProf.profiles).length;
  }

  if (modules.charactersAndChats) {
    const characters = readJsonSafe(paths.charactersPath, []);
    const safeChars = Array.isArray(characters) ? characters : [];
    const chats = [];
    if (isDir(paths.chatsDir)) {
      for (const entry of fs.readdirSync(paths.chatsDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) continue;
        const safeName = sanitizeSafeFileName(entry.name, new Set([".json"]));
        if (!safeName) continue;
        const data = readJsonSafe(path.join(paths.chatsDir, safeName), null);
        if (data && typeof data === "object") {
          chats.push({ fileName: safeName, data });
        }
      }
    }
    const rawOverrides = paths.packVisualOverridesPath
      ? readJsonSafe(paths.packVisualOverridesPath, {})
      : {};
    const packVisualOverrides =
      rawOverrides && typeof rawOverrides === "object" && !Array.isArray(rawOverrides)
        ? rawOverrides
        : {};
    const overrideItems = Object.values(packVisualOverrides).map((ov) => ({
      avatar: ov && ov.avatarFile,
      avatarThumb: ov && ov.avatarThumb,
    }));
    const overrideBgFiles = Object.values(packVisualOverrides)
      .map((ov) => ov && ov.background && ov.background.fileName)
      .filter(Boolean);

    const charAvatars = readReferencedAvatars(paths.avatarsDir, [...safeChars, ...overrideItems]);
    const charBgFiles = [
      ...safeChars
        .map((c) => c && c.background && c.background.fileName)
        .filter(Boolean),
      ...overrideBgFiles,
    ];
    const charBgs = readReferencedBackgrounds(paths.backgroundsDir, charBgFiles);
    payload.charactersAndChats = {
      characters: safeChars,
      chats,
      avatars: charAvatars,
      backgrounds: charBgs,
      packVisualOverrides,
    };
    counts.characters = safeChars.length;
    counts.chats = chats.length;
    counts.avatars += charAvatars.length;
    counts.backgrounds += charBgs.length;
  }

  if (modules.personasAndLore) {
    const personas = readJsonSafe(paths.personasPath, []);
    const safePersonas = Array.isArray(personas) ? personas : [];
    const lorebooks = readJsonSafe(paths.lorebooksPath, []);
    const safeLore = Array.isArray(lorebooks) ? lorebooks : [];
    const personaAvatars = readReferencedAvatars(paths.avatarsDir, safePersonas);
    payload.personasAndLore = {
      personas: safePersonas,
      lorebooks: safeLore,
      avatars: personaAvatars,
    };
    counts.personas = safePersonas.length;
    counts.loreEntries = safeLore.length;
    counts.avatars += personaAvatars.length;
  }

  const checksum = sha256Hex(JSON.stringify(payload));
  const envelope = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion: String(appVersion || "1.0.0"),
    createdAt: Date.now(),
    modules,
    counts,
    checksum,
    payload,
  };

  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(envelope), "utf-8"), { level: 6 });
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = destPath + ".tmp";
  fs.writeFileSync(tmpPath, compressed);
  fs.renameSync(tmpPath, destPath);

  return {
    ok: true,
    filePath: destPath,
    fileName: path.basename(destPath),
    sizeBytes: compressed.length,
    counts,
    modules,
    createdAt: envelope.createdAt,
  };
}

function readAndVerifyArchive(filePath) {
  if (!filePath || !isFile(filePath)) {
    throw new Error("Yedek dosyası bulunamadı.");
  }
  const raw = fs.readFileSync(filePath);
  let jsonStr;
  try {
    jsonStr = zlib.gunzipSync(raw).toString("utf-8");
  } catch {
    throw new Error("Geçersiz veya bozuk .stbak dosyası (arşiv açılamadı).");
  }

  let envelope;
  try {
    envelope = JSON.parse(jsonStr);
  } catch {
    throw new Error("Yedek dosyası içeriği okunamadı (bozuk JSON).");
  }

  if (!envelope || envelope.format !== BACKUP_FORMAT) {
    throw new Error("Bu dosya geçerli bir HeyST Studio (.stbak) yedeği değil.");
  }
  if (envelope.version !== BACKUP_VERSION) {
    throw new Error(`Desteklenmeyen yedek sürümü: ${envelope.version}`);
  }
  if (!envelope.payload || typeof envelope.payload !== "object") {
    throw new Error("Yedek dosyasının veri bölümü eksik.");
  }

  const actualHash = sha256Hex(JSON.stringify(envelope.payload));
  if (!envelope.checksum || actualHash !== envelope.checksum) {
    throw new Error("Yedek dosyası bütünlük doğrulamasından (SHA-256) geçemedi.");
  }

  return { envelope, fileSize: raw.length };
}

function inspectBackupFile(filePath) {
  const { envelope, fileSize } = readAndVerifyArchive(filePath);
  const presentModules = {};
  for (const k of MODULE_KEYS) {
    presentModules[k] = Boolean(envelope.modules && envelope.modules[k] && envelope.payload[k]);
  }
  return {
    ok: true,
    filePath,
    fileName: path.basename(filePath),
    fileSize,
    appVersion: envelope.appVersion || "1.0.0",
    createdAt: envelope.createdAt || 0,
    modules: presentModules,
    counts: envelope.counts || {},
    checksumVerified: true,
  };
}

function writeAvatarsSafe(avatarsDir, avatarList) {
  if (!Array.isArray(avatarList) || avatarList.length === 0) return;
  fs.mkdirSync(avatarsDir, { recursive: true });
  for (const av of avatarList) {
    const safeName = sanitizeSafeFileName(av && av.fileName, ALLOWED_AVATAR_EXTS);
    if (!safeName || !av.base64) continue;
    const buf = Buffer.from(String(av.base64), "base64");
    if (!buf.length) continue;
    const target = path.join(avatarsDir, safeName);
    const tmp = target + ".tmp";
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
  }
}

function restoreBackupFile(paths, srcPath, selectedModules = null, appVersion = "1.0.0") {
  const { envelope } = readAndVerifyArchive(srcPath);
  const req = normalizeModules(selectedModules);

  const toRestore = MODULE_KEYS.filter(
    (k) => req[k] && envelope.modules && envelope.modules[k] && envelope.payload[k]
  );
  if (toRestore.length === 0) {
    throw new Error("Geri yüklenecek geçerli bir modül seçilmedi.");
  }

  // Geri yukleme oncesi tum mevcut verinin otomatik guvenlik kopyasini al
  fs.mkdirSync(paths.backupsDir, { recursive: true });
  const safetyName = `auto-pre-restore-${formatTimestampCompact()}.stbak`;
  const safetyBackupPath = path.join(paths.backupsDir, safetyName);
  createBackupFile(
    paths,
    safetyBackupPath,
    { settings: true, modelProfiles: true, charactersAndChats: true, personasAndLore: true },
    appVersion
  );

  const restoredModules = [];
  const counts = {
    characters: 0,
    chats: 0,
    avatars: 0,
    backgrounds: 0,
    personas: 0,
    loreEntries: 0,
    modelProfiles: 0,
  };

  if (toRestore.includes("settings")) {
    const currentCfg = readJsonSafe(paths.configPath, {});
    const incomingCfg = sanitizeConfig(envelope.payload.settings.config || {});
    // Geri yuklenen model yolu bu bilgisayarda yoksa mevcut gecerli yolu koru
    if (incomingCfg.lastModelPath) {
      const candidate = path.isAbsolute(incomingCfg.lastModelPath)
        ? incomingCfg.lastModelPath
        : path.join(paths.appRoot, incomingCfg.lastModelPath);
      if (!isFile(candidate) && currentCfg && currentCfg.lastModelPath) {
        incomingCfg.lastModelPath = currentCfg.lastModelPath;
      }
    }
    writeJsonAtomic(paths.configPath, incomingCfg);
    const incomingBgs = Array.isArray(envelope.payload.settings.backgrounds)
      ? envelope.payload.settings.backgrounds
      : [];
    if (incomingBgs.length > 0) {
      writeBackgroundsSafe(paths.backgroundsDir, incomingBgs);
      counts.backgrounds += incomingBgs.length;
    }
    restoredModules.push("settings");
  }

  if (toRestore.includes("modelProfiles")) {
    const prof = envelope.payload.modelProfiles.data || { schemaVersion: 1, profiles: {} };
    const safeProf =
      prof && typeof prof === "object" && prof.profiles && typeof prof.profiles === "object"
        ? { schemaVersion: 1, profiles: prof.profiles }
        : { schemaVersion: 1, profiles: {} };
    writeJsonAtomic(paths.modelProfilesPath, safeProf);
    counts.modelProfiles = Object.keys(safeProf.profiles).length;
    restoredModules.push("modelProfiles");
  }

  if (toRestore.includes("charactersAndChats")) {
    const cc = envelope.payload.charactersAndChats;
    const safeChars = Array.isArray(cc.characters) ? cc.characters : [];
    writeJsonAtomic(paths.charactersPath, safeChars);
    counts.characters = safeChars.length;

    fs.mkdirSync(paths.chatsDir, { recursive: true });
    for (const entry of fs.readdirSync(paths.chatsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) {
        try {
          fs.unlinkSync(path.join(paths.chatsDir, entry.name));
        } catch {}
      }
    }
    const incomingChats = Array.isArray(cc.chats) ? cc.chats : [];
    for (const ch of incomingChats) {
      const safeName = sanitizeSafeFileName(ch && ch.fileName, new Set([".json"]));
      if (!safeName || !ch.data || typeof ch.data !== "object") continue;
      writeJsonAtomic(path.join(paths.chatsDir, safeName), ch.data);
      counts.chats += 1;
    }

    const incomingAvatars = Array.isArray(cc.avatars) ? cc.avatars : [];
    writeAvatarsSafe(paths.avatarsDir, incomingAvatars);
    counts.avatars += incomingAvatars.length;
    const incomingBgs = Array.isArray(cc.backgrounds) ? cc.backgrounds : [];
    if (incomingBgs.length > 0) {
      writeBackgroundsSafe(paths.backgroundsDir, incomingBgs);
      counts.backgrounds += incomingBgs.length;
    }
    if (
      paths.packVisualOverridesPath &&
      cc.packVisualOverrides &&
      typeof cc.packVisualOverrides === "object" &&
      !Array.isArray(cc.packVisualOverrides)
    ) {
      writeJsonAtomic(paths.packVisualOverridesPath, cc.packVisualOverrides);
    }
    restoredModules.push("charactersAndChats");
  }

  if (toRestore.includes("personasAndLore")) {
    const pl = envelope.payload.personasAndLore;
    const safePersonas = Array.isArray(pl.personas) ? pl.personas : [];
    const safeLore = Array.isArray(pl.lorebooks) ? pl.lorebooks : [];
    writeJsonAtomic(paths.personasPath, safePersonas);
    writeJsonAtomic(paths.lorebooksPath, safeLore);
    counts.personas = safePersonas.length;
    counts.loreEntries = safeLore.length;

    const incomingAvatars = Array.isArray(pl.avatars) ? pl.avatars : [];
    writeAvatarsSafe(paths.avatarsDir, incomingAvatars);
    counts.avatars += incomingAvatars.length;
    restoredModules.push("personasAndLore");
  }

  return {
    ok: true,
    safetyBackupPath,
    safetyBackupName: safetyName,
    restoredModules,
    counts,
  };
}

module.exports = {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MODULE_KEYS,
  formatTimestampCompact,
  getBackupStats,
  createBackupFile,
  inspectBackupFile,
  restoreBackupFile,
};
