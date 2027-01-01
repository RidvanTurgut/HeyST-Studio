"use strict";

const { computeVramFit } = require("./model-downloader");
const { tMain } = require("./i18n-main");

const TIER_LABELS = {
  "8gb": "8 GB VRAM",
  "12gb": "12 GB VRAM",
  "16gb": "16+ GB VRAM",
};

const RECOMMENDED_CATALOG = [
  // 8 GB VRAM
  {
    id: "stheno-8b-q4km",
    name: "L3-8B-Stheno-v3.2",
    tier: "8gb",
    repoId: "bartowski/L3-8B-Stheno-v3.2-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 4920000000,
    tags: ["8B", "Yaratıcı RP", "Hızlı"],
    descKey: "rec_desc_stheno",
    desc: "8 GB VRAM için popüler, yaratıcı ve akıcı roleplay modeli.",
  },
  {
    id: "gemma2-9b-sppo-q4km",
    name: "Gemma 2 9B SPPO",
    tier: "8gb",
    repoId: "bartowski/Gemma-2-9B-It-SPPO-Iter3-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 5760000000,
    tags: ["9B", "Çok Dilli / TR", "Dengeli"],
    descKey: "rec_desc_gemma2_9b",
    desc: "Doğal diyalog ve güçlü Türkçe uyumuyla 8 GB kartlar için ideal.",
  },
  {
    id: "qwen25-7b-q5km",
    name: "Qwen 2.5 7B Instruct",
    tier: "8gb",
    repoId: "bartowski/Qwen2.5-7B-Instruct-GGUF",
    preferredQuant: "Q5_K_M",
    approxBytes: 5440000000,
    tags: ["7B", "Çok Dilli / TR", "Yüksek Hız"],
    descKey: "rec_desc_qwen25_7b",
    desc: "Düşük VRAM kullanımıyla uzun bağlam ve Türkçe sohbet desteği.",
  },
  {
    id: "gemma3-4b-q6k",
    name: "Gemma 3 4B Instruct",
    tier: "8gb",
    repoId: "bartowski/google_gemma-3-4b-it-GGUF",
    preferredQuant: "Q6_K",
    approxBytes: 3300000000,
    tags: ["4B", "Ultra Hızlı", "Düşük VRAM"],
    descKey: "rec_desc_gemma3_4b",
    desc: "Geniş bağlam (16K+) ve çok yüksek tok/s hızı için hafif seçenek.",
  },

  // 12 GB VRAM
  {
    id: "nemomix-12b-q4km",
    name: "NemoMix Unleashed 12B",
    tier: "12gb",
    repoId: "bartowski/NemoMix-Unleashed-12B-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 7480000000,
    tags: ["12B", "RP Favorisi", "Yaratıcı"],
    descKey: "rec_desc_nemomix_12b",
    desc: "Roleplay ve hikaye anlatımı için en çok tercih edilen 12B birleştirme.",
  },
  {
    id: "magmell-12b-q4km",
    name: "Mag-Mell R1 12B",
    tier: "12gb",
    repoId: "bartowski/MN-12B-Mag-Mell-R1-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 7480000000,
    tags: ["12B", "RP", "Karakter Sadakati"],
    descKey: "rec_desc_magmell_12b",
    desc: "Karakter kişiliğine bağlı kalan, detaylı sahne betimlemeli 12B RP modeli.",
  },
  {
    id: "gemma3-12b-q4km",
    name: "Gemma 3 12B Instruct",
    tier: "12gb",
    repoId: "bartowski/google_gemma-3-12b-it-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 7300000000,
    tags: ["12B", "Çok Dilli / TR", "Modern"],
    descKey: "rec_desc_gemma3_12b",
    desc: "Güçlü Türkçe kalitesi ve akıcı diyaloglarıyla 12 GB RTX için dengeli.",
  },
  {
    id: "mistral-nemo-12b-q5km",
    name: "Mistral Nemo 12B Instruct",
    tier: "12gb",
    repoId: "bartowski/Mistral-Nemo-Instruct-2407-GGUF",
    preferredQuant: "Q5_K_M",
    approxBytes: 8730000000,
    tags: ["12B", "Uzun Bağlam", "Dengeli"],
    descKey: "rec_desc_mistral_nemo",
    desc: "Tutarlı hikaye takibi ve uzun bağlam desteği sunan 12B temel model.",
  },

  // 16+ GB VRAM
  {
    id: "nemomix-12b-q6k",
    name: "NemoMix Unleashed 12B (Q6_K)",
    tier: "16gb",
    repoId: "bartowski/NemoMix-Unleashed-12B-GGUF",
    preferredQuant: "Q6_K",
    approxBytes: 10050000000,
    tags: ["12B", "Yüksek Kalite", "RP"],
    descKey: "rec_desc_nemomix_q6k",
    desc: "NemoMix 12B'nin neredeyse kayıpsız Q6_K sürümü; 16 GB+ kartlarda çok yüksek kalite.",
  },
  {
    id: "qwen25-14b-q5km",
    name: "Qwen 2.5 14B Instruct",
    tier: "16gb",
    repoId: "bartowski/Qwen2.5-14B-Instruct-GGUF",
    preferredQuant: "Q5_K_M",
    approxBytes: 10500000000,
    tags: ["14B", "Çok Dilli / TR", "Akıllı"],
    descKey: "rec_desc_qwen25_14b",
    desc: "Karmaşık senaryolar, Lorebook takibi ve güçlü Türkçe için 14B seçenek.",
  },
  {
    id: "mistral-small-24b-q4km",
    name: "Mistral Small 24B Instruct",
    tier: "16gb",
    repoId: "bartowski/Mistral-Small-24B-Instruct-2501-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 14330000000,
    tags: ["24B", "Üst Düzey", "Derin RP"],
    descKey: "rec_desc_mistral_24b",
    desc: "16 GB (KV q4/q8) ve 24 GB RTX kartlar için güçlü muhakeme ve zengin anlatım.",
  },
  {
    id: "gemma3-27b-q4km",
    name: "Gemma 3 27B Instruct",
    tier: "16gb",
    repoId: "bartowski/google_gemma-3-27b-it-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 16500000000,
    tags: ["27B", "Çok Dilli / TR", "24 GB Önerilen"],
    descKey: "rec_desc_gemma3_27b",
    desc: "En yüksek Türkçe ve edebi kalite; 24 GB VRAM'da tam GPU, 16 GB'da kısmi offload.",
  },
];

const DIRECTOR_RECOMMENDED_CATALOG = [
  {
    id: "director-qwen25-1.5b-q4km",
    name: "Qwen 2.5 1.5B Instruct",
    repoId: "bartowski/Qwen2.5-1.5B-Instruct-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 1120000000,
    badgeKey: "dir_badge_recommended",
    descKey: "dir_model_qwen15b_desc",
    fileHints: ["qwen2.5-1.5b", "qwen25-1.5b"],
  },
  {
    id: "director-qwen25-0.5b-q4km",
    name: "Qwen 2.5 0.5B Instruct",
    repoId: "bartowski/Qwen2.5-0.5B-Instruct-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 420000000,
    badgeKey: "dir_badge_ultralight",
    descKey: "dir_model_qwen05b_desc",
    fileHints: ["qwen2.5-0.5b", "qwen25-0.5b"],
  },
  {
    id: "director-llama32-1b-q4km",
    name: "Llama 3.2 1B Instruct",
    repoId: "bartowski/Llama-3.2-1B-Instruct-GGUF",
    preferredQuant: "Q4_K_M",
    approxBytes: 810000000,
    badgeKey: "dir_badge_fast_en",
    descKey: "dir_model_llama1b_desc",
    fileHints: ["llama-3.2-1b", "llama3.2-1b"],
  },
];

function getDirectorRecommendedModels() {
  return {
    items: DIRECTOR_RECOMMENDED_CATALOG.map((x) => ({ ...x })),
  };
}

function detectVramTier(totalVramMb) {
  const mb = Number(totalVramMb) || 0;
  if (mb >= 15000) return "16gb";
  if (mb >= 10500) return "12gb";
  if (mb > 0) return "8gb";
  return "all";
}

function getRecommendedModels(totalVramMb = 0) {
  const vram = Number(totalVramMb) || 0;
  const detectedTier = detectVramTier(vram);
  const items = RECOMMENDED_CATALOG.map((item) => ({
    ...item,
    tierLabel: TIER_LABELS[item.tier] || item.tier,
    fit: computeVramFit(item.approxBytes, vram),
  }));
  return {
    detectedTier,
    totalVramMb: vram,
    items,
  };
}

function matchesQuant(fileName, quantTag) {
  if (!fileName || !quantTag) return false;
  const escaped = String(quantTag).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[-_.\\s])${escaped}(?:$|[-_.\\s])`, "i");
  return re.test(String(fileName));
}

function isSplitGguf(fileName) {
  return /-\d{4,5}-of-\d{4,5}\.gguf$/i.test(String(fileName || ""));
}

function pickMatchingQuantFile(files, preferredQuant) {
  const pool = (Array.isArray(files) ? files : []).filter(
    (f) => f && !f.isMmproj && f.fileName && !isSplitGguf(f.fileName)
  );
  if (pool.length === 0) return null;

  const candidates = [preferredQuant, "Q4_K_M", "Q4_K_S"].filter(Boolean);
  for (const tag of candidates) {
    const exact = pool.find((f) => matchesQuant(f.fileName, tag));
    if (exact) return exact;
  }
  return pool[0];
}

async function resolveRecommendedDownload(itemId, totalVramMb, listRepoGgufFilesFn, lang = "en") {
  const item = [...RECOMMENDED_CATALOG, ...DIRECTOR_RECOMMENDED_CATALOG].find((x) => x.id === itemId);
  if (!item) {
    return { ok: false, error: tMain(lang, "rec_not_found") };
  }
  if (typeof listRepoGgufFilesFn !== "function") {
    return { ok: false, error: tMain(lang, "rec_resolver_not_ready") };
  }
  const files = await listRepoGgufFilesFn(item.repoId, Number(totalVramMb) || 0);
  const file = pickMatchingQuantFile(files, item.preferredQuant);
  if (!file) {
    return { ok: false, error: tMain(lang, "rec_no_gguf", { repo: item.repoId }) };
  }
  return { ok: true, item, file };
}

module.exports = {
  RECOMMENDED_CATALOG,
  DIRECTOR_RECOMMENDED_CATALOG,
  TIER_LABELS,
  detectVramTier,
  getRecommendedModels,
  getDirectorRecommendedModels,
  isSplitGguf,
  pickMatchingQuantFile,
  resolveRecommendedDownload,
};
