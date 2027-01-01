"use strict";

const fs = require("fs");
const path = require("path");
const { isDir, isFile } = require("./paths");
const { tMain } = require("./i18n-main");

const USER_AGENT = "HeySTStudio/1.0";

const LOCAL_MODELS = {
  "en-tr": "onnx-community/opus-mt-tc-big-en-tr",
  "tr-en": "onnx-community/opus-mt-tc-big-tr-en",
  "en-de": "Xenova/opus-mt-en-de",
  "de-en": "Xenova/opus-mt-de-en",
  "en-es": "Xenova/opus-mt-en-es",
  "es-en": "Xenova/opus-mt-es-en",
  "en-fr": "Xenova/opus-mt-en-fr",
  "fr-en": "Xenova/opus-mt-fr-en",
  "en-it": "Xenova/opus-mt-en-it",
  "it-en": "Xenova/opus-mt-it-en",
  "en-ru": "Xenova/opus-mt-en-ru",
  "ru-en": "Xenova/opus-mt-ru-en",
  "en-zh": "Xenova/opus-mt-en-zh",
  "zh-en": "Xenova/opus-mt-zh-en",
};

const ONLINE_OFFLINE_LANGS = ["tr", "de", "es", "fr", "it", "ru", "zh-CN"];

function normalizeLocalLangCode(code) {
  const c = String(code || "").trim().toLowerCase();
  if (!c) return "tr";
  if (c.startsWith("zh")) return "zh";
  return c.slice(0, 2);
}

const SUPPORTED_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "tr", label: "Türkçe" },
  { code: "de", label: "Deutsch" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "it", label: "Italiano" },
  { code: "pt", label: "Português" },
  { code: "ru", label: "Русский" },
  { code: "zh-CN", label: "中文 (简体)" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "ar", label: "العربية" },
  { code: "pl", label: "Polski" },
  { code: "nl", label: "Nederlands" },
  { code: "uk", label: "Українська" },
  { code: "vi", label: "Tiếng Việt" },
  { code: "hi", label: "हिन्दी" },
  { code: "id", label: "Bahasa Indonesia" },
];

function getDirSizeBytes(dirPath) {
  if (!isDir(dirPath)) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += getDirSizeBytes(full);
      else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

function hasOnnxFiles(modelDir) {
  if (!isDir(modelDir)) return false;
  if (!isFile(path.join(modelDir, "config.json"))) return false;
  const hasTokenizer =
    isFile(path.join(modelDir, "tokenizer.json")) || isFile(path.join(modelDir, "vocab.json"));
  if (!hasTokenizer) return false;
  const onnxDir = path.join(modelDir, "onnx");
  if (!isDir(onnxDir)) return false;
  try {
    const files = fs.readdirSync(onnxDir).map((f) => f.toLowerCase());
    const hasEncoder = files.some((f) => f.startsWith("encoder") && f.endsWith(".onnx"));
    const hasDecoder = files.some((f) => f.startsWith("decoder") && f.endsWith(".onnx"));
    return hasEncoder && hasDecoder;
  } catch {
    return false;
  }
}

function readJsonFileSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

// Bazi Hugging Face opus-mt-tc-big modellerinde tokenizer.json icindeki model.vocab
// alfabetik siralanmis oluyor; gercek token ID'leri ise vocab.json dosyasindadir.
function isMarianTokenizerMisaligned(modelDir) {
  const tjPath = path.join(modelDir, "tokenizer.json");
  if (!isFile(tjPath)) return false;
  const tj = readJsonFileSafe(tjPath);
  if (!tj || !tj.model || tj.model.type !== "Unigram" || !Array.isArray(tj.model.vocab)) {
    return false;
  }
  const vocab = tj.model.vocab;
  if (Array.isArray(tj.added_tokens)) {
    for (const entry of tj.added_tokens) {
      if (!entry || !Number.isInteger(entry.id) || entry.id < 0 || entry.id >= vocab.length) {
        continue;
      }
      const item = vocab[entry.id];
      if (!Array.isArray(item) || item[0] !== entry.content) {
        return true;
      }
    }
  }
  const vjPath = path.join(modelDir, "vocab.json");
  if (isFile(vjPath)) {
    const vj = readJsonFileSafe(vjPath);
    if (isPlainObject(vj)) {
      if (vocab.length > 0 && Array.isArray(vocab[0]) && vj[vocab[0][0]] !== 0) {
        return true;
      }
      if (typeof vj["<unk>"] === "number" && tj.model.unk_id !== vj["<unk>"]) {
        return true;
      }
    }
  }
  return false;
}

function repairMarianTokenizerFromVocab(modelDir) {
  const tjPath = path.join(modelDir, "tokenizer.json");
  const vjPath = path.join(modelDir, "vocab.json");
  if (!isFile(tjPath)) return { ok: false, repaired: false, reason: "tokenizer_missing" };
  if (!isFile(vjPath)) return { ok: false, repaired: false, reason: "vocab_missing" };

  const tj = readJsonFileSafe(tjPath);
  const vj = readJsonFileSafe(vjPath);
  if (!tj || !tj.model || tj.model.type !== "Unigram" || !Array.isArray(tj.model.vocab) || !isPlainObject(vj)) {
    return { ok: false, repaired: false, reason: "vocab_mismatch" };
  }

  const vocab = tj.model.vocab;
  const reordered = new Array(vocab.length);
  for (let i = 0; i < vocab.length; i++) {
    const entry = vocab[i];
    if (!Array.isArray(entry) || typeof entry[0] !== "string") {
      return { ok: false, repaired: false, reason: "vocab_mismatch" };
    }
    const token = entry[0];
    if (!Object.prototype.hasOwnProperty.call(vj, token)) {
      return { ok: false, repaired: false, reason: "vocab_mismatch" };
    }
    const id = vj[token];
    if (!Number.isInteger(id) || id < 0 || id >= vocab.length || reordered[id] !== undefined) {
      return { ok: false, repaired: false, reason: "vocab_mismatch" };
    }
    reordered[id] = entry;
  }

  tj.model.vocab = reordered;
  if (typeof vj["<unk>"] === "number") {
    tj.model.unk_id = vj["<unk>"];
  }
  writeJsonAtomic(tjPath, tj);
  return { ok: true, repaired: true };
}

// Roleplay bicimlerini (*italik*, **kalin**, "diyalog", `kod`) koruyarak boler
function tokenizeLineSegments(line) {
  const regex = /(`[^`]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|"[^"\n]+?"|“[^”\n]+?”|«[^»\n]+?»)/g;
  const parts = [];
  let lastIdx = 0;
  let match;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ raw: false, wrapL: "", wrapR: "", text: line.slice(lastIdx, match.index) });
    }
    const token = match[0];
    if (token.startsWith("`")) {
      parts.push({ raw: true, text: token });
    } else if (token.startsWith("**") && token.endsWith("**")) {
      parts.push({ raw: false, wrapL: "**", wrapR: "**", text: token.slice(2, -2) });
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push({ raw: false, wrapL: "*", wrapR: "*", text: token.slice(1, -1) });
    } else if (token.startsWith('"') && token.endsWith('"')) {
      parts.push({ raw: false, wrapL: '"', wrapR: '"', text: token.slice(1, -1) });
    } else if (token.startsWith("“") && token.endsWith("”")) {
      parts.push({ raw: false, wrapL: "“", wrapR: "”", text: token.slice(1, -1) });
    } else if (token.startsWith("«") && token.endsWith("»")) {
      parts.push({ raw: false, wrapL: "«", wrapR: "»", text: token.slice(1, -1) });
    } else {
      parts.push({ raw: false, wrapL: "", wrapR: "", text: token });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < line.length) {
    parts.push({ raw: false, wrapL: "", wrapR: "", text: line.slice(lastIdx) });
  }
  return parts;
}

const NAME_STOPWORDS = new Set([
  "a", "an", "as", "at", "be", "by", "do", "go", "he", "if", "in", "is", "it", "me", "my",
  "no", "of", "on", "or", "so", "to", "up", "us", "we", "the", "and", "for", "you", "are",
  "but", "not", "all", "can", "had", "her", "was", "one", "our", "out", "she", "his", "him",
  "ve", "bu", "su", "o", "da", "de", "ki", "mi", "ne", "en", "bir", "ile", "ama", "ben", "sen", "biz", "siz",
]);

function normalizeProtectedNames(rawNames) {
  if (!Array.isArray(rawNames) || rawNames.length === 0) return [];
  const seen = new Set();
  const out = [];
  const pushName = (n) => {
    const clean = String(n || "").trim();
    if (!clean || clean.length < 2) return;
    const key = clean.toLowerCase();
    if (NAME_STOPWORDS.has(key) || seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  for (const raw of rawNames) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    pushName(clean);
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length > 1 && parts[0].length >= 3) {
      pushName(parts[0]);
    }
  }
  out.sort((a, b) => b.length - a.length);
  return out;
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function protectNamesForTranslation(text, rawNames) {
  const input = String(text || "");
  const names = normalizeProtectedNames(rawNames);
  if (!input || names.length === 0) {
    return { text: input, replacements: [] };
  }
  let prefix = "HXNM";
  let pIdx = 0;
  while (input.toUpperCase().includes(prefix)) {
    prefix = `QXZP${pIdx++}`;
  }
  const replacements = [];
  let protectedText = input;
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    const re = new RegExp(`(?<!\\p{L})${escapeRegExp(name)}(?!\\p{L})`, "giu");
    if (!re.test(protectedText)) continue;
    re.lastIndex = 0;
    const token = `${prefix}${replacements.length}Q`;
    protectedText = protectedText.replace(re, token);
    replacements.push({ token, original: name });
  }
  return { text: protectedText, replacements };
}

function restoreProtectedNames(text, replacements) {
  let out = String(text || "");
  if (!out || !Array.isArray(replacements) || replacements.length === 0) return out;
  for (const item of replacements) {
    if (!item || !item.token) continue;
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(item.token)}(?![A-Za-z0-9])`, "gi");
    out = out.replace(re, () => item.original);
  }
  return out;
}

function hasTranslatableLetters(str) {
  return /\p{L}/u.test(String(str || ""));
}

function splitLongText(text, maxChars = 360) {
  const clean = String(text || "");
  if (clean.length <= maxChars) return [clean];
  const sentences = clean.split(/(?<=[.!?…])\s+/);
  const chunks = [];
  let current = "";
  for (const s of sentences) {
    if (!current) {
      current = s;
    } else if (current.length + 1 + s.length <= maxChars) {
      current += " " + s;
    } else {
      chunks.push(current);
      current = s;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function mapDeepLLang(code, isTarget = false) {
  const c = String(code || "").trim().toUpperCase();
  if (c === "EN" && isTarget) return "EN-US";
  if (c === "PT" && isTarget) return "PT-PT";
  return c;
}

class TranslatorService {
  constructor(paths, logFn = () => {}, getLangFn = () => "en") {
    this.paths = paths;
    this.log = logFn;
    this.getLang = typeof getLangFn === "function" ? getLangFn : () => "en";
    this._transformersMod = null;
    this._pipelines = new Map(); // pair -> pipeline instance
    this._downloading = false;
    this._downloadProgress = {
      active: false,
      percent: 0,
      stage: "",
      file: "",
      error: "",
    };
  }

  _modelDirForPair(pair) {
    const repo = LOCAL_MODELS[pair];
    if (!repo) return "";
    return path.join(this.paths.translatorDir, ...repo.split("/"));
  }

  async _ensureTokenizerAligned(repo, allowRemote = false) {
    const modelDir = path.join(this.paths.translatorDir, ...repo.split("/"));
    if (!isMarianTokenizerMisaligned(modelDir)) {
      return { ok: true, repaired: false };
    }
    const vocabPath = path.join(modelDir, "vocab.json");
    if (!isFile(vocabPath)) {
      if (!allowRemote) {
        return { ok: false, repaired: false, reason: "vocab_missing" };
      }
      const url = `https://huggingface.co/${repo}/raw/main/vocab.json`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": USER_AGENT },
          signal: ctrl.signal,
        });
        if (!res.ok) {
          return { ok: false, repaired: false, reason: `vocab_fetch_http_${res.status}` };
        }
        const vj = await res.json();
        if (!isPlainObject(vj)) {
          return { ok: false, repaired: false, reason: "vocab_invalid_json" };
        }
        writeJsonAtomic(vocabPath, vj);
      } catch (err) {
        return {
          ok: false,
          repaired: false,
          reason: err && err.name === "AbortError" ? "vocab_fetch_timeout" : "vocab_fetch_failed",
        };
      } finally {
        clearTimeout(timer);
      }
    }
    const res = repairMarianTokenizerFromVocab(modelDir);
    if (res.repaired) {
      this.log(`Yerel ceviri tokenizer siralamasi onarildi: ${repo}`);
    }
    return res;
  }

  isPairInstalled(pair) {
    return hasOnnxFiles(this._modelDirForPair(pair));
  }

  getLocalStatus(lang = "tr") {
    const norm = normalizeLocalLangCode(lang);
    const pairA = `en-${norm}`;
    const pairB = `${norm}-en`;
    const supported = Boolean(LOCAL_MODELS[pairA] && LOCAL_MODELS[pairB]);
    const aInstalled = supported ? this.isPairInstalled(pairA) : false;
    const bInstalled = supported ? this.isPairInstalled(pairB) : false;
    const installed = supported && aInstalled && bInstalled;
    const sizeBytes = getDirSizeBytes(this.paths.translatorDir);
    return {
      lang: norm,
      supported,
      installed,
      enTrInstalled: this.isPairInstalled("en-tr"),
      trEnInstalled: this.isPairInstalled("tr-en"),
      forwardInstalled: aInstalled,
      reverseInstalled: bInstalled,
      sizeBytes,
      cacheDir: this.paths.translatorDir,
      downloading: this._downloading,
      progress: { ...this._downloadProgress },
      models: { ...LOCAL_MODELS },
      supportedLangs: [...ONLINE_OFFLINE_LANGS],
    };
  }

  async _loadTransformers(allowRemote = false) {
    if (!this._transformersMod) {
      this._transformersMod = await import("@huggingface/transformers");
    }
    const { env } = this._transformersMod;
    fs.mkdirSync(this.paths.translatorDir, { recursive: true });
    env.cacheDir = this.paths.translatorDir;
    env.localModelPath = this.paths.translatorDir;
    env.useBrowserCache = false;
    env.allowLocalModels = true;
    env.allowRemoteModels = Boolean(allowRemote);
    return this._transformersMod;
  }

  async downloadLocalModels(onProgress = () => {}, lang = "tr") {
    const norm = normalizeLocalLangCode(lang);
    const pairA = `en-${norm}`;
    const pairB = `${norm}-en`;
    if (!LOCAL_MODELS[pairA] || !LOCAL_MODELS[pairB]) {
      return {
        ok: false,
        error: tMain(this.getLang(), "tr_no_local_model", { lang }),
      };
    }
    if (this._downloading) {
      return { ok: false, error: tMain(this.getLang(), "tr_already_downloading") };
    }

    this._downloading = true;
    this._downloadProgress = {
      active: true,
      percent: 1,
      stage: tMain(this.getLang(), "tr_stage_preparing"),
      file: "",
      error: "",
    };
    onProgress(this.getLocalStatus(lang));

    const upper = norm.toUpperCase();
    const pairs = [
      { key: pairA, repo: LOCAL_MODELS[pairA], label: `EN → ${upper}` },
      { key: pairB, repo: LOCAL_MODELS[pairB], label: `${upper} → EN` },
    ];

    try {
      const mod = await this._loadTransformers(true);
      const { pipeline } = mod;

      for (let i = 0; i < pairs.length; i++) {
        const item = pairs[i];
        const fileTotals = new Map();
        const fileLoaded = new Map();
        const basePct = i * 50;

        this._downloadProgress = {
          active: true,
          percent: Math.max(1, basePct),
          stage: `${item.label} indiriliyor (${i + 1}/2)...`,
          file: item.repo,
          error: "",
        };
        onProgress(this.getLocalStatus(lang));
        this.log(`Yerel ceviri modeli indiriliyor: ${item.repo} -> ${this.paths.translatorDir}`);

        const pipe = await pipeline("translation", item.repo, {
          device: "cpu",
          dtype: "q8",
          cache_dir: this.paths.translatorDir,
          progress_callback: (ev) => {
            if (!ev || typeof ev !== "object") return;
            const fileName = String(ev.file || "");
            if (fileName && Number.isFinite(ev.total) && ev.total > 0) {
              fileTotals.set(fileName, ev.total);
            }
            if (fileName && Number.isFinite(ev.loaded) && ev.loaded >= 0) {
              fileLoaded.set(fileName, ev.loaded);
            }
            let sumTot = 0;
            let sumLoaded = 0;
            for (const [k, tot] of fileTotals.entries()) {
              sumTot += tot;
              sumLoaded += Math.min(tot, fileLoaded.get(k) || 0);
            }
            const frac =
              sumTot > 0
                ? sumLoaded / sumTot
                : Number.isFinite(ev.progress)
                ? ev.progress / 100
                : 0;
            const overall = Math.min(99, Math.max(1, Math.round(basePct + frac * 50)));
            this._downloadProgress = {
              active: true,
              percent: overall,
              stage: `${item.label} (${i + 1}/2)`,
              file: fileName,
              error: "",
            };
            onProgress(this.getLocalStatus(lang));
          },
        });

        const alignRes = await this._ensureTokenizerAligned(item.repo, true);
        if (alignRes.repaired) {
          if (pipe && typeof pipe.dispose === "function") {
            try {
              await pipe.dispose();
            } catch {}
          }
          this._pipelines.delete(item.key);
        } else {
          this._pipelines.set(item.key, pipe);
        }
      }

      // Indirme bitince tamamen cevrimdisi moda gec
      await this._loadTransformers(false);

      this._downloading = false;
      this._downloadProgress = {
        active: false,
        percent: 100,
        stage: tMain(this.getLang(), "tr_stage_ready"),
        file: "",
        error: "",
      };
      this.log(`Yerel ceviri modelleri (${pairA} / ${pairB}) basariyla kuruldu.`);
      const status = this.getLocalStatus(lang);
      onProgress(status);
      return { ok: true, status };
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      this.log(`Yerel ceviri modeli indirme hatasi: ${msg}`);
      this._downloading = false;
      this._downloadProgress = {
        active: false,
        percent: 0,
        stage: tMain(this.getLang(), "tr_stage_failed"),
        file: "",
        error: msg,
      };
      onProgress(this.getLocalStatus(lang));
      return { ok: false, error: msg };
    }
  }

  async deleteLocalModels(lang = "tr") {
    if (this._downloading) {
      return { ok: false, error: tMain(this.getLang(), "tr_cannot_delete_downloading") };
    }
    this._pipelines.clear();
    try {
      if (isDir(this.paths.translatorDir)) {
        for (const entry of fs.readdirSync(this.paths.translatorDir)) {
          fs.rmSync(path.join(this.paths.translatorDir, entry), { recursive: true, force: true });
        }
      }
      return { ok: true, status: this.getLocalStatus(lang) };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  }

  async _getLocalPipeline(pair) {
    if (!LOCAL_MODELS[pair]) {
      throw new Error(
        tMain(this.getLang(), "tr_pair_unsupported", { pair })
      );
    }
    if (!this.isPairInstalled(pair)) {
      throw new Error(
        tMain(this.getLang(), "tr_not_downloaded")
      );
    }
    if (this._pipelines.has(pair)) {
      return this._pipelines.get(pair);
    }
    let alignRes = await this._ensureTokenizerAligned(LOCAL_MODELS[pair], false);
    if (!alignRes.ok && alignRes.reason === "vocab_missing") {
      alignRes = await this._ensureTokenizerAligned(LOCAL_MODELS[pair], true);
      if (!alignRes.ok) {
        throw new Error(
          "Yerel çeviri modelinin sözlük dosyası (tokenizer.json) hatalı sıralanmış ve onarım için internete bağlanılamadı. Lütfen internet bağlantısı varken Çeviri ayarlarından \"Modeli Doğrula / Güncelle\" düğmesine bir kez tıklayın."
        );
      }
    }
    // Kesinlikle internetsiz, sadece data/translator icinden yukle
    const mod = await this._loadTransformers(false);
    const pipe = await mod.pipeline("translation", LOCAL_MODELS[pair], {
      device: "cpu",
      dtype: "q8",
      local_files_only: true,
      cache_dir: this.paths.translatorDir,
    });
    this._pipelines.set(pair, pipe);
    return pipe;
  }

  async _translateLocalRaw(text, sourceLang, targetLang, cfg = {}) {
    const tgt = normalizeLocalLangCode(targetLang);
    let src = String(sourceLang || "").trim().toLowerCase();
    if (!src || src === "auto") {
      if (tgt === "en") {
        src = normalizeLocalLangCode((cfg && cfg.userLang) || "tr");
      } else {
        src = "en";
      }
    } else {
      src = normalizeLocalLangCode(src);
    }
    const pair = `${src}-${tgt}`;
    const pipe = await this._getLocalPipeline(pair);
    const chunks = splitLongText(text, 340);
    const out = [];
    for (const chunk of chunks) {
      if (!hasTranslatableLetters(chunk)) {
        out.push(chunk);
        continue;
      }
      const res = await pipe(chunk, { max_new_tokens: 384 });
      const translated = Array.isArray(res) && res[0] && res[0].translation_text
        ? String(res[0].translation_text)
        : chunk;
      out.push(translated.trim());
    }
    return out.join(" ");
  }

  async _translateGoogleRaw(text, sourceLang, targetLang) {
    const sl = sourceLang || "auto";
    const tl = targetLang || "tr";
    const url =
      `https://translate.googleapis.com/translate_a/single?client=gtx` +
      `&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t` +
      `&q=${encodeURIComponent(text)}`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        throw new Error(tMain(this.getLang(), "tr_google_err", { status: res.status }));
      }
      const data = await res.json();
      if (!Array.isArray(data) || !Array.isArray(data[0])) {
        throw new Error(tMain(this.getLang(), "tr_google_bad_resp"));
      }
      return data[0].map((part) => (Array.isArray(part) && part[0] ? part[0] : "")).join("");
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(tMain(this.getLang(), "tr_timeout"));
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async _translateLibreOrLingvaRaw(text, sourceLang, targetLang, cfg) {
    const rawUrl = String((cfg && cfg.libreUrl) || "").trim().replace(/\/+$/, "");
    if (!rawUrl) {
      throw new Error(tMain(this.getLang(), "tr_libre_url_missing"));
    }
    const apiKey = String((cfg && cfg.libreApiKey) || "").trim();
    const sl = sourceLang || "auto";
    const tl = targetLang || "tr";

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const isLingva = /lingva/i.test(rawUrl) || /\/api\/v1$/i.test(rawUrl);
      if (isLingva) {
        const base = rawUrl.replace(/\/api\/v1$/i, "");
        const url = `${base}/api/v1/${encodeURIComponent(sl)}/${encodeURIComponent(tl)}/${encodeURIComponent(text)}`;
        const res = await fetch(url, {
          headers: { "User-Agent": USER_AGENT },
          signal: ctrl.signal,
        });
        if (!res.ok) {
          throw new Error(`Lingva sunucu hatası (HTTP ${res.status})`);
        }
        const data = await res.json();
        if (typeof data.translation !== "string") {
          throw new Error("Lingva geçersiz yanıt döndürdü.");
        }
        return data.translation;
      }

      const endpoint = /\/translate$/i.test(rawUrl) ? rawUrl : `${rawUrl}/translate`;
      const payload = {
        q: text,
        source: sl,
        target: tl,
        format: "text",
      };
      if (apiKey) payload.api_key = apiKey;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(`LibreTranslate hatası (HTTP ${res.status}): ${errBody.slice(0, 140)}`);
      }
      const data = await res.json();
      if (typeof data.translatedText !== "string") {
        throw new Error("LibreTranslate geçersiz yanıt döndürdü.");
      }
      return data.translatedText;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(tMain(this.getLang(), "tr_timeout"));
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async _translateDeepLRaw(text, sourceLang, targetLang, cfg) {
    const apiKey = String((cfg && cfg.deeplApiKey) || "").trim();
    if (!apiKey) {
      throw new Error(tMain(this.getLang(), "tr_deepl_key_missing"));
    }
    const isFree = apiKey.endsWith(":fx");
    const endpoint = isFree
      ? "https://api-free.deepl.com/v2/translate"
      : "https://api.deepl.com/v2/translate";

    const body = {
      text: [text],
      target_lang: mapDeepLLang(targetLang, true),
    };
    if (sourceLang && sourceLang !== "auto") {
      body.source_lang = mapDeepLLang(sourceLang, false);
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `DeepL-Auth-Key ${apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": USER_AGENT,
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(`DeepL API hatası (HTTP ${res.status}): ${errBody.slice(0, 140)}`);
      }
      const data = await res.json();
      const first = data && Array.isArray(data.translations) && data.translations[0];
      if (!first || typeof first.text !== "string") {
        throw new Error("DeepL geçersiz yanıt döndürdü.");
      }
      return first.text;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error(tMain(this.getLang(), "tr_timeout"));
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async _translateSegment(text, sourceLang, targetLang, cfg) {
    const provider = (cfg && cfg.provider) || "google";
    if (provider === "local") {
      return this._translateLocalRaw(text, sourceLang, targetLang, cfg);
    }
    try {
      if (provider === "libre") {
        return await this._translateLibreOrLingvaRaw(text, sourceLang, targetLang, cfg);
      }
      if (provider === "deepl") {
        return await this._translateDeepLRaw(text, sourceLang, targetLang, cfg);
      }
      return await this._translateGoogleRaw(text, sourceLang, targetLang);
    } catch (onlineErr) {
      // Internet kesintisi veya cevrimici hata: yerel ONNX modeli kuruluysa otomatik ona dus
      const tgt = normalizeLocalLangCode(targetLang);
      let src = String(sourceLang || "").trim().toLowerCase();
      if (!src || src === "auto") {
        if (tgt === "en") {
          src = normalizeLocalLangCode((cfg && cfg.userLang) || "tr");
        } else {
          src = normalizeLocalLangCode((cfg && cfg.modelLang) || "en");
          if (src === tgt) src = "en";
        }
      } else {
        src = normalizeLocalLangCode(src);
      }
      const pair = `${src}-${tgt}`;
      if (src !== tgt && LOCAL_MODELS[pair] && this.isPairInstalled(pair)) {
        this.log(`Cevrimici ceviri basarisiz (${onlineErr.message || onlineErr}), yerel modele geciliyor: ${pair}`);
        return this._translateLocalRaw(text, src, tgt, cfg);
      }
      throw onlineErr;
    }
  }

  // *italik eylem* ve "diyalog" isaretlerini koruyarak ceviri yapar
  async translate(text, opts = {}) {
    const input = String(text || "");
    if (!input.trim()) return "";

    const cfg = opts.config || {};
    const protectedNames = Array.isArray(opts.protectedNames) ? opts.protectedNames : [];
    const sourceLang = String(opts.sourceLang || cfg.modelLang || "en").trim().toLowerCase();
    const targetLang = String(opts.targetLang || cfg.userLang || "tr").trim().toLowerCase();

    if (sourceLang === targetLang && sourceLang !== "auto") {
      return input;
    }

    const lines = input.split("\n");
    const outLines = [];

    for (const line of lines) {
      if (!line.trim() || !hasTranslatableLetters(line)) {
        outLines.push(line);
        continue;
      }

      const segments = tokenizeLineSegments(line);
      let rebuilt = "";

      for (const seg of segments) {
        if (seg.raw || !hasTranslatableLetters(seg.text)) {
          rebuilt += (seg.wrapL || "") + seg.text + (seg.wrapR || "");
          continue;
        }

        const leadWs = (seg.text.match(/^\s*/) || [""])[0];
        const trailWs = (seg.text.match(/\s*$/) || [""])[0];
        const core = seg.text.trim();

        const { text: safeCore, replacements } = protectNamesForTranslation(core, protectedNames);
        let withoutTokens = safeCore;
        for (const r of replacements) {
          withoutTokens = withoutTokens.split(r.token).join("");
        }

        let translated;
        if (!hasTranslatableLetters(withoutTokens)) {
          translated = restoreProtectedNames(safeCore, replacements);
        } else {
          translated = await this._translateSegment(safeCore, sourceLang, targetLang, cfg);
          translated = restoreProtectedNames(translated, replacements);
        }
        translated = String(translated || "").trim();

        // Ceviricinin sinirlara fazladan ekledigi ayni isaretleri temizle
        if (seg.wrapL === "*" && seg.wrapR === "*") {
          translated = translated.replace(/^\*+|\*+$/g, "").trim();
        } else if (seg.wrapL === "**" && seg.wrapR === "**") {
          translated = translated.replace(/^\*+|\*+$/g, "").trim();
        } else if ((seg.wrapL === '"' && seg.wrapR === '"') || (seg.wrapL === "“" && seg.wrapR === "”") || (seg.wrapL === "«" && seg.wrapR === "»")) {
          translated = translated.replace(/^["“”«»]+|["“”«»]+$/g, "").trim();
        }

        rebuilt += seg.wrapL + leadWs + translated + trailWs + seg.wrapR;
      }

      outLines.push(rebuilt);
    }

    return outLines.join("\n");
  }
}

module.exports = {
  TranslatorService,
  SUPPORTED_LANGUAGES,
  ONLINE_OFFLINE_LANGS,
  LOCAL_MODELS,
  normalizeLocalLangCode,
  tokenizeLineSegments,
  protectNamesForTranslation,
  restoreProtectedNames,
  isMarianTokenizerMisaligned,
  repairMarianTokenizerFromVocab,
};
