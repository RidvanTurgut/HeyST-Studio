"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const LOCALES_DIR = path.join(ROOT, "src", "ui", "locales");
const LANGS = ["tr", "en", "de", "es", "fr", "it", "pt", "ru", "zh-CN", "ja", "ko"];

function extractPlaceholders(str) {
  const out = new Set();
  const re = /\{([a-zA-Z0-9_]+)\}/g;
  let m;
  while ((m = re.exec(String(str || ""))) !== null) out.add(m[1]);
  return [...out].sort().join(",");
}

let errors = 0;

// 1. Load all locales and verify parity with tr.js
const loaded = {};
for (const lang of LANGS) {
  const p = path.join(LOCALES_DIR, `${lang}.js`);
  if (!fs.existsSync(p)) {
    console.error(`[MISSING FILE] ${p}`);
    errors++;
    continue;
  }
  try {
    loaded[lang] = require(p);
  } catch (err) {
    console.error(`[LOAD ERROR] ${lang}.js:`, err.message);
    errors++;
  }
}

const tr = loaded.tr || {};
const trKeys = Object.keys(tr);
console.log(`Base locale (tr.js): ${trKeys.length} keys`);

for (const lang of LANGS) {
  const dict = loaded[lang];
  if (!dict) continue;
  const missing = trKeys.filter((k) => !Object.prototype.hasOwnProperty.call(dict, k));
  const empty = trKeys.filter((k) => Object.prototype.hasOwnProperty.call(dict, k) && !String(dict[k] || "").trim());
  const extra = Object.keys(dict).filter((k) => !Object.prototype.hasOwnProperty.call(tr, k));
  const badPh = [];
  for (const k of trKeys) {
    if (!Object.prototype.hasOwnProperty.call(dict, k)) continue;
    const p1 = extractPlaceholders(tr[k]);
    const p2 = extractPlaceholders(dict[k]);
    if (p1 !== p2) badPh.push(`${k} (tr:[${p1}] ${lang}:[${p2}])`);
  }
  if (missing.length || empty.length || extra.length || badPh.length) {
    console.error(`[LOCALE FAIL] ${lang}: missing=${missing.length} empty=${empty.length} extra=${extra.length} badPlaceholders=${badPh.length}`);
    if (missing.length) console.error("  missing:", missing.slice(0, 15).join(", "));
    if (empty.length) console.error("  empty:", empty.slice(0, 15).join(", "));
    if (extra.length) console.error("  extra:", extra.slice(0, 15).join(", "));
    if (badPh.length) console.error("  badPh:", badPh.slice(0, 10).join("; "));
    errors++;
  } else {
    console.log(`[LOCALE OK] ${lang}: ${Object.keys(dict).length} keys`);
  }
}

// 2. Scan HTML files for missing data-i18n attributes on Turkish text/attributes
const TR_CHAR = /[çğıöşüÇĞİÖŞÜ]/;
for (const rel of ["src/ui/index.html", "src/ui/logs.html"]) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, "utf8");
  const DYNAMIC_IDS = new Set([
    "modelPillText", "btnUpdatePillText", "sidebarPersonaName", "sidebarPersonaDesc",
    "gpuFooter", "ctxMeterText", "globalBgCustomName", "appVersionBadge",
    "activeProfileModel", "activeProfileBadge", "activeProfileNote", "activePersonaDesc",
    "localTrBadge", "localTrInfo", "localTrStage", "charModalTitle",
    "charBgCustomName", "personaModalTitle", "loreModalTitle", "ppModelsBadge",
    "cqTitle", "pvTitle",
    "directorStatusBadge", "directorStatusInfo", "directorRecNote", "directorPillText", "parallelSlotsHint", "gmParallelSlotWarnText", "gmParallelCostBadge",
  ]);
  const lines = text.split(/\r?\n/);
  const hits = [];
  let inI18nHtmlBlock = false;
  let inDynamicIdBlock = false;
  lines.forEach((line, idx) => {
    const idMatch = /\bid="([^"]+)"/.exec(line);
    if (idMatch && DYNAMIC_IDS.has(idMatch[1])) {
      if (!/<\/(p|div|label|span|h2)>/.test(line)) inDynamicIdBlock = true;
      return;
    }
    if (inDynamicIdBlock) {
      if (/<\/(p|div|label|span|h2)>/.test(line)) inDynamicIdBlock = false;
      return;
    }
    if (/data-i18n-html=/.test(line) && !/<\/(p|div|label|span)>/.test(line)) {
      inI18nHtmlBlock = true;
      return;
    }
    if (inI18nHtmlBlock) {
      if (/<\/(p|div|label|span)>/.test(line)) inI18nHtmlBlock = false;
      return;
    }
    if (/^\s*<!--/.test(line)) return;
    if (/<optgroup\b/.test(line) && !/data-i18n-label=/.test(line)) {
      hits.push(`${idx + 1} [optgroup]: ${line.trim()}`);
      return;
    }
    if (/<label>\s*(Karartma|Kaydet|Sil|Kopyala|Yenile|Duraklat)\b/.test(line)) {
      hits.push(`${idx + 1} [label]: ${line.trim()}`);
      return;
    }
    if (!TR_CHAR.test(line)) return;
    if (/<option value="(tr|fr)">(Türkçe|Français) \((tr|fr)\)<\/option>/.test(line)) return;
    if (/data-i18n|data-i18n-html|data-i18n-title|data-i18n-placeholder|data-i18n-aria/.test(line)) {
      // Check if an un-tagged placeholder/title still has Turkish
      const hasRawPh = /(?<!data-i18n-)placeholder="[^"]*[çğıöşüÇĞİÖŞÜ]/.test(line) && !/data-i18n-placeholder=/.test(line);
      const hasRawTitle = /(?<!data-i18n-)title="[^"]*[çğıöşüÇĞİÖŞÜ]/.test(line) && !/data-i18n-title=/.test(line);
      if (hasRawPh || hasRawTitle) hits.push(`${idx + 1}: ${line.trim()}`);
      return;
    }
    hits.push(`${idx + 1}: ${line.trim()}`);
  });
  if (hits.length) {
    console.error(`[HTML UNTAGGED] ${rel}: ${hits.length} lines with Turkish text not covered by data-i18n*`);
    hits.slice(0, 15).forEach((h) => console.error("  " + h));
    errors++;
  } else {
    console.log(`[HTML OK] ${rel}`);
  }
}

// 3. Scan JS files for used keys that don't exist in tr.js
const usedKeys = new Set();
const keyFiles = ["src/ui/index.html", "src/ui/logs.html", "src/ui/app.js", "src/main.js", "src/llm-host.js"];
for (const rel of keyFiles) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, "utf8");
  for (const m of text.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) usedKeys.add(m[1]);
  for (const m of text.matchAll(/\b(?:T|tMain)\(\s*(?:[a-zA-Z0-9_.()]+\s*,\s*)?"([a-zA-Z0-9_.-]+)"/g)) usedKeys.add(m[1]);
}
const missingUsed = [...usedKeys].filter((k) => !Object.prototype.hasOwnProperty.call(tr, k));
if (missingUsed.length) {
  console.error(`[MISSING USED KEYS] ${missingUsed.length} keys referenced in code but missing in tr.js:`);
  console.error("  " + missingUsed.slice(0, 40).join(", "));
  errors++;
} else {
  console.log(`[USED KEYS OK] ${usedKeys.size} referenced keys verified in tr.js`);
}

// 4. Report untranslated Turkish string count in app.js/presets.js/main.js/llm-host.js
for (const rel of ["src/ui/presets.js", "src/ui/app.js", "src/main.js", "src/llm-host.js"]) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
  const hits = [];
  lines.forEach((line, idx) => {
    if (/^\s*\/\//.test(line)) return;
    if (/\.log\(/.test(line)) return;
    if (/toLocaleLowerCase|toLocaleUpperCase|toLocaleDateString|toLocaleString|tr-TR/.test(line)) return;
    if (/["'`][^"'`]*[çğıöşüÇĞİÖŞÜ][^"'`]*["'`]/.test(line)) {
      hits.push(`${idx + 1}: ${line.trim()}`);
    }
  });
  if (hits.length) {
    console.log(`[JS TR REPORT] ${rel}: ${hits.length} lines with Turkish string literals`);
  } else {
    console.log(`[JS OK] ${rel}: 0 Turkish string literals`);
  }
}

if (errors > 0) {
  console.error(`\nFAILED with ${errors} error group(s).`);
  process.exit(1);
}
console.log("\nALL CHECKS PASSED.");
