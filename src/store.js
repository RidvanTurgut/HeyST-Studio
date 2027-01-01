"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { isFile, isDir } = require("./paths");
const { sanitizeBackgroundSettings } = require("./config");
const { tMain } = require("./i18n-main");

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf-8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

function readJsonArraySafe(filePath) {
  try {
    if (isFile(filePath)) {
      const arr = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      if (Array.isArray(arr)) return arr;
    }
  } catch {
    // Bozuk dosya durumunda bos dizi don
  }
  return [];
}

function normalizeKeys(raw) {
  if (Array.isArray(raw)) {
    return raw.map((k) => String(k || "").trim()).filter(Boolean);
  }
  return String(raw || "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

function sanitizeAvatarCrop(raw) {
  if (!raw || typeof raw !== "object") return null;
  const x = Number.parseFloat(raw.x);
  const y = Number.parseFloat(raw.y);
  const zoom = Number.parseFloat(raw.zoom);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) return null;
  return {
    x: Math.min(100, Math.max(0, x)),
    y: Math.min(100, Math.max(0, y)),
    zoom: Math.min(4, Math.max(1, zoom)),
  };
}

function defaultAuthorsNote() {
  return {
    text: "",
    depth: 2,
    enabled: true,
  };
}

function sanitizeCharacterModels(raw, validIds = null) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  const allowedBackend = new Set(["", "auto", "cuda", "vulkan", "cpu"]);
  const allowedSet = Array.isArray(validIds) ? new Set(validIds.map((id) => String(id || "").trim())) : null;
  for (const [rawCharId, val] of Object.entries(raw)) {
    const cid = String(rawCharId || "").trim();
    if (!cid || (allowedSet && !allowedSet.has(cid))) continue;
    if (!val || typeof val !== "object") continue;
    const modelPath = String(val.modelPath || "").trim();
    const rawBackend = String(val.backend || "").trim().toLowerCase();
    const backend = allowedBackend.has(rawBackend) ? rawBackend : "";
    if (!modelPath && !backend) continue;
    out[cid] = { modelPath, backend };
  }
  return out;
}

function defaultGroupSettings() {
  return {
    turnOrder: "natural", // "natural" | "sequential" | "manual" | "random"
    repliesPerTurn: "smart", // "smart" | "one" | "all"
    parallelReplies: false,
    nextIndex: 0,
    scenario: "",
    characterModels: {},
  };
}

function sanitizeGroupSettings(raw, count = 0, validIds = null) {
  const src = raw && typeof raw === "object" ? raw : {};
  const allowed = new Set(["natural", "sequential", "manual", "random"]);
  const turnOrder = allowed.has(src.turnOrder) ? src.turnOrder : "natural";
  const allowedReplies = new Set(["smart", "one", "all"]);
  const repliesPerTurn = allowedReplies.has(src.repliesPerTurn) ? src.repliesPerTurn : "smart";
  const rawIdx = Number.parseInt(src.nextIndex, 10);
  const maxIdx = Math.max(0, count - 1);
  const nextIndex = Number.isFinite(rawIdx) ? Math.max(0, Math.min(maxIdx, rawIdx)) : 0;
  return {
    turnOrder,
    repliesPerTurn,
    parallelReplies: Boolean(src.parallelReplies),
    nextIndex,
    scenario: String(src.scenario || "").trim(),
    characterModels: sanitizeCharacterModels(src.characterModels, validIds),
  };
}

function defaultMemorySummary() {
  return {
    text: "",
    enabled: true,
    updatedAt: 0,
  };
}

function sanitizeDefaultAuthorsNote(raw) {
  if (!raw || typeof raw !== "object") {
    return defaultAuthorsNote();
  }
  const depthNum = Number.parseInt(raw.depth, 10);
  return {
    text: String(raw.text || "").trim(),
    depth: Number.isFinite(depthNum) ? Math.max(0, Math.min(20, depthNum)) : 2,
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : true,
  };
}

function sanitizeGreetingTranslations(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => String(item || ""));
}

class Store {
  constructor(paths) {
    this.paths = paths;
    fs.mkdirSync(this.paths.chatsDir, { recursive: true });
    fs.mkdirSync(this.paths.avatarsDir, { recursive: true });
    if (this.paths.backgroundsDir) {
      fs.mkdirSync(this.paths.backgroundsDir, { recursive: true });
    }
    this._ensurePersonaSeed();
  }

  // --- Avatar Yardimcilari ---
  resolveAvatarPath(fileName) {
    const clean = path.basename(String(fileName || "").trim());
    if (!clean) return "";
    const full = path.join(this.paths.avatarsDir, clean);
    return isFile(full) ? full : "";
  }

  getAvatarUrl(fileName) {
    const full = this.resolveAvatarPath(fileName);
    if (!full) return "";
    try {
      const mtime = Math.floor(fs.statSync(full).mtimeMs || 0);
      return `${pathToFileURL(full).href}?v=${mtime}`;
    } catch {
      return pathToFileURL(full).href;
    }
  }

  saveAvatarBuffer(buffer, ext = ".png", prefix = "av") {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return "";
    const safeExt = /^\.[a-z0-9]{2,5}$/i.test(ext) ? ext.toLowerCase() : ".png";
    const fileName = `${newId(prefix)}${safeExt}`;
    fs.mkdirSync(this.paths.avatarsDir, { recursive: true });
    const full = path.join(this.paths.avatarsDir, fileName);
    fs.writeFileSync(full, buffer);
    return fileName;
  }

  saveAvatarFromFile(srcPath, prefix = "av") {
    if (!srcPath || !isFile(srcPath)) return "";
    const ext = path.extname(srcPath).toLowerCase() || ".png";
    const allowed = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
    const finalExt = allowed.has(ext) ? ext : ".png";
    const buf = fs.readFileSync(srcPath);
    return this.saveAvatarBuffer(buf, finalExt, prefix);
  }

  // --- Arka Plan Yardimcilari ---
  resolveBackgroundPath(fileName) {
    if (!this.paths.backgroundsDir) return "";
    const clean = path.basename(String(fileName || "").trim());
    if (!clean) return "";
    const full = path.join(this.paths.backgroundsDir, clean);
    return isFile(full) ? full : "";
  }

  getBackgroundUrl(fileName) {
    const full = this.resolveBackgroundPath(fileName);
    if (!full) return "";
    try {
      const mtime = Math.floor(fs.statSync(full).mtimeMs || 0);
      return `${pathToFileURL(full).href}?v=${mtime}`;
    } catch {
      return pathToFileURL(full).href;
    }
  }

  saveBackgroundBuffer(buffer, ext = ".png", prefix = "bg") {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return "";
    const safeExt = /^\.[a-z0-9]{2,5}$/i.test(ext) ? ext.toLowerCase() : ".png";
    const fileName = `${newId(prefix)}${safeExt}`;
    fs.mkdirSync(this.paths.backgroundsDir, { recursive: true });
    const full = path.join(this.paths.backgroundsDir, fileName);
    fs.writeFileSync(full, buffer);
    return fileName;
  }

  saveBackgroundFromFile(srcPath, prefix = "bg") {
    if (!srcPath || !isFile(srcPath)) return "";
    const ext = path.extname(srcPath).toLowerCase() || ".png";
    const allowed = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
    const finalExt = allowed.has(ext) ? ext : ".png";
    const buf = fs.readFileSync(srcPath);
    return this.saveBackgroundBuffer(buf, finalExt, prefix);
  }

  _hydrateBackground(rawBg) {
    const bg = sanitizeBackgroundSettings(rawBg, true);
    return {
      ...bg,
      fileUrl: this.getBackgroundUrl(bg.fileName),
    };
  }

  _readPackVisualOverridesRaw() {
    try {
      if (this.paths.packVisualOverridesPath && isFile(this.paths.packVisualOverridesPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.paths.packVisualOverridesPath, "utf-8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch {}
    return {};
  }

  _deleteUnusedBackground(fileName) {
    if (!this.paths.backgroundsDir) return;
    const clean = path.basename(String(fileName || "").trim());
    if (!clean) return;
    const chars = this._readCharactersRaw();
    let globalUsed = false;
    try {
      if (this.paths.configPath && isFile(this.paths.configPath)) {
        const cfg = JSON.parse(fs.readFileSync(this.paths.configPath, "utf-8"));
        const gFile =
          cfg &&
          cfg.appearance &&
          cfg.appearance.background &&
          cfg.appearance.background.fileName;
        if (gFile && path.basename(String(gFile)) === clean) globalUsed = true;
      }
    } catch {}
    const charUsed = chars.some(
      (c) => c.background && c.background.fileName && path.basename(String(c.background.fileName)) === clean
    );
    const overrides = this._readPackVisualOverridesRaw();
    const overrideUsed = Object.values(overrides).some(
      (ov) =>
        ov &&
        ov.background &&
        ov.background.fileName &&
        path.basename(String(ov.background.fileName)) === clean
    );
    if (globalUsed || charUsed || overrideUsed) return;
    const full = path.join(this.paths.backgroundsDir, clean);
    try {
      if (isFile(full)) fs.unlinkSync(full);
    } catch {}
  }

  _deleteUnusedAvatar(fileName) {
    const clean = path.basename(String(fileName || "").trim());
    if (!clean) return;
    const chars = this._readCharactersRaw();
    const personas = this._readPersonasRaw();
    const overrides = this._readPackVisualOverridesRaw();
    const overrideUsed = Object.values(overrides).some(
      (ov) =>
        ov &&
        ((ov.avatarFile && path.basename(String(ov.avatarFile)) === clean) ||
          (ov.avatarThumb && path.basename(String(ov.avatarThumb)) === clean))
    );
    const stillUsed =
      overrideUsed ||
      chars.some((c) => c.avatar === clean || c.avatarThumb === clean) ||
      personas.some((p) => p.avatar === clean || p.avatarThumb === clean);
    if (stillUsed) return;
    const full = path.join(this.paths.avatarsDir, clean);
    try {
      if (isFile(full)) fs.unlinkSync(full);
    } catch {}
  }

  _hydrateCharacter(c) {
    if (!c) return null;
    const avatarUrl = this.getAvatarUrl(c.avatar);
    const thumbUrl = this.getAvatarUrl(c.avatarThumb);
    return {
      ...c,
      avatar: c.avatar || "",
      avatarUrl,
      avatarThumb: c.avatarThumb || "",
      avatarThumbUrl: thumbUrl || avatarUrl,
      avatarCrop: sanitizeAvatarCrop(c.avatarCrop),
      background: this._hydrateBackground(c.background),
      defaultAuthorsNote: sanitizeDefaultAuthorsNote(c.defaultAuthorsNote),
      greetingTranslations: sanitizeGreetingTranslations(c.greetingTranslations),
      sourcePackId: String(c.sourcePackId || "").trim(),
      sourceLang: String(c.sourceLang || "").trim().toLowerCase(),
      isPackInstance: Boolean(c.isPackInstance),
    };
  }

  _hydratePersona(p) {
    if (!p) return null;
    const avatarUrl = this.getAvatarUrl(p.avatar);
    const thumbUrl = this.getAvatarUrl(p.avatarThumb);
    return {
      ...p,
      avatar: p.avatar || "",
      avatarUrl,
      avatarThumb: p.avatarThumb || "",
      avatarThumbUrl: thumbUrl || avatarUrl,
      avatarCrop: sanitizeAvatarCrop(p.avatarCrop),
    };
  }

  // --- Karakterler ---
  _readCharactersRaw() {
    return readJsonArraySafe(this.paths.charactersPath);
  }

  _writeCharactersRaw(list) {
    writeJsonAtomic(this.paths.charactersPath, list);
  }

  cleanupLegacyNarrator() {
    const raw = this._readCharactersRaw();
    const narrator = raw.find((c) => c && c.id === "char_narrator");
    if (!narrator) return { removed: false };

    const narratorChats = this.listChats("char_narrator");
    let hasUserMessage = false;
    for (const summary of narratorChats) {
      const fullChat = this.getChat(summary.id);
      if (!fullChat || !Array.isArray(fullChat.messages)) continue;
      if (fullChat.messages.length > 1 || fullChat.messages.some((m) => m && m.role === "user")) {
        hasUserMessage = true;
        break;
      }
    }
    if (hasUserMessage) return { removed: false };

    for (const summary of narratorChats) {
      this.deleteChat(summary.id);
    }
    const nextList = raw.filter((c) => c && c.id !== "char_narrator");
    this._writeCharactersRaw(nextList);
    if (narrator.avatar) this._deleteUnusedAvatar(narrator.avatar);
    if (narrator.avatarThumb) this._deleteUnusedAvatar(narrator.avatarThumb);
    if (narrator.background && narrator.background.fileName) {
      this._deleteUnusedBackground(narrator.background.fileName);
    }
    return { removed: true, removedChats: narratorChats.length };
  }

  listCharacters() {
    const list = this._readCharactersRaw();
    return list
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((c) => this._hydrateCharacter(c));
  }

  getCharacter(id) {
    const found = this._readCharactersRaw().find((c) => c.id === id) || null;
    return this._hydrateCharacter(found);
  }

  saveCharacter(input) {
    const list = this._readCharactersRaw();
    const now = Date.now();
    const cleanName = String((input && input.name) || "").trim() || "İsimsiz Karakter";

    let charObj;
    const idx = input && input.id ? list.findIndex((c) => c.id === input.id) : -1;
    const oldAvatar = idx >= 0 ? list[idx].avatar || "" : "";
    const oldThumb = idx >= 0 ? list[idx].avatarThumb || "" : "";
    const oldBgFile =
      idx >= 0 && list[idx].background && list[idx].background.fileName
        ? path.basename(String(list[idx].background.fileName))
        : "";

    const nextAvatar =
      input && input.avatar !== undefined
        ? path.basename(String(input.avatar || "").trim())
        : oldAvatar;
    const nextThumb =
      input && input.avatarThumb !== undefined
        ? path.basename(String(input.avatarThumb || "").trim())
        : idx >= 0 && input && input.avatar === undefined
        ? oldThumb
        : nextAvatar ? oldThumb : "";
    const nextCrop =
      input && input.avatarCrop !== undefined
        ? sanitizeAvatarCrop(input.avatarCrop)
        : idx >= 0
        ? sanitizeAvatarCrop(list[idx].avatarCrop)
        : null;
    const nextTags =
      input && input.tags !== undefined
        ? normalizeKeys(input.tags)
        : idx >= 0
        ? normalizeKeys(list[idx].tags)
        : [];
    const nextBg =
      input && input.background !== undefined
        ? sanitizeBackgroundSettings(input.background, true)
        : idx >= 0
        ? sanitizeBackgroundSettings(list[idx].background, true)
        : sanitizeBackgroundSettings(null, true);
    const nextDefaultAn =
      input && input.defaultAuthorsNote !== undefined
        ? sanitizeDefaultAuthorsNote(input.defaultAuthorsNote)
        : idx >= 0
        ? sanitizeDefaultAuthorsNote(list[idx].defaultAuthorsNote)
        : defaultAuthorsNote();
    const nextGreetingTranslations =
      input && input.greetingTranslations !== undefined
        ? sanitizeGreetingTranslations(input.greetingTranslations)
        : idx >= 0
        ? sanitizeGreetingTranslations(list[idx].greetingTranslations)
        : [];
    const nextSourcePackId =
      input && input.sourcePackId !== undefined
        ? String(input.sourcePackId || "").trim()
        : idx >= 0
        ? String(list[idx].sourcePackId || "").trim()
        : "";
    const nextSourceLang =
      input && input.sourceLang !== undefined
        ? String(input.sourceLang || "").trim().toLowerCase()
        : idx >= 0
        ? String(list[idx].sourceLang || "").trim().toLowerCase()
        : "";
    const nextIsPackInstance =
      input && input.isPackInstance !== undefined
        ? Boolean(input.isPackInstance)
        : idx >= 0
        ? Boolean(list[idx].isPackInstance)
        : false;
    const nextSavedExplicitly =
      input && input.savedToLibraryExplicitly !== undefined
        ? Boolean(input.savedToLibraryExplicitly)
        : idx >= 0
        ? Boolean(list[idx].savedToLibraryExplicitly)
        : false;
    const nextEnCache =
      input && input.enCache !== undefined
        ? (input.enCache && typeof input.enCache === "object" ? input.enCache : null)
        : idx >= 0
        ? (list[idx].enCache || null)
        : null;

    if (idx >= 0) {
      const prev = list[idx];
      charObj = {
        ...prev,
        name: cleanName,
        tagline: String(input.tagline !== undefined ? input.tagline : prev.tagline || "").trim(),
        color: String(input.color || prev.color || "#5b8cff"),
        avatar: nextAvatar,
        avatarThumb: nextThumb,
        avatarCrop: nextAvatar ? nextCrop : null,
        background: nextBg,
        description: String(input.description !== undefined ? input.description : prev.description || "").trim(),
        personality: String(input.personality !== undefined ? input.personality : prev.personality || "").trim(),
        scenario: String(input.scenario !== undefined ? input.scenario : prev.scenario || "").trim(),
        firstMessage: String(input.firstMessage !== undefined ? input.firstMessage : prev.firstMessage || "").trim(),
        systemPrompt: String(input.systemPrompt !== undefined ? input.systemPrompt : prev.systemPrompt || "").trim(),
        creator: String(input.creator !== undefined ? input.creator : prev.creator || "").trim(),
        creatorNotes: String(input.creatorNotes !== undefined ? input.creatorNotes : prev.creatorNotes || "").trim(),
        tags: nextTags,
        mesExample: String(input.mesExample !== undefined ? input.mesExample : prev.mesExample || "").trim(),
        postHistoryInstructions: String(
          input.postHistoryInstructions !== undefined
            ? input.postHistoryInstructions
            : prev.postHistoryInstructions || ""
        ).trim(),
        alternateGreetings: Array.isArray(input.alternateGreetings)
          ? input.alternateGreetings.map(String)
          : prev.alternateGreetings || [],
        defaultAuthorsNote: nextDefaultAn,
        greetingTranslations: nextGreetingTranslations,
        sourcePackId: nextSourcePackId,
        sourceLang: nextSourceLang,
        isPackInstance: nextIsPackInstance,
        savedToLibraryExplicitly: nextSavedExplicitly,
        enCache: nextEnCache,
        updatedAt: now,
      };
      list[idx] = charObj;
    } else {
      const forcedId = input && input.forceId ? String(input.forceId).trim() : "";
      charObj = {
        id: forcedId || newId("char"),
        name: cleanName,
        tagline: String((input && input.tagline) || "").trim(),
        color: String((input && input.color) || "#5b8cff"),
        avatar: nextAvatar,
        avatarThumb: nextThumb,
        avatarCrop: nextAvatar ? nextCrop : null,
        background: nextBg,
        description: String((input && input.description) || "").trim(),
        personality: String((input && input.personality) || "").trim(),
        scenario: String((input && input.scenario) || "").trim(),
        firstMessage: String((input && input.firstMessage) || "").trim(),
        systemPrompt: String((input && input.systemPrompt) || "").trim(),
        creator: String((input && input.creator) || "").trim(),
        creatorNotes: String((input && input.creatorNotes) || "").trim(),
        tags: nextTags,
        mesExample: String((input && input.mesExample) || "").trim(),
        postHistoryInstructions: String((input && input.postHistoryInstructions) || "").trim(),
        alternateGreetings: Array.isArray(input && input.alternateGreetings)
          ? input.alternateGreetings.map(String)
          : [],
        defaultAuthorsNote: nextDefaultAn,
        greetingTranslations: nextGreetingTranslations,
        sourcePackId: nextSourcePackId,
        sourceLang: nextSourceLang,
        isPackInstance: nextIsPackInstance,
        savedToLibraryExplicitly: nextSavedExplicitly,
        enCache: nextEnCache,
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(charObj);
    }

    this._writeCharactersRaw(list);
    if (oldAvatar && oldAvatar !== nextAvatar) {
      this._deleteUnusedAvatar(oldAvatar);
    }
    if (oldThumb && oldThumb !== nextThumb) {
      this._deleteUnusedAvatar(oldThumb);
    }
    if (oldBgFile && oldBgFile !== nextBg.fileName) {
      this._deleteUnusedBackground(oldBgFile);
    }
    return this._hydrateCharacter(charObj);
  }

  saveCharacterEnCache(charId, enCache) {
    if (!charId) return null;
    const list = this._readCharactersRaw();
    const idx = list.findIndex((c) => c && c.id === charId);
    if (idx < 0) return null;
    list[idx] = {
      ...list[idx],
      enCache: enCache && typeof enCache === "object" ? enCache : null,
    };
    this._writeCharactersRaw(list);
    return this._hydrateCharacter(list[idx]);
  }

  cleanupLegacyPackCopies() {
    const raw = this._readCharactersRaw();
    const toRemove = [];
    for (const c of raw) {
      if (!c || !c.id || c.isPackInstance || c.savedToLibraryExplicitly) continue;
      if (!c.sourcePackId) continue;
      if (c.creator !== "HeyST Studio") continue;
      if (c.createdAt !== c.updatedAt) continue;
      const cChats = this.listChats(c.id);
      if (cChats.length === 0) {
        toRemove.push(c);
      }
    }
    if (toRemove.length === 0) return { removed: 0 };

    const removeIds = new Set(toRemove.map((c) => c.id));
    const nextList = raw.filter((c) => !c || !removeIds.has(c.id));
    this._writeCharactersRaw(nextList);

    for (const c of toRemove) {
      this.deleteLoreEntriesForCharacter(c.id);
      if (c.avatar) this._deleteUnusedAvatar(c.avatar);
      if (c.avatarThumb) this._deleteUnusedAvatar(c.avatarThumb);
      if (c.background && c.background.fileName) {
        this._deleteUnusedBackground(c.background.fileName);
      }
    }
    return { removed: toRemove.length };
  }

  deleteLoreEntriesForCharacter(characterId) {
    const cid = String(characterId || "").trim();
    if (!cid) return { removed: 0 };
    const list = this._readLoreRaw();
    const next = list.filter((e) => !e || e.characterId !== cid);
    if (next.length !== list.length) {
      this._writeLoreRaw(next);
    }
    return { removed: list.length - next.length };
  }

  deleteCharacter(id) {
    const raw = this._readCharactersRaw();
    const target = raw.find((c) => c.id === id);
    const list = raw.filter((c) => c.id !== id);
    this._writeCharactersRaw(list);

    for (const chatSummary of this.listChats(id)) {
      if (chatSummary.isGroup) {
        const fullChat = this.getChat(chatSummary.id);
        if (fullChat && fullChat.isGroup) {
          const remainingIds = (fullChat.characterIds || []).filter((cid) => cid !== id);
          if (remainingIds.length >= 2) {
            this.updateGroupChat(fullChat.id, { characterIds: remainingIds });
            continue;
          }
        }
      }
      this.deleteChat(chatSummary.id);
    }
    this.deleteLoreEntriesForCharacter(id);
    if (target && target.avatar) {
      this._deleteUnusedAvatar(target.avatar);
    }
    if (target && target.avatarThumb) {
      this._deleteUnusedAvatar(target.avatarThumb);
    }
    if (target && target.background && target.background.fileName) {
      this._deleteUnusedBackground(target.background.fileName);
    }
    return { ok: true };
  }

  // --- Personalalar ---
  _readPersonasRaw() {
    return readJsonArraySafe(this.paths.personasPath);
  }

  _writePersonasRaw(list) {
    writeJsonAtomic(this.paths.personasPath, list);
  }

  _ensurePersonaSeed(defaultName = "User") {
    const existing = this._readPersonasRaw();
    if (existing.length > 0) return;
    const now = Date.now();
    this._writePersonasRaw([
      {
        id: "persona_default",
        name: String(defaultName || "User").trim() || "User",
        description: "",
        avatar: "",
        color: "#3b82f6",
        createdAt: now,
        updatedAt: now,
      },
    ]);
  }

  listPersonas() {
    this._ensurePersonaSeed();
    return this._readPersonasRaw()
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .map((p) => this._hydratePersona(p));
  }

  getPersona(id) {
    this._ensurePersonaSeed();
    const all = this._readPersonasRaw();
    const found = (id && all.find((p) => p.id === id)) || all[0] || null;
    return this._hydratePersona(found);
  }

  savePersona(input) {
    this._ensurePersonaSeed();
    const list = this._readPersonasRaw();
    const now = Date.now();
    const cleanName = String((input && input.name) || "").trim() || "User";
    const idx = input && input.id ? list.findIndex((p) => p.id === input.id) : -1;
    const oldAvatar = idx >= 0 ? list[idx].avatar || "" : "";
    const oldThumb = idx >= 0 ? list[idx].avatarThumb || "" : "";
    const nextAvatar =
      input && input.avatar !== undefined
        ? path.basename(String(input.avatar || "").trim())
        : oldAvatar;
    const nextThumb =
      input && input.avatarThumb !== undefined
        ? path.basename(String(input.avatarThumb || "").trim())
        : idx >= 0 && input && input.avatar === undefined
        ? oldThumb
        : nextAvatar ? oldThumb : "";
    const nextCrop =
      input && input.avatarCrop !== undefined
        ? sanitizeAvatarCrop(input.avatarCrop)
        : idx >= 0
        ? sanitizeAvatarCrop(list[idx].avatarCrop)
        : null;

    let persona;
    if (idx >= 0) {
      persona = {
        ...list[idx],
        name: cleanName,
        description: String(input.description !== undefined ? input.description : list[idx].description || "").trim(),
        avatar: nextAvatar,
        avatarThumb: nextThumb,
        avatarCrop: nextAvatar ? nextCrop : null,
        color: String(input.color || list[idx].color || "#3b82f6"),
        updatedAt: now,
      };
      list[idx] = persona;
    } else {
      persona = {
        id: newId("persona"),
        name: cleanName,
        description: String((input && input.description) || "").trim(),
        avatar: nextAvatar,
        avatarThumb: nextThumb,
        avatarCrop: nextAvatar ? nextCrop : null,
        color: String((input && input.color) || "#3b82f6"),
        createdAt: now,
        updatedAt: now,
      };
      list.push(persona);
    }

    this._writePersonasRaw(list);
    if (oldAvatar && oldAvatar !== nextAvatar) {
      this._deleteUnusedAvatar(oldAvatar);
    }
    if (oldThumb && oldThumb !== nextThumb) {
      this._deleteUnusedAvatar(oldThumb);
    }
    return this._hydratePersona(persona);
  }

  deletePersona(id) {
    const raw = this._readPersonasRaw();
    if (raw.length <= 1) {
      return { ok: false, error: tMain("en", "store_min_persona") };
    }
    const target = raw.find((p) => p.id === id);
    const list = raw.filter((p) => p.id !== id);
    this._writePersonasRaw(list);
    if (target && target.avatar) {
      this._deleteUnusedAvatar(target.avatar);
    }
    if (target && target.avatarThumb) {
      this._deleteUnusedAvatar(target.avatarThumb);
    }
    return { ok: true };
  }

  // --- Lorebook / World Info ---
  _readLoreRaw() {
    return readJsonArraySafe(this.paths.lorebooksPath);
  }

  _writeLoreRaw(list) {
    writeJsonAtomic(this.paths.lorebooksPath, list);
  }

  listLoreEntries(characterId = "") {
    const list = this._readLoreRaw();
    const filtered = characterId
      ? list.filter((e) => !e.characterId || e.characterId === characterId)
      : list;
    return filtered.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  saveLoreEntry(input) {
    const list = this._readLoreRaw();
    const now = Date.now();
    const keys = normalizeKeys(input && input.keys);
    const idx = input && input.id ? list.findIndex((e) => e.id === input.id) : -1;

    let entry;
    if (idx >= 0) {
      const prev = list[idx];
      entry = {
        ...prev,
        title: String(input.title !== undefined ? input.title : prev.title || "").trim() || keys[0] || "Kayıt",
        keys: input.keys !== undefined ? keys : prev.keys || [],
        content: String(input.content !== undefined ? input.content : prev.content || "").trim(),
        enabled: input.enabled !== undefined ? Boolean(input.enabled) : prev.enabled !== false,
        constant: input.constant !== undefined ? Boolean(input.constant) : Boolean(prev.constant),
        order: Number.isFinite(Number(input.order)) ? Number(input.order) : prev.order ?? 100,
        characterId: input.characterId !== undefined ? String(input.characterId || "").trim() : prev.characterId || "",
        updatedAt: now,
      };
      list[idx] = entry;
    } else {
      entry = {
        id: newId("lore"),
        title: String((input && input.title) || "").trim() || keys[0] || "Yeni Kayıt",
        keys,
        content: String((input && input.content) || "").trim(),
        enabled: input && input.enabled !== undefined ? Boolean(input.enabled) : true,
        constant: Boolean(input && input.constant),
        order: Number.isFinite(Number(input && input.order)) ? Number(input.order) : 100,
        characterId: String((input && input.characterId) || "").trim(),
        createdAt: now,
        updatedAt: now,
      };
      list.push(entry);
    }

    this._writeLoreRaw(list);
    return entry;
  }

  deleteLoreEntry(id) {
    const list = this._readLoreRaw().filter((e) => e.id !== id);
    this._writeLoreRaw(list);
    return { ok: true };
  }

  importLoreEntries(entries, characterId = "") {
    if (!Array.isArray(entries) || entries.length === 0) return { count: 0, items: [] };
    const list = this._readLoreRaw();
    const now = Date.now();
    const added = [];
    for (const raw of entries) {
      const content = String((raw && raw.content) || "").trim();
      const keys = normalizeKeys(raw && (raw.keys || raw.key));
      if (!content && keys.length === 0) continue;
      const item = {
        id: newId("lore"),
        title: String((raw && (raw.title || raw.comment || raw.name)) || keys[0] || "İçe Aktarılan Kayıt").trim(),
        keys,
        content,
        enabled: raw && raw.enabled !== undefined ? Boolean(raw.enabled) : !(raw && raw.disable),
        constant: Boolean(raw && raw.constant),
        order: Number.isFinite(Number(raw && (raw.order ?? raw.insertion_order)))
          ? Number(raw.order ?? raw.insertion_order)
          : 100,
        characterId: String(characterId || (raw && raw.characterId) || "").trim(),
        createdAt: now,
        updatedAt: now,
      };
      list.push(item);
      added.push(item);
    }
    this._writeLoreRaw(list);
    return { count: added.length, items: added };
  }

  // --- Sohbetler & Dallandirma ---
  _chatPath(chatId) {
    const safe = String(chatId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    return path.join(this.paths.chatsDir, `${safe}.json`);
  }

  _normalizeChat(chat) {
    if (!chat) return null;
    const an = chat.authorsNote && typeof chat.authorsNote === "object" ? chat.authorsNote : {};
    const depthNum = Number.parseInt(an.depth, 10);
    const mem = chat.memorySummary && typeof chat.memorySummary === "object" ? chat.memorySummary : {};
    const rawIds = Array.isArray(chat.characterIds)
      ? [...new Set(chat.characterIds.map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 4)
      : [];
    const isGroup = Boolean(chat.isGroup && rawIds.length >= 2);
    return {
      ...chat,
      isGroup,
      characterIds: isGroup ? rawIds : [],
      groupSettings: isGroup ? sanitizeGroupSettings(chat.groupSettings, rawIds.length, rawIds) : undefined,
      authorsNote: {
        text: String(an.text || ""),
        depth: Number.isFinite(depthNum) ? Math.max(0, Math.min(20, depthNum)) : 2,
        enabled: an.enabled !== undefined ? Boolean(an.enabled) : true,
      },
      memorySummary: {
        text: String(mem.text || ""),
        enabled: mem.enabled !== undefined ? Boolean(mem.enabled) : true,
        updatedAt: Number(mem.updatedAt || 0),
      },
      directorSceneCue: {
        text: String((chat.directorSceneCue && chat.directorSceneCue.text) || ""),
        updatedAt: Number((chat.directorSceneCue && chat.directorSceneCue.updatedAt) || 0),
      },
      directorLastSummaryCount: Number(chat.directorLastSummaryCount || 0),
      messages: Array.isArray(chat.messages) ? chat.messages : [],
    };
  }

  listChats(characterId = "") {
    if (!isDir(this.paths.chatsDir)) return [];
    const results = [];
    for (const entry of fs.readdirSync(this.paths.chatsDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(this.paths.chatsDir, entry.name), "utf-8"));
        if (!data || !data.id) continue;
        const charIds = Array.isArray(data.characterIds)
          ? [...new Set(data.characterIds.map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 4)
          : [];
        const isGroup = Boolean(data.isGroup && charIds.length >= 2);
        if (characterId) {
          if (isGroup) {
            if (!charIds.includes(characterId)) continue;
          } else if (data.characterId !== characterId) {
            continue;
          }
        }
        results.push({
          id: data.id,
          characterId: data.characterId,
          isGroup,
          characterIds: isGroup ? charIds : [],
          title: data.title || "",
          messageCount: Array.isArray(data.messages) ? data.messages.length : 0,
          updatedAt: data.updatedAt || data.createdAt || 0,
        });
      } catch {
        // Bozuk sohbet dosyasini atla
      }
    }
    results.sort((a, b) => b.updatedAt - a.updatedAt);
    return results;
  }

  getChat(chatId) {
    const p = this._chatPath(chatId);
    if (!isFile(p)) return null;
    try {
      return this._normalizeChat(JSON.parse(fs.readFileSync(p, "utf-8")));
    } catch {
      return null;
    }
  }

  _buildGreetingMessage(char, userName = "User", opts = {}, includeCharacterId = false) {
    if (!char || !char.firstMessage) return null;
    const now = Date.now();
    const replaceVars = (txt) =>
      String(txt || "")
        .replace(/\{\{char\}\}/gi, char.name || "Karakter")
        .replace(/\{\{user\}\}/gi, userName);

    const trCfg = (opts && opts.translation) || {};
    const sourceLang = String(char.sourceLang || "en").toLowerCase();
    const autoShowTr =
      (trCfg.mode === "both" || trCfg.mode === "incoming") &&
      String(trCfg.userLang || "tr").toLowerCase() === "tr" &&
      sourceLang !== "tr";
    const greetingTranslations = Array.isArray(char.greetingTranslations)
      ? char.greetingTranslations
      : [];

    const rawGreetings = [char.firstMessage];
    if (Array.isArray(char.alternateGreetings)) {
      for (const alt of char.alternateGreetings) {
        if (String(alt || "").trim()) rawGreetings.push(alt);
      }
    }

    const swipes = rawGreetings.map((raw, idx) => {
      const origText = replaceVars(raw);
      const trRaw = greetingTranslations[idx];
      if (trRaw && String(trRaw).trim()) {
        return {
          original: origText,
          translated: replaceVars(trRaw),
          showTranslated: autoShowTr,
          originalLang: sourceLang || "en",
          translatedLang: "tr",
        };
      }
      return origText;
    });

    const msg = {
      id: newId("msg"),
      role: "assistant",
      swipes,
      activeSwipe: 0,
      createdAt: now,
      meta: {},
    };
    if (includeCharacterId && char.id) {
      msg.characterId = char.id;
    }
    return msg;
  }

  createChat(characterId, userName = "User", opts = {}) {
    const char = this.getCharacter(characterId) || this.listCharacters()[0];
    const now = Date.now();
    const messages = [];
    const replaceVars = (txt) =>
      String(txt || "")
        .replace(/\{\{char\}\}/gi, char ? char.name : "Karakter")
        .replace(/\{\{user\}\}/gi, userName);

    const greetingMsg = this._buildGreetingMessage(char, userName, opts, false);
    if (greetingMsg) messages.push(greetingMsg);

    const defAn = char && char.defaultAuthorsNote ? sanitizeDefaultAuthorsNote(char.defaultAuthorsNote) : defaultAuthorsNote();
    const chatAuthorsNote =
      defAn && defAn.text
        ? {
            text: replaceVars(defAn.text),
            depth: defAn.depth,
            enabled: defAn.enabled !== false,
          }
        : defaultAuthorsNote();

    const lang = opts && opts.lang ? opts.lang : "en";
    const customTitle = opts && opts.title ? String(opts.title).trim().slice(0, 120) : "";
    const newChatLbl = tMain(lang, "newChat");
    const chat = {
      id: newId("chat"),
      characterId: char ? char.id : "",
      isGroup: false,
      characterIds: [],
      title: customTitle || (char ? `${char.name} — ${newChatLbl}` : newChatLbl),
      authorsNote: chatAuthorsNote,
      memorySummary: defaultMemorySummary(),
      messages,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonAtomic(this._chatPath(chat.id), chat);
    return chat;
  }

  createGroupChat(input = {}, userName = "User", opts = {}) {
    const rawIds = Array.isArray(input.characterIds)
      ? [...new Set(input.characterIds.map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 4)
      : [];
    const chars = rawIds.map((id) => this.getCharacter(id)).filter(Boolean);
    if (chars.length < 2) {
      throw new Error(tMain("en", "store_group_min"));
    }
    if (chars.length > 4) {
      throw new Error(tMain("en", "store_group_max"));
    }

    const firstChar = chars[0];
    const names = chars.map((c) => c.name || "Karakter");
    const lang = opts && opts.lang ? opts.lang : "en";
    const groupLbl = tMain(lang, "groupChat");
    const title = String(input.title || "").trim().slice(0, 120) || `${names.join(", ")} — ${groupLbl}`;
    const charIds = chars.map((c) => c.id);
    const groupSettings = sanitizeGroupSettings(
      {
        turnOrder: input.turnOrder || "natural",
        repliesPerTurn: input.repliesPerTurn || "smart",
        parallelReplies: Boolean(input.parallelReplies),
        nextIndex: chars.length > 1 ? 1 : 0,
        scenario: input.scenario || "",
        characterModels: input.characterModels || {},
      },
      chars.length,
      charIds
    );

    const now = Date.now();
    const messages = [];
    const greetingMsg = this._buildGreetingMessage(firstChar, userName, opts, true);
    if (greetingMsg) messages.push(greetingMsg);

    const chat = {
      id: newId("chat"),
      characterId: firstChar.id,
      isGroup: true,
      characterIds: chars.map((c) => c.id),
      groupSettings,
      title,
      authorsNote: defaultAuthorsNote(),
      memorySummary: defaultMemorySummary(),
      messages,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonAtomic(this._chatPath(chat.id), chat);
    return this._normalizeChat(chat);
  }

  updateGroupChat(chatId, patch = {}) {
    const src = this.getChat(chatId);
    if (!src || !src.isGroup) {
      throw new Error(tMain("en", "store_group_not_found"));
    }

    let nextIds = src.characterIds;
    if (patch.characterIds !== undefined) {
      const rawIds = Array.isArray(patch.characterIds)
        ? [...new Set(patch.characterIds.map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 4)
        : [];
      const validChars = rawIds.map((id) => this.getCharacter(id)).filter(Boolean);
      if (validChars.length < 2) {
        throw new Error(tMain("en", "store_group_min"));
      }
      nextIds = validChars.map((c) => c.id);
    }

    const nextSettings = sanitizeGroupSettings(
      {
        ...(src.groupSettings || defaultGroupSettings()),
        ...(patch.groupSettings || {}),
        ...(patch.turnOrder !== undefined ? { turnOrder: patch.turnOrder } : {}),
        ...(patch.repliesPerTurn !== undefined ? { repliesPerTurn: patch.repliesPerTurn } : {}),
        ...(patch.parallelReplies !== undefined ? { parallelReplies: Boolean(patch.parallelReplies) } : {}),
        ...(patch.scenario !== undefined ? { scenario: patch.scenario } : {}),
        ...(patch.nextIndex !== undefined ? { nextIndex: patch.nextIndex } : {}),
        ...(patch.characterModels !== undefined ? { characterModels: patch.characterModels } : {}),
      },
      nextIds.length,
      nextIds
    );

    const updated = {
      ...src,
      characterId: nextIds[0],
      isGroup: true,
      characterIds: nextIds,
      groupSettings: nextSettings,
      title: patch.title !== undefined ? (String(patch.title || "").trim() || src.title) : src.title,
    };

    return this.saveChat(updated);
  }

  branchChat(chatId, upToIndex, opts = {}) {
    const src = this.getChat(chatId);
    if (!src) throw new Error(tMain("en", "store_branch_not_found"));
    const lang = opts && opts.lang ? opts.lang : "en";
    const branchLbl = tMain(lang, "chat_branch_suffix");
    const parsedIdx = Number(upToIndex);
    const safeIdx = Number.isFinite(parsedIdx) ? Math.trunc(parsedIdx) : src.messages.length - 1;
    const maxIdx = src.messages.length > 0 ? Math.max(0, Math.min(src.messages.length - 1, safeIdx)) : -1;
    const clonedMessages =
      maxIdx >= 0
        ? src.messages.slice(0, maxIdx + 1).map((m) => ({
            ...JSON.parse(JSON.stringify(m)),
            id: newId("msg"),
          }))
        : [];

    const baseTitle = String(src.title || tMain(lang, "chat_default_label"))
      .replace(/\s*\((?:Dal|Branch|Zweig|Rama|Branche|Ramo|Ветка|分支|分岐|분기)(?:\s+\d+)?\)\s*$/i, "")
      .trim();
    const now = Date.now();
    const branched = {
      id: newId("chat"),
      characterId: src.characterId,
      isGroup: Boolean(src.isGroup),
      characterIds: src.isGroup ? [...(src.characterIds || [])] : [],
      groupSettings: src.isGroup
        ? sanitizeGroupSettings(
            {
              ...(src.groupSettings || defaultGroupSettings()),
              characterModels: { ...((src.groupSettings && src.groupSettings.characterModels) || {}) },
            },
            (src.characterIds || []).length,
            src.characterIds || []
          )
        : undefined,
      title: `${baseTitle} (${branchLbl})`,
      branchedFrom: src.id,
      authorsNote: { ...(src.authorsNote || defaultAuthorsNote()) },
      memorySummary: { ...(src.memorySummary || defaultMemorySummary()) },
      messages: clonedMessages,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonAtomic(this._chatPath(branched.id), branched);
    return this._normalizeChat(branched);
  }

  renameChat(chatId, nextTitle) {
    const chat = this.getChat(chatId);
    if (!chat) return null;
    const clean = String(nextTitle || "").trim().slice(0, 120);
    if (!clean) return chat;
    chat.title = clean;
    return this.saveChat(chat);
  }

  saveChat(chat) {
    if (!chat || !chat.id) throw new Error(tMain("en", "store_invalid_chat"));
    const normalized = this._normalizeChat(chat);
    const payload = {
      ...normalized,
      updatedAt: Date.now(),
    };
    writeJsonAtomic(this._chatPath(chat.id), payload);
    return payload;
  }

  deleteChat(chatId) {
    const p = this._chatPath(chatId);
    try {
      if (isFile(p)) fs.unlinkSync(p);
    } catch {}
    return { ok: true };
  }
}

module.exports = {
  Store,
  newId,
  normalizeKeys,
};
