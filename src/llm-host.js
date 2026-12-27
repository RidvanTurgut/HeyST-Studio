"use strict";

const { EventEmitter } = require("events");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

const { isFile } = require("./paths");
const { resolveStoredPath, saveConfig } = require("./config");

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

// Gemma dahil tum GGUF sohbet sablonlarinda 400 rol hatasini onler
function buildNormalizedMessages({ character, userName, systemPrompt, messages, mode }) {
  const charName = (character && character.name) || "Karakter";
  const uName = userName || "Kullanici";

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
    sysParts.push(cardLines.join("\n"));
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

  return [...out, ...turns];
}

class LlmHost extends EventEmitter {
  constructor(paths, initialConfig) {
    super();
    this.paths = paths;
    this.config = initialConfig;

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

  getSnapshot() {
    const modelResolved = this.config.lastModelPath
      ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot)
      : "";
    return {
      config: this.config,
      engineReady: Boolean(this.paths.bundledEngineExe),
      modelExists: isFile(modelResolved),
      modelResolved,
      hasJobGuardBinary: Boolean(this.paths.jobGuardPath),
      appRoot: this.paths.appRoot,
      ...this.state,
    };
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
    if (!this.paths.bundledEngineExe || !isFile(this.paths.bundledEngineExe)) {
      const err = "Gomulu RTX CUDA llama-server.exe bulunamadi. Uygulama paketini kontrol et.";
      this.state.phase = "error";
      this.state.statusText = "Motor eksik";
      this.state.errorDetail = err;
      this._emitChange();
      return { ok: false, error: err };
    }

    if (overrideModelPath !== null) {
      this.config = saveConfig(this.paths.configPath, this.paths.appRoot, {
        ...this.config,
        lastModelPath: overrideModelPath,
      });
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
      args.push(...parseExtraArgs(rt.extraArgs));

      this.log(`llama-server baslatiliyor: ${modelName} (port=${port}, ctx=${rt.ctxSize}, fa=${rt.flashAttn}, kv=${rt.kvCacheQuant || "f16"})`);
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
    const userName = this.config.general.userName || "Kullanici";
    const apiMessages = buildNormalizedMessages({
      character: reqPayload.character,
      userName,
      systemPrompt: sampling.systemPrompt,
      messages: reqPayload.messages,
      mode: reqPayload.mode || "chat",
    });

    const stopList = [`\n${userName}:`, `\n${userName} :`];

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
        fullText,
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
          fullText,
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
};
