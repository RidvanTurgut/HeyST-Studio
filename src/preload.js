"use strict";

const { contextBridge, ipcRenderer } = require("electron");

function listen(channel, cb) {
  const handler = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("heyst", {
  // Pencere kontrolleri
  minimize: () => ipcRenderer.invoke("win:minimize"),
  toggleMaximize: () => ipcRenderer.invoke("win:toggle-maximize"),
  closeWindow: () => ipcRenderer.invoke("win:close"),
  getMaximized: () => ipcRenderer.invoke("win:get-maximized"),
  onMaximizedChange: (cb) => listen("win:maximized", cb),

  // Uygulama ve LLM
  getState: () => ipcRenderer.invoke("app:get-state"),
  saveConfig: (partial) => ipcRenderer.invoke("app:save-config", partial),
  startModel: (modelPath) => ipcRenderer.invoke("llm:start", modelPath),
  stopModel: () => ipcRenderer.invoke("llm:stop"),
  syncGroupSlots: (chatId) => ipcRenderer.invoke("llm:sync-group-slots", chatId),
  countTokens: (text) => ipcRenderer.invoke("llm:tokenize", text),
  onStateChange: (cb) => listen("app:state", cb),

  // Karakter & Sohbet deposu
  listCharacters: () => ipcRenderer.invoke("store:list-characters"),
  saveCharacter: (charObj) => ipcRenderer.invoke("store:save-character", charObj),
  deleteCharacter: (id) => ipcRenderer.invoke("store:delete-character", id),
  listChats: (charId) => ipcRenderer.invoke("store:list-chats", charId),
  getChat: (chatId) => ipcRenderer.invoke("store:get-chat", chatId),
  createChat: (charId, opts) => ipcRenderer.invoke("store:create-chat", charId, opts),
  createGroupChat: (opts) => ipcRenderer.invoke("store:create-group-chat", opts),
  updateGroupChat: (chatId, patch) => ipcRenderer.invoke("store:update-group-chat", chatId, patch),
  saveChat: (chat) => ipcRenderer.invoke("store:save-chat", chat),
  renameChat: (chatId, title) => ipcRenderer.invoke("store:rename-chat", chatId, title),
  deleteChat: (chatId) => ipcRenderer.invoke("store:delete-chat", chatId),
  branchChat: (chatId, upToIndex) => ipcRenderer.invoke("store:branch-chat", chatId, upToIndex),
  exportChat: (chatId) => ipcRenderer.invoke("store:export-chat", chatId),

  // Hazir Roleplay Paketleri
  listRoleplayPacks: () => ipcRenderer.invoke("packs:list"),
  installRoleplayPack: (opts) => ipcRenderer.invoke("packs:install", opts),
  savePackVisualOverride: (opts) => ipcRenderer.invoke("packs:save-visual-override", opts),
  resetPackVisualOverride: (opts) => ipcRenderer.invoke("packs:reset-visual-override", opts),
  savePackDefaultVisual: (opts) => ipcRenderer.invoke("packs:save-default-visual", opts),

  // Avatar, Arka Plan, Hazir Varliklar & SillyTavern Kart IO
  pickCharacterAvatar: () => ipcRenderer.invoke("char:pick-avatar"),
  listBuiltinAssets: () => ipcRenderer.invoke("assets:list-builtin"),
  pickImageData: (opts) => ipcRenderer.invoke("media:pick-image-data", opts),
  readBuiltinImageDataUrl: (opts) => ipcRenderer.invoke("media:read-builtin-data-url", opts),
  readAvatarDataUrl: (fileName) => ipcRenderer.invoke("avatar:read-data-url", fileName),
  saveAvatarPair: (opts) => ipcRenderer.invoke("avatar:save-pair", opts),
  pickBackgroundImage: () => ipcRenderer.invoke("bg:pick-image"),
  getBackgroundUrl: (fileName) => ipcRenderer.invoke("bg:get-url", fileName),
  importCardDialog: () => ipcRenderer.invoke("card:import-dialog"),
  pickParseCardDialog: () => ipcRenderer.invoke("card:pick-parse-dialog"),
  importParsedCard: (payload) => ipcRenderer.invoke("card:import-parsed", payload),
  importCardBuffer: (opts) => ipcRenderer.invoke("card:import-buffer", opts),
  exportCardDialog: (opts) => ipcRenderer.invoke("card:export-dialog", opts),

  // Personalalar
  listPersonas: () => ipcRenderer.invoke("persona:list"),
  savePersona: (personaObj) => ipcRenderer.invoke("persona:save", personaObj),
  deletePersona: (id) => ipcRenderer.invoke("persona:delete", id),
  setActivePersona: (id) => ipcRenderer.invoke("persona:set-active", id),
  pickPersonaAvatar: () => ipcRenderer.invoke("persona:pick-avatar"),

  // Lorebook / World Info
  listLoreEntries: (charId) => ipcRenderer.invoke("lore:list", charId),
  saveLoreEntry: (entry) => ipcRenderer.invoke("lore:save", entry),
  deleteLoreEntry: (id) => ipcRenderer.invoke("lore:delete", id),
  importLoreDialog: (charId) => ipcRenderer.invoke("lore:import-dialog", charId),
  importLoreEntries: (entries, charId) => ipcRenderer.invoke("lore:import-entries", entries, charId),
  exportLoreDialog: (charId) => ipcRenderer.invoke("lore:export-dialog", charId),

  // Ceviri
  translateText: (opts) => ipcRenderer.invoke("translate:text", opts),
  getLocalTranslatorStatus: (lang) => ipcRenderer.invoke("translate:local-status", lang),
  downloadLocalTranslator: (lang) => ipcRenderer.invoke("translate:local-download", lang),
  deleteLocalTranslator: (lang) => ipcRenderer.invoke("translate:local-delete", lang),
  onTranslateLocalProgress: (cb) => listen("translate:local-progress", cb),

  // Canli sohbet akisi
  sendChat: (payload) => ipcRenderer.invoke("chat:send", payload),
  abortChat: () => ipcRenderer.invoke("chat:abort"),
  summarizeChat: (payload) => ipcRenderer.invoke("chat:summarize", payload),
  onChatDelta: (cb) => listen("chat:delta", cb),
  onChatDone: (cb) => listen("chat:done", cb),
  onChatError: (cb) => listen("chat:error", cb),

  // CPU Yonetmen (Director) Modeli
  startDirector: (opts) => ipcRenderer.invoke("director:start", opts),
  stopDirector: () => ipcRenderer.invoke("director:stop"),
  getDirectorRecommendedModels: () => ipcRenderer.invoke("director:recommended-models"),
  recommendDirectorSettings: (modelPath) => ipcRenderer.invoke("director:recommend-settings", modelPath),
  routeGroupSpeakersDirector: (payload) => ipcRenderer.invoke("director:route-group", payload),
  autoSummarizeDirector: (payload) => ipcRenderer.invoke("director:auto-summarize", payload),
  generateSceneCueDirector: (payload) => ipcRenderer.invoke("director:scene-cue", payload),

  // GPU, Yerel Modeller & HF Kuyruk
  getGpuInfo: () => ipcRenderer.invoke("gpu:get-info"),
  listLocalModels: () => ipcRenderer.invoke("models:list-local"),
  getRecommendedModels: () => ipcRenderer.invoke("models:recommended"),
  downloadRecommendedModel: (opts) => ipcRenderer.invoke("models:download-recommended", opts),
  pickModelFile: () => ipcRenderer.invoke("models:pick-file"),
  pickModelsDir: () => ipcRenderer.invoke("models:pick-dir"),
  hfSearch: (q) => ipcRenderer.invoke("hf:search", q),
  hfListFiles: (repoId) => ipcRenderer.invoke("hf:list-files", repoId),

  // Model Profilleri & Tek Tik RTX Ayari
  getCurrentModelProfile: () => ipcRenderer.invoke("profile:get-current"),
  listModelProfiles: () => ipcRenderer.invoke("profile:list"),
  saveCurrentModelProfile: (payload) => ipcRenderer.invoke("profile:save-current", payload),
  resetCurrentModelProfile: () => ipcRenderer.invoke("profile:reset-current"),
  recommendModelSettings: (modelPath) => ipcRenderer.invoke("profile:recommend-settings", modelPath),

  // Moduler .stbak Yedekleme & Geri Yukleme
  getBackupStats: () => ipcRenderer.invoke("backup:stats"),
  createBackupDialog: (selectedModules) => ipcRenderer.invoke("backup:create-dialog", selectedModules),
  inspectBackupDialog: () => ipcRenderer.invoke("backup:inspect-dialog"),
  restoreBackup: (opts) => ipcRenderer.invoke("backup:restore", opts),
  openBackupsFolder: () => ipcRenderer.invoke("backup:open-folder"),
  getDownloadQueue: () => ipcRenderer.invoke("dl:get-queue"),
  enqueueDownload: (opts) => ipcRenderer.invoke("dl:enqueue", opts),
  pauseDownload: (id) => ipcRenderer.invoke("dl:pause", id),
  resumeDownload: (id) => ipcRenderer.invoke("dl:resume", id),
  cancelDownload: (id) => ipcRenderer.invoke("dl:cancel", id),
  onDownloadQueue: (cb) => listen("dl:queue", cb),
  onDownloadComplete: (cb) => listen("dl:complete", cb),

  // Loglar
  openLogs: () => ipcRenderer.invoke("logs:open"),
  openLogsFolder: () => ipcRenderer.invoke("logs:open-folder"),
  getLogs: () => ipcRenderer.invoke("logs:get"),

  // Otomatik Guncelleyici
  checkUpdates: () => ipcRenderer.invoke("updater:check"),
  downloadAndInstallUpdate: () => ipcRenderer.invoke("updater:download-and-install"),
  getUpdateStatus: () => ipcRenderer.invoke("updater:get-status"),
  onUpdateStatus: (cb) => listen("updater:status", cb),
});
