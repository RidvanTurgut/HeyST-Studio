"use strict";

const fs = require("fs");
const os = require("os");

const { estimatePhysicalCores, resolveStoredPath } = require("./config");
const { isFile } = require("./paths");
const { stripTrailingStopTokens } = require("./llm-host");
const { tMain } = require("./i18n-main");

const HEAVY_MODEL_BYTES = 3 * 1024 * 1024 * 1024; // 3 GB

function clipText(str, max) {
  const clean = String(str || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > max ? clean.slice(0, max - 3) + "..." : clean;
}

function normalizeMatchText(str) {
  return String(str || "")
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .toLowerCase();
}

function computeDirectorRecommendation({ modelPath = "", appRoot = "" } = {}) {
  const phys = estimatePhysicalCores();
  const totalRamGb = os.totalmem() / (1024 ** 3);

  let modelSizeBytes = 0;
  if (modelPath) {
    const resolved = appRoot ? resolveStoredPath(modelPath, appRoot) : String(modelPath);
    if (resolved && isFile(resolved)) {
      try {
        modelSizeBytes = fs.statSync(resolved).size;
      } catch {}
    }
  }
  const modelSizeGb = modelSizeBytes / (1024 ** 3);
  const heavyModelWarning = modelSizeBytes > HEAVY_MODEL_BYTES;

  let threads;
  if (phys <= 2) threads = 1;
  else if (phys <= 4) threads = 2;
  else if (phys <= 6) threads = 3;
  else if (phys <= 8) threads = 4;
  else threads = Math.min(6, Math.floor(phys / 2));

  let summarizeEvery;
  if (totalRamGb < 12 || modelSizeGb > 2.5) summarizeEvery = 12;
  else if (totalRamGb >= 24 && modelSizeGb <= 1.5) summarizeEvery = 8;
  else summarizeEvery = 10;

  const recommendedModelId =
    totalRamGb < 12 || phys <= 4
      ? "director-qwen25-0.5b-q4km"
      : "director-qwen25-1.5b-q4km";

  return {
    ok: true,
    physicalCores: phys,
    totalRamGb: Number(totalRamGb.toFixed(1)),
    modelSizeBytes,
    modelSizeGb: Number(modelSizeGb.toFixed(2)),
    threads,
    summarizeEvery,
    recommendedModelId,
    heavyModelWarning,
  };
}

class DirectorService {
  constructor({ llmHost, paths, getUiLang }) {
    this.llmHost = llmHost;
    this.paths = paths;
    this.getUiLang = typeof getUiLang === "function" ? getUiLang : () => "en";
    this._bgBusy = false;
  }

  _getConfig() {
    return (this.llmHost && this.llmHost.config && this.llmHost.config.director) || {};
  }

  isReady() {
    const cfg = this._getConfig();
    const slot = this.llmHost && this.llmHost.directorSlot;
    return Boolean(
      cfg.enabled &&
      slot &&
      slot.phase === "ready" &&
      slot.running &&
      Number(slot.port) > 0
    );
  }

  async _complete(messages, { maxTokens = 128, temperature = 0.2, timeoutMs = 10000 } = {}) {
    const slot = this.llmHost && this.llmHost.directorSlot;
    if (!slot || !slot.port) {
      throw new Error("Director slot is not ready");
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`http://127.0.0.1:${slot.port}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: slot.modelName || "director",
          messages,
          stream: false,
          temperature,
          top_p: 0.9,
          max_tokens: maxTokens,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}: ${errText.slice(0, 180)}`);
      }
      const data = await res.json();
      const raw =
        data &&
        data.choices &&
        data.choices[0] &&
        data.choices[0].message &&
        typeof data.choices[0].message.content === "string"
          ? data.choices[0].message.content
          : "";
      return stripTrailingStopTokens(raw).trim();
    } finally {
      clearTimeout(timer);
    }
  }

  _parseSpeakerIds(rawText, participants, repliesMode) {
    const list = Array.isArray(participants) ? participants.filter((p) => p && p.id && p.name) : [];
    if (!list.length) return [];

    const byNormName = new Map();
    const byFirstName = new Map();
    for (const p of list) {
      const fullNorm = normalizeMatchText(p.name).trim();
      if (fullNorm) byNormName.set(fullNorm, p.id);
      const first = fullNorm.split(/\s+/)[0] || "";
      if (first && first.length >= 2 && !byFirstName.has(first)) {
        byFirstName.set(first, p.id);
      }
    }

    const picked = [];
    const pushUnique = (id) => {
      if (id && !picked.includes(id)) picked.push(id);
    };

    const resolveName = (rawName) => {
      const clean = normalizeMatchText(rawName).trim();
      if (!clean) return "";
      if (byNormName.has(clean)) return byNormName.get(clean);
      const first = clean.split(/\s+/)[0] || "";
      if (first && byFirstName.has(first)) return byFirstName.get(first);
      for (const [normFull, id] of byNormName.entries()) {
        if (clean.includes(normFull) || normFull.includes(clean)) return id;
      }
      return "";
    };

    // 1) JSON cikti parse etmeye calis
    const jsonMatch = String(rawText || "").match(/\{[\s\S]*?\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        const arr = Array.isArray(parsed.speakers) ? parsed.speakers : [];
        for (const nm of arr) pushUnique(resolveName(nm));
      } catch {}
    }

    // 2) JSON parse edilemezse metinde gecen karakter adlarini sirayla eslestir
    if (picked.length === 0) {
      const normOut = normalizeMatchText(rawText);
      const hits = [];
      for (const p of list) {
        const fullNorm = normalizeMatchText(p.name).trim();
        const first = fullNorm.split(/\s+/)[0] || "";
        let pos = Infinity;
        if (fullNorm) {
          const idx = normOut.indexOf(fullNorm);
          if (idx >= 0) pos = Math.min(pos, idx);
        }
        if (first && first.length >= 2) {
          const idx = normOut.indexOf(first);
          if (idx >= 0) pos = Math.min(pos, idx);
        }
        if (pos < Infinity) hits.push({ id: p.id, pos });
      }
      hits.sort((a, b) => a.pos - b.pos);
      for (const h of hits) pushUnique(h.id);
    }

    if (picked.length === 0) return [];

    if (repliesMode === "one") return picked.slice(0, 1);
    if (repliesMode === "all") {
      for (const p of list) pushUnique(p.id);
      return picked;
    }
    return picked.slice(0, 2);
  }

  async routeGroupSpeakers({
    participants = [],
    recentMessages = [],
    repliesMode = "smart",
    userName = "User",
    scenario = "",
  } = {}) {
    const cfg = this._getConfig();
    if (!this.isReady() || cfg.routeGroupSpeakers === false || this._bgBusy) {
      return { ok: false, fallback: true };
    }
    const list = Array.isArray(participants) ? participants.filter((p) => p && p.id && p.name) : [];
    if (list.length < 2) {
      return { ok: false, fallback: true };
    }

    const rosterLines = list.map((p) => {
      const role = clipText(p.personality || p.description || p.scenario || "", 110);
      return role ? `- ${p.name}: ${role}` : `- ${p.name}`;
    });

    const recent = (Array.isArray(recentMessages) ? recentMessages : []).slice(-4);
    const msgLines = recent
      .map((m) => {
        const sp =
          (m && m.speakerName && String(m.speakerName).trim()) ||
          (m && m.role === "user" ? userName : "Character");
        const body = clipText(m && m.content, 260);
        return body ? `${sp}: ${body}` : "";
      })
      .filter(Boolean);

    if (msgLines.length === 0) {
      return { ok: false, fallback: true };
    }

    const countRule =
      repliesMode === "one"
        ? "Select EXACTLY 1 character name who should reply next."
        : repliesMode === "all"
        ? "Order ALL listed character names by who should speak first."
        : "Select 1 character if the message targets one person, or up to 2 most relevant characters otherwise.";

    const userPrompt = [
      `Characters:\n${rosterLines.join("\n")}`,
      scenario ? `Scene: ${clipText(scenario, 160)}` : "",
      `Recent Messages:\n${msgLines.join("\n")}`,
      countRule,
      'Respond ONLY with JSON like {"speakers":["Name1"]}.',
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const raw = await this._complete(
        [
          {
            role: "system",
            content:
              "You are a fast roleplay turn router. Choose who speaks next strictly from the listed characters. Output valid JSON only.",
          },
          { role: "user", content: userPrompt },
        ],
        { maxTokens: 80, temperature: 0.15, timeoutMs: 4500 }
      );
      const speakerIds = this._parseSpeakerIds(raw, list, repliesMode);
      if (speakerIds.length === 0) {
        return { ok: false, fallback: true };
      }
      return { ok: true, speakerIds, source: "director" };
    } catch (err) {
      if (this.llmHost) {
        this.llmHost.log(`Director routeGroupSpeakers fallback: ${err.message || err}`);
      }
      return { ok: false, fallback: true };
    }
  }

  async summarizeScene({
    character,
    persona,
    userName,
    existingSummary,
    messages,
    background = false,
  } = {}) {
    const lang = this.getUiLang();
    if (!this.isReady()) {
      return { ok: false, fallback: true };
    }
    if (background && this._bgBusy) {
      return { ok: false, skipped: true };
    }

    const charName = (character && character.name) || "Character";
    const uName =
      (persona && persona.name && persona.name.trim()) ||
      userName ||
      (this.llmHost && this.llmHost.config && this.llmHost.config.general && this.llmHost.config.general.userName) ||
      "User";

    const recent = (Array.isArray(messages) ? messages : []).slice(-20);
    let transcript = recent
      .map((m) => {
        const sp =
          (m && m.speakerName && String(m.speakerName).trim()) ||
          (m && m.role === "user" ? uName : charName);
        return `${sp}: ${String((m && m.content) || "").trim()}`;
      })
      .filter((l) => !l.endsWith(":"))
      .join("\n");

    if (transcript.length > 3500) {
      transcript = transcript.slice(-3500);
    }
    if (!transcript.trim()) {
      return { ok: false, error: tMain(lang, "llm_sum_empty_chat") };
    }

    const userParts = [];
    if (existingSummary && String(existingSummary).trim()) {
      userParts.push(`Existing Summary:\n${clipText(existingSummary, 900)}`);
    }
    userParts.push(`Recent Conversation:\n${transcript}`);
    userParts.push("Write the updated concise summary:");

    this._bgBusy = true;
    try {
      const summary = await this._complete(
        [
          {
            role: "system",
            content:
              "You are a concise roleplay memory summarizer. Summarize key plot events, locations, relationships, and current scene state in 4-6 short bullet points. Keep it factual and compact. Use the same language as the conversation.",
          },
          { role: "user", content: userParts.join("\n\n") },
        ],
        { maxTokens: 260, temperature: 0.25, timeoutMs: background ? 30000 : 45000 }
      );
      if (!summary) {
        return { ok: false, error: tMain(lang, "llm_sum_empty_reply") };
      }
      return { ok: true, summary, source: "director" };
    } catch (err) {
      if (this.llmHost) {
        this.llmHost.log(`Director summarizeScene hatasi: ${err.message || err}`);
      }
      return { ok: false, fallback: !background, error: String(err.message || err) };
    } finally {
      this._bgBusy = false;
    }
  }

  async generateSceneCue({
    character,
    participants = [],
    recentMessages = [],
    userName = "User",
    memorySummary = "",
  } = {}) {
    const cfg = this._getConfig();
    if (!this.isReady() || cfg.sceneCue === false || this._bgBusy) {
      return { ok: false, skipped: true };
    }

    const charName = (character && character.name) || "Character";
    const recent = (Array.isArray(recentMessages) ? recentMessages : []).slice(-4);
    const lines = recent
      .map((m) => {
        const sp =
          (m && m.speakerName && String(m.speakerName).trim()) ||
          (m && m.role === "user" ? userName : charName);
        const body = clipText(m && m.content, 240);
        return body ? `${sp}: ${body}` : "";
      })
      .filter(Boolean);

    if (lines.length === 0) {
      return { ok: false, skipped: true };
    }

    const partNames = Array.isArray(participants) && participants.length >= 2
      ? participants.map((p) => p && p.name).filter(Boolean).join(", ")
      : charName;

    const userPrompt = [
      `Characters: ${partNames}`,
      memorySummary ? `Memory: ${clipText(memorySummary, 300)}` : "",
      `Recent Messages:\n${lines.join("\n")}`,
      "Write ONE short sentence (max 25 words) describing the current scene tension, location, or pacing beat to maintain continuity on the next turn. Do not write dialogue or instructions.",
    ]
      .filter(Boolean)
      .join("\n\n");

    this._bgBusy = true;
    try {
      const raw = await this._complete(
        [
          {
            role: "system",
            content:
              "You are a subtle roleplay scene continuity assistant. Output exactly one compact sentence summarizing mood, pacing, and immediate scene focus.",
          },
          { role: "user", content: userPrompt },
        ],
        { maxTokens: 64, temperature: 0.35, timeoutMs: 12000 }
      );
      const cue = clipText(String(raw || "").replace(/^["'`]+|["'`]+$/g, ""), 180);
      if (!cue) return { ok: false, skipped: true };
      return { ok: true, cue };
    } catch (err) {
      if (this.llmHost) {
        this.llmHost.log(`Director generateSceneCue atlandi: ${err.message || err}`);
      }
      return { ok: false, skipped: true };
    } finally {
      this._bgBusy = false;
    }
  }
}

module.exports = {
  DirectorService,
  computeDirectorRecommendation,
  HEAVY_MODEL_BYTES,
};
