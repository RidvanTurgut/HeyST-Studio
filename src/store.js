"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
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

class Store {
  constructor(paths) {
    this.paths = paths;
    fs.mkdirSync(this.paths.chatsDir, { recursive: true });
    this._ensureSeed();
  }

  _readCharactersRaw() {
    try {
      if (isFile(this.paths.charactersPath)) {
        const arr = JSON.parse(fs.readFileSync(this.paths.charactersPath, "utf-8"));
        if (Array.isArray(arr)) return arr;
      }
    } catch {
      // Bozuk dosya durumunda yeni liste olustur
    }
    return [];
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
      description:
        "Yaratıcı, betimleyici ve uyumlu bir hikaye anlatıcısıdır. {{user}}'ın belirlediği evrene, atmosfere ve kurallara anında uyum sağlar.",
      personality: "Detaycı, akıcı, doğal diyalog kuran ve sahne atmosferine önem veren.",
      scenario: "Açık uçlu bir rol yapma sahnesi. {{user}} ortamı ve tonu belirler.",
      firstMessage:
        "*Loş bir akşam ışığı pencereden içeri süzülürken masa üzerindeki boş defterin ilk sayfası hafifçe kıpırdanır.* \"Nasıl bir hikaye kurmak istersin, {{user}}? Evreni, karakterini ya da başlamak istediğin sahneyi kısaca anlatman yeterli.\"",
      systemPrompt: "",
      createdAt: now,
      updatedAt: now,
    };

    this._writeCharactersRaw([starter]);
  }

  listCharacters() {
    const list = this._readCharactersRaw();
    return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  getCharacter(id) {
    return this._readCharactersRaw().find((c) => c.id === id) || null;
  }

  saveCharacter(input) {
    const list = this._readCharactersRaw();
    const now = Date.now();
    const cleanName = String((input && input.name) || "").trim() || "İsimsiz Karakter";

    let charObj;
    const idx = input && input.id ? list.findIndex((c) => c.id === input.id) : -1;

    if (idx >= 0) {
      charObj = {
        ...list[idx],
        name: cleanName,
        tagline: String(input.tagline || "").trim(),
        color: String(input.color || list[idx].color || "#5b8cff"),
        description: String(input.description || "").trim(),
        personality: String(input.personality || "").trim(),
        scenario: String(input.scenario || "").trim(),
        firstMessage: String(input.firstMessage || "").trim(),
        systemPrompt: String(input.systemPrompt || "").trim(),
        updatedAt: now,
      };
      list[idx] = charObj;
    } else {
      charObj = {
        id: newId("char"),
        name: cleanName,
        tagline: String((input && input.tagline) || "").trim(),
        color: String((input && input.color) || "#5b8cff"),
        description: String((input && input.description) || "").trim(),
        personality: String((input && input.personality) || "").trim(),
        scenario: String((input && input.scenario) || "").trim(),
        firstMessage: String((input && input.firstMessage) || "").trim(),
        systemPrompt: String((input && input.systemPrompt) || "").trim(),
        createdAt: now,
        updatedAt: now,
      };
      list.unshift(charObj);
    }

    this._writeCharactersRaw(list);
    return charObj;
  }

  deleteCharacter(id) {
    const list = this._readCharactersRaw().filter((c) => c.id !== id);
    this._writeCharactersRaw(list);

    // Karaktere ait sohbetleri de temizle
    for (const chat of this.listChats(id)) {
      this.deleteChat(chat.id);
    }
    this._ensureSeed();
    return { ok: true };
  }

  _chatPath(chatId) {
    const safe = String(chatId || "").replace(/[^a-zA-Z0-9_-]/g, "");
    return path.join(this.paths.chatsDir, `${safe}.json`);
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
      return JSON.parse(fs.readFileSync(p, "utf-8"));
    } catch {
      return null;
    }
  }

  createChat(characterId, userName = "Kullanici") {
    const char = this.getCharacter(characterId) || this.listCharacters()[0];
    const now = Date.now();
    const messages = [];

    if (char && char.firstMessage) {
      const text = char.firstMessage
        .replace(/\{\{char\}\}/gi, char.name)
        .replace(/\{\{user\}\}/gi, userName);
      messages.push({
        id: newId("msg"),
        role: "assistant",
        swipes: [text],
        activeSwipe: 0,
        createdAt: now,
        meta: {},
      });
    }

    const chat = {
      id: newId("chat"),
      characterId: char ? char.id : "",
      title: char ? `${char.name} — Yeni Sohbet` : "Yeni Sohbet",
      messages,
      createdAt: now,
      updatedAt: now,
    };

    writeJsonAtomic(this._chatPath(chat.id), chat);
    return chat;
  }

  saveChat(chat) {
    if (!chat || !chat.id) throw new Error("Gecersiz sohbet verisi.");
    const payload = {
      ...chat,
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
};
