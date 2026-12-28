"use strict";

const { EventEmitter } = require("events");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

const { isFile } = require("./paths");
const { resolveStoredPath, loadConfig, saveConfig } = require("./config");
const { readGgufChatMeta } = require("./gguf-meta");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseExtraArgs(raw) {
  if (!raw || !raw.trim()) return [];
  const matches = raw.match(/"[^"]*"|'[^']*'|\S+/g) || [];
  return matches.map((m) =>
    (m.startsWith('"') && m.endsWith('"')) || (m.startsWith("'") && m.endsWith("'"))
      ? m.slice(1, -1)
      : m
  );
}

function isPortInUse(port) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: "127.0.0.1", port: Number(port) });
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(val);
    };
    sock.setTimeout(300);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function findAvailablePort(preferredPort) {
  const preferred = Number(preferredPort) || 8080;
  if (!(await isPortInUse(preferred))) return preferred;
  return getFreePort();
}

function waitHealth(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/health`, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

function tailFile(filePath, maxLines = 100) {
  try {
    if (!isFile(filePath)) return "(Log dosyasi henuz olusturulmadi)";
    const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);
    return lines.slice(-maxLines).join("\n") || "(Bos)";
  } catch (err) {
    return `(Log okunamadi: ${err.message})`;
  }
}

function applyPlaceholders(text, charName, userName) {
  return String(text || "")
    .replace(/\{\{char\}\}/gi, charName || "Karakter")
    .replace(/\{\{user\}\}/gi, userName || "Kullanici");
}

function detectSmartChatTemplate(modelName) {
  const n = String(modelName || "").toLowerCase();
  if (/nemomix|unleashed|rocinante|cydonia|magnum|dolphin|hermes|chatml|qwen/.test(n)) {
    return "chatml";
  }
  if (/gemma/.test(n)) {
    return "gemma";
  }
  if (/llama[-_ ]?3|stheno|lumimaid/.test(n)) {
    return "llama3";
  }
  if (/deepseek/.test(n)) {
    return "deepseek3";
  }
  if (/command[-_ ]?r/.test(n)) {
    return "command-r";
  }
  if (/mistral[-_ ]?small[-_ ]?3|2501|2503/.test(n)) {
    return "mistral-v7-tekken";
  }
  if (/mistral[-_ ]?nemo/.test(n)) {
    return "mistral-v3-tekken";
  }
  if (/phi[-_ ]?4/.test(n)) {
    return "phi4";
  }
  if (/phi[-_ ]?3/.test(n)) {
    return "phi3";
  }
  return "";
}

// llama-server --jinja acikken yerlesik sablon adlarini (mistral-v3-tekken, gemma vb.)
// Jinja kaynak kodu sanip tum promptu o tek kelimeyle degistiriyor.
// Bu yuzden --jinja YALNIZCA gercek Jinja2 kaynagi varken (GGUF icinde veya custom dosya) acilir;
// hazir sablon adlari ve sablonsuz GGUF modelleri her zaman --no-jinja ile calistirilir.
function resolveTemplateCliArgs({ runtime, modelName, modelPath, dataDir, ggufMeta }) {
  const rt = runtime || {};
  const extra = parseExtraArgs(rt.extraArgs);
  const hasJinjaFlag = extra.some((a) => a === "--jinja" || a === "--no-jinja");
  const hasTemplateFlag = extra.some((a) => a === "--chat-template" || a === "--chat-template-file");

  const tplArgs = [];
  let jinjaEnabled = false;
  let tplLogLabel = "auto";

  if (hasTemplateFlag) {
    tplLogLabel = "extra-args";
    jinjaEnabled = extra.includes("--jinja");
    return { tplArgs, extra, jinjaEnabled, tplLogLabel };
  }

  const rawTpl = String(rt.chatTemplate || "").trim();
  const customSource = String(rt.customChatTemplate || "").trim();

  if (rawTpl === "custom" && customSource) {
    if (!hasJinjaFlag) tplArgs.push("--jinja");
    const customTplPath = path.join(dataDir, "custom-chat-template.jinja");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(customTplPath, String(rt.customChatTemplate), "utf-8");
    tplArgs.push("--chat-template-file", customTplPath);
    jinjaEnabled = !extra.includes("--no-jinja");
    tplLogLabel = "custom-jinja";
    return { tplArgs, extra, jinjaEnabled, tplLogLabel };
  }

  if (Object.prototype.hasOwnProperty.call(BUILTIN_RP_JINJA_TEMPLATES, rawTpl)) {
    if (!hasJinjaFlag) tplArgs.push("--jinja");
    const rpTplPath = path.join(dataDir, `${rawTpl}.jinja`);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(rpTplPath, BUILTIN_RP_JINJA_TEMPLATES[rawTpl], "utf-8");
    tplArgs.push("--chat-template-file", rpTplPath);
    jinjaEnabled = !extra.includes("--no-jinja");
    tplLogLabel = `rp-jinja:${rawTpl}`;
    return { tplArgs, extra, jinjaEnabled, tplLogLabel };
  }

  if (rawTpl && rawTpl !== "custom") {
    if (!hasJinjaFlag) tplArgs.push("--no-jinja");
    tplArgs.push("--chat-template", rawTpl);
    jinjaEnabled = extra.includes("--jinja");
    tplLogLabel = `preset:${rawTpl}`;
    return { tplArgs, extra, jinjaEnabled, tplLogLabel };
  }

  // Otomatik mod: once GGUF icinde gercek Jinja2 sablonu var mi kontrol et
  const meta = ggufMeta || readGgufChatMeta(modelPath);
  if (meta && meta.hasJinjaTemplate) {
    if (!hasJinjaFlag) tplArgs.push("--jinja");
    jinjaEnabled = !extra.includes("--no-jinja");
    tplLogLabel = "auto-gguf-jinja";
    return { tplArgs, extra, jinjaEnabled, tplLogLabel };
  }

  // GGUF sablonsuz: kesinlikle --no-jinja kullan, model adi taniniyorsa uygun hazir sablonu sec
  if (!hasJinjaFlag) tplArgs.push("--no-jinja");
  const smart = detectSmartChatTemplate(modelName);
  if (smart) {
    tplArgs.push("--chat-template", smart);
    tplLogLabel = `auto-smart:${smart}`;
  } else {
    tplLogLabel = "auto-nojinja";
  }
  jinjaEnabled = extra.includes("--jinja");
  return { tplArgs, extra, jinjaEnabled, tplLogLabel };
}

const STOP_TOKENS = [
  "<|im_end|>",
  "<|im_start|>",
  "<|eot_id|>",
  "<end_of_turn>",
  "</s>",
];

// Topluluk Roleplay Jinja sablonlari (minja / llama.cpp uyumlu)
const BUILTIN_RP_JINJA_TEMPLATES = {
  "rp-chatml":
    "{%- for message in messages -%}" +
    "{{ '<|im_start|>' + message['role'] + '\\n' + message['content'] + '<|im_end|>\\n' }}" +
    "{%- endfor -%}" +
    "{%- if add_generation_prompt -%}{{ '<|im_start|>assistant\\n' }}{%- endif -%}",
  "rp-metharme":
    "{%- for message in messages -%}" +
    "{%- if message['role'] == 'system' -%}{{ '<|system|>' + message['content'] }}" +
    "{%- elif message['role'] == 'user' -%}{{ '<|user|>' + message['content'] }}" +
    "{%- else -%}{{ '<|model|>' + message['content'] }}" +
    "{%- endif -%}" +
    "{%- endfor -%}" +
    "{%- if add_generation_prompt -%}{{ '<|model|>' }}{%- endif -%}",
  "rp-alpaca":
    "{%- for message in messages -%}" +
    "{%- if message['role'] == 'system' -%}{{ message['content'] + '\\n\\n' }}" +
    "{%- elif message['role'] == 'user' -%}{{ '### Instruction:\\n' + message['content'] + '\\n\\n' }}" +
    "{%- else -%}{{ '### Response:\\n' + message['content'] + '\\n\\n' }}" +
    "{%- endif -%}" +
    "{%- endfor -%}" +
    "{%- if add_generation_prompt -%}{{ '### Response:\\n' }}{%- endif -%}",
};

const RP_TEMPLATE_EXTRA_STOPS = {
  "rp-metharme": ["<|user|>", "<|system|>"],
  "rp-alpaca": ["\n### Instruction:", "\n### Input:"],
};

function stripTrailingStopTokens(text, extraStops = []) {
  const allStops = extraStops && extraStops.length ? [...STOP_TOKENS, ...extraStops] : STOP_TOKENS;
  let out = String(text || "");
  let changed = true;
  while (changed) {
    changed = false;
    const trimmed = out.trimEnd();
    for (const tok of allStops) {
      const cleanTok = tok.trim();
      if (cleanTok && trimmed.endsWith(cleanTok)) {
        out = trimmed.slice(0, -cleanTok.length).trimEnd();
        changed = true;
        break;
      }
    }
  }
  return out;
}

function estimateTokensApprox(text) {
  return Math.ceil(String(text || "").length / 3.5);
}

// Son birkac mesajdaki anahtar kelimelere gore aktif Lorebook kayitlarini secer
function selectTriggeredLore(loreEntries, messages, charName, userName, ctxSize = 8192) {
  if (!Array.isArray(loreEntries) || loreEntries.length === 0) return [];
  const enabled = loreEntries.filter((e) => e && e.enabled !== false && String(e.content || "").trim());
  if (enabled.length === 0) return [];

  // Son 6 mesaji tarama havuzuna al
  const recentText = (Array.isArray(messages) ? messages.slice(-6) : [])
    .map((m) => String((m && m.content) || ""))
    .join("\n");
  const hayLower = recentText.toLowerCase();
  const hayTr = recentText.toLocaleLowerCase("tr-TR");

  const matched = [];
  for (const entry of enabled) {
    let triggered = Boolean(entry.constant);
    if (!triggered && Array.isArray(entry.keys) && entry.keys.length > 0) {
      for (const rawKey of entry.keys) {
        const k = String(rawKey || "").trim();
        if (!k) continue;
        if (hayLower.includes(k.toLowerCase()) || hayTr.includes(k.toLocaleLowerCase("tr-TR"))) {
          triggered = true;
          break;
        }
      }
    }
    if (triggered) matched.push(entry);
  }

  matched.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));

  // Baglamin en fazla %20'sini veya 1600 tokeni Lorebook'a ayir
  const maxLoreTokens = Math.min(1600, Math.max(256, Math.floor((Number(ctxSize) || 8192) * 0.2)));
  let used = 0;
  const chosen = [];
  for (const entry of matched) {
    const content = applyPlaceholders(String(entry.content || "").trim(), charName, userName);
    const cost = estimateTokensApprox(content);
    if (used + cost > maxLoreTokens && chosen.length > 0) break;
    used += cost;
    chosen.push(content);
  }
  return chosen;
}

// Author's Note'u belirtilen derinlige (depth) enjekte eder;
// Gemma dahil kati user/assistant sirasi isteyen modellerde 400 hatasini onlemek icin
// mid-chat system rolu yerine sinirdaki user mesajina birlestirir.
function injectAuthorsNoteIntoTurns(turns, noteText, depth = 2) {
  const cleanNote = String(noteText || "").trim();
  if (!cleanNote || !Array.isArray(turns) || turns.length === 0) return;

  const block = `[Author's Note: ${cleanNote}]`;
  const d = Math.max(0, Math.min(20, Number.parseInt(depth, 10) || 0));
  const pos = Math.max(0, Math.min(turns.length, turns.length - d));

  if (pos === 0) {
    turns[0].content = `${block}\n\n${turns[0].content}`;
    return;
  }
  if (pos >= turns.length) {
    const last = turns[turns.length - 1];
    if (last.role === "user") {
      last.content = `${last.content}\n\n${block}`;
    } else {
      turns.push({ role: "user", content: block });
    }
    return;
  }

  // Ic sinir: turns katı user/assistant degistigi icin pos veya pos-1 kesinlikle user'dir
  if (turns[pos].role === "user") {
    turns[pos].content = `${block}\n\n${turns[pos].content}`;
  } else {
    turns[pos - 1].content = `${turns[pos - 1].content}\n\n${block}`;
  }
}

// Gemma dahil tum GGUF sohbet sablonlarinda 400 rol hatasini onler
function buildNormalizedMessages({
  character,
  persona,
  userName,
  systemPrompt,
  messages,
  mode,
  authorsNote,
  loreEntries,
  ctxSize,
}) {
  const charName = (character && character.name) || "Karakter";
  const uName = (persona && persona.name && persona.name.trim()) || userName || "Kullanici";

  const sysParts = [];
  if (systemPrompt && systemPrompt.trim()) {
    sysParts.push(applyPlaceholders(systemPrompt.trim(), charName, uName));
  }
  if (character) {
    if (character.systemPrompt && character.systemPrompt.trim()) {
      sysParts.push(applyPlaceholders(character.systemPrompt.trim(), charName, uName));
    }
    const cardLines = [`Character Name: ${charName}`, `User Name: ${uName}`];
    if (character.description) {
      cardLines.push(`Description: ${applyPlaceholders(character.description, charName, uName)}`);
    }
    if (character.personality) {
      cardLines.push(`Personality: ${applyPlaceholders(character.personality, charName, uName)}`);
    }
    if (character.scenario) {
      cardLines.push(`Scenario: ${applyPlaceholders(character.scenario, charName, uName)}`);
    }
    if (character.mesExample) {
      cardLines.push(`Example Dialogue:\n${applyPlaceholders(character.mesExample, charName, uName)}`);
    }
    sysParts.push(cardLines.join("\n"));
  }

  if (persona && persona.description && persona.description.trim()) {
    sysParts.push(
      `User Persona (${uName}):\n${applyPlaceholders(persona.description.trim(), charName, uName)}`
    );
  }

  const triggeredLore = selectTriggeredLore(loreEntries, messages, charName, uName, ctxSize);
  if (triggeredLore.length > 0) {
    sysParts.push(`[World Info / Lorebook]\n${triggeredLore.join("\n\n")}`);
  }

  if (character && character.postHistoryInstructions && character.postHistoryInstructions.trim()) {
    sysParts.push(applyPlaceholders(character.postHistoryInstructions.trim(), charName, uName));
  }

  const out = [];
  if (sysParts.length > 0) {
    out.push({ role: "system", content: sysParts.join("\n\n") });
  }

  const turns = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    const role = m.role === "user" ? "user" : "assistant";
    const text = String(m.content || "").trim();
    if (!text) continue;

    if (turns.length > 0 && turns[turns.length - 1].role === role) {
      turns[turns.length - 1].content += "\n\n" + text;
    } else {
      turns.push({ role, content: text });
    }
  }

  if (mode === "continue") {
    turns.push({
      role: "user",
      content: `[Continue your previous response seamlessly as ${charName} without repeating earlier text.]`,
    });
  }

  // Bazi modeller (Gemma) ilk rolun user olmasini zorunlu kilar
  if (turns.length > 0 && turns[0].role === "assistant") {
    turns.unshift({ role: "user", content: "[Begin the scene.]" });
  }
  if (turns.length === 0) {
    turns.push({ role: "user", content: "[Begin the scene.]" });
  }

  // Author's Note enjeksiyonu (kati rol sirasi korunur)
  if (authorsNote && authorsNote.enabled !== false && String(authorsNote.text || "").trim()) {
    const resolvedNote = applyPlaceholders(String(authorsNote.text).trim(), charName, uName);
    injectAuthorsNoteIntoTurns(turns, resolvedNote, authorsNote.depth ?? 2);
  }

  return [...out, ...turns];
}

class LlmHost extends EventEmitter {
  constructor(paths, initialConfig, profileStore = null) {
    super();
    this.paths = paths;
    this.config = initialConfig;
    this.profileStore = profileStore;
    this._sigCache = { key: "", info: null };

    this.supervisor = null;
    this.reqSeq = 1;
    this.pendingAcks = new Map();
    this.startupToken = 0;
    this.isQuitting = false;
    this.chatAbortController = null;

    this.state = {
      phase: "idle", // idle | loading | ready | error
      statusText: "Model yuklenmedi",
      errorDetail: "",
      llmRunning: false,
      llmPid: 0,
      activePort: initialConfig.general.llmPort,
      loadedModelPath: "",
      loadedModelName: "",
      jobGuardActive: false,
      generating: false,
    };

    this._rotateAppLog();
  }

  _rotateAppLog() {
    try {
      fs.mkdirSync(this.paths.logsDir, { recursive: true });
      if (isFile(this.paths.appLogPath) && fs.statSync(this.paths.appLogPath).size > 2 * 1024 * 1024) {
        const old = this.paths.appLogPath + ".old";
        try { fs.unlinkSync(old); } catch {}
        fs.renameSync(this.paths.appLogPath, old);
      }
    } catch {}
  }

  log(message) {
    const line = `[${new Date().toISOString()}] ${message}\r\n`;
    try {
      fs.mkdirSync(this.paths.logsDir, { recursive: true });
      fs.appendFileSync(this.paths.appLogPath, line, "utf-8");
    } catch {}
  }

  _emitChange() {
    this.emit("change", this.getSnapshot());
  }

  _getActiveModelProfileMeta(modelResolved) {
    if (!this.profileStore || !modelResolved || !isFile(modelResolved)) {
      return { activeModelSignature: "", activeModelHasProfile: false, activeModelProfileUpdatedAt: 0 };
    }
    try {
      const st = fs.statSync(modelResolved);
      const cacheKey = `${modelResolved}:${st.mtimeMs}:${st.size}`;
      let info = this._sigCache.key === cacheKey ? this._sigCache.info : null;
      if (!info) {
        const res = this.profileStore.getForModelFile(modelResolved);
        info = res.info;
        this._sigCache = { key: cacheKey, info };
      }
      const profile = info ? this.profileStore.getBySignature(info.signature) : null;
      return {
        activeModelSignature: info ? info.signature : "",
        activeModelHasProfile: Boolean(profile),
        activeModelProfileUpdatedAt: profile ? Number(profile.updatedAt || 0) : 0,
      };
    } catch {
      return { activeModelSignature: "", activeModelHasProfile: false, activeModelProfileUpdatedAt: 0 };
    }
  }

  getSnapshot() {
    const modelResolved = this.config.lastModelPath
      ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot)
      : "";
    const modelExists = isFile(modelResolved);
    const profileMeta = modelExists
      ? this._getActiveModelProfileMeta(modelResolved)
      : { activeModelSignature: "", activeModelHasProfile: false, activeModelProfileUpdatedAt: 0 };
    return {
      config: this.config,
      engineReady: Boolean(this.paths.bundledEngineExe),
      modelExists,
      modelResolved,
      hasJobGuardBinary: Boolean(this.paths.jobGuardPath),
      appRoot: this.paths.appRoot,
      ...profileMeta,
      ...this.state,
    };
  }

  reloadConfigFromDisk() {
    this.config = loadConfig(this.paths.configPath);
    this._sigCache = { key: "", info: null };
    this._emitChange();
    return this.getSnapshot();
  }

  getLogs(maxLines = 140) {
    return {
      app: tailFile(this.paths.appLogPath, maxLines),
      llama: tailFile(this.paths.llamaLogPath, maxLines),
    };
  }

  updateConfig(nextCfg) {
    this.config = saveConfig(this.paths.configPath, this.paths.appRoot, nextCfg);
    this._emitChange();
    return this.getSnapshot();
  }

  _ensureSupervisor() {
    if (this.supervisor && this.supervisor.connected && this.supervisor.exitCode === null) {
      return this.supervisor;
    }

    const args = [this.paths.supervisorPath, String(process.pid)];
    if (this.paths.jobGuardPath) args.push(this.paths.jobGuardPath);

    const sup = spawn(process.execPath, args, {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["pipe", "ignore", "ignore", "ipc"],
      windowsHide: true,
    });

    sup.on("message", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "state") {
        this.state.llmRunning = Boolean(msg.llmRunning);
        this.state.llmPid = Number(msg.llmPid || 0);
        this.state.jobGuardActive = Boolean(msg.jobGuardActive);
        if (!this.state.llmRunning && this.state.phase === "ready") {
          this.state.phase = "idle";
          this.state.statusText = "LLM kapali";
          this.state.loadedModelPath = "";
          this.state.loadedModelName = "";
        }
        this._emitChange();
      } else if (msg.type === "exit") {
        this.log(`llama-server kapandi (code=${msg.code}, signal=${msg.signal || "-"}, err=${msg.error || "-"})`);
      } else if (msg.type === "ack" && msg.reqId && this.pendingAcks.has(msg.reqId)) {
        const fn = this.pendingAcks.get(msg.reqId);
        this.pendingAcks.delete(msg.reqId);
        fn(msg);
      }
    });

    sup.on("exit", (code) => {
      this.log(`Supervisor kapandi (code=${code})`);
      this.supervisor = null;
      this.state.llmRunning = false;
      this.state.llmPid = 0;
      this.state.jobGuardActive = false;
      for (const [, fn] of this.pendingAcks) fn({ ok: false, error: "Gozetmen surec kapandi." });
      this.pendingAcks.clear();
      this._emitChange();
    });

    this.supervisor = sup;
    return sup;
  }

  _sendSupervisor(msg, waitAck = true) {
    return new Promise((resolve) => {
      const sup = this._ensureSupervisor();
      if (!sup || !sup.connected) {
        return resolve({ ok: false, error: "Gozetmen surec baslatilamadi." });
      }
      if (!waitAck) {
        try { sup.send(msg); } catch {}
        return resolve({ ok: true });
      }
      const reqId = this.reqSeq++;
      const timer = setTimeout(() => {
        if (this.pendingAcks.has(reqId)) {
          this.pendingAcks.delete(reqId);
          resolve({ ok: false, error: "Gozetmen surec zaman asimina ugradi." });
        }
      }, 10000);
      this.pendingAcks.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      try {
        sup.send({ ...msg, reqId });
      } catch (err) {
        clearTimeout(timer);
        this.pendingAcks.delete(reqId);
        resolve({ ok: false, error: String(err.message || err) });
      }
    });
  }

  async startModel(overrideModelPath = null) {
    const prevResolved = this.config.lastModelPath
      ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot)
      : "";
    let isSwitchingModel = false;

    if (overrideModelPath !== null) {
      const nextResolved = overrideModelPath
        ? resolveStoredPath(overrideModelPath, this.paths.appRoot)
        : "";
      isSwitchingModel =
        Boolean(nextResolved) &&
        nextResolved.toLowerCase() !== prevResolved.toLowerCase();

      this.config = saveConfig(this.paths.configPath, this.paths.appRoot, {
        ...this.config,
        lastModelPath: overrideModelPath,
      });
      this._sigCache = { key: "", info: null };
    }

    if (!this.paths.bundledEngineExe || !isFile(this.paths.bundledEngineExe)) {
      const err = "Gomulu RTX CUDA llama-server.exe bulunamadi. Uygulama paketini kontrol et.";
      this.state.phase = "error";
      this.state.statusText = "Motor eksik";
      this.state.errorDetail = err;
      this._emitChange();
      return { ok: false, error: err };
    }

    const modelResolved = this.config.lastModelPath
      ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot)
      : "";

    if (!isFile(modelResolved)) {
      const err = "Secili .gguf model dosyasi bulunamadi. Lutfen bir model sec veya indir.";
      this.state.phase = "idle";
      this.state.statusText = "Model secilmedi";
      this.state.errorDetail = err;
      this._emitChange();
      return { ok: false, error: err };
    }

    // Baska bir modele geciliyorsa kayitli dosya-imzali profili otomatik uygula
    if (isSwitchingModel && this.profileStore) {
      const { info, profile } = this.profileStore.getForModelFile(modelResolved);
      if (profile) {
        this.config = saveConfig(this.paths.configPath, this.paths.appRoot, {
          ...this.config,
          runtime: { ...this.config.runtime, ...(profile.runtime || {}) },
          sampling: { ...this.config.sampling, ...(profile.sampling || {}) },
        });
        this.log(`Model profili yuklendi: ${path.basename(modelResolved)} (${info ? info.signature : "-"})`);
      }
    }

    this.abortGeneration();
    const token = ++this.startupToken;
    const modelName = path.basename(modelResolved);

    this.state.phase = "loading";
    this.state.statusText = `Yukleniyor: ${modelName}`;
    this.state.errorDetail = "";
    this._emitChange();

    try {
      await this._sendSupervisor({ type: "ping" });

      if (this.state.llmRunning) {
        await this._sendSupervisor({ type: "stop-llm" });
        await sleep(300);
      }

      const port = await findAvailablePort(this.config.general.llmPort);
      this.state.activePort = port;

      const rt = this.config.runtime;
      const args = [
        "-m", modelResolved,
        "--host", "127.0.0.1",
        "--port", String(port),
        "-c", String(rt.ctxSize),
        "-ngl", String(rt.gpuLayers),
        "-t", String(rt.threads),
        "-b", String(rt.batchSize),
      ];

      if (rt.flashAttn) {
        args.push("-fa", "on");
      }
      if (rt.kvCacheQuant) {
        args.push("-ctk", rt.kvCacheQuant, "-ctv", rt.kvCacheQuant);
      }
      const { tplArgs, extra, jinjaEnabled, tplLogLabel } = resolveTemplateCliArgs({
        runtime: rt,
        modelName,
        modelPath: modelResolved,
        dataDir: this.paths.dataDir,
      });
      args.push(...tplArgs, ...extra);

      this.log(`llama-server baslatiliyor: ${modelName} (port=${port}, ctx=${rt.ctxSize}, fa=${rt.flashAttn}, kv=${rt.kvCacheQuant || "f16"}, jinja=${jinjaEnabled}, tpl=${tplLogLabel})`);
      const started = await this._sendSupervisor({
        type: "start-llm",
        payload: {
          exe: this.paths.bundledEngineExe,
          args,
          cwd: path.dirname(this.paths.bundledEngineExe),
          logPath: this.paths.llamaLogPath,
        },
      });
      if (!started.ok) throw new Error(started.error || "llama-server baslatilamadi.");

      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        if (token !== this.startupToken || this.isQuitting) {
          return { ok: false, canceled: true };
        }
        await sleep(400);

        if (!this.state.llmRunning) {
          throw new Error(`llama-server kapandi.\n\nSon log:\n${tailFile(this.paths.llamaLogPath, 25)}`);
        }

        if (await waitHealth(port)) {
          this.state.phase = "ready";
          this.state.statusText = `Hazir: ${modelName}`;
          this.state.loadedModelPath = this.config.lastModelPath;
          this.state.loadedModelName = modelName;
          this.state.errorDetail = "";
          this.log(`Model hazir: ${modelName} (port=${port}, JobGuard=${this.state.jobGuardActive})`);
          this._emitChange();
          return { ok: true, port, modelName };
        }
      }

      throw new Error("Model 180 saniye icinde yuklenemedi. Loglari kontrol et.");
    } catch (err) {
      if (token !== this.startupToken || this.isQuitting) {
        return { ok: false, canceled: true };
      }
      const msg = String(err.message || err);
      this.state.phase = "error";
      this.state.statusText = "Yukleme hatasi";
      this.state.errorDetail = msg;
      this.log(`Model yukleme hatasi: ${msg}`);
      this._emitChange();
      return { ok: false, error: msg };
    }
  }

  async stopModel() {
    this.abortGeneration();
    this.startupToken++;
    await this._sendSupervisor({ type: "stop-llm" });
    this.state.phase = "idle";
    this.state.statusText = "LLM durduruldu (VRAM bosaltildi)";
    this.state.errorDetail = "";
    this.state.loadedModelPath = "";
    this.state.loadedModelName = "";
    this.log("LLM durduruldu.");
    this._emitChange();
    return { ok: true };
  }

  abortGeneration() {
    if (this.chatAbortController) {
      try { this.chatAbortController.abort(); } catch {}
      this.chatAbortController = null;
    }
  }

  async countTokens(text) {
    if (!this.state.llmRunning || this.state.phase !== "ready") {
      return Math.ceil(String(text || "").length / 3.8);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${this.state.activePort}/tokenize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: String(text || "") }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.tokens)) return data.tokens.length;
      }
    } catch {}
    return Math.ceil(String(text || "").length / 3.8);
  }

  async streamChat(reqPayload, callbacks) {
    if (this.state.generating) {
      return { ok: false, error: "Zaten bir yanit uretiliyor." };
    }

    // Model kapaliysa ama secili model varsa otomatik yukle
    if (this.state.phase !== "ready" || !this.state.llmRunning) {
      const startRes = await this.startModel();
      if (!startRes.ok) {
        return { ok: false, error: startRes.error || "Model yuklenemedi." };
      }
    }

    const sampling = {
      ...this.config.sampling,
      ...(reqPayload.sampling || {}),
    };
    const persona = reqPayload.persona || null;
    const userName =
      (persona && persona.name && persona.name.trim()) ||
      this.config.general.userName ||
      "Kullanici";
    const apiMessages = buildNormalizedMessages({
      character: reqPayload.character,
      persona,
      userName,
      systemPrompt: sampling.systemPrompt,
      messages: reqPayload.messages,
      mode: reqPayload.mode || "chat",
      authorsNote: reqPayload.authorsNote || null,
      loreEntries: reqPayload.loreEntries || [],
      ctxSize: this.config.runtime.ctxSize,
    });

    const activeTplKey = String((this.config.runtime && this.config.runtime.chatTemplate) || "").trim();
    const extraTplStops = RP_TEMPLATE_EXTRA_STOPS[activeTplKey] || [];
    const stopList = [`\n${userName}:`, `\n${userName} :`, ...STOP_TOKENS, ...extraTplStops];

    const body = {
      model: this.state.loadedModelName || "local",
      messages: apiMessages,
      stream: true,
      temperature: Number(sampling.temperature),
      min_p: Number(sampling.minP),
      top_p: Number(sampling.topP),
      repeat_penalty: Number(sampling.repeatPenalty),
      max_tokens: Number(sampling.maxTokens),
      stop: stopList,
    };

    this.chatAbortController = new AbortController();
    this.state.generating = true;
    this._emitChange();

    const startedAt = Date.now();
    let fullText = "";
    let chunkTokens = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let reportedTps = 0;

    try {
      const res = await fetch(`http://127.0.0.1:${this.state.activePort}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: this.chatAbortController.signal,
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Motor hatasi (HTTP ${res.status}): ${errText.slice(0, 300)}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx;
        while ((nlIdx = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr || jsonStr === "[DONE]") continue;

          let parsed;
          try {
            parsed = JSON.parse(jsonStr);
          } catch {
            continue;
          }

          const delta = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].delta;
          if (delta && typeof delta.content === "string" && delta.content.length > 0) {
            fullText += delta.content;
            chunkTokens += 1;
            const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
            callbacks.onDelta({
              requestId: reqPayload.requestId,
              delta: delta.content,
              fullText,
              liveTps: chunkTokens / elapsedSec,
            });
          }

          if (parsed && parsed.timings) {
            if (parsed.timings.predicted_per_second) {
              reportedTps = Number(parsed.timings.predicted_per_second);
            }
            if (parsed.timings.prompt_n) promptTokens = Number(parsed.timings.prompt_n);
            if (parsed.timings.predicted_n) completionTokens = Number(parsed.timings.predicted_n);
          }
          if (parsed && parsed.usage) {
            if (parsed.usage.prompt_tokens) promptTokens = Number(parsed.usage.prompt_tokens);
            if (parsed.usage.completion_tokens) completionTokens = Number(parsed.usage.completion_tokens);
          }
        }
      }

      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      const finalTokens = completionTokens || chunkTokens;
      const finalTps = reportedTps || finalTokens / elapsedSec;

      callbacks.onDone({
        requestId: reqPayload.requestId,
        fullText: stripTrailingStopTokens(fullText, extraTplStops),
        aborted: false,
        promptTokens,
        completionTokens: finalTokens,
        tokPerSec: Number(finalTps.toFixed(1)),
      });
      return { ok: true };
    } catch (err) {
      const isAbort = err && (err.name === "AbortError" || String(err.message).includes("abort"));
      if (isAbort) {
        const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
        callbacks.onDone({
          requestId: reqPayload.requestId,
          fullText: stripTrailingStopTokens(fullText, extraTplStops),
          aborted: true,
          promptTokens,
          completionTokens: chunkTokens,
          tokPerSec: Number((chunkTokens / elapsedSec).toFixed(1)),
        });
        return { ok: true, aborted: true };
      }

      const msg = String(err.message || err);
      this.log(`Sohbet akis hatasi: ${msg}`);
      callbacks.onError({ requestId: reqPayload.requestId, error: msg });
      return { ok: false, error: msg };
    } finally {
      this.chatAbortController = null;
      this.state.generating = false;
      this._emitChange();
    }
  }

  async shutdown() {
    if (this.isQuitting) return;
    this.isQuitting = true;
    this.abortGeneration();
    this.startupToken++;
    this.log("Uygulama kapatiliyor...");

    if (this.supervisor && this.supervisor.connected) {
      const exited = new Promise((resolve) => {
        if (!this.supervisor) return resolve();
        this.supervisor.once("exit", resolve);
      });
      try { this.supervisor.send({ type: "shutdown" }); } catch {}
      await Promise.race([exited, sleep(3500)]);
    }
  }
}

module.exports = {
  LlmHost,
  buildNormalizedMessages,
  selectTriggeredLore,
  injectAuthorsNoteIntoTurns,
  detectSmartChatTemplate,
  resolveTemplateCliArgs,
  stripTrailingStopTokens,
  BUILTIN_RP_JINJA_TEMPLATES,
};
