"use strict";

(function () {
  const APP_LANGUAGES = [
    { code: "en", name: "English", recommended: "Recommended", other: "Other", native: "Native", online: "Online", onlineOffline: "Online + Offline", tag: "en-US" },
    { code: "tr", name: "Türkçe", recommended: "Önerilen", other: "Diğer", native: "Doğal", online: "Online", onlineOffline: "Online + Offline", tag: "tr-TR" },
    { code: "de", name: "Deutsch", recommended: "Empfohlen", other: "Andere", native: "Nativ", online: "Online", onlineOffline: "Online + Offline", tag: "de-DE" },
    { code: "es", name: "Español", recommended: "Recomendado", other: "Otro", native: "Nativo", online: "Online", onlineOffline: "Online + Offline", tag: "es-ES" },
    { code: "fr", name: "Français", recommended: "Recommandé", other: "Autre", native: "Natif", online: "Online", onlineOffline: "Online + Offline", tag: "fr-FR" },
    { code: "it", name: "Italiano", recommended: "Consigliato", other: "Altro", native: "Nativo", online: "Online", onlineOffline: "Online + Offline", tag: "it-IT" },
    { code: "pt", name: "Português", recommended: "Recomendado", other: "Outro", native: "Nativo", online: "Online", onlineOffline: "Online + Offline", tag: "pt-BR" },
    { code: "ru", name: "Русский", recommended: "Рекомендуется", other: "Другой", native: "Родной", online: "Online", onlineOffline: "Online + Offline", tag: "ru-RU" },
    { code: "zh-CN", name: "中文 (简体)", recommended: "推荐", other: "其他", native: "原生", online: "Online", onlineOffline: "Online + Offline", tag: "zh-CN" },
    { code: "ja", name: "日本語", recommended: "推奨", other: "その他", native: "ネイティブ", online: "Online", onlineOffline: "Online + Offline", tag: "ja-JP" },
    { code: "ko", name: "한국어", recommended: "권장", other: "기타", native: "원어", online: "Online", onlineOffline: "Online + Offline", tag: "ko-KR" },
  ];

  const CHAT_ONLINE_OFFLINE_LANGS = [
    { code: "tr", short: "TR", name: "Türkçe" },
    { code: "de", short: "DE", name: "Deutsch" },
    { code: "es", short: "ES", name: "Español" },
    { code: "fr", short: "FR", name: "Français" },
    { code: "it", short: "IT", name: "Italiano" },
    { code: "ru", short: "RU", name: "Русский" },
    { code: "zh-CN", short: "ZH", name: "中文 (简体)" },
  ];

  const CHAT_OTHER_ONLINE_LANGS = [
    { code: "pt", short: "PT", name: "Português" },
    { code: "ja", short: "JA", name: "日本語" },
    { code: "ko", short: "KO", name: "한국어" },
    { code: "ar", short: "AR", name: "العربية" },
    { code: "pl", short: "PL", name: "Polski" },
    { code: "nl", short: "NL", name: "Nederlands" },
    { code: "uk", short: "UK", name: "Українська" },
    { code: "vi", short: "VI", name: "Tiếng Việt" },
    { code: "hi", short: "HI", name: "हिन्दी" },
    { code: "id", short: "ID", name: "Bahasa Indonesia" },
  ];

  const STRINGS = (typeof window !== "undefined" && window.HeystLocales) ? window.HeystLocales : {};

  function getLangMeta(code) {
    return APP_LANGUAGES.find((l) => l.code === code) || APP_LANGUAGES[0];
  }

  function getLocaleTag(code) {
    return getLangMeta(code).tag || "en-US";
  }

  function interpolate(str, vars) {
    if (!vars || typeof vars !== "object") return str;
    return String(str).replace(/\{([a-zA-Z0-9_]+)\}/g, (m, k) => {
      return Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== undefined && vars[k] !== null
        ? String(vars[k])
        : m;
    });
  }

  function t(lang, key, varsOrFallback) {
    const dict = STRINGS[lang] || STRINGS.en || STRINGS.tr || {};
    const enDict = STRINGS.en || {};
    const trDict = STRINGS.tr || {};
    let raw = dict[key];
    if (raw === undefined || raw === "") raw = enDict[key];
    if (raw === undefined || raw === "") raw = trDict[key];
    if (raw === undefined || raw === "") {
      return typeof varsOrFallback === "string" ? varsOrFallback : key;
    }
    return interpolate(raw, typeof varsOrFallback === "object" ? varsOrFallback : null);
  }

  function applyTranslations(lang) {
    const safeLang = STRINGS[lang] ? lang : (STRINGS.en ? "en" : "tr");
    if (typeof document === "undefined") return;
    document.documentElement.setAttribute("lang", safeLang);
    for (const el of document.querySelectorAll("[data-i18n]")) {
      const k = el.getAttribute("data-i18n");
      if (k) el.textContent = t(safeLang, k, el.textContent);
    }
    for (const el of document.querySelectorAll("[data-i18n-html]")) {
      const k = el.getAttribute("data-i18n-html");
      if (k) el.innerHTML = t(safeLang, k, el.innerHTML);
    }
    for (const el of document.querySelectorAll("[data-i18n-placeholder]")) {
      const k = el.getAttribute("data-i18n-placeholder");
      if (k) el.setAttribute("placeholder", t(safeLang, k, el.getAttribute("placeholder") || ""));
    }
    for (const el of document.querySelectorAll("[data-i18n-title]")) {
      const k = el.getAttribute("data-i18n-title");
      if (k) el.setAttribute("title", t(safeLang, k, el.getAttribute("title") || ""));
    }
    for (const el of document.querySelectorAll("[data-i18n-aria]")) {
      const k = el.getAttribute("data-i18n-aria");
      if (k) el.setAttribute("aria-label", t(safeLang, k, el.getAttribute("aria-label") || ""));
    }
    for (const el of document.querySelectorAll("[data-i18n-label]")) {
      const k = el.getAttribute("data-i18n-label");
      if (k) el.setAttribute("label", t(safeLang, k, el.getAttribute("label") || ""));
    }
  }

  window.HeystI18n = {
    APP_LANGUAGES,
    CHAT_ONLINE_OFFLINE_LANGS,
    CHAT_OTHER_ONLINE_LANGS,
    STRINGS,
    getLangMeta,
    getLocaleTag,
    t,
    applyTranslations,
  };
})();
