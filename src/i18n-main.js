"use strict";

const fs = require("fs");
const path = require("path");

const SUPPORTED_LANGS = ["en", "tr", "de", "es", "fr", "it", "pt", "ru", "zh-CN", "ja", "ko"];
const _cache = new Map();

function normalizeLang(lang) {
  const raw = String(lang || "").trim();
  if (!raw) return "en";
  if (SUPPORTED_LANGS.includes(raw)) return raw;
  const lower = raw.toLowerCase();
  if (lower.startsWith("zh")) return "zh-CN";
  const two = lower.slice(0, 2);
  if (SUPPORTED_LANGS.includes(two)) return two;
  return "en";
}

function loadLocale(lang) {
  const code = normalizeLang(lang);
  if (_cache.has(code)) return _cache.get(code);
  const filePath = path.join(__dirname, "ui", "locales", `${code}.js`);
  try {
    if (fs.existsSync(filePath)) {
      const data = require(filePath);
      if (data && typeof data === "object") {
        _cache.set(code, data);
        return data;
      }
    }
  } catch {}
  _cache.set(code, {});
  return {};
}

function interpolate(str, vars) {
  if (!vars || typeof vars !== "object") return str;
  return String(str).replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => {
    return Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== undefined && vars[k] !== null
      ? String(vars[k])
      : m;
  });
}

function tMain(lang, key, varsOrFallback) {
  const code = normalizeLang(lang);
  const dict = loadLocale(code);
  const enDict = code === "en" ? dict : loadLocale("en");
  const trDict = code === "tr" ? dict : loadLocale("tr");
  let raw = dict[key];
  if (raw === undefined || raw === "") raw = enDict[key];
  if (raw === undefined || raw === "") raw = trDict[key];
  if (raw === undefined || raw === "") {
    return typeof varsOrFallback === "string" ? varsOrFallback : key;
  }
  return interpolate(raw, typeof varsOrFallback === "object" ? varsOrFallback : null);
}

module.exports = {
  SUPPORTED_LANGS,
  normalizeLang,
  loadLocale,
  tMain,
};
