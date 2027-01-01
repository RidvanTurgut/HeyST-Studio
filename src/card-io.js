"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// IEEE 802.3 CRC32 tablosu (PNG chunk dogrulamasi ve yazimi icin)
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function stripBom(str) {
  return String(str || "").replace(/^\uFEFF/, "");
}

function isPngBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIG);
}

function readPngChunks(buf) {
  if (!isPngBuffer(buf)) {
    throw new Error("Geçerli bir PNG dosyası değil.");
  }
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;
    const data = buf.subarray(dataStart, dataEnd);
    const crc = buf.readUInt32BE(dataEnd);
    chunks.push({ type, data, crc });
    offset = dataEnd + 4;
    if (type === "IEND") break;
  }
  return chunks;
}

function makePngChunk(type, dataBuf) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, dataBuf])), 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function makeTextChunk(keyword, text) {
  const kwBuf = Buffer.from(keyword, "latin1");
  const txtBuf = Buffer.from(text, "latin1");
  return makePngChunk("tEXt", Buffer.concat([kwBuf, Buffer.from([0]), txtBuf]));
}

function parseHexColor(hex) {
  const clean = String(hex || "#5b8cff").replace("#", "").trim();
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [91, 140, 255];
}

// Avatar yoksa temiz bir 256x256 PNG uretir (harici kutuphanesiz)
function createFallbackAvatarPng(hexColor = "#5b8cff") {
  const width = 256;
  const height = 256;
  const [r, g, b] = parseHexColor(hexColor);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter none
    const shade = 0.85 + 0.25 * (1 - y / height);
    const rr = Math.min(255, Math.round(r * shade));
    const gg = Math.min(255, Math.round(g * shade));
    const bb = Math.min(255, Math.round(b * shade));
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3;
      raw[px] = rr;
      raw[px + 1] = gg;
      raw[px + 2] = bb;
    }
  }

  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    PNG_SIG,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", idat),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function extractTextChunks(pngBuf) {
  const chunks = readPngChunks(pngBuf);
  const map = new Map();

  for (const ch of chunks) {
    if (ch.type === "tEXt") {
      const nul = ch.data.indexOf(0);
      if (nul <= 0) continue;
      const key = ch.data.subarray(0, nul).toString("latin1").toLowerCase();
      const val = ch.data.subarray(nul + 1).toString("latin1");
      map.set(key, val);
    } else if (ch.type === "iTXt") {
      const nul = ch.data.indexOf(0);
      if (nul <= 0 || nul + 3 >= ch.data.length) continue;
      const key = ch.data.subarray(0, nul).toString("latin1").toLowerCase();
      const compFlag = ch.data[nul + 1];
      let pos = nul + 3; // compression flag + method
      const langEnd = ch.data.indexOf(0, pos);
      if (langEnd < 0) continue;
      pos = langEnd + 1;
      const transEnd = ch.data.indexOf(0, pos);
      if (transEnd < 0) continue;
      pos = transEnd + 1;
      const payload = ch.data.subarray(pos);
      try {
        const text = compFlag === 1
          ? zlib.inflateSync(payload).toString("utf-8")
          : payload.toString("utf-8");
        if (!map.has(key)) map.set(key, text);
      } catch {}
    } else if (ch.type === "zTXt") {
      const nul = ch.data.indexOf(0);
      if (nul <= 0 || nul + 2 >= ch.data.length) continue;
      const key = ch.data.subarray(0, nul).toString("latin1").toLowerCase();
      const compMethod = ch.data[nul + 1];
      if (compMethod !== 0) continue;
      const payload = ch.data.subarray(nul + 2);
      try {
        const text = zlib.inflateSync(payload).toString("latin1");
        if (!map.has(key)) map.set(key, text);
      } catch {}
    }
  }
  return map;
}

function normalizeCharacterBook(book) {
  if (!book || typeof book !== "object") return [];
  const rawEntries = Array.isArray(book.entries)
    ? book.entries
    : book.entries && typeof book.entries === "object"
    ? Object.values(book.entries)
    : [];

  return rawEntries
    .filter((e) => e && typeof e === "object")
    .map((e, i) => {
      const keys = Array.isArray(e.keys)
        ? e.keys
        : Array.isArray(e.key)
        ? e.key
        : String(e.keys || e.key || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
      return {
        title: String(e.comment || e.name || keys[0] || `Kayıt #${i + 1}`).trim(),
        keys: keys.map((k) => String(k || "").trim()).filter(Boolean),
        content: String(e.content || "").trim(),
        enabled: e.enabled !== undefined ? Boolean(e.enabled) : !Boolean(e.disable),
        constant: Boolean(e.constant),
        order: Number.isFinite(Number(e.insertion_order ?? e.order))
          ? Number(e.insertion_order ?? e.order)
          : 100,
      };
    })
    .filter((e) => e.content || e.keys.length > 0);
}

function normalizeImportedCard(rawObj) {
  if (!rawObj || typeof rawObj !== "object") {
    throw new Error("Kart JSON verisi okunamadı.");
  }

  // V3 / V2 formatinda ana alanlar .data icindedir, V1 formatinda koktedir
  const d =
    rawObj.data && typeof rawObj.data === "object"
      ? rawObj.data
      : rawObj;

  const name = String(d.name || rawObj.name || "").trim();
  if (!name) {
    throw new Error("Karakter kartında geçerli bir isim (name) bulunamadı.");
  }

  const creatorNotes = String(d.creator_notes || d.creatorNotes || "").trim();
  const tags = Array.isArray(d.tags) ? d.tags.map((t) => String(t).trim()).filter(Boolean) : [];
  let tagline = String(d.tagline || "").trim();
  if (!tagline && creatorNotes) {
    tagline = creatorNotes.length > 600 ? creatorNotes.slice(0, 600).trim() : creatorNotes;
  }
  if (!tagline && tags.length > 0) {
    tagline = tags.slice(0, 4).join(" · ");
  }

  const character = {
    name,
    tagline,
    description: String(d.description || "").trim(),
    personality: String(d.personality || "").trim(),
    scenario: String(d.scenario || "").trim(),
    firstMessage: String(d.first_mes || d.firstMessage || "").trim(),
    systemPrompt: String(d.system_prompt || d.systemPrompt || "").trim(),
    creator: String(d.creator || "").trim(),
    creatorNotes,
    tags,
    mesExample: String(d.mes_example || d.mesExample || "").trim(),
    postHistoryInstructions: String(
      d.post_history_instructions || d.postHistoryInstructions || ""
    ).trim(),
    alternateGreetings: Array.isArray(d.alternate_greetings)
      ? d.alternate_greetings.map((g) => String(g || "").trim()).filter(Boolean)
      : Array.isArray(d.alternateGreetings)
      ? d.alternateGreetings.map((g) => String(g || "").trim()).filter(Boolean)
      : [],
  };

  const loreEntries = normalizeCharacterBook(d.character_book || rawObj.character_book);
  return {
    character,
    loreEntries,
    spec: String(rawObj.spec || (rawObj.data ? "chara_card_v2" : "chara_card_v1")),
  };
}

function parseCharacterCardBuffer(buf, fileName = "") {
  const lower = String(fileName || "").toLowerCase();
  const isPng = isPngBuffer(buf) || lower.endsWith(".png");

  if (isPng) {
    const texts = extractTextChunks(buf);
    const encoded = texts.get("ccv3") || texts.get("chara");
    if (!encoded) {
      throw new Error(
        "PNG içinde SillyTavern karakter verisi (ccv3 veya chara tEXt chunk) bulunamadı."
      );
    }
    let decodedStr;
    try {
      decodedStr = Buffer.from(encoded.trim(), "base64").toString("utf-8");
    } catch {
      throw new Error("PNG içindeki karakter Base64 verisi çözümlenemedi.");
    }
    let parsed;
    try {
      parsed = JSON.parse(stripBom(decodedStr));
    } catch {
      throw new Error("PNG içindeki karakter JSON verisi geçersiz.");
    }
    const res = normalizeImportedCard(parsed);
    return {
      ...res,
      avatarBuffer: buf,
      avatarExt: ".png",
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(stripBom(buf.toString("utf-8")));
  } catch {
    throw new Error("JSON karakter kartı okunamadı.");
  }
  const res = normalizeImportedCard(parsed);
  return {
    ...res,
    avatarBuffer: null,
    avatarExt: "",
  };
}

function parseCharacterCardFile(filePath) {
  const buf = fs.readFileSync(filePath);
  return parseCharacterCardBuffer(buf, path.basename(filePath));
}

function buildSillyTavernCardPayload(character, loreEntries = [], version = "v3") {
  const nowSec = Math.floor(Date.now() / 1000);
  const data = {
    name: character.name || "İsimsiz Karakter",
    description: character.description || "",
    personality: character.personality || "",
    scenario: character.scenario || "",
    first_mes: character.firstMessage || "",
    mes_example: character.mesExample || "",
    creator_notes: character.creatorNotes || character.tagline || "",
    system_prompt: character.systemPrompt || "",
    post_history_instructions: character.postHistoryInstructions || "",
    alternate_greetings: Array.isArray(character.alternateGreetings)
      ? character.alternateGreetings
      : [],
    tags: Array.isArray(character.tags) ? character.tags : [],
    creator: character.creator || "HeyST Studio",
    character_version: "1.0",
    extensions: {
      heyst_studio: {
        tagline: character.tagline || "",
        color: character.color || "#5b8cff",
      },
    },
  };

  if (Array.isArray(loreEntries) && loreEntries.length > 0) {
    data.character_book = {
      name: `${character.name || "Character"} Lorebook`,
      entries: loreEntries.map((e, i) => ({
        id: i,
        keys: Array.isArray(e.keys) ? e.keys : [],
        secondary_keys: [],
        comment: e.title || "",
        name: e.title || "",
        content: e.content || "",
        constant: Boolean(e.constant),
        selective: false,
        insertion_order: Number(e.order ?? 100),
        enabled: e.enabled !== false,
        position: "before_char",
        extensions: {},
      })),
    };
  }

  if (version === "v2") {
    return {
      spec: "chara_card_v2",
      spec_version: "2.0",
      name: data.name,
      description: data.description,
      personality: data.personality,
      scenario: data.scenario,
      first_mes: data.first_mes,
      mes_example: data.mes_example,
      data,
    };
  }

  return {
    spec: "chara_card_v3",
    spec_version: "3.0",
    name: data.name,
    description: data.description,
    personality: data.personality,
    scenario: data.scenario,
    first_mes: data.first_mes,
    mes_example: data.mes_example,
    data: {
      ...data,
      creation_date: Math.floor((character.createdAt || Date.now()) / 1000),
      modification_date: nowSec,
      group_only_greetings: [],
    },
  };
}

function exportCharacterCardPng(character, basePngBuffer = null, loreEntries = []) {
  const pngSource = isPngBuffer(basePngBuffer)
    ? basePngBuffer
    : createFallbackAvatarPng(character.color || "#5b8cff");

  const chunks = readPngChunks(pngSource);
  const v2Payload = buildSillyTavernCardPayload(character, loreEntries, "v2");
  const v3Payload = buildSillyTavernCardPayload(character, loreEntries, "v3");

  const b64V2 = Buffer.from(JSON.stringify(v2Payload), "utf-8").toString("base64");
  const b64V3 = Buffer.from(JSON.stringify(v3Payload), "utf-8").toString("base64");

  const outBuffers = [PNG_SIG];
  let inserted = false;

  for (const ch of chunks) {
    // Eski chara / ccv3 chunklarini temizle (tEXt / iTXt / zTXt)
    if (ch.type === "tEXt" || ch.type === "iTXt" || ch.type === "zTXt") {
      const nul = ch.data.indexOf(0);
      if (nul > 0) {
        const key = ch.data.subarray(0, nul).toString("latin1").toLowerCase();
        if (key === "chara" || key === "ccv3") continue;
      }
    }

    if (ch.type === "IEND" && !inserted) {
      outBuffers.push(makeTextChunk("chara", b64V2));
      outBuffers.push(makeTextChunk("ccv3", b64V3));
      inserted = true;
    }

    outBuffers.push(makePngChunk(ch.type, ch.data));
  }

  if (!inserted) {
    outBuffers.push(makeTextChunk("chara", b64V2));
    outBuffers.push(makeTextChunk("ccv3", b64V3));
    outBuffers.push(makePngChunk("IEND", Buffer.alloc(0)));
  }

  return Buffer.concat(outBuffers);
}

function exportCharacterCardJson(character, loreEntries = []) {
  return JSON.stringify(buildSillyTavernCardPayload(character, loreEntries, "v3"), null, 2);
}

// --- SillyTavern World Info / Lorebook JSON Ice / Disa Aktarim ---
function parseLorebookJson(rawText) {
  let parsed;
  try {
    parsed = typeof rawText === "string" ? JSON.parse(stripBom(rawText)) : rawText;
  } catch {
    throw new Error("Lorebook JSON dosyası geçersiz.");
  }

  if (Array.isArray(parsed)) {
    return normalizeCharacterBook({ entries: parsed });
  }
  if (parsed && typeof parsed === "object") {
    if (parsed.entries) {
      return normalizeCharacterBook(parsed);
    }
    if (parsed.data && parsed.data.character_book) {
      return normalizeCharacterBook(parsed.data.character_book);
    }
  }
  throw new Error("Geçerli bir SillyTavern World Info / Lorebook JSON yapısı bulunamadı.");
}

function exportLorebookJson(entries) {
  const map = {};
  (Array.isArray(entries) ? entries : []).forEach((e, idx) => {
    map[String(idx)] = {
      uid: idx,
      key: Array.isArray(e.keys) ? e.keys : [],
      keysecondary: [],
      comment: e.title || "",
      content: e.content || "",
      constant: Boolean(e.constant),
      vectorized: false,
      selective: false,
      selectiveLogic: 0,
      addMemo: true,
      order: Number(e.order ?? 100),
      position: 0,
      disable: e.enabled === false,
      excludeRecursion: false,
      preventRecursion: false,
      delayUntilRecursion: false,
      probability: 100,
      useProbability: true,
      depth: 4,
      group: "",
      groupOverride: false,
      groupWeight: 100,
      scanDepth: null,
      caseSensitive: false,
      matchWholeWords: null,
      useGroupScoring: null,
      automationId: "",
      role: null,
      sticky: 0,
      cooldown: 0,
      delay: 0,
    };
  });
  return JSON.stringify({ entries: map }, null, 2);
}

module.exports = {
  isPngBuffer,
  createFallbackAvatarPng,
  parseCharacterCardBuffer,
  parseCharacterCardFile,
  exportCharacterCardPng,
  exportCharacterCardJson,
  parseLorebookJson,
  exportLorebookJson,
};
