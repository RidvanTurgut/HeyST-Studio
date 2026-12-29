"use strict";

const fs = require("fs");

const GGUF_MAGIC = "GGUF";
const MAX_META_BYTES = 64 * 1024 * 1024;
const CHUNK_SIZE = 256 * 1024;

// GGUF value type IDs (gguf_type)
const T_UINT8 = 0;
const T_INT8 = 1;
const T_UINT16 = 2;
const T_INT16 = 3;
const T_UINT32 = 4;
const T_INT32 = 5;
const T_FLOAT32 = 6;
const T_BOOL = 7;
const T_STRING = 8;
const T_ARRAY = 9;
const T_UINT64 = 10;
const T_INT64 = 11;
const T_FLOAT64 = 12;

const FIXED_SIZES = {
  [T_UINT8]: 1,
  [T_INT8]: 1,
  [T_UINT16]: 2,
  [T_INT16]: 2,
  [T_UINT32]: 4,
  [T_INT32]: 4,
  [T_FLOAT32]: 4,
  [T_BOOL]: 1,
  [T_UINT64]: 8,
  [T_INT64]: 8,
  [T_FLOAT64]: 8,
};

const WANTED_KEYS = new Set([
  "tokenizer.chat_template",
  "general.architecture",
  "general.name",
  "general.basename",
  "tokenizer.ggml.model",
  "tokenizer.ggml.pre",
]);

class BufferedFileReader {
  constructor(fd, fileSize) {
    this.fd = fd;
    this.fileSize = fileSize;
    this.filePos = 0;
    this.buf = Buffer.allocUnsafe(CHUNK_SIZE);
    this.bufStart = 0;
    this.bufLen = 0;
  }

  _fill(offset) {
    if (offset >= this.fileSize || offset >= MAX_META_BYTES) {
      throw new Error("GGUF metadata siniri asildi");
    }
    const toRead = Math.min(CHUNK_SIZE, this.fileSize - offset, MAX_META_BYTES - offset);
    const bytesRead = fs.readSync(this.fd, this.buf, 0, toRead, offset);
    if (bytesRead <= 0) throw new Error("GGUF beklenmeyen EOF");
    this.bufStart = offset;
    this.bufLen = bytesRead;
  }

  skip(n) {
    if (n < 0) throw new Error("Gecersiz atlama boyutu");
    this.filePos += n;
    if (this.filePos > this.fileSize || this.filePos > MAX_META_BYTES) {
      throw new Error("GGUF metadata siniri asildi");
    }
  }

  readBytes(n) {
    if (n === 0) return Buffer.alloc(0);
    if (n < 0 || this.filePos + n > this.fileSize || this.filePos + n > MAX_META_BYTES) {
      throw new Error("GGUF gecersiz okuma boyutu");
    }
    const localStart = this.filePos - this.bufStart;
    if (localStart >= 0 && localStart + n <= this.bufLen) {
      const slice = Buffer.from(this.buf.subarray(localStart, localStart + n));
      this.filePos += n;
      return slice;
    }
    if (n <= CHUNK_SIZE) {
      this._fill(this.filePos);
      if (n <= this.bufLen) {
        const slice = Buffer.from(this.buf.subarray(0, n));
        this.filePos += n;
        return slice;
      }
    }
    const out = Buffer.allocUnsafe(n);
    let readTotal = 0;
    while (readTotal < n) {
      const r = fs.readSync(this.fd, out, readTotal, n - readTotal, this.filePos + readTotal);
      if (r <= 0) throw new Error("GGUF beklenmeyen EOF");
      readTotal += r;
    }
    this.filePos += n;
    return out;
  }

  u32() {
    return this.readBytes(4).readUInt32LE(0);
  }

  u64() {
    const v = this.readBytes(8).readBigUInt64LE(0);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error("GGUF u64 tasma");
    }
    return Number(v);
  }

  str() {
    const len = this.u64();
    if (len > 2 * 1024 * 1024) throw new Error("GGUF string cok uzun");
    return this.readBytes(len).toString("utf8");
  }

  skipStr() {
    const len = this.u64();
    this.skip(len);
  }

  skipValue(type) {
    const fixed = FIXED_SIZES[type];
    if (fixed !== undefined) {
      this.skip(fixed);
      return;
    }
    if (type === T_STRING) {
      this.skipStr();
      return;
    }
    if (type === T_ARRAY) {
      const elemType = this.u32();
      const count = this.u64();
      const elemFixed = FIXED_SIZES[elemType];
      if (elemFixed !== undefined) {
        this.skip(count * elemFixed);
        return;
      }
      if (elemType === T_STRING) {
        for (let i = 0; i < count; i++) this.skipStr();
        return;
      }
      for (let i = 0; i < count; i++) this.skipValue(elemType);
      return;
    }
    throw new Error(`Bilinmeyen GGUF tip: ${type}`);
  }
}

function isJinjaTemplateSource(tpl) {
  const s = String(tpl || "").trim();
  if (!s) return false;
  return s.includes("{{") || s.includes("{%");
}

const metaCache = new Map();

function readGgufChatMeta(filePath) {
  const empty = {
    ok: false,
    chatTemplate: "",
    hasJinjaTemplate: false,
    architecture: "",
    contextLength: 0,
    name: "",
    basename: "",
    tokenizerModel: "",
    tokenizerPre: "",
  };

  if (!filePath || typeof filePath !== "string") return empty;

  let st;
  try {
    st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 24) return empty;
  } catch {
    return empty;
  }

  const cacheKey = `${filePath}:${st.size}:${st.mtimeMs}`;
  if (metaCache.has(cacheKey)) {
    return metaCache.get(cacheKey);
  }

  let fd = -1;
  try {
    fd = fs.openSync(filePath, "r");
    const reader = new BufferedFileReader(fd, st.size);

    const magic = reader.readBytes(4).toString("ascii");
    if (magic !== GGUF_MAGIC) return empty;

    const version = reader.u32();
    if (version < 2 || version > 3) return empty;

    reader.u64(); // nTensors
    const nKv = reader.u64();

    const found = {};
    let contextLength = 0;
    for (let i = 0; i < nKv; i++) {
      const key = reader.str();
      const type = reader.u32();
      if (WANTED_KEYS.has(key) && type === T_STRING) {
        found[key] = reader.str();
      } else if (key.endsWith(".context_length")) {
        if (type === T_UINT32) contextLength = reader.readBytes(4).readUInt32LE(0);
        else if (type === T_INT32) contextLength = reader.readBytes(4).readInt32LE(0);
        else if (type === T_UINT64) contextLength = reader.u64();
        else if (type === T_INT64) {
          const v = reader.readBytes(8).readBigInt64LE(0);
          if (v > BigInt(0) && v <= BigInt(Number.MAX_SAFE_INTEGER)) contextLength = Number(v);
        } else {
          reader.skipValue(type);
        }
      } else {
        reader.skipValue(type);
      }
    }

    const chatTemplate = String(found["tokenizer.chat_template"] || "");
    const result = {
      ok: true,
      chatTemplate,
      hasJinjaTemplate: isJinjaTemplateSource(chatTemplate),
      architecture: String(found["general.architecture"] || ""),
      contextLength: Number(contextLength || 0),
      name: String(found["general.name"] || ""),
      basename: String(found["general.basename"] || ""),
      tokenizerModel: String(found["tokenizer.ggml.model"] || ""),
      tokenizerPre: String(found["tokenizer.ggml.pre"] || ""),
    };

    if (metaCache.size > 64) metaCache.clear();
    metaCache.set(cacheKey, result);
    return result;
  } catch {
    return empty;
  } finally {
    if (fd >= 0) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

module.exports = {
  readGgufChatMeta,
  isJinjaTemplateSource,
};
