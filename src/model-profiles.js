"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { isFile } = require("./paths");
const { buildDefaultConfig, sanitizeConfig } = require("./config");
const { tMain } = require("./i18n-main");

const SAMPLE_CHUNK_BYTES = 65536; // 64 KB bas + 64 KB son

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf-8");
  fs.renameSync(tmp, filePath);
}

function computeModelSignature(filePath) {
  if (!filePath || !isFile(filePath)) return null;
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  const size = Number(stat.size || 0);
  if (!stat.isFile() || size <= 0) return null;

  const hash = crypto.createHash("sha256");
  hash.update(String(size));

  let fd = null;
  try {
    fd = fs.openSync(filePath, "r");
    const headLen = Math.min(SAMPLE_CHUNK_BYTES, size);
    const headBuf = Buffer.allocUnsafe(headLen);
    const headRead = fs.readSync(fd, headBuf, 0, headLen, 0);
    hash.update(headBuf.subarray(0, headRead));

    if (size > SAMPLE_CHUNK_BYTES) {
      const tailLen = Math.min(SAMPLE_CHUNK_BYTES, size);
      const tailOffset = Math.max(0, size - tailLen);
      const tailBuf = Buffer.allocUnsafe(tailLen);
      const tailRead = fs.readSync(fd, tailBuf, 0, tailLen, tailOffset);
      hash.update(tailBuf.subarray(0, tailRead));
    }
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }

  const hash16 = hash.digest("hex").slice(0, 16);
  return {
    signature: `${size}_${hash16}`,
    fileSize: size,
    fileName: path.basename(filePath),
  };
}

function detectModelFamily(fileName) {
  const lower = String(fileName || "").toLowerCase();
  if (lower.includes("gemma")) return "gemma";
  if (lower.includes("qwen")) return "qwen";
  if (
    lower.includes("mistral") ||
    lower.includes("nemo") ||
    lower.includes("cydonia") ||
    lower.includes("mag-mell") ||
    lower.includes("magmell")
  ) {
    return "mistral";
  }
  if (lower.includes("llama") || lower.includes("stheno")) return "llama";
  return "default";
}

function computeRecommendedSettings({ filePath, fileSize, fileName, totalVramMb, effectiveBackend = "", baseConfig, lang = "en" }) {
  const def = baseConfig ? sanitizeConfig(baseConfig) : buildDefaultConfig();
  let actualSize = Number(fileSize || 0);
  let resolvedName = String(fileName || "");

  if (filePath && isFile(filePath)) {
    try {
      const st = fs.statSync(filePath);
      if (st.size > 0) actualSize = st.size;
      if (!resolvedName) resolvedName = path.basename(filePath);
    } catch {}
  }

  const vramMb = Number(totalVramMb || 0);
  const fileMb = actualSize > 0 ? actualSize / (1024 * 1024) : 0;

  let runtime = {
    ctxSize: 8192,
    gpuLayers: 99,
    threads: def.runtime.threads,
    batchSize: 512,
    parallelSlots: 1,
    flashAttn: true,
    kvCacheQuant: "q8_0",
    chatTemplate: "",
    extraArgs: def.runtime.extraArgs || "",
  };
  let note = "";
  let maxSafeParallelSlots = 1;

  if (effectiveBackend === "cpu" || vramMb <= 0) {
    runtime.gpuLayers = 0;
    runtime.ctxSize = 4096;
    runtime.kvCacheQuant = "q8_0";
    runtime.flashAttn = false;
    maxSafeParallelSlots = 1;
    note = effectiveBackend === "cpu" ? tMain(lang, "prof_cpu_mode") : tMain(lang, "prof_no_gpu");
  } else if (fileMb > 0) {
    const availForKvMb = vramMb - fileMb - 600;
    if (availForKvMb >= 4800) {
      runtime.gpuLayers = 99;
      runtime.ctxSize = 16384;
      runtime.kvCacheQuant = "q8_0";
      maxSafeParallelSlots = 4;
      note = tMain(lang, "prof_wide_vram");
    } else if (availForKvMb >= 2200) {
      runtime.gpuLayers = 99;
      runtime.ctxSize = 8192;
      runtime.kvCacheQuant = "q8_0";
      maxSafeParallelSlots = 2;
      note = tMain(lang, effectiveBackend === "vulkan" ? "prof_vulkan_balanced" : "prof_balanced");
    } else if (availForKvMb >= 900) {
      runtime.gpuLayers = 99;
      runtime.ctxSize = 8192;
      runtime.kvCacheQuant = "q4_0";
      maxSafeParallelSlots = 1;
      note = tMain(lang, "prof_tight_vram");
    } else if (availForKvMb >= 200) {
      runtime.gpuLayers = 99;
      runtime.ctxSize = 4096;
      runtime.kvCacheQuant = "q4_0";
      maxSafeParallelSlots = 1;
      note = tMain(lang, "prof_border_vram");
    } else {
      const estLayers = Math.max(
        8,
        Math.min(40, Math.floor(((vramMb - 1200) / Math.max(fileMb, 1)) * 40))
      );
      runtime.gpuLayers = estLayers;
      runtime.ctxSize = 4096;
      runtime.kvCacheQuant = "q4_0";
      maxSafeParallelSlots = 1;
      note = tMain(lang, "prof_over_vram", { layers: estLayers });
    }
  } else {
    note = tMain(lang, "prof_unknown_size");
  }

  const family = detectModelFamily(resolvedName);
  const sysPrompt = def.sampling.systemPrompt;
  let sampling;
  if (family === "gemma") {
    sampling = { temperature: 1.0, minP: 0.05, topP: 0.95, repeatPenalty: 1.05, presencePenalty: 0.0, frequencyPenalty: 0.0, dryMultiplier: 0.5, dryBase: 1.75, dryAllowedLength: 2, maxTokens: 512, systemPrompt: sysPrompt };
  } else if (family === "mistral") {
    sampling = { temperature: 0.85, minP: 0.05, topP: 0.95, repeatPenalty: 1.08, presencePenalty: 0.0, frequencyPenalty: 0.0, dryMultiplier: 0.8, dryBase: 1.75, dryAllowedLength: 2, maxTokens: 512, systemPrompt: sysPrompt };
  } else if (family === "qwen") {
    sampling = { temperature: 0.75, minP: 0.05, topP: 0.92, repeatPenalty: 1.08, presencePenalty: 0.0, frequencyPenalty: 0.0, dryMultiplier: 0.8, dryBase: 1.75, dryAllowedLength: 2, maxTokens: 512, systemPrompt: sysPrompt };
  } else {
    sampling = { temperature: 0.8, minP: 0.05, topP: 0.95, repeatPenalty: 1.1, presencePenalty: 0.0, frequencyPenalty: 0.0, dryMultiplier: 0.8, dryBase: 1.75, dryAllowedLength: 2, maxTokens: 512, systemPrompt: sysPrompt };
  }

  return {
    family,
    runtime,
    sampling,
    note,
    vramMb,
    fileMb: Math.round(fileMb),
    maxSafeParallelSlots,
    recommendedParallelSlots: 1,
  };
}

class ModelProfileStore {
  constructor(profilesPath) {
    this.profilesPath = profilesPath;
    this.data = { schemaVersion: 1, profiles: {} };
    this.reload();
  }

  reload() {
    try {
      if (isFile(this.profilesPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.profilesPath, "utf-8"));
        if (parsed && typeof parsed === "object" && parsed.profiles && typeof parsed.profiles === "object") {
          this.data = {
            schemaVersion: 1,
            profiles: { ...parsed.profiles },
          };
          return this.data;
        }
      }
    } catch {
      // Bozuk JSON varsa bos depo ile devam et
    }
    this.data = { schemaVersion: 1, profiles: {} };
    return this.data;
  }

  _persist() {
    writeJsonAtomic(this.profilesPath, this.data);
  }

  count() {
    return Object.keys(this.data.profiles || {}).length;
  }

  listProfiles() {
    return Object.values(this.data.profiles || {}).sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
    );
  }

  getBySignature(sig) {
    const key = String(sig || "").trim();
    if (!key) return null;
    return this.data.profiles[key] || null;
  }

  getForModelFile(absPath) {
    const info = computeModelSignature(absPath);
    if (!info) return { info: null, profile: null };
    return {
      info,
      profile: this.getBySignature(info.signature),
    };
  }

  saveForModelFile(absPath, { runtime, sampling } = {}) {
    const info = computeModelSignature(absPath);
    if (!info) return null;

    const clean = sanitizeConfig({ runtime, sampling });
    const entry = {
      signature: info.signature,
      modelName: info.fileName,
      fileSize: info.fileSize,
      updatedAt: Date.now(),
      runtime: clean.runtime,
      sampling: clean.sampling,
    };
    this.data.profiles[info.signature] = entry;
    this._persist();
    return entry;
  }

  deleteBySignature(sig) {
    const key = String(sig || "").trim();
    if (!key || !this.data.profiles[key]) return false;
    delete this.data.profiles[key];
    this._persist();
    return true;
  }

  deleteForModelFile(absPath) {
    const info = computeModelSignature(absPath);
    if (!info) return false;
    return this.deleteBySignature(info.signature);
  }
}

module.exports = {
  computeModelSignature,
  detectModelFamily,
  computeRecommendedSettings,
  ModelProfileStore,
};
