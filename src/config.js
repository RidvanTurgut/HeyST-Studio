"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { isFile } = require("./paths");

function estimatePhysicalCores() {
  const logical = (os.cpus() || []).length || 4;
  return Math.max(1, Math.floor(logical / 2));
}

function buildDefaultConfig() {
  return {
    schemaVersion: 3,
    general: {
      autoStart: true,
      llmPort: 8080,
      modelsDir: "models",
      userName: "Kullanici",
    },
    lastModelPath: "",
    lastCharacterId: "",
    lastChatId: "",
    activePersonaId: "",
    runtime: {
      ctxSize: 8192,
      gpuLayers: 99,
      threads: estimatePhysicalCores(),
      batchSize: 512,
      flashAttn: true,
      kvCacheQuant: "q8_0", // "" | "q8_0" | "q4_0"
      extraArgs: "",
    },
    sampling: {
      temperature: 0.8,
      minP: 0.05,
      topP: 0.95,
      repeatPenalty: 1.1,
      maxTokens: 512,
      systemPrompt:
        "You are an immersive, creative roleplay partner. Stay strictly in character, write vivid sensory descriptions and natural dialogue, and never speak or act on behalf of {{user}}.",
    },
    translation: {
      mode: "off", // "off" | "both" | "incoming" | "manual"
      provider: "google", // "google" | "libre" | "deepl" | "local"
      userLang: "tr",
      modelLang: "en",
      libreUrl: "https://lingva.ml",
      libreApiKey: "",
      deeplApiKey: "",
    },
  };
}

function isInsideRoot(target, root) {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function toStorablePath(chosenPath, appRoot) {
  const trimmed = String(chosenPath || "").trim();
  if (!trimmed) return "";
  const resolved = path.resolve(trimmed);
  if (isInsideRoot(resolved, appRoot)) {
    return path.relative(appRoot, resolved).replace(/\\/g, "/");
  }
  return resolved;
}

function resolveStoredPath(stored, appRoot, fallbackRel = "") {
  const raw = String(stored || "").trim();
  const target = raw || fallbackRel;
  if (!target) return "";
  if (path.isAbsolute(target)) return target;
  return path.join(appRoot, target);
}

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampFloat(value, fallback, min, max) {
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeConfig(raw) {
  const def = buildDefaultConfig();
  const src = raw && typeof raw === "object" ? raw : {};
  const g = src.general && typeof src.general === "object" ? src.general : {};
  const r = src.runtime && typeof src.runtime === "object" ? src.runtime : {};
  const s = src.sampling && typeof src.sampling === "object" ? src.sampling : {};
  const t = src.translation && typeof src.translation === "object" ? src.translation : {};

  const kvAllowed = new Set(["", "q8_0", "q4_0"]);
  const kv = kvAllowed.has(String(r.kvCacheQuant ?? def.runtime.kvCacheQuant))
    ? String(r.kvCacheQuant ?? def.runtime.kvCacheQuant)
    : def.runtime.kvCacheQuant;

  const modeAllowed = new Set(["off", "both", "incoming", "manual"]);
  const providerAllowed = new Set(["google", "libre", "deepl", "local"]);
  const tMode = modeAllowed.has(String(t.mode || def.translation.mode))
    ? String(t.mode || def.translation.mode)
    : def.translation.mode;
  const tProvider = providerAllowed.has(String(t.provider || def.translation.provider))
    ? String(t.provider || def.translation.provider)
    : def.translation.provider;

  return {
    schemaVersion: 3,
    general: {
      autoStart: g.autoStart !== undefined ? Boolean(g.autoStart) : def.general.autoStart,
      llmPort: clampInt(g.llmPort, def.general.llmPort, 1024, 65535),
      modelsDir: String(g.modelsDir || def.general.modelsDir).trim() || def.general.modelsDir,
      userName: String(g.userName || def.general.userName).trim() || def.general.userName,
    },
    lastModelPath: String(src.lastModelPath || "").trim(),
    lastCharacterId: String(src.lastCharacterId || "").trim(),
    lastChatId: String(src.lastChatId || "").trim(),
    activePersonaId: String(src.activePersonaId || "").trim(),
    runtime: {
      ctxSize: clampInt(r.ctxSize, def.runtime.ctxSize, 512, 131072),
      gpuLayers: clampInt(r.gpuLayers, def.runtime.gpuLayers, 0, 500),
      threads: clampInt(r.threads, def.runtime.threads, 1, 128),
      batchSize: clampInt(r.batchSize, def.runtime.batchSize, 32, 8192),
      flashAttn: r.flashAttn !== undefined ? Boolean(r.flashAttn) : def.runtime.flashAttn,
      kvCacheQuant: kv,
      extraArgs: String(r.extraArgs || "").trim(),
    },
    sampling: {
      temperature: clampFloat(s.temperature, def.sampling.temperature, 0, 2),
      minP: clampFloat(s.minP, def.sampling.minP, 0, 1),
      topP: clampFloat(s.topP, def.sampling.topP, 0.05, 1),
      repeatPenalty: clampFloat(s.repeatPenalty, def.sampling.repeatPenalty, 0.8, 2),
      maxTokens: clampInt(s.maxTokens, def.sampling.maxTokens, 32, 16384),
      systemPrompt:
        s.systemPrompt !== undefined ? String(s.systemPrompt) : def.sampling.systemPrompt,
    },
    translation: {
      mode: tMode,
      provider: tProvider,
      userLang: String(t.userLang || def.translation.userLang).trim().toLowerCase() || "tr",
      modelLang: String(t.modelLang || def.translation.modelLang).trim().toLowerCase() || "en",
      libreUrl: String(t.libreUrl !== undefined ? t.libreUrl : def.translation.libreUrl).trim(),
      libreApiKey: String(t.libreApiKey || "").trim(),
      deeplApiKey: String(t.deeplApiKey || "").trim(),
    },
  };
}

function loadConfig(configPath) {
  try {
    if (isFile(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      return sanitizeConfig(parsed);
    }
  } catch {
    // Bozuk JSON gelirse varsayilanlarla devam et
  }
  return buildDefaultConfig();
}

function saveConfig(configPath, appRoot, rawCfg) {
  const clean = sanitizeConfig(rawCfg);
  clean.general.modelsDir = toStorablePath(
    resolveStoredPath(clean.general.modelsDir, appRoot, "models"),
    appRoot
  );
  clean.lastModelPath = clean.lastModelPath
    ? toStorablePath(clean.lastModelPath, appRoot)
    : "";

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmpPath = configPath + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2), "utf-8");
  fs.renameSync(tmpPath, configPath);
  return clean;
}

module.exports = {
  buildDefaultConfig,
  sanitizeConfig,
  loadConfig,
  saveConfig,
  toStorablePath,
  resolveStoredPath,
};
