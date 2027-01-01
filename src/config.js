"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { isFile } = require("./paths");

function estimatePhysicalCores() {
  const logical = (os.cpus() || []).length || 4;
  return Math.max(1, Math.floor(logical / 2));
}

function sanitizeBackgroundSettings(raw, allowInherit = false) {
  const src = raw && typeof raw === "object" ? raw : {};
  const modeAllowed = allowInherit
    ? new Set(["inherit", "solid", "ambient", "preset", "custom"])
    : new Set(["solid", "ambient", "preset", "custom"]);
  const defaultMode = allowInherit ? "inherit" : "solid";
  const rawMode = String(src.mode || defaultMode);
  const mode = modeAllowed.has(rawMode) ? rawMode : defaultMode;

  const toneAllowed = new Set([
    "theme",
    "midnight-deep",
    "obsidian-warm",
    "crimson-shadow",
    "emerald-forest",
    "graphite-smoke",
  ]);
  const rawTone = String(src.solidTone || "theme");
  const solidTone = toneAllowed.has(rawTone) ? rawTone : "theme";

  const rawFile = String(src.fileName || "").trim();
  const safeFile = rawFile && !rawFile.includes("..") ? path.basename(rawFile) : "";

  return {
    mode,
    solidTone,
    presetId: String(src.presetId || "svg_starfield").trim() || "svg_starfield",
    fileName: safeFile,
    focusX: clampFloat(src.focusX, 50, 0, 100),
    focusY: clampFloat(src.focusY, 50, 0, 100),
    zoom: clampFloat(src.zoom, 1, 1, 2.5),
    dim: clampInt(src.dim, 55, 0, 90),
    blur: clampInt(src.blur, 0, 0, 24),
  };
}

function sanitizeHexColor(raw) {
  const val = String(raw || "").trim();
  return /^#[0-9a-f]{6}$/i.test(val) ? val : "";
}

function sanitizeTextColors(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    quote: sanitizeHexColor(src.quote),
    italic: sanitizeHexColor(src.italic),
    narration: sanitizeHexColor(src.narration),
  };
}

function buildDefaultConfig() {
  return {
    schemaVersion: 4,
    general: {
      autoStart: true,
      llmPort: 8080,
      modelsDir: "models",
      userName: "User",
      appLang: "",
      chatLang: "",
    },
    lastModelPath: "",
    lastCharacterId: "",
    lastChatId: "",
    recentCharacterIds: [],
    activePersonaId: "",
    runtime: {
      engineBackend: "auto", // "auto" | "cuda" | "vulkan" | "cpu"
      ctxSize: 8192,
      gpuLayers: 99,
      threads: estimatePhysicalCores(),
      batchSize: 512,
      parallelSlots: 1,
      flashAttn: true,
      kvCacheQuant: "q8_0", // "" | "q8_0" | "q4_0"
      chatTemplate: "", // "" = otomatik | hazir ad | "custom"
      customChatTemplate: "",
      extraArgs: "",
    },
    sampling: {
      temperature: 0.8,
      minP: 0.05,
      topP: 0.95,
      repeatPenalty: 1.1,
      presencePenalty: 0.0,
      frequencyPenalty: 0.0,
      dryMultiplier: 0.0,
      dryBase: 1.75,
      dryAllowedLength: 2,
      maxTokens: 512,
      forcePostHistoryAtEnd: false,
      systemPrompt:
        "You are {{char}} in an immersive, ongoing roleplay with {{user}}. Write vividly from {{char}}'s perspective with natural dialogue, sensory detail, and emotional continuity. Stay strictly in character, advance the scene organically, and never speak, act, think, or decide on behalf of {{user}}.",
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
    appearance: {
      theme: "midnight", // "midnight" | "obsidian" | "crimson" | "emerald"
      chatLayout: "stream", // "stream" | "bubble" | "novel"
      fontSize: 14,
      lineHeight: 1.65,
      messageWidth: "normal", // "compact" | "normal" | "wide"
      zenMode: false,
      background: sanitizeBackgroundSettings(null, false),
      textColors: sanitizeTextColors(null),
    },
    director: {
      enabled: false,
      modelPath: "",
      threads: Math.min(4, estimatePhysicalCores()),
      routeGroupSpeakers: true,
      autoSummarize: true,
      summarizeEvery: 10,
      sceneCue: true,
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
  const a = src.appearance && typeof src.appearance === "object" ? src.appearance : {};
  const d = src.director && typeof src.director === "object" ? src.director : {};

  const kvAllowed = new Set(["", "q8_0", "q4_0"]);
  const kv = kvAllowed.has(String(r.kvCacheQuant ?? def.runtime.kvCacheQuant))
    ? String(r.kvCacheQuant ?? def.runtime.kvCacheQuant)
    : def.runtime.kvCacheQuant;
  const backendAllowed = new Set(["auto", "cuda", "vulkan", "cpu"]);
  const engineBackend = backendAllowed.has(String(r.engineBackend || def.runtime.engineBackend))
    ? String(r.engineBackend || def.runtime.engineBackend)
    : def.runtime.engineBackend;

  const modeAllowed = new Set(["off", "both", "incoming", "manual"]);
  const providerAllowed = new Set(["google", "libre", "deepl", "local"]);
  const tMode = modeAllowed.has(String(t.mode || def.translation.mode))
    ? String(t.mode || def.translation.mode)
    : def.translation.mode;
  const tProvider = providerAllowed.has(String(t.provider || def.translation.provider))
    ? String(t.provider || def.translation.provider)
    : def.translation.provider;

  const themeAllowed = new Set(["midnight", "slate", "nordic", "espresso", "moss", "obsidian", "crimson", "emerald"]);
  const layoutAllowed = new Set(["stream", "bubble", "novel"]);
  const widthAllowed = new Set(["compact", "normal", "wide"]);
  const theme = themeAllowed.has(String(a.theme || def.appearance.theme))
    ? String(a.theme || def.appearance.theme)
    : def.appearance.theme;
  const chatLayout = layoutAllowed.has(String(a.chatLayout || def.appearance.chatLayout))
    ? String(a.chatLayout || def.appearance.chatLayout)
    : def.appearance.chatLayout;
  const messageWidth = widthAllowed.has(String(a.messageWidth || def.appearance.messageWidth))
    ? String(a.messageWidth || def.appearance.messageWidth)
    : def.appearance.messageWidth;

  const rawRecent = Array.isArray(src.recentCharacterIds) ? src.recentCharacterIds : [];
  const recentSeen = new Set();
  const recentCharacterIds = [];
  for (const item of rawRecent) {
    const clean = String(item || "").trim();
    if (!clean || recentSeen.has(clean)) continue;
    recentSeen.add(clean);
    recentCharacterIds.push(clean);
    if (recentCharacterIds.length >= 10) break;
  }

  return {
    schemaVersion: 4,
    general: {
      autoStart: g.autoStart !== undefined ? Boolean(g.autoStart) : def.general.autoStart,
      llmPort: clampInt(g.llmPort, def.general.llmPort, 1024, 65535),
      modelsDir: String(g.modelsDir || def.general.modelsDir).trim() || def.general.modelsDir,
      userName: String(g.userName || def.general.userName).trim() || def.general.userName,
      appLang: String(g.appLang || "").trim(),
      chatLang: String(g.chatLang || "").trim(),
    },
    lastModelPath: String(src.lastModelPath || "").trim(),
    lastCharacterId: String(src.lastCharacterId || "").trim(),
    lastChatId: String(src.lastChatId || "").trim(),
    recentCharacterIds,
    activePersonaId: String(src.activePersonaId || "").trim(),
    runtime: {
      engineBackend,
      ctxSize: clampInt(r.ctxSize, def.runtime.ctxSize, 512, 131072),
      gpuLayers: clampInt(r.gpuLayers, def.runtime.gpuLayers, 0, 500),
      threads: clampInt(r.threads, def.runtime.threads, 1, 128),
      batchSize: clampInt(r.batchSize, def.runtime.batchSize, 32, 8192),
      parallelSlots: clampInt(r.parallelSlots, def.runtime.parallelSlots, 1, 4),
      flashAttn: r.flashAttn !== undefined ? Boolean(r.flashAttn) : def.runtime.flashAttn,
      kvCacheQuant: kv,
      chatTemplate: String(r.chatTemplate || "").trim(),
      customChatTemplate: String(r.customChatTemplate || ""),
      extraArgs: String(r.extraArgs || "").trim(),
    },
    sampling: {
      temperature: clampFloat(s.temperature, def.sampling.temperature, 0, 2),
      minP: clampFloat(s.minP, def.sampling.minP, 0, 1),
      topP: clampFloat(s.topP, def.sampling.topP, 0.05, 1),
      repeatPenalty: clampFloat(s.repeatPenalty, def.sampling.repeatPenalty, 0.8, 2),
      presencePenalty: clampFloat(s.presencePenalty, def.sampling.presencePenalty, -2, 2),
      frequencyPenalty: clampFloat(s.frequencyPenalty, def.sampling.frequencyPenalty, -2, 2),
      dryMultiplier: clampFloat(s.dryMultiplier, def.sampling.dryMultiplier, 0, 2),
      dryBase: clampFloat(s.dryBase, def.sampling.dryBase, 1, 4),
      dryAllowedLength: clampInt(s.dryAllowedLength, def.sampling.dryAllowedLength, 1, 16),
      maxTokens: clampInt(s.maxTokens, def.sampling.maxTokens, 32, 16384),
      forcePostHistoryAtEnd:
        s.forcePostHistoryAtEnd !== undefined
          ? Boolean(s.forcePostHistoryAtEnd)
          : def.sampling.forcePostHistoryAtEnd,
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
    appearance: {
      theme,
      chatLayout,
      fontSize: clampInt(a.fontSize, def.appearance.fontSize, 12, 18),
      lineHeight: clampFloat(a.lineHeight, def.appearance.lineHeight, 1.4, 1.95),
      messageWidth,
      zenMode: a.zenMode !== undefined ? Boolean(a.zenMode) : def.appearance.zenMode,
      background: sanitizeBackgroundSettings(a.background, false),
      textColors: sanitizeTextColors(a.textColors),
    },
    director: {
      enabled: d.enabled !== undefined ? Boolean(d.enabled) : def.director.enabled,
      modelPath: String(d.modelPath || "").trim(),
      threads: clampInt(d.threads, def.director.threads, 1, 32),
      routeGroupSpeakers:
        d.routeGroupSpeakers !== undefined ? Boolean(d.routeGroupSpeakers) : def.director.routeGroupSpeakers,
      autoSummarize:
        d.autoSummarize !== undefined ? Boolean(d.autoSummarize) : def.director.autoSummarize,
      summarizeEvery: clampInt(d.summarizeEvery, def.director.summarizeEvery, 4, 50),
      sceneCue: d.sceneCue !== undefined ? Boolean(d.sceneCue) : def.director.sceneCue,
    },
  };
}

function loadConfig(configPath) {
  try {
    if (isFile(configPath)) {
      const rawText = fs.readFileSync(configPath, "utf-8").replace(/^\uFEFF/, "");
      const parsed = JSON.parse(rawText);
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
  clean.director.modelPath = clean.director.modelPath
    ? toStorablePath(clean.director.modelPath, appRoot)
    : "";

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmpPath = configPath + ".tmp";
  fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2), "utf-8");
  fs.renameSync(tmpPath, configPath);
  return clean;
}

module.exports = {
  estimatePhysicalCores,
  buildDefaultConfig,
  sanitizeConfig,
  sanitizeBackgroundSettings,
  loadConfig,
  saveConfig,
  toStorablePath,
  resolveStoredPath,
};
