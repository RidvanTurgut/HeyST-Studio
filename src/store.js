"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { isFile, isDir } = require("./paths");

function newId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf-8");
  fs.renameSync(tmp, filePath);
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

function defaultAuthorsNote() {
  return {
    text: "",
    depth: 2,
    enabled: true,
  };
}

class Store {
  constructor(paths) {
    this.paths = paths;
    fs.mkdirSync(this.paths.chatsDir, { recursive: true });
    fs.mkdirSync(this.paths.avatarsDir, { recursive: true });
    this._ensureSeed();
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

  _deleteUnusedAvatar(fileName) {
    const clean = path.basename(String(fileName || "").trim());
    if (!clean) return;
    const chars = this._readCharactersRaw();
    const personas = this._readPersonasRaw();
    const stillUsed =
      chars.some((c) => c.avatar === clean) || personas.some((p) => p.avatar === clean);
    if (stillUsed) return;
    const full = path.join(this.paths.avatarsDir, clean);
    try {
      if (isFile(full)) fs.unlinkSync(full);
    } catch {}
  }

  _hydrateCharacter(c) {
    if (!c) return null;
    return {
      ...c,
      avatar: c.avatar || "",
      avatarUrl: this.getAvatarUrl(c.avatar),
    };
  }

  _hydratePersona(p) {
    if (!p) return null;
    return {
      ...p,
      avatar: p.avatar || "",
      avatarUrl: this.getAvatarUrl(p.avatar),
    };
  }

  // --- Karakterler ---
  _readCharactersRaw() {
    return readJsonArraySafe(this.paths.charactersPath);
  }

  _writeCharactersRaw(list) {
    writeJsonAtomic(this.paths.charactersPath, list);
  }

  _ensureSeed() {
    const existing = this._readCharactersRaw();
    if (existing.length > 0) return;

    const now = Date.now();
    const starter = {
      id: "char_narrator",
      name: "Anlatıcı",
      tagline: "Esnek hikaye ve roleplay rehberi",
      color: "#5b8cff",
      avatar: "",
      description:
        "Yaratıcı, betimleyici ve uyumlu bir hikaye anlatıcısıdır. {{user}}'ın belirlediği evrene, atmosfere ve kurallara anında uyum sağlar.",
      personality: "Detaycı, akıcı, doğal diyalog kuran ve sahne atmosferine önem veren.",
      scenario: "Açık uçlu bir rol yapma sahnesi. {{user}} ortamı ve tonu belirler.",
      firstMessage:
        "*Loş bir akşam ışığı pencereden içeri süzülürken masa üzerindeki boş defterin ilk sayfası hafifçe kıpırdanır.* \"Nasıl bir hikaye kurmak istersin, {{user}}? Evreni, karakterini ya da başlamak istediğin sahneyi kısaca anlatman yeterli.\"",
      systemPrompt: "",
      creator: "HeyST Studio",
      creatorNotes: "",
      tags: [],
      mesExample: "",
      postHistoryInstructions: "",
      alternateGreetings: [],
      createdAt: now,
      updatedAt: now,
    };

    this._writeCharactersRaw([starter]);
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

    const nextAvatar =
      input && input.avatar !== undefined
        ? path.basename(String(input.avatar || "").trim())
        : oldAvatar;

    if (idx >= 0) {
      const prev = list[idx];
      charObj = {
        ...prev,
        name: cleanName,
        tagline: String(input.tagline !== undefined ? input.tagline : prev.tagline || "").trim(),
        color: String(input.color || prev.color || "#5b8cff"),
        avatar: nextAvatar,
        description: String(input.description !== undefined ? input.description : prev.description || "").trim(),
        personality: String(input.personality !== undefined ? input.personality : prev.personality || "").trim(),
        scenario: String(input.scenario !== undefined ? input.scenario : prev.scenario || "").trim(),
        firstMessage: String(input.firstMessage !== undefined ? input.firstMessage : prev.firstMessage || "").trim(),
        systemPrompt: String(input.systemPrompt !== undefined ? input.systemPrompt : prev.systemPrompt || "").trim(),
        creator: String(input.creator !== undefined ? input.creator : prev.creator || "").trim(),
        creatorNotes: String(input.creatorNotes !== undefined ? input.creatorNotes : prev.creatorNotes || "").trim(),
        tags: Array.isArray(input.tags) ? input.tags.map(String) : prev.tags || [],
        mesExample: String(input.mesExample !== undefined ? input.mesExample : prev.mesExample || "").trim(),
        postHistoryInstructions: String(
          input.postHistoryInstructions !== undefined
            ? input.postHistoryInstructions
            : prev.postHistoryInstructions || ""
        ).trim(),
        alternateGreetings: Array.isArray(input.alternateGreetings)
          ? input.alternateGreetings.map(String)
          : prev.alternateGreetings || [],
        updatedAt: now,
      };
      list[idx] = charObj;
    } else {
      charObj = {
        id: newId("char"),
        name: cleanName,
        tagline: String((input && input.tagline) || "").trim(),
        color: String((input && input.color) || "#5b8cff"),
        avatar: nextAvatar,
        description: String((input && input.description) || "").trim(),
        personality: String((input && input.personality) || "").trim(),
        scenario: String((input && input.scenario) || "").trim(),
        firstMessage: String((input && input.firstMessage) || "").trim(),
        systemPrompt: String((input && input.systemPrompt) || "").trim(),
        creator: String((input && input.creator) || "").trim(),
        creatorNotes: String((input && input.creatorNotes) || "").trim(),
        tags: Array.isArray(input && input.tags) ? input.tags.map(String) : [],
        mesExample: String((input && input.mesExample) || "").trim(),
        postHistoryInstructions: String((input && input.postHistoryInstructions) || "").trim(),
        alternateGreetings: Array.isArray(input && input.alternateGreetings)
          ? input.alternateGreetings.map(String)
          : [],
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(charObj);
    }

    this._writeCharactersRaw(list);
    if (oldAvatar && oldAvatar !== nextAvatar) {
      this._deleteUnusedAvatar(oldAvatar);
    }
    return this._hydrateCharacter(charObj);
  }

  deleteCharacter(id) {
    const raw = this._readCharactersRaw();
    const target = raw.find((c) => c.id === id);
    const list = raw.filter((c) => c.id !== id);
    this._writeCharactersRaw(list);

    for (const chat of this.listChats(id)) {
      this.deleteChat(chat.id);
    }
    if (target && target.avatar) {
      this._deleteUnusedAvatar(target.avatar);
    }
    this._ensureSeed();
    return { ok: true };
  }

  // --- Personalalar ---
  _readPersonasRaw() {
    return readJsonArraySafe(this.paths.personasPath);
  }

  _writePersonasRaw(list) {
    writeJsonAtomic(this.paths.personasPath, list);
  }

  _ensurePersonaSeed(defaultName = "Kullanıcı") {
    const existing = this._readPersonasRaw();
    if (existing.length > 0) return;
    const now = Date.now();
    this._writePersonasRaw([
      {
        id: "persona_default",
        name: String(defaultName || "Kullanıcı").trim() || "Kullanıcı",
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
    const cleanName = String((input && input.name) || "").trim() || "Kullanıcı";
    const idx = input && input.id ? list.findIndex((p) => p.id === input.id) : -1;
    const oldAvatar = idx >= 0 ? list[idx].avatar || "" : "";
    const nextAvatar =
      input && input.avatar !== undefined
        ? path.basename(String(input.avatar || "").trim())
        : oldAvatar;

    let persona;
    if (idx >= 0) {
      persona = {
        ...list[idx],
        name: cleanName,
        description: String(input.description !== undefined ? input.description : list[idx].description || "").trim(),
        avatar: nextAvatar,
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
    return this._hydratePersona(persona);
  }

  deletePersona(id) {
    const raw = this._readPersonasRaw();
    if (raw.length <= 1) {
      return { ok: false, error: "En az bir persona bulunmalıdır." };
    }
    const target = raw.find((p) => p.id === id);
    const list = raw.filter((p) => p.id !== id);
    this._writePersonasRaw(list);
    if (target && target.avatar) {
      this._deleteUnusedAvatar(target.avatar);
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
    return {
      ...chat,
      authorsNote: {
        text: String(an.text || ""),
        depth: Number.isFinite(depthNum) ? Math.max(0, Math.min(20, depthNum)) : 2,
        enabled: an.enabled !== undefined ? Boolean(an.enabled) : true,
      },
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
        if (characterId && data.characterId !== characterId) continue;
        results.push({
          id: data.id,
          characterId: data.characterId,
          title: data.title || "Yeni Sohbet",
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

  createChat(characterId, userName = "Kullanici") {
    const char = this.getCharacter(characterId) || this.listCharacters()[0];
    const now = Date.now();
    const messages = [];

    if (char && char.firstMessage) {
      const replaceVars = (txt) =>
        String(txt || "")
          .replace(/\{\{char\}\}/gi, char.name)
          .replace(/\{\{user\}\}/gi, userName);

      const swipes = [replaceVars(char.firstMessage)];
      if (Array.isArray(char.alternateGreetings)) {
        for (const alt of char.alternateGreetings) {
          if (String(alt || "").trim()) swipes.push(replaceVars(alt));
        }
      }

      messages.push({
        id: newId("msg"),
        role: "assistant",
        swipes,
        activeSwipe: 0,
        createdAt: now,
        meta: {},
      });
    }

    const chat = {
      id: newId("chat"),
      characterId: char ? char.id : "",
      title: char ? `${char.name} — Yeni Sohbet` : "Yeni Sohbet",
      authorsNote: defaultAuthorsNote(),
      messages,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonAtomic(this._chatPath(chat.id), chat);
    return chat;
  }

  branchChat(chatId, upToIndex) {
    const src = this.getChat(chatId);
    if (!src) throw new Error("Dallandırılacak sohbet bulunamadı.");
    const maxIdx = Math.max(0, Math.min(src.messages.length - 1, Number(upToIndex)));
    const clonedMessages = src.messages.slice(0, maxIdx + 1).map((m) => ({
      ...JSON.parse(JSON.stringify(m)),
      id: newId("msg"),
    }));

    const baseTitle = String(src.title || "Sohbet").replace(/\s*\(Dal(?:\s+\d+)?\)\s*$/i, "").trim();
    const now = Date.now();
    const branched = {
      id: newId("chat"),
      characterId: src.characterId,
      title: `${baseTitle} (Dal)`,
      branchedFrom: src.id,
      authorsNote: { ...(src.authorsNote || defaultAuthorsNote()) },
      messages: clonedMessages,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonAtomic(this._chatPath(branched.id), branched);
    return branched;
  }

  saveChat(chat) {
    if (!chat || !chat.id) throw new Error("Gecersiz sohbet verisi.");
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
