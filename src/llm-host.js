"use strict";

const { EventEmitter } = require("events");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const path = require("path");

const { isFile } = require("./paths");
const { resolveStoredPath, toStorablePath, loadConfig, saveConfig } = require("./config");
const { readGgufChatMeta } = require("./gguf-meta");
const { tMain } = require("./i18n-main");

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

function diagnoseLlmError(rawError, logTail = "", lang = "en") {
  const hay = (String(rawError || "") + "\n" + String(logTail || "")).toLowerCase();
  if (/out of memory|cudamalloc failed|failed to allocate|ggml_backend_cuda_buffer_type_alloc_buffer|vk::outofdevicememoryerror|ggml_vulkan.*alloc|vulkan.*out of memory|failed to allocate vulkan|not enough memory|vram/.test(hay)) {
    return {
      code: "vram_oom",
      message: tMain(lang, "llm_vram_oom"),
    };
  }
  if (/invalid magic|not a gguf|gguf_init_from_file|failed to load model|unknown model architecture|truncated|corrupt|incomplete/.test(hay)) {
    return {
      code: "corrupt_gguf",
      message: tMain(lang, "llm_corrupt_gguf"),
    };
  }
  return {
    code: "generic",
    message: String(rawError || tMain(lang, "llm_unknown_error")),
  };
}

function applyPlaceholders(text, charName, userName) {
  return String(text || "")
    .replace(/\{\{char\}\}/gi, charName || "Character")
    .replace(/\{\{user\}\}/gi, userName || "User");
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

const TRAILING_SYSTEM_TEMPLATES = new Set([
  "chatml",
  "rp-chatml",
  "rp-metharme",
  "llama3",
  "deepseek3",
  "command-r",
  "phi3",
  "phi4",
]);

function supportsTrailingSystemMessage(modelName = "", chatTemplate = "") {
  const tpl = String(chatTemplate || "").trim().toLowerCase();
  if (tpl) {
    return TRAILING_SYSTEM_TEMPLATES.has(tpl);
  }
  const smart = detectSmartChatTemplate(modelName);
  return TRAILING_SYSTEM_TEMPLATES.has(smart);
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

const RP_GUARD_RULE =
  "Roleplay Guidelines: Portray ONLY {{char}}. Never write dialogue, actions, thoughts, or reactions for {{user}}; stop and wait for {{user}}'s response. Format actions, narration, and descriptions in *italics* and spoken dialogue in \"double quotes\"; never leave unpaired asterisks. Write only in-character narrative and dialogue; never output bracketed notes, OOC remarks, or system instructions.";

const GROUP_CORE_SYSTEM_PROMPT =
  "Group Roleplay Rules:\n" +
  "This is a shared multi-character roleplay scene. All listed characters are physically present together and hear each other's dialogue.\n" +
  "When prompted for a specific character's turn, portray ONLY that character from their perspective, react naturally to the latest speaker and scene, and never write dialogue, actions, or thoughts for {{user}} or any other character. Never prefix your reply with a character name. Format actions/descriptions in *italics* and spoken dialogue in \"double quotes\"; never leave unpaired asterisks. Write only in-character narrative and dialogue; never output bracketed notes or OOC instructions.";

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

const LEAKED_META_LINE_RE =
  /^\s*\[(?:Author'?s?\s*Note|Post-History\s*Instructions|Scene\s*(?:Continuity\s*)?Cue|Roleplay\s*(?:Rule|Guidelines?)|Language(?:\s*Rule)?|System\s*(?:Note|Rule|Prompt|Instruction)?|OOC|Note|Reminder|Rule|Instruction|Reply\s+naturally\s+in\s+English|Never\s+(?:decide|write|speak|act|control)|Do\s+not\s+(?:decide|write|speak|act|control|prefix)|Portray\s+ONLY|Stay\s+strictly\s+SFW|It\s+is\s+now\s+.+?'s\s+turn|Continue\s+your\s+previous\s+response|Begin\s+the\s+scene)[^\]]*\]\s*$/i;

function stripLeakedMetaNotes(text) {
  const input = String(text || "");
  if (!input.includes("[")) return input;
  const lines = input.split(/\r?\n/);
  const kept = lines.filter((line) => !LEAKED_META_LINE_RE.test(line));
  if (kept.length === lines.length) return input;
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
}

function stripLeadingSpeakerPrefix(text, speakerName) {
  let out = String(text || "");
  const full = String(speakerName || "").trim();
  if (!full) return out;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const first = full.split(/\s+/)[0] || "";
  const fullRe = new RegExp(`^\\s*${esc(full)}\\s*:\\s*`, "i");
  if (fullRe.test(out)) {
    return out.replace(fullRe, "");
  }
  if (first && first.length >= 2) {
    const firstRe = new RegExp(`^\\s*${esc(first)}\\s*:\\s*`, "i");
    if (firstRe.test(out)) {
      return out.replace(firstRe, "");
    }
  }
  return out;
}

function estimateTokensApprox(text) {
  return Math.ceil(String(text || "").length / 3.5);
}

function computePromptBudget(ctxSize, maxTokens) {
  const ctx = Math.max(512, Number(ctxSize) || 8192);
  const reserveOutput = Math.min(Math.max(64, Number(maxTokens) || 512), Math.floor(ctx * 0.45));
  const templateOverhead = 128;
  const promptBudget = Math.max(256, ctx - reserveOutput - templateOverhead);
  return { ctxSize: ctx, reserveOutput, promptBudget };
}

function estimateMessageTokens(msg) {
  return estimateTokensApprox(msg && msg.content) + 6;
}

function applySlidingWindow(turns, maxTurnsBudget) {
  if (!Array.isArray(turns) || turns.length === 0) {
    return { turns: [], droppedTurns: 0 };
  }
  const budget = Math.max(128, Number(maxTurnsBudget) || 128);
  const kept = [];
  let used = 0;

  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    const cost = estimateMessageTokens(t);
    if (kept.length > 0 && used + cost > budget) {
      break;
    }
    kept.push(t);
    used += cost;
  }

  kept.reverse();
  const droppedTurns = turns.length - kept.length;

  // Gemma vb. kati modellerde pencere sonrasi ilk tur assistant kalirsa 400 hatasini onle
  if (kept.length > 0 && kept[0].role === "assistant") {
    kept.unshift({ role: "user", content: "[Begin the scene.]" });
  }

  return { turns: kept, droppedTurns };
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

  const block = `Author's Note (style guidance only, do not repeat): ${cleanNote}`;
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
  memorySummary = null,
  directorSceneCue = "",
  loreEntries,
  groupContext = null,
  forceEnglishReply = false,
  modelName = "",
  chatTemplate = "",
  forcePostHistoryAtEnd = false,
  ctxSize,
  maxTokens = 512,
  returnMeta = false,
}) {
  const charName = (character && character.name) || "Character";
  const uName = (persona && persona.name && persona.name.trim()) || userName || "User";
  const isGroup = Boolean(
    groupContext &&
      groupContext.isGroup &&
      Array.isArray(groupContext.participants) &&
      groupContext.participants.length >= 2
  );
  const otherChars = isGroup
    ? groupContext.participants.filter((p) => p && (!character || p.id !== character.id))
    : [];

  const sysParts = [];
  const sharedCharToken = isGroup ? "each character" : charName;
  if (systemPrompt && systemPrompt.trim()) {
    sysParts.push(applyPlaceholders(systemPrompt.trim(), sharedCharToken, uName));
  }
  if (isGroup) {
    sysParts.push(applyPlaceholders(GROUP_CORE_SYSTEM_PROMPT, sharedCharToken, uName));
    const clipText = (str, max) => {
      const clean = String(str || "").replace(/\s+/g, " ").trim();
      if (!clean) return "";
      return clean.length > max ? clean.slice(0, max - 3) + "..." : clean;
    };
    const pCount = groupContext.participants.length;
    const descMax = pCount <= 2 ? 900 : 620;
    const persMax = 420;
    const scenMax = 280;
    const notesMax = 240;

    // Sabit sira ve sabit icerik: konusmaci degistiginde system prompt bayt-bayt ayni kalir (KV cache isabeti)
    const rosterBlocks = groupContext.participants.map((p) => {
      const pName = String((p && p.name) || "Character").trim();
      const lines = [`### ${pName}`];
      const desc = clipText(p && p.description, descMax);
      if (desc) lines.push(`Description: ${applyPlaceholders(desc, pName, uName)}`);
      const pers = clipText(p && p.personality, persMax);
      if (pers) lines.push(`Personality: ${applyPlaceholders(pers, pName, uName)}`);
      const scen = clipText(p && p.scenario, scenMax);
      if (scen) lines.push(`Scenario: ${applyPlaceholders(scen, pName, uName)}`);
      const extraNotes = [p && p.systemPrompt, p && p.postHistoryInstructions]
        .map((x) => String(x || "").trim())
        .filter(Boolean)
        .join(" ");
      const clippedNotes = clipText(extraNotes, notesMax);
      if (clippedNotes) lines.push(`Notes: ${applyPlaceholders(clippedNotes, pName, uName)}`);
      return lines.join("\n");
    });

    if (rosterBlocks.length > 0) {
      sysParts.push(`[Characters in Scene]\nUser Name: ${uName}\n\n${rosterBlocks.join("\n\n")}`);
    }
    if (groupContext.scenario && String(groupContext.scenario).trim()) {
      sysParts.push(
        `[Group Scene / Shared Scenario]\n${applyPlaceholders(String(groupContext.scenario).trim(), sharedCharToken, uName)}`
      );
    }
  } else if (character) {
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
      `User Persona (${uName}):\n${applyPlaceholders(persona.description.trim(), sharedCharToken, uName)}`
    );
  }

  const triggeredLore = selectTriggeredLore(loreEntries, messages, sharedCharToken, uName, ctxSize);
  if (triggeredLore.length > 0) {
    sysParts.push(`[World Info / Lorebook]\n${triggeredLore.join("\n\n")}`);
  }

  if (memorySummary && memorySummary.enabled !== false && String(memorySummary.text || "").trim()) {
    sysParts.push(
      `[Story Memory / Scene Summary]\n${applyPlaceholders(String(memorySummary.text).trim(), sharedCharToken, uName)}`
    );
  }

  const resolvedPostHistory =
    !isGroup && character && character.postHistoryInstructions && character.postHistoryInstructions.trim()
      ? applyPlaceholders(character.postHistoryInstructions.trim(), charName, uName)
      : "";
  const trailingSystemOk = supportsTrailingSystemMessage(modelName, chatTemplate);
  const postHistoryPlacement = resolvedPostHistory
    ? trailingSystemOk
      ? "trailing-system"
      : forcePostHistoryAtEnd
      ? "trailing-user"
      : "system"
    : "none";

  if (postHistoryPlacement === "system") {
    sysParts.push(resolvedPostHistory);
  }

  // Karakter karti kisa/eksik olsa bile {{char}}/{{user}} (ve grup uyeleri) rol sinirlarini koru
  if (forceEnglishReply) {
    sysParts.push("Language: Respond naturally in English.");
  }
  if (!isGroup) {
    sysParts.push(applyPlaceholders(RP_GUARD_RULE, charName, uName));
  }

  const out = [];
  if (sysParts.length > 0) {
    out.push({ role: "system", content: sysParts.join("\n\n") });
  }

  const turns = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    const role = m.role === "user" ? "user" : "assistant";
    let text = String(m.content || "").trim();
    if (!text) continue;

    if (isGroup && m.speakerName) {
      const spName = String(m.speakerName).trim();
      const prefixRe = new RegExp(`^${spName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "i");
      if (spName && !prefixRe.test(text)) {
        text = `${spName}: ${text}`;
      }
    }

    if (turns.length > 0 && turns[turns.length - 1].role === role) {
      turns[turns.length - 1].content += "\n\n" + text;
    } else {
      turns.push({ role, content: text });
    }
  }

  const appendUserDirective = (directive) => {
    if (turns.length > 0 && turns[turns.length - 1].role === "user") {
      turns[turns.length - 1].content += "\n\n" + directive;
    } else {
      turns.push({ role: "user", content: directive });
    }
  };

  if (mode === "continue") {
    appendUserDirective(
      `[Continue your previous response seamlessly as ${charName} without repeating earlier text.]`
    );
  } else if (isGroup) {
    const otherNames = otherChars
      .map((oc) => String((oc && oc.name) || "Character").trim())
      .filter(Boolean)
      .join(", ");
    appendUserDirective(
      `[It is now ${charName}'s turn. Portray ONLY ${charName}, staying true to ${charName}'s personality and voice. Never write dialogue, actions, thoughts, or reactions for ${uName}${otherNames ? ` or other characters (${otherNames})` : ""}; stop after ${charName}'s turn and never prefix your reply with "${charName}:".]`
    );
  }

  // Bazi modeller (Gemma) ilk rolun user olmasini zorunlu kilar
  if (turns.length > 0 && turns[0].role === "assistant") {
    turns.unshift({ role: "user", content: "[Begin the scene.]" });
  }
  if (turns.length === 0) {
    turns.push({ role: "user", content: "[Begin the scene.]" });
  }

  // Akilli baglam pencereleme (Author's Note enjeksiyonundan ONCE yapilir ki not asla kirpilmasin)
  const { promptBudget } = computePromptBudget(ctxSize, maxTokens);
  const resolvedNote =
    authorsNote && authorsNote.enabled !== false && String(authorsNote.text || "").trim()
      ? applyPlaceholders(String(authorsNote.text).trim(), charName, uName)
      : "";
  const noteCost = resolvedNote ? estimateTokensApprox(resolvedNote) + 12 : 0;
  const postHistoryCost =
    postHistoryPlacement !== "none" && postHistoryPlacement !== "system"
      ? estimateTokensApprox(resolvedPostHistory) + 12
      : 0;
  const sysCost = out.reduce((s, m) => s + estimateMessageTokens(m), 0);
  const turnsBudget = Math.max(128, promptBudget - sysCost - noteCost - postHistoryCost);

  const windowed = applySlidingWindow(turns, turnsBudget);
  const finalTurns = windowed.turns;

  // Author's Note enjeksiyonu: kisa sohbetlerde system'a al, uzun sohbetlerde belirtilen derinlige ekle
  const noteDepth = Number.parseInt(authorsNote && authorsNote.depth, 10);
  const effDepth = Number.isFinite(noteDepth) ? Math.max(0, Math.min(20, noteDepth)) : 2;
  if (resolvedNote) {
    if (finalTurns.length <= Math.max(4, effDepth)) {
      const noteBlock = `Author's Note (scene direction; do not echo or quote this note):\n${resolvedNote}`;
      if (out.length > 0 && out[0].role === "system") {
        out[0].content = `${out[0].content}\n\n${noteBlock}`;
      } else {
        out.unshift({ role: "system", content: noteBlock });
      }
    } else {
      injectAuthorsNoteIntoTurns(finalTurns, resolvedNote, effDepth);
    }
  }

  // Director sahne devamlılık ipucu: sistem promptu KV cache'ini bozmadan son user turuna ekle
  const cleanCue = String(directorSceneCue || "").trim();
  if (cleanCue && finalTurns.length > 0) {
    const cueBlock = `Scene Cue (subtle pacing/continuity hint, do not echo): ${cleanCue}`;
    const lastIdx = finalTurns.length - 1;
    if (finalTurns[lastIdx].role === "user") {
      finalTurns[lastIdx].content = `${finalTurns[lastIdx].content}\n\n${cueBlock}`;
    } else if (lastIdx > 0 && finalTurns[lastIdx - 1].role === "user") {
      finalTurns[lastIdx - 1].content = `${finalTurns[lastIdx - 1].content}\n\n${cueBlock}`;
    } else {
      finalTurns.push({ role: "user", content: cueBlock });
    }
  }

  if (postHistoryPlacement === "trailing-user" && finalTurns.length > 0) {
    const phBlock = `Post-History Instructions (follow strictly, do not echo):\n${resolvedPostHistory}`;
    const lastIdx = finalTurns.length - 1;
    if (finalTurns[lastIdx].role === "user") {
      finalTurns[lastIdx].content = `${finalTurns[lastIdx].content}\n\n${phBlock}`;
    } else if (lastIdx > 0 && finalTurns[lastIdx - 1].role === "user") {
      finalTurns[lastIdx - 1].content = `${finalTurns[lastIdx - 1].content}\n\n${phBlock}`;
    } else {
      finalTurns.push({ role: "user", content: phBlock });
    }
  }

  const finalMessages = [...out, ...finalTurns];
  if (postHistoryPlacement === "trailing-system") {
    finalMessages.push({ role: "system", content: resolvedPostHistory });
  }
  if (returnMeta) {
    const estimatedTokens = finalMessages.reduce((s, m) => s + estimateMessageTokens(m), 0);
    return {
      messages: finalMessages,
      droppedTurns: windowed.droppedTurns,
      promptBudget,
      estimatedTokens,
    };
  }
  return finalMessages;
}

class LlmHost extends EventEmitter {
  constructor(paths, initialConfig, profileStore = null, getGpuInfoFn = null) {
    super();
    this.paths = paths;
    this.config = initialConfig;
    this.profileStore = profileStore;
    this.getGpuInfoFn = typeof getGpuInfoFn === "function" ? getGpuInfoFn : null;
    this._sigCache = { key: "", info: null };

    this.supervisor = null;
    this.reqSeq = 1;
    this.pendingAcks = new Map();
    this.startupToken = 0;
    this.isQuitting = false;
    this.activeAbortControllers = new Map();
    this._startPromise = null;
    this.extraSlots = new Map(); // slotId -> slot state
    this.slotStates = {};
    this.extraSlotSeq = 1;
    this.directorStartupToken = 0;
    this.directorSlot = {
      phase: "idle", // idle | loading | ready | error
      running: false,
      pid: 0,
      port: 0,
      modelPath: "",
      modelName: "",
      threads: (initialConfig.director && initialConfig.director.threads) || 4,
      errorDetail: "",
    };

    this.state = {
      phase: "idle", // idle | loading | ready | error
      statusText: "Model yuklenmedi",
      errorDetail: "",
      errorCode: "",
      llmRunning: false,
      llmPid: 0,
      activePort: initialConfig.general.llmPort,
      activeBackend: "",
      activeDeviceLabel: "",
      loadedModelPath: "",
      loadedModelName: "",
      loadedParallelSlots: 0,
      jobGuardActive: false,
      generating: false,
    };

    this._rotateAppLog();
  }

  _getUiLang() {
    return (this.config && this.config.general && this.config.general.appLang) || "en";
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

  _getAvailableBackends() {
    const b = (this.paths && this.paths.engineBackends) || {
      cuda: (this.paths && this.paths.bundledEngineExe) || "",
      vulkan: "",
      cpu: (this.paths && this.paths.bundledEngineExe) || "",
    };
    return {
      cuda: Boolean(b.cuda),
      vulkan: Boolean(b.vulkan),
      cpu: Boolean(b.cpu),
    };
  }

  _resolveBackendPlan(gpuInfo, overrideBackend = "") {
    const lang = this._getUiLang();
    const requested =
      overrideBackend ||
      (this.config && this.config.runtime && this.config.runtime.engineBackend) ||
      "auto";
    const b = (this.paths && this.paths.engineBackends) || {
      cuda: (this.paths && this.paths.bundledEngineExe) || "",
      vulkan: "",
      cpu: (this.paths && this.paths.bundledEngineExe) || "",
    };

    let backend = requested;
    if (backend === "auto") {
      if (b.cuda && gpuInfo && gpuInfo.hasCudaDevice) {
        backend = "cuda";
      } else if (b.vulkan && gpuInfo && gpuInfo.hasVulkanDevice) {
        backend = "vulkan";
      } else if (b.cuda && !gpuInfo) {
        backend = "cuda";
      } else {
        backend = "cpu";
      }
    }

    let exe = "";
    if (backend === "cuda") {
      exe = b.cuda;
      if (!exe || !isFile(exe)) {
        return { ok: false, error: tMain(lang, "llm_backend_missing", { backend: "CUDA" }) };
      }
    } else if (backend === "vulkan") {
      exe = b.vulkan;
      if (!exe || !isFile(exe)) {
        return { ok: false, error: tMain(lang, "llm_backend_missing", { backend: "Vulkan" }) };
      }
    } else {
      backend = "cpu";
      exe = b.cpu || b.vulkan || b.cuda;
      if (!exe || !isFile(exe)) {
        return { ok: false, error: tMain(lang, "llm_engine_missing") };
      }
    }

    let deviceArg = "";
    let deviceLabel = "";
    if (backend === "cpu") {
      deviceArg = "none";
      deviceLabel = "CPU";
    } else if (backend === "vulkan") {
      deviceArg = (gpuInfo && gpuInfo.vulkanDevice && gpuInfo.vulkanDevice.id) || "";
      deviceLabel = (gpuInfo && gpuInfo.vulkanDevice && gpuInfo.vulkanDevice.name) || "Vulkan";
    } else {
      if (isFile(path.join(path.dirname(exe), "ggml-vulkan.dll"))) {
        deviceArg = (gpuInfo && gpuInfo.cudaDevice && gpuInfo.cudaDevice.id) || "CUDA0";
      }
      deviceLabel = (gpuInfo && gpuInfo.cudaDevice && gpuInfo.cudaDevice.name) || "CUDA";
    }

    return { ok: true, backend, exe, deviceArg, deviceLabel };
  }

  _getSlotKey(resolvedModelPath, backend) {
    return `${String(resolvedModelPath || "").toLowerCase()}::${String(backend || "")}`;
  }

  async _findFreePortExcluding(preferredPort, usedPorts = new Set()) {
    const base = Number(preferredPort) || 8080;
    for (let offset = 0; offset <= 20; offset++) {
      const cand = base + offset;
      if (cand > 65535 || usedPorts.has(cand)) continue;
      if (!(await isPortInUse(cand))) return cand;
    }
    return getFreePort();
  }

  async _stopPrimaryOnly() {
    this.startupToken++;
    await this._sendSupervisor({ type: "stop-llm", slotId: "primary" });
    this.state.phase = "idle";
    this.state.llmRunning = false;
    this.state.llmPid = 0;
    this.state.activeBackend = "";
    this.state.activeDeviceLabel = "";
    this.state.loadedModelPath = "";
    this.state.loadedModelName = "";
    this.state.loadedParallelSlots = 0;
    this.state.errorDetail = "";
    this.state.errorCode = "";
    this._emitChange();
  }

  async _stopExtraSlot(slotId) {
    const slot = this.extraSlots.get(slotId);
    if (!slot) return;
    this.extraSlots.delete(slotId);
    await this._sendSupervisor({ type: "stop-llm", slotId });
    this._emitChange();
  }

  async stopAllExtraSlots() {
    const ids = [...this.extraSlots.keys()];
    if (ids.length === 0) return;
    await Promise.all(ids.map((id) => this._stopExtraSlot(id)));
  }

  async syncGroupSlots(keepAssignments = []) {
    if (this.extraSlots.size === 0) return { ok: true, stopped: 0 };
    const keepKeys = new Set();
    const list = Array.isArray(keepAssignments) ? keepAssignments : [];
    const gpuInfo = list.length && this.getGpuInfoFn ? await this.getGpuInfoFn().catch(() => null) : null;
    for (const a of list) {
      if (!a || (!a.modelPath && !a.backend)) continue;
      const resolved = a.modelPath
        ? resolveStoredPath(a.modelPath, this.paths.appRoot)
        : (this.config.lastModelPath ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot) : "");
      if (!resolved) continue;
      const plan = this._resolveBackendPlan(gpuInfo, a.backend || "");
      if (plan.ok) {
        keepKeys.add(this._getSlotKey(resolved, plan.backend));
      }
    }
    let stopped = 0;
    for (const [sid, slot] of [...this.extraSlots.entries()]) {
      if (!keepKeys.has(slot.slotKey)) {
        await this._stopExtraSlot(sid);
        stopped += 1;
      }
    }
    return { ok: true, stopped };
  }

  async ensureTargetSlot(override = null) {
    const hasOverride = Boolean(override && (override.modelPath || override.backend));
    if (!hasOverride) {
      if (this.state.phase !== "ready" || !this.state.llmRunning) {
        if (!this._startPromise) {
          this._startPromise = this.startModel().finally(() => {
            this._startPromise = null;
          });
        }
        const startRes = await this._startPromise;
        if (!startRes || !startRes.ok) {
          return { ok: false, error: (startRes && startRes.error) || tMain(this._getUiLang(), "llm_model_load_failed") };
        }
      }
      return {
        ok: true,
        isPrimary: true,
        slotId: "primary",
        port: this.state.activePort,
        modelName: this.state.loadedModelName,
        backend: this.state.activeBackend,
        runtime: this.config.runtime,
        sampling: this.config.sampling,
      };
    }

    const resolvedModel = override.modelPath
      ? resolveStoredPath(override.modelPath, this.paths.appRoot)
      : (this.config.lastModelPath ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot) : "");
    if (!isFile(resolvedModel)) {
      return { ok: false, error: tMain(this._getUiLang(), "llm_model_file_missing") };
    }

    const gpuInfo = this.getGpuInfoFn ? await this.getGpuInfoFn().catch(() => null) : null;
    const plan = this._resolveBackendPlan(gpuInfo, override.backend || "");
    if (!plan.ok) {
      return { ok: false, error: plan.error };
    }

    const slotKey = this._getSlotKey(resolvedModel, plan.backend);

    // Ana slot zaten ayni model ve backend'le hazirsa dogrudan paylas
    const primaryResolved = this.state.loadedModelPath
      ? resolveStoredPath(this.state.loadedModelPath, this.paths.appRoot)
      : "";
    if (
      this.state.phase === "ready" &&
      this.state.llmRunning &&
      primaryResolved &&
      primaryResolved.toLowerCase() === resolvedModel.toLowerCase() &&
      this.state.activeBackend === plan.backend
    ) {
      return {
        ok: true,
        isPrimary: true,
        slotId: "primary",
        port: this.state.activePort,
        modelName: this.state.loadedModelName,
        backend: this.state.activeBackend,
        runtime: this.config.runtime,
        sampling: this.config.sampling,
      };
    }

    // Gruptaki hicbir karakter ana modeli kullanmiyorsa ve her iki taraf da GPU'daysa ana modeli bosalt (VRAM koruma)
    if (
      Array.isArray(override.groupAssignments) &&
      this.state.llmRunning &&
      this.state.activeBackend !== "cpu" &&
      plan.backend !== "cpu" &&
      primaryResolved
    ) {
      const primaryKey = this._getSlotKey(primaryResolved, this.state.activeBackend);
      const primaryUsedByGroup = override.groupAssignments.some((ga) => {
        if (!ga || (!ga.modelPath && !ga.backend)) return true;
        const gModel = ga.modelPath
          ? resolveStoredPath(ga.modelPath, this.paths.appRoot)
          : (this.config.lastModelPath ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot) : "");
        const gPlan = this._resolveBackendPlan(gpuInfo, ga.backend || "");
        return Boolean(gModel && gPlan.ok && this._getSlotKey(gModel, gPlan.backend) === primaryKey);
      });
      if (!primaryUsedByGroup) {
        this.log(`Grup coklu-model: kullanilmayan ana GPU modeli bosaltiliyor (${this.state.loadedModelName})`);
        await this._stopPrimaryOnly();
      }
    }

    // Mevcut ek slotlarda eslesen varsa yeniden kullan
    for (const slot of this.extraSlots.values()) {
      if (slot.slotKey !== slotKey) continue;
      slot.lastUsedAt = Date.now();
      if (slot.ready && slot.running) {
        return {
          ok: true,
          isPrimary: false,
          slotId: slot.slotId,
          port: slot.port,
          modelName: slot.modelName,
          backend: slot.backend,
          runtime: slot.runtime,
          sampling: slot.sampling,
        };
      }
      if (slot.startPromise) {
        return slot.startPromise;
      }
    }

    // En fazla 3 ek slot tut; doluysa en eski kullanilani kapat
    if (this.extraSlots.size >= 3) {
      const oldest = [...this.extraSlots.values()]
        .filter((s) => !s.loading)
        .sort((a, b) => (a.lastUsedAt || 0) - (b.lastUsedAt || 0))[0];
      if (oldest) await this._stopExtraSlot(oldest.slotId);
    }

    const modelName = path.basename(resolvedModel);
    const profRes = this.profileStore ? this.profileStore.getForModelFile(resolvedModel) : null;
    const slotRuntime =
      profRes && profRes.profile && profRes.profile.runtime
        ? { ...this.config.runtime, ...profRes.profile.runtime, engineBackend: plan.backend }
        : {
            ...this.config.runtime,
            ctxSize: Math.min(Number(this.config.runtime.ctxSize) || 8192, 8192),
            engineBackend: plan.backend,
          };
    const slotSampling =
      profRes && profRes.profile && profRes.profile.sampling
        ? { ...this.config.sampling, ...profRes.profile.sampling }
        : { ...this.config.sampling };

    const usedPorts = new Set();
    if (this.state.llmRunning && this.state.activePort) usedPorts.add(this.state.activePort);
    for (const s of this.extraSlots.values()) {
      if (s.port) usedPorts.add(s.port);
    }
    const slotId = `slot_${this.extraSlotSeq++}`;
    const port = await this._findFreePortExcluding((Number(this.config.general.llmPort) || 8080) + 1, usedPorts);
    const logPath = path.join(this.paths.logsDir, `llama-${slotId}.log`);

    const slot = {
      slotId,
      slotKey,
      modelPath: resolvedModel,
      modelName,
      backend: plan.backend,
      deviceLabel: plan.deviceLabel,
      port,
      running: false,
      loading: true,
      ready: false,
      pid: 0,
      lastUsedAt: Date.now(),
      runtime: slotRuntime,
      sampling: slotSampling,
      startPromise: null,
    };
    this.extraSlots.set(slotId, slot);
    this._emitChange();

    slot.startPromise = (async () => {
      try {
        await this._sendSupervisor({ type: "ping" });
        const effectiveNgl = plan.backend === "cpu" ? 0 : slotRuntime.gpuLayers;
        const args = [
          "-m", resolvedModel,
          "--host", "127.0.0.1",
          "--port", String(port),
          "-c", String(slotRuntime.ctxSize),
          "-ngl", String(effectiveNgl),
          "-t", String(slotRuntime.threads),
          "-b", String(slotRuntime.batchSize),
        ];
        if (slotRuntime.flashAttn && plan.backend !== "cpu") {
          args.push("-fa", "on");
        }
        if (slotRuntime.kvCacheQuant) {
          args.push("-ctk", slotRuntime.kvCacheQuant, "-ctv", slotRuntime.kvCacheQuant);
        }
        const { tplArgs, extra, jinjaEnabled, tplLogLabel } = resolveTemplateCliArgs({
          runtime: slotRuntime,
          modelName,
          modelPath: resolvedModel,
          dataDir: this.paths.dataDir,
        });
        const hasDeviceFlag = extra.some((a) => a === "--device" || a === "-dev");
        if (!hasDeviceFlag && plan.deviceArg) {
          args.push("--device", plan.deviceArg);
        }
        const hasMmapFlag = extra.some((a) => a === "--load-mode" || a === "-lm" || a === "--no-mmap" || a === "--mmap");
        const useNoMmap = plan.backend !== "cpu" && effectiveNgl > 0 && !hasMmapFlag;
        if (useNoMmap) {
          args.push("--load-mode", "none");
        }
        const hasParallelFlag = extra.some((a) => a === "-np" || a === "--parallel");
        const effNp = Math.min(4, Math.max(1, Number(slotRuntime.parallelSlots) || 1));
        if (!hasParallelFlag) {
          args.push("-np", String(effNp));
        }
        args.push(...tplArgs, ...extra);

        this.log(`Ek slot baslatiliyor [${slotId}]: ${modelName} (backend=${plan.backend}, device=${plan.deviceArg || "default"}, ngl=${effectiveNgl}, port=${port}, ctx=${slotRuntime.ctxSize}, np=${hasParallelFlag ? "extra" : effNp}, nommap=${useNoMmap}, jinja=${jinjaEnabled}, tpl=${tplLogLabel})`);
        const started = await this._sendSupervisor({
          type: "start-llm",
          payload: {
            slotId,
            exe: plan.exe,
            args,
            cwd: path.dirname(plan.exe),
            logPath,
          },
        });
        if (!started.ok) throw new Error(started.error || "llama-server baslatilamadi.");
        slot.running = true;

        const deadline = Date.now() + 180000;
        while (Date.now() < deadline) {
          if (this.isQuitting || !this.extraSlots.has(slotId)) {
            return { ok: false, canceled: true };
          }
          await sleep(400);
          if (this.slotStates[slotId] && !this.slotStates[slotId].running) {
            throw new Error(`llama-server [${slotId}] kapandi.\n\nSon log:\n${tailFile(logPath, 25)}`);
          }
          if (await waitHealth(port)) {
            slot.loading = false;
            slot.ready = true;
            slot.running = true;
            slot.lastUsedAt = Date.now();
            this.log(`Ek slot hazir [${slotId}]: ${modelName} (backend=${plan.backend}, port=${port})`);
            this._emitChange();
            return {
              ok: true,
              isPrimary: false,
              slotId: slot.slotId,
              port: slot.port,
              modelName: slot.modelName,
              backend: slot.backend,
              runtime: slot.runtime,
              sampling: slot.sampling,
            };
          }
        }
        throw new Error(tMain(this._getUiLang(), "llm_load_timeout"));
      } catch (err) {
        const msg = String((err && err.message) || err);
        const diag = diagnoseLlmError(msg, tailFile(logPath, 40), this._getUiLang());
        this.extraSlots.delete(slotId);
        await this._sendSupervisor({ type: "stop-llm", slotId }).catch(() => {});
        this.log(`Ek slot yukleme hatasi [${slotId}] (${diag.code}): ${msg}`);
        this._emitChange();
        return { ok: false, error: diag.message, errorCode: diag.code };
      } finally {
        slot.startPromise = null;
      }
    })();

    return slot.startPromise;
  }

  getSnapshot() {
    const modelResolved = this.config.lastModelPath
      ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot)
      : "";
    const modelExists = isFile(modelResolved);
    const availableBackends = this._getAvailableBackends();
    const extraSlotsSummary = [...this.extraSlots.values()].map((s) => ({
      slotId: s.slotId,
      modelName: s.modelName,
      backend: s.backend,
      deviceLabel: s.deviceLabel,
      port: s.port,
      ready: Boolean(s.ready),
      loading: Boolean(s.loading),
    }));
    const activeBackendSet = new Set();
    if (this.state.llmRunning && this.state.activeBackend) activeBackendSet.add(this.state.activeBackend);
    for (const s of extraSlotsSummary) {
      if ((s.ready || s.loading) && s.backend) activeBackendSet.add(s.backend);
    }
    const activeBackends = [...activeBackendSet];
    const anySlotRunning = Boolean(
      this.state.llmRunning || extraSlotsSummary.some((s) => s.ready || s.loading)
    );
    const anySlotReady = Boolean(
      (this.state.llmRunning && this.state.phase === "ready") || extraSlotsSummary.some((s) => s.ready)
    );
    const profileMeta = modelExists
      ? this._getActiveModelProfileMeta(modelResolved)
      : { activeModelSignature: "", activeModelHasProfile: false, activeModelProfileUpdatedAt: 0 };
    return {
      config: this.config,
      engineReady: Boolean(availableBackends.cuda || availableBackends.vulkan || availableBackends.cpu),
      availableBackends,
      extraSlots: extraSlotsSummary,
      activeBackends,
      anySlotRunning,
      anySlotReady,
      modelExists,
      modelResolved,
      hasJobGuardBinary: Boolean(this.paths.jobGuardPath),
      appRoot: this.paths.appRoot,
      director: { ...this.directorSlot },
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
      director: tailFile(this.paths.directorLogPath, maxLines),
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
        this.slotStates = msg.slots && typeof msg.slots === "object" ? msg.slots : {};
        this.state.llmRunning = Boolean(msg.llmRunning);
        this.state.llmPid = Number(msg.llmPid || 0);
        this.state.jobGuardActive = Boolean(msg.jobGuardActive);
        for (const [sid, slot] of this.extraSlots.entries()) {
          const st = this.slotStates[sid];
          slot.running = Boolean(st && st.running);
          slot.pid = st ? Number(st.pid || 0) : 0;
          if (!slot.running && !slot.loading) {
            slot.ready = false;
          }
        }
        if (!this.state.llmRunning && this.state.phase === "ready") {
          this.state.phase = "idle";
          this.state.statusText = "LLM kapali";
          this.state.activeBackend = "";
          this.state.activeDeviceLabel = "";
          this.state.loadedModelPath = "";
          this.state.loadedModelName = "";
          this.state.loadedParallelSlots = 0;
        }
        const dst = this.slotStates["director"];
        this.directorSlot.running = Boolean(dst && dst.running);
        this.directorSlot.pid = dst ? Number(dst.pid || 0) : 0;
        if (!this.directorSlot.running && this.directorSlot.phase === "ready") {
          this.directorSlot.phase = "idle";
          this.directorSlot.port = 0;
          this.directorSlot.modelName = "";
          this.directorSlot.modelPath = "";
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
      this.state.activeBackend = "";
      this.state.activeDeviceLabel = "";
      this.state.jobGuardActive = false;
      this.directorSlot.running = false;
      this.directorSlot.pid = 0;
      if (this.directorSlot.phase === "ready") {
        this.directorSlot.phase = "idle";
        this.directorSlot.port = 0;
        this.directorSlot.modelName = "";
        this.directorSlot.modelPath = "";
      }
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

    const avail = this._getAvailableBackends();
    if (!avail.cuda && !avail.vulkan && !avail.cpu) {
      const err = tMain(this._getUiLang(), "llm_engine_missing");
      this.state.phase = "error";
      this.state.statusText = tMain(this._getUiLang(), "llm_status_engine_missing");
      this.state.errorDetail = err;
      this._emitChange();
      return { ok: false, error: err };
    }

    const modelResolved = this.config.lastModelPath
      ? resolveStoredPath(this.config.lastModelPath, this.paths.appRoot)
      : "";

    if (!isFile(modelResolved)) {
      const err = tMain(this._getUiLang(), "llm_model_file_missing");
      this.state.phase = "idle";
      this.state.statusText = tMain(this._getUiLang(), "llm_status_no_model");
      this.state.errorDetail = err;
      this._emitChange();
      return { ok: false, error: err };
    }

    // Baska bir modele geciliyorsa kayitli dosya-imzali profili otomatik uygula
    if (isSwitchingModel && this.profileStore) {
      const { info, profile } = this.profileStore.getForModelFile(modelResolved);
      if (profile) {
        const preservedBackend = this.config.runtime.engineBackend || "auto";
        this.config = saveConfig(this.paths.configPath, this.paths.appRoot, {
          ...this.config,
          runtime: { ...this.config.runtime, ...(profile.runtime || {}), engineBackend: preservedBackend },
          sampling: { ...this.config.sampling, ...(profile.sampling || {}) },
        });
        this.log(`Model profili yuklendi: ${path.basename(modelResolved)} (${info ? info.signature : "-"})`);
      }
    }

    this.abortGeneration();
    const token = ++this.startupToken;
    const modelName = path.basename(modelResolved);

    this.state.phase = "loading";
    this.state.statusText = tMain(this._getUiLang(), "llm_status_loading", { name: modelName });
    this.state.errorDetail = "";
    this.state.errorCode = "";
    this._emitChange();

    try {
      const gpuInfo = this.getGpuInfoFn ? await this.getGpuInfoFn().catch(() => null) : null;
      const plan = this._resolveBackendPlan(gpuInfo);
      if (!plan.ok) {
        this.state.phase = "error";
        this.state.statusText = tMain(this._getUiLang(), "llm_status_engine_missing");
        this.state.errorDetail = plan.error;
        this.state.errorCode = "backend_missing";
        this.state.activeBackend = "";
        this.state.activeDeviceLabel = "";
        this._emitChange();
        return { ok: false, error: plan.error };
      }

      this.state.activeBackend = plan.backend;
      this.state.activeDeviceLabel = plan.deviceLabel;
      this._emitChange();

      await this._sendSupervisor({ type: "ping" });

      if (this.state.llmRunning || (this.slotStates["primary"] && this.slotStates["primary"].running)) {
        await this._sendSupervisor({ type: "stop-llm", slotId: "primary" });
        await sleep(300);
      }

      const port = await findAvailablePort(this.config.general.llmPort);
      this.state.activePort = port;

      const rt = this.config.runtime;
      const effectiveNgl = plan.backend === "cpu" ? 0 : rt.gpuLayers;
      const args = [
        "-m", modelResolved,
        "--host", "127.0.0.1",
        "--port", String(port),
        "-c", String(rt.ctxSize),
        "-ngl", String(effectiveNgl),
        "-t", String(rt.threads),
        "-b", String(rt.batchSize),
      ];

      if (rt.flashAttn && plan.backend !== "cpu") {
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
      const hasDeviceFlag = extra.some((a) => a === "--device" || a === "-dev");
      if (!hasDeviceFlag && plan.deviceArg) {
        args.push("--device", plan.deviceArg);
      }
      const hasMmapFlag = extra.some((a) => a === "--load-mode" || a === "-lm" || a === "--no-mmap" || a === "--mmap");
      const useNoMmap = plan.backend !== "cpu" && effectiveNgl > 0 && !hasMmapFlag;
      if (useNoMmap) {
        args.push("--load-mode", "none");
      }
      const hasParallelFlag = extra.some((a) => a === "-np" || a === "--parallel");
      const effNp = Math.min(4, Math.max(1, Number(rt.parallelSlots) || 1));
      if (!hasParallelFlag) {
        args.push("-np", String(effNp));
      }
      args.push(...tplArgs, ...extra);

      this.log(`llama-server baslatiliyor: ${modelName} (backend=${plan.backend}, device=${plan.deviceArg || "default"}, ngl=${effectiveNgl}, port=${port}, ctx=${rt.ctxSize}, np=${hasParallelFlag ? "extra" : effNp}, nommap=${useNoMmap}, fa=${rt.flashAttn && plan.backend !== "cpu"}, kv=${rt.kvCacheQuant || "f16"}, jinja=${jinjaEnabled}, tpl=${tplLogLabel})`);
      const started = await this._sendSupervisor({
        type: "start-llm",
        payload: {
          slotId: "primary",
          exe: plan.exe,
          args,
          cwd: path.dirname(plan.exe),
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
          this.state.statusText = tMain(this._getUiLang(), "llm_status_ready", { name: modelName });
          this.state.activeBackend = plan.backend;
          this.state.activeDeviceLabel = plan.deviceLabel;
          this.state.loadedModelPath = this.config.lastModelPath;
          this.state.loadedModelName = modelName;
          this.state.loadedParallelSlots = hasParallelFlag ? 0 : effNp;
          this.state.errorDetail = "";
          this.state.errorCode = "";
          this.log(`Model hazir: ${modelName} (backend=${plan.backend}, port=${port}, JobGuard=${this.state.jobGuardActive})`);
          this._emitChange();
          return { ok: true, port, modelName, backend: plan.backend };
        }
      }

      throw new Error(tMain(this._getUiLang(), "llm_load_timeout"));
    } catch (err) {
      if (token !== this.startupToken || this.isQuitting) {
        return { ok: false, canceled: true };
      }
      const msg = String(err.message || err);
      const diag = diagnoseLlmError(msg, tailFile(this.paths.llamaLogPath, 40), this._getUiLang());
      this.state.phase = "error";
      this.state.statusText = "Yukleme hatasi";
      this.state.errorDetail = diag.message;
      this.state.errorCode = diag.code;
      this.state.activeBackend = "";
      this.state.activeDeviceLabel = "";
      this.log(`Model yukleme hatasi (${diag.code}): ${msg}`);
      this._emitChange();
      return { ok: false, error: diag.message, errorCode: diag.code };
    }
  }

  async stopModel() {
    this.abortGeneration();
    this.startupToken++;
    this.directorStartupToken++;
    await this._sendSupervisor({ type: "stop-all-llm" });
    this.extraSlots.clear();
    this.directorSlot = {
      phase: "idle",
      running: false,
      pid: 0,
      port: 0,
      modelPath: "",
      modelName: "",
      threads: (this.config && this.config.director && this.config.director.threads) || 4,
      errorDetail: "",
    };
    const wasCpu = this.state.activeBackend === "cpu";
    this.state.phase = "idle";
    this.state.statusText = wasCpu ? "LLM durduruldu (RAM bosaltildi)" : "LLM durduruldu (VRAM bosaltildi)";
    this.state.errorDetail = "";
    this.state.errorCode = "";
    this.state.activeBackend = "";
    this.state.activeDeviceLabel = "";
    this.state.loadedModelPath = "";
    this.state.loadedModelName = "";
    this.state.loadedParallelSlots = 0;
    this.log("Tum LLM surecleri durduruldu.");
    this._emitChange();
    return { ok: true };
  }

  async startDirectorSlot(overrideOpts = {}) {
    const lang = this._getUiLang();
    const dirCfg = (this.config && this.config.director) || {};
    const rawModel =
      overrideOpts && overrideOpts.modelPath !== undefined
        ? String(overrideOpts.modelPath || "").trim()
        : String(dirCfg.modelPath || "").trim();
    const resolvedModel = rawModel ? resolveStoredPath(rawModel, this.paths.appRoot) : "";
    if (!isFile(resolvedModel)) {
      const err = tMain(lang, "llm_model_file_missing");
      this.directorSlot.phase = "error";
      this.directorSlot.errorDetail = err;
      this._emitChange();
      return { ok: false, error: err };
    }

    const plan = this._resolveBackendPlan(null, "cpu");
    if (!plan.ok) {
      this.directorSlot.phase = "error";
      this.directorSlot.errorDetail = plan.error;
      this._emitChange();
      return { ok: false, error: plan.error };
    }

    const rawThreads =
      overrideOpts && overrideOpts.threads !== undefined ? overrideOpts.threads : dirCfg.threads;
    const threads = Math.min(32, Math.max(1, Number.parseInt(rawThreads, 10) || 4));
    const modelName = path.basename(resolvedModel);
    const token = ++this.directorStartupToken;

    this.directorSlot = {
      phase: "loading",
      running: false,
      pid: 0,
      port: 0,
      modelPath: toStorablePath(resolvedModel, this.paths.appRoot),
      modelName,
      threads,
      errorDetail: "",
    };
    this._emitChange();

    try {
      await this._sendSupervisor({ type: "ping" });
      if (this.slotStates["director"] && this.slotStates["director"].running) {
        await this._sendSupervisor({ type: "stop-llm", slotId: "director" });
        await sleep(250);
      }

      const usedPorts = new Set();
      if (this.state.llmRunning && this.state.activePort) usedPorts.add(this.state.activePort);
      for (const s of this.extraSlots.values()) {
        if (s.port) usedPorts.add(s.port);
      }
      const port = await this._findFreePortExcluding(
        (Number(this.config.general.llmPort) || 8080) + 10,
        usedPorts
      );

      const { tplArgs, jinjaEnabled, tplLogLabel } = resolveTemplateCliArgs({
        runtime: { chatTemplate: "", extraArgs: "" },
        modelName,
        modelPath: resolvedModel,
        dataDir: this.paths.dataDir,
      });

      const args = [
        "-m", resolvedModel,
        "--host", "127.0.0.1",
        "--port", String(port),
        "--device", "none",
        "-ngl", "0",
        "-c", "2048",
        "-np", "1",
        "-t", String(threads),
        "-b", "256",
        ...tplArgs,
      ];

      this.log(
        `Director CPU slotu baslatiliyor: ${modelName} (port=${port}, t=${threads}, c=2048, jinja=${jinjaEnabled}, tpl=${tplLogLabel})`
      );
      const started = await this._sendSupervisor({
        type: "start-llm",
        payload: {
          slotId: "director",
          exe: plan.exe,
          args,
          cwd: path.dirname(plan.exe),
          logPath: this.paths.directorLogPath,
        },
      });
      if (!started.ok) throw new Error(started.error || "llama-server (director) baslatilamadi.");

      this.directorSlot.port = port;
      this.directorSlot.running = true;

      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        if (token !== this.directorStartupToken || this.isQuitting) {
          return { ok: false, canceled: true };
        }
        await sleep(350);
        if (this.slotStates["director"] && !this.slotStates["director"].running) {
          throw new Error(
            `llama-server [director] kapandi.\n\nSon log:\n${tailFile(this.paths.directorLogPath, 25)}`
          );
        }
        if (await waitHealth(port)) {
          this.directorSlot.phase = "ready";
          this.directorSlot.running = true;
          this.directorSlot.port = port;
          this.directorSlot.errorDetail = "";
          this.log(`Director CPU slotu hazir: ${modelName} (port=${port})`);
          this._emitChange();
          return { ok: true, port, modelName };
        }
      }
      throw new Error(tMain(lang, "llm_load_timeout"));
    } catch (err) {
      if (token !== this.directorStartupToken || this.isQuitting) {
        return { ok: false, canceled: true };
      }
      const msg = String((err && err.message) || err);
      const diag = diagnoseLlmError(msg, tailFile(this.paths.directorLogPath, 40), lang);
      await this._sendSupervisor({ type: "stop-llm", slotId: "director" }).catch(() => {});
      this.directorSlot.phase = "error";
      this.directorSlot.running = false;
      this.directorSlot.pid = 0;
      this.directorSlot.port = 0;
      this.directorSlot.errorDetail = diag.message;
      this.log(`Director yukleme hatasi (${diag.code}): ${msg}`);
      this._emitChange();
      return { ok: false, error: diag.message, errorCode: diag.code };
    }
  }

  async stopDirectorSlot() {
    this.directorStartupToken++;
    await this._sendSupervisor({ type: "stop-llm", slotId: "director" });
    this.directorSlot = {
      phase: "idle",
      running: false,
      pid: 0,
      port: 0,
      modelPath: "",
      modelName: "",
      threads: (this.config && this.config.director && this.config.director.threads) || 4,
      errorDetail: "",
    };
    this.log("Director CPU slotu durduruldu.");
    this._emitChange();
    return { ok: true };
  }

  abortGeneration(requestId = "") {
    if (requestId) {
      const ctrl = this.activeAbortControllers.get(requestId);
      if (ctrl) {
        try { ctrl.abort(); } catch {}
        this.activeAbortControllers.delete(requestId);
      }
      return;
    }
    for (const ctrl of this.activeAbortControllers.values()) {
      try { ctrl.abort(); } catch {}
    }
    this.activeAbortControllers.clear();
  }

  async countTokens(text, targetPort = 0) {
    const port = Number(targetPort) || this.state.activePort;
    if (!port || (!targetPort && (!this.state.llmRunning || this.state.phase !== "ready"))) {
      return Math.ceil(String(text || "").length / 3.8);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/tokenize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: String(text || "") }),
        signal: ctrl.signal,
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.tokens)) return data.tokens.length;
      }
    } catch {} finally {
      clearTimeout(timer);
    }
    return Math.ceil(String(text || "").length / 3.8);
  }

  async streamChat(reqPayload, callbacks) {
    const allowConcurrent = Boolean(reqPayload && reqPayload.allowConcurrent);
    const reqId =
      (reqPayload && reqPayload.requestId) ||
      `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    if (!allowConcurrent && this.activeAbortControllers.size > 0) {
      const err = "Already generating a reply.";
      if (callbacks && typeof callbacks.onError === "function") {
        callbacks.onError({ requestId: reqId, error: err });
      }
      return { ok: false, error: err };
    }

    // Hedef slotu coz ve gerekirse otomatik yukle (tekli veya coklu-model grup)
    const target = await this.ensureTargetSlot(reqPayload && reqPayload.modelOverride ? reqPayload.modelOverride : null);
    if (!target || !target.ok) {
      const err = (target && target.error) || tMain(this._getUiLang(), "llm_model_load_failed");
      if (callbacks && typeof callbacks.onError === "function") {
        callbacks.onError({ requestId: reqId, error: err });
      }
      return { ok: false, error: err };
    }

    const slotRuntime = target.runtime || this.config.runtime;
    const sampling = {
      ...(target.sampling || this.config.sampling),
      ...(reqPayload.sampling || {}),
    };
    const persona = reqPayload.persona || null;
    const userName =
      (persona && persona.name && persona.name.trim()) ||
      this.config.general.userName ||
      "User";
    const trCfg = (this.config && this.config.translation) || {};
    const forceEnglishReply =
      (trCfg.mode === "both" || trCfg.mode === "incoming") &&
      String(trCfg.modelLang || "en").toLowerCase() === "en";

    let {
      messages: apiMessages,
      droppedTurns,
      promptBudget,
      estimatedTokens,
    } = buildNormalizedMessages({
      character: reqPayload.character,
      persona,
      userName,
      systemPrompt: sampling.systemPrompt,
      messages: reqPayload.messages,
      mode: reqPayload.mode || "chat",
      authorsNote: reqPayload.authorsNote || null,
      memorySummary: reqPayload.memorySummary || null,
      directorSceneCue: reqPayload.directorSceneCue || "",
      loreEntries: reqPayload.loreEntries || [],
      groupContext: reqPayload.groupContext || null,
      forceEnglishReply,
      modelName: target.modelName || this.state.loadedModelName || "",
      chatTemplate: (slotRuntime && slotRuntime.chatTemplate) || "",
      forcePostHistoryAtEnd: Boolean(sampling.forcePostHistoryAtEnd),
      ctxSize: slotRuntime.ctxSize,
      maxTokens: sampling.maxTokens,
      returnMeta: true,
    });

    // Sinira yakinsa veya kirpma yapildiysa gercek tokenizer ile dogrula
    if (estimatedTokens >= Math.floor(promptBudget * 0.85) || droppedTurns > 0) {
      const hasSystem = apiMessages.length > 0 && apiMessages[0].role === "system";
      const minLen = hasSystem ? 2 : 1; // En az 1 system + 1 son tur korunsun
      const maxTrimIters = Math.max(24, apiMessages.length);
      for (let iter = 0; iter < maxTrimIters && apiMessages.length > minLen; iter++) {
        const prevLen = apiMessages.length;
        const joined = apiMessages.map((m) => m.content).join("\n");
        const realTokens = (await this.countTokens(joined, target.port)) + apiMessages.length * 6;
        if (realTokens <= promptBudget) break;

        const firstTurnIdx = hasSystem ? 1 : 0;
        if (apiMessages.length - firstTurnIdx <= 1) break;
        // En eski turu cikar; kalan ilk tur assistant ise bir sonraki user'a kadar temizle
        apiMessages.splice(firstTurnIdx, 1);
        droppedTurns += 1;
        while (
          apiMessages.length - firstTurnIdx > 1 &&
          apiMessages[firstTurnIdx].role === "assistant"
        ) {
          apiMessages.splice(firstTurnIdx, 1);
          droppedTurns += 1;
        }
        if (
          apiMessages.length > firstTurnIdx &&
          apiMessages[firstTurnIdx].role === "assistant"
        ) {
          apiMessages.splice(firstTurnIdx, 0, { role: "user", content: "[Begin the scene.]" });
        }
        if (apiMessages.length >= prevLen) break;
      }
    }

    if (droppedTurns > 0) {
      this.log(`Baglam pencereleme: ${droppedTurns} eski tur pencere disina alindi (butce=${promptBudget})`);
    }

    const activeTplKey = String((slotRuntime && slotRuntime.chatTemplate) || "").trim();
    const extraTplStops = RP_TEMPLATE_EXTRA_STOPS[activeTplKey] || [];
    const groupStopNames = [];
    if (
      reqPayload.groupContext &&
      reqPayload.groupContext.isGroup &&
      Array.isArray(reqPayload.groupContext.participants)
    ) {
      const activeId = reqPayload.character && reqPayload.character.id;
      for (const p of reqPayload.groupContext.participants) {
        if (!p || p.id === activeId) continue;
        const pName = String(p.name || "").trim();
        if (pName) {
          groupStopNames.push(`\n${pName}:`, `\n${pName} :`);
        }
      }
    }
    const stopList = [`\n${userName}:`, `\n${userName} :`, ...groupStopNames, ...STOP_TOKENS, ...extraTplStops];

    const body = {
      model: target.modelName || this.state.loadedModelName || "local",
      messages: apiMessages,
      stream: true,
      cache_prompt: true,
      temperature: Number(sampling.temperature),
      min_p: Number(sampling.minP),
      top_p: Number(sampling.topP),
      repeat_penalty: Number(sampling.repeatPenalty),
      presence_penalty: Number(sampling.presencePenalty || 0),
      frequency_penalty: Number(sampling.frequencyPenalty || 0),
      max_tokens: Number(sampling.maxTokens),
      stop: stopList,
    };
    if (Number(sampling.dryMultiplier) > 0) {
      body.dry_multiplier = Number(sampling.dryMultiplier);
      body.dry_base = Number(sampling.dryBase || 1.75);
      body.dry_allowed_length = Number(sampling.dryAllowedLength || 2);
    }

    const abortCtrl = new AbortController();
    this.activeAbortControllers.set(reqId, abortCtrl);
    this.state.generating = this.activeAbortControllers.size > 0;
    this._emitChange();

    const startedAt = Date.now();
    let fullText = "";
    let chunkTokens = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let reportedTps = 0;

    const runStreamAttempt = async (reqBody) => {
      const res = await fetch(`http://127.0.0.1:${target.port}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reqBody),
        signal: abortCtrl.signal,
      });

      if (!res.ok || !res.body) {
        const errText = await res.text().catch(() => "");
        throw new Error(tMain(this._getUiLang(), "llm_http_error", { status: res.status, detail: errText.slice(0, 300) }));
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      try {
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
                fullText: stripLeakedMetaNotes(fullText),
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
      } finally {
        try { reader.releaseLock(); } catch {}
      }
    };

    try {
      await runStreamAttempt(body);
      let cleanedText = stripLeakedMetaNotes(stripTrailingStopTokens(fullText, extraTplStops));

      // Bos yanit korumasi: erken stop token durumunda 1 kez otomatik yeniden dene
      if (!cleanedText.trim()) {
        this.log("Bos yanit algilandi, erken stop olmadan 1 kez yeniden deneniyor...");
        fullText = "";
        chunkTokens = 0;
        promptTokens = 0;
        completionTokens = 0;
        reportedTps = 0;
        await runStreamAttempt({
          ...body,
          stop: [...STOP_TOKENS, ...extraTplStops],
          temperature: Math.min(1.3, Number(sampling.temperature) + 0.1),
        });
        cleanedText = stripLeakedMetaNotes(stripTrailingStopTokens(fullText, extraTplStops));
      }

      if (
        reqPayload.groupContext &&
        reqPayload.groupContext.isGroup &&
        reqPayload.character &&
        reqPayload.character.name
      ) {
        cleanedText = stripLeadingSpeakerPrefix(cleanedText, reqPayload.character.name);
      }

      if (!cleanedText.trim()) {
        const emptyErr = tMain(this._getUiLang(), "llm_empty_reply");
        this.log(`Bos yanit (yeniden deneme sonrasi): ${emptyErr}`);
        callbacks.onError({ requestId: reqPayload.requestId, error: emptyErr });
        return { ok: false, error: emptyErr };
      }

      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      const finalTokens = completionTokens || chunkTokens;
      const finalTps = reportedTps || finalTokens / elapsedSec;

      callbacks.onDone({
        requestId: reqPayload.requestId,
        fullText: cleanedText,
        aborted: false,
        promptTokens,
        completionTokens: finalTokens,
        tokPerSec: Number(finalTps.toFixed(1)),
        contextTrimmedCount: droppedTurns,
      });
      return { ok: true };
    } catch (err) {
      const isAbort = err && (err.name === "AbortError" || String(err.message).includes("abort"));
      if (isAbort) {
        const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
        callbacks.onDone({
          requestId: reqPayload.requestId,
          fullText: stripLeakedMetaNotes(stripTrailingStopTokens(fullText, extraTplStops)),
          aborted: true,
          promptTokens,
          completionTokens: chunkTokens,
          tokPerSec: Number((chunkTokens / elapsedSec).toFixed(1)),
          contextTrimmedCount: droppedTurns,
        });
        return { ok: true, aborted: true };
      }

      const msg = String(err.message || err);
      this.log(`Sohbet akis hatasi: ${msg}`);
      callbacks.onError({ requestId: reqPayload.requestId, error: msg });
      return { ok: false, error: msg };
    } finally {
      this.activeAbortControllers.delete(reqId);
      this.state.generating = this.activeAbortControllers.size > 0;
      this._emitChange();
    }
  }

  async summarizeChat({ character, persona, userName, existingSummary, messages } = {}) {
    const lang = this._getUiLang();
    if (this.state.generating) {
      return { ok: false, error: tMain(lang, "llm_sum_busy") };
    }
    if (this.state.phase !== "ready" || !this.state.llmRunning) {
      const startRes = await this.startModel();
      if (!startRes.ok) {
        return { ok: false, error: startRes.error || tMain(lang, "llm_model_load_failed") };
      }
    }

    const charName = (character && character.name) || "Character";
    const uName =
      (persona && persona.name && persona.name.trim()) ||
      userName ||
      this.config.general.userName ||
      "User";

    const recent = (Array.isArray(messages) ? messages : []).slice(-24);
    let transcript = recent
      .map((m) => {
        const speaker = (m.speakerName && String(m.speakerName).trim()) || (m.role === "user" ? uName : charName);
        return `${speaker}: ${String(m.content || "").trim()}`;
      })
      .filter((l) => !l.endsWith(":"))
      .join("\n");
    if (transcript.length > 6000) {
      transcript = transcript.slice(-6000);
    }
    if (!transcript.trim()) {
      return { ok: false, error: tMain(lang, "llm_sum_empty_chat") };
    }

    const userPromptParts = [];
    if (existingSummary && String(existingSummary).trim()) {
      userPromptParts.push(`Existing Summary:\n${String(existingSummary).trim()}`);
    }
    userPromptParts.push(`Recent Conversation:\n${transcript}`);
    userPromptParts.push("Write the updated concise summary:");

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 90000);
    try {
      const res = await fetch(`http://127.0.0.1:${this.state.activePort}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.state.loadedModelName || "local",
          messages: [
            {
              role: "system",
              content:
                "You are a concise roleplay memory summarizer. Summarize key plot events, locations, relationships, and current scene state in 4-6 short bullet points. Keep it factual, neutral, and compact. Use the same language as the conversation.",
            },
            { role: "user", content: userPromptParts.join("\n\n") },
          ],
          stream: false,
          temperature: 0.3,
          top_p: 0.9,
          max_tokens: 320,
          stop: STOP_TOKENS,
        }),
        signal: ctrl.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return { ok: false, error: tMain(lang, "llm_sum_http", { status: res.status, detail: errText.slice(0, 180) }) };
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
      const summary = stripTrailingStopTokens(raw).trim();
      if (!summary) {
        return { ok: false, error: tMain(lang, "llm_sum_empty_reply") };
      }
      return { ok: true, summary };
    } catch (err) {
      if (err && err.name === "AbortError") {
        return { ok: false, error: tMain(lang, "llm_sum_timeout") };
      }
      return { ok: false, error: String(err.message || err) };
    } finally {
      clearTimeout(timer);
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
  diagnoseLlmError,
  buildNormalizedMessages,
  computePromptBudget,
  applySlidingWindow,
  selectTriggeredLore,
  injectAuthorsNoteIntoTurns,
  detectSmartChatTemplate,
  supportsTrailingSystemMessage,
  resolveTemplateCliArgs,
  stripTrailingStopTokens,
  stripLeakedMetaNotes,
  BUILTIN_RP_JINJA_TEMPLATES,
};
