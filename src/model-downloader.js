"use strict";

const { execFile } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

const { isFile, isDir } = require("./paths");
const { tMain } = require("./i18n-main");

const USER_AGENT = "HeySTStudio/1.0";

function findNvidiaSmi() {
  const sysPath = "C:\\Windows\\System32\\nvidia-smi.exe";
  if (isFile(sysPath)) return sysPath;
  return "nvidia-smi";
}

function detectGpuVendor(name) {
  const n = String(name || "");
  if (/nvidia|geforce|rtx|gtx|quadro|tesla/i.test(n)) return "nvidia";
  if (/amd|radeon|rx\s*\d/i.test(n)) return "amd";
  if (/intel|arc\b|uhd|iris/i.test(n)) return "intel";
  return "other";
}

function isSoftwareRenderer(name) {
  return /swiftshader|llvmpipe|microsoft basic render|warp/i.test(String(name || ""));
}

function isLikelyDiscreteGpu(name) {
  return /rtx|gtx|quadro|tesla|radeon\s+rx|radeon\s+pro|arc\s+[ab]\d|firepro/i.test(String(name || ""));
}

function parseLlamaDeviceList(output, expectedPrefix = "") {
  const out = [];
  const prefixUpper = String(expectedPrefix || "").trim().toUpperCase();
  const re = /^\s*((?:CUDA|Vulkan)\d+)\s*:\s*(.+?)\s*\((\d+)\s*Mi?B(?:,\s*(\d+)\s*Mi?B\s*free)?\)/i;
  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const m = re.exec(rawLine);
    if (!m) continue;
    const id = m[1];
    if (prefixUpper && !id.toUpperCase().startsWith(prefixUpper)) continue;
    const name = m[2].trim();
    if (!name || isSoftwareRenderer(name)) continue;
    const totalMb = Number.parseInt(m[3], 10) || 0;
    const freeMb = m[4] ? Number.parseInt(m[4], 10) || 0 : totalMb;
    const backend = id.toUpperCase().startsWith("CUDA") ? "cuda" : "vulkan";
    out.push({
      backend,
      id,
      name,
      vendor: detectGpuVendor(name),
      totalMb,
      freeMb,
    });
  }
  return out;
}

function probeLlamaDevices(exePath, expectedPrefix = "") {
  return new Promise((resolve) => {
    if (!exePath || !isFile(exePath)) return resolve([]);
    execFile(
      exePath,
      ["--list-devices"],
      { cwd: path.dirname(exePath), windowsHide: true, timeout: 4500 },
      (err, stdout, stderr) => {
        if (err && !stdout && !stderr) return resolve([]);
        const combined = `${String(stdout || "")}\n${String(stderr || "")}`;
        resolve(parseLlamaDeviceList(combined, expectedPrefix));
      }
    );
  });
}

function probeNvidiaSmiDevices() {
  return new Promise((resolve) => {
    execFile(
      findNvidiaSmi(),
      ["--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"],
      { windowsHide: true, timeout: 3000 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        const lines = String(stdout).trim().split(/\r?\n/).filter(Boolean);
        const devices = [];
        lines.forEach((line, idx) => {
          const parts = line.split(",").map((p) => p.trim());
          const name = parts[0] || "";
          const totalMb = Number.parseInt(parts[1], 10) || 0;
          const freeMb = Number.parseInt(parts[2], 10) || 0;
          if (!name || totalMb <= 0) return;
          devices.push({
            backend: "cuda",
            id: `CUDA${idx}`,
            name,
            vendor: detectGpuVendor(name),
            totalMb,
            freeMb,
          });
        });
        resolve(devices);
      }
    );
  });
}

function pickBestDevice(devices) {
  if (!Array.isArray(devices) || devices.length === 0) return null;
  const sorted = [...devices].sort((a, b) => {
    const aDisc = isLikelyDiscreteGpu(a.name) && a.totalMb >= 2048 ? 1 : 0;
    const bDisc = isLikelyDiscreteGpu(b.name) && b.totalMb >= 2048 ? 1 : 0;
    if (aDisc !== bDisc) return bDisc - aDisc;
    return (b.totalMb || 0) - (a.totalMb || 0);
  });
  return sorted[0];
}

async function getGpuInfo(engineBackends = null) {
  const b = engineBackends || {};
  const availableBackends = {
    cuda: Boolean(b.cuda),
    vulkan: Boolean(b.vulkan),
    cpu: Boolean(b.cpu),
  };

  if (process.platform !== "win32") {
    return {
      detected: false,
      name: "",
      vendor: "none",
      totalMb: 0,
      freeMb: 0,
      recommendedBackend: "cpu",
      primaryDeviceId: "",
      cudaDevice: null,
      vulkanDevice: null,
      devices: [],
      availableBackends,
      hasCudaDevice: false,
      hasVulkanDevice: false,
    };
  }

  const [smiDevices, vulkanDevices] = await Promise.all([
    probeNvidiaSmiDevices(),
    b.vulkan ? probeLlamaDevices(b.vulkan, "Vulkan") : Promise.resolve([]),
  ]);

  let cudaDevices = smiDevices;
  if (cudaDevices.length === 0 && b.cuda) {
    cudaDevices = await probeLlamaDevices(b.cuda, "CUDA");
  }

  const bestCuda = pickBestDevice(cudaDevices);
  const bestVulkan = pickBestDevice(vulkanDevices);

  let recommendedBackend = "cpu";
  if (availableBackends.cuda && bestCuda) {
    recommendedBackend = "cuda";
  } else if (availableBackends.vulkan && bestVulkan) {
    recommendedBackend = "vulkan";
  }

  const primary = recommendedBackend === "cuda" ? bestCuda : (bestVulkan || bestCuda || null);

  return {
    detected: Boolean(primary && primary.totalMb > 0),
    name: primary ? primary.name : "",
    vendor: primary ? primary.vendor : "none",
    totalMb: primary ? primary.totalMb : 0,
    freeMb: primary ? primary.freeMb : 0,
    recommendedBackend,
    primaryDeviceId: primary ? primary.id : "",
    cudaDevice: bestCuda,
    vulkanDevice: bestVulkan,
    devices: [...cudaDevices, ...vulkanDevices],
    availableBackends,
    hasCudaDevice: Boolean(bestCuda),
    hasVulkanDevice: Boolean(bestVulkan),
  };
}

function computeVramFit(fileBytes, totalVramMb, lang = "en") {
  if (!totalVramMb || !fileBytes) return { level: "unknown", label: tMain(lang, "vram_fit_unknown") };
  const fileMb = fileBytes / (1024 * 1024);
  const ratio = fileMb / totalVramMb;
  if (ratio <= 0.72) return { level: "good", label: tMain(lang, "vram_fit_good") };
  if (ratio <= 0.88) return { level: "tight", label: tMain(lang, "vram_fit_tight") };
  return { level: "over", label: tMain(lang, "vram_fit_over") };
}

function listLocalModels(modelsDir, appRoot) {
  const results = [];
  if (!isDir(modelsDir)) return results;
  try {
    for (const entry of fs.readdirSync(modelsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".gguf")) {
        const full = path.join(modelsDir, entry.name);
        const stat = fs.statSync(full);
        const rel = path.relative(appRoot, full);
        const storedPath = !rel.startsWith("..") && !path.isAbsolute(rel)
          ? rel.replace(/\\/g, "/")
          : full;
        results.push({ name: entry.name, path: storedPath, size: stat.size });
      }
    }
  } catch {}
  results.sort((a, b) => a.name.localeCompare(b.name));
  return results;
}

async function searchHuggingFace(query) {
  const q = String(query || "").trim();
  const params = new URLSearchParams({
    filter: "gguf",
    sort: "downloads",
    direction: "-1",
    limit: "18",
  });
  if (q) params.set("search", q);

  const res = await fetch(`https://huggingface.co/api/models?${params.toString()}`, {
    headers: { "User-Agent": USER_AGENT },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(tMain("en", "dl_hf_search_err", { status: res.status }));

  const items = await res.json();
  if (!Array.isArray(items)) return [];

  return items
    .filter((m) => m && m.id && !m.gated && !m.private)
    .map((m) => ({
      id: m.id,
      downloads: Number(m.downloads || 0),
      likes: Number(m.likes || 0),
    }));
}

async function listRepoGgufFiles(repoId, totalVramMb = 0) {
  const cleanId = String(repoId || "").trim().replace(/^https?:\/\/huggingface\.co\//i, "").replace(/\/+$/, "");
  if (!cleanId.includes("/")) {
    throw new Error(tMain("en", "dl_invalid_repo"));
  }

  const res = await fetch(`https://huggingface.co/api/models/${cleanId}/tree/main?recursive=true`, {
    headers: { "User-Agent": USER_AGENT },
    redirect: "follow",
  });
  if (!res.ok) {
    throw new Error(tMain("en", "dl_repo_files_err", { status: res.status }));
  }

  const tree = await res.json();
  if (!Array.isArray(tree)) return [];

  const files = [];
  for (const item of tree) {
    if (!item || item.type !== "file" || !item.path) continue;
    if (!String(item.path).toLowerCase().endsWith(".gguf")) continue;

    const baseName = path.basename(item.path);
    const isMmproj = /mmproj/i.test(baseName);
    const size = Number((item.lfs && item.lfs.size) || item.size || 0);
    const sha256 = item.lfs && item.lfs.oid && /^[a-f0-9]{64}$/i.test(item.lfs.oid)
      ? item.lfs.oid.toLowerCase()
      : "";
    const encodedPath = item.path.split("/").map(encodeURIComponent).join("/");

    files.push({
      repoId: cleanId,
      filePath: item.path,
      fileName: baseName,
      size,
      sha256,
      isMmproj,
      fit: isMmproj ? { level: "mmproj", label: tMain("en", "vram_fit_mmproj") } : computeVramFit(size, totalVramMb),
      url: `https://huggingface.co/${cleanId}/resolve/main/${encodedPath}?download=true`,
    });
  }

  files.sort((a, b) => {
    if (a.isMmproj !== b.isMmproj) return a.isMmproj ? 1 : -1;
    return a.size - b.size;
  });

  return files;
}

function sha256File(filePath, signal) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const rs = fs.createReadStream(filePath);
    const onAbort = () => {
      rs.destroy();
      reject(new Error("ABORTED"));
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    rs.on("data", (chunk) => hash.update(chunk));
    rs.on("error", (err) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    rs.on("end", () => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve(hash.digest("hex"));
    });
  });
}

function closeWriteStream(ws) {
  return new Promise((resolve) => {
    if (!ws || ws.closed || ws.destroyed) return resolve();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, 1500);
    ws.once("close", () => {
      clearTimeout(timer);
      done();
    });
    try {
      ws.end();
      ws.destroy();
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}

function unlinkSafe(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

async function moveFileSafe(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      await fs.promises.copyFile(src, dest);
      await fs.promises.unlink(src);
    } else {
      throw err;
    }
  }
}

function extractSafeFileName(rawUrl, preferredName) {
  const fromUrl = (() => {
    try {
      const u = new URL(rawUrl);
      return decodeURIComponent(path.basename(u.pathname));
    } catch {
      return "model.gguf";
    }
  })();
  let safeName = String(preferredName || fromUrl || "model.gguf").replace(/[<>:"/\\|?*]+/g, "_");
  if (!safeName.toLowerCase().endsWith(".gguf")) safeName += ".gguf";
  return safeName;
}

class ModelDownloader {
  constructor(paths, logger, callbacks = {}) {
    this.paths = paths;
    this.log = typeof logger === "function" ? logger : () => {};
    this.onUpdate = typeof callbacks.onUpdate === "function" ? callbacks.onUpdate : () => {};
    this.onComplete = typeof callbacks.onComplete === "function" ? callbacks.onComplete : () => {};

    this.queue = [];
    this.activeItem = null;
    this.abortController = null;
    this.abortReason = null;
    this.pumping = false;
    this.seq = 1;
  }

  getSnapshot() {
    let queuePos = 0;
    return this.queue.map((item) => {
      if (item.status === "queued") queuePos += 1;
      return {
        id: item.id,
        repoId: item.repoId,
        fileName: item.fileName,
        url: item.url,
        status: item.status,
        queueIndex: item.status === "queued" ? queuePos : 0,
        downloaded: item.downloaded,
        total: item.total,
        percent: item.percent,
        speedBps: item.speedBps,
        error: item.error || "",
      };
    });
  }

  _emit() {
    this.onUpdate(this.getSnapshot());
  }

  enqueue(opts) {
    const rawUrl = String((opts && opts.url) || "").trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      return { ok: false, error: "Gecerli bir http/https .gguf baglantisi gerekli." };
    }

    const safeName = extractSafeFileName(rawUrl, opts.fileName);
    const targetDir = opts.targetDir || this.paths.modelsDir;
    fs.mkdirSync(targetDir, { recursive: true });
    const finalPath = path.join(targetDir, safeName);
    const expectedSize = Number(opts.expectedSize || 0);

    if (isFile(finalPath)) {
      const existingFinal = fs.statSync(finalPath).size;
      if (!expectedSize || existingFinal === expectedSize) {
        return { ok: true, alreadyExists: true, filePath: finalPath, fileName: safeName };
      }
    }

    const existing = this.queue.find(
      (q) => q.fileName.toLowerCase() === safeName.toLowerCase() || q.url === rawUrl
    );
    if (existing) {
      if (existing.status === "paused" || existing.status === "error") {
        existing.status = "queued";
        existing.error = "";
        this._emit();
        this._pump();
        return { ok: true, resumed: true, id: existing.id, fileName: existing.fileName };
      }
      return { ok: true, alreadyQueued: true, id: existing.id, fileName: existing.fileName };
    }

    const partDir = path.join(this.paths.stagingDir, "downloads");
    fs.mkdirSync(partDir, { recursive: true });
    const partPath = path.join(partDir, `${safeName}.part`);
    const existingPart = isFile(partPath) ? fs.statSync(partPath).size : 0;

    const item = {
      id: `dl_${Date.now()}_${this.seq++}`,
      repoId: String(opts.repoId || "").trim(),
      fileName: safeName,
      url: rawUrl,
      targetDir,
      finalPath,
      partPath,
      expectedSize,
      sha256: String(opts.sha256 || "").trim(),
      status: "queued",
      downloaded: existingPart,
      total: expectedSize,
      percent: expectedSize > 0 ? Math.min(99, Math.round((existingPart / expectedSize) * 100)) : 0,
      speedBps: 0,
      error: "",
    };

    this.queue.push(item);
    this.log(`Model kuyruga eklendi: ${safeName}`);
    this._emit();
    this._pump();

    return { ok: true, id: item.id, fileName: safeName };
  }

  pause(id) {
    const item = this.queue.find((q) => q.id === id);
    if (!item) return { ok: false, error: "Oge bulunamadi." };
    if (this.activeItem && this.activeItem.id === id) {
      if (item.status === "verifying") {
        return { ok: false, error: "SHA-256 dogrulamasi duraklatilamaz." };
      }
      this.abortReason = "pause";
      if (this.abortController) {
        try { this.abortController.abort(); } catch {}
      }
      return { ok: true };
    }
    if (item.status === "queued") {
      item.status = "paused";
      item.speedBps = 0;
      this._emit();
    }
    return { ok: true };
  }

  resume(id) {
    const item = this.queue.find((q) => q.id === id);
    if (!item) return { ok: false, error: "Oge bulunamadi." };
    if (item.status === "paused" || item.status === "error") {
      item.status = "queued";
      item.error = "";
      this._emit();
      this._pump();
    }
    return { ok: true };
  }

  cancel(id) {
    const idx = this.queue.findIndex((q) => q.id === id);
    if (idx < 0) return { ok: false, error: "Oge bulunamadi." };
    const item = this.queue[idx];
    if (this.activeItem && this.activeItem.id === id) {
      this.abortReason = "cancel";
      if (this.abortController) {
        try { this.abortController.abort(); } catch {}
      }
      return { ok: true };
    }
    unlinkSafe(item.partPath);
    this.queue.splice(idx, 1);
    this.log(`Indirme iptal edildi: ${item.fileName}`);
    this._emit();
    return { ok: true };
  }

  shutdown() {
    this.abortReason = "shutdown";
    if (this.abortController) {
      try { this.abortController.abort(); } catch {}
    }
  }

  async _pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (true) {
        const next = this.queue.find((q) => q.status === "queued");
        if (!next) break;
        await this._runItem(next);
        if (this.abortReason === "shutdown") break;
      }
    } finally {
      this.pumping = false;
      this._emit();
    }
  }

  async _runItem(item) {
    this.activeItem = item;
    this.abortController = new AbortController();
    this.abortReason = null;
    const signal = this.abortController.signal;

    item.status = "downloading";
    item.error = "";
    item.speedBps = 0;
    this._emit();

    let ws = null;

    try {
      let existingBytes = isFile(item.partPath) ? fs.statSync(item.partPath).size : 0;
      const headers = { "User-Agent": USER_AGENT };
      if (existingBytes > 0) headers.Range = `bytes=${existingBytes}-`;

      let res = await fetch(item.url, { headers, redirect: "follow", signal });
      if (res.status === 416) {
        unlinkSafe(item.partPath);
        existingBytes = 0;
        res = await fetch(item.url, { headers: { "User-Agent": USER_AGENT }, redirect: "follow", signal });
      }
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

      const isResume = res.status === 206 && existingBytes > 0;
      let downloaded = isResume ? existingBytes : 0;
      const contentLen = Number(res.headers.get("content-length") || 0);
      let total = item.expectedSize;
      if (isResume) {
        const cr = res.headers.get("content-range") || "";
        const m = cr.match(/\/(\d+)$/);
        total = m ? Number(m[1]) : downloaded + contentLen;
      } else if (contentLen > 0) {
        total = contentLen;
      }

      item.downloaded = downloaded;
      item.total = total;
      item.percent = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
      this._emit();

      ws = fs.createWriteStream(item.partPath, { flags: isResume ? "a" : "w" });
      const rs = Readable.fromWeb(res.body);

      let lastTime = Date.now();
      let lastBytes = downloaded;

      await new Promise((resolve, reject) => {
        const onAbort = () => {
          rs.destroy();
          reject(new Error("ABORTED"));
        };
        signal.addEventListener("abort", onAbort, { once: true });

        rs.on("data", (chunk) => {
          downloaded += chunk.length;
          item.downloaded = downloaded;
          const now = Date.now();
          if (now - lastTime >= 250) {
            const elapsedSec = Math.max(0.1, (now - lastTime) / 1000);
            item.speedBps = (downloaded - lastBytes) / elapsedSec;
            item.percent = total > 0 ? Math.min(99, Math.round((downloaded / total) * 100)) : 0;
            lastTime = now;
            lastBytes = downloaded;
            this._emit();
          }
        });
        rs.on("error", (err) => { signal.removeEventListener("abort", onAbort); reject(err); });
        ws.on("error", (err) => { signal.removeEventListener("abort", onAbort); rs.destroy(); reject(err); });
        ws.on("finish", () => { signal.removeEventListener("abort", onAbort); resolve(); });
        rs.pipe(ws);
      });

      await closeWriteStream(ws);
      ws = null;

      if (item.expectedSize > 0) {
        const actualSize = fs.statSync(item.partPath).size;
        if (actualSize !== item.expectedSize) {
          throw new Error(`Dosya boyutu uyusmuyor (${actualSize}/${item.expectedSize}).`);
        }
      }

      if (item.sha256 && /^[a-f0-9]{64}$/i.test(item.sha256)) {
        item.status = "verifying";
        item.speedBps = 0;
        item.percent = 99;
        this._emit();

        const actualHash = await sha256File(item.partPath, signal);
        if (actualHash !== item.sha256.toLowerCase()) {
          unlinkSafe(item.partPath);
          throw new Error("SHA-256 dogrulamasi basarisiz oldu.");
        }
      }

      await moveFileSafe(item.partPath, item.finalPath);
      this.log(`Model indirildi: ${item.finalPath}`);

      const doneIdx = this.queue.findIndex((q) => q.id === item.id);
      if (doneIdx >= 0) this.queue.splice(doneIdx, 1);

      this.onComplete({
        id: item.id,
        repoId: item.repoId,
        fileName: item.fileName,
        filePath: item.finalPath,
        size: item.total || item.downloaded,
      });
    } catch (err) {
      if (ws) {
        await closeWriteStream(ws);
        ws = null;
      }
      const reason = this.abortReason;
      if (reason === "pause" || reason === "shutdown") {
        item.status = "paused";
        item.speedBps = 0;
        if (isFile(item.partPath)) {
          item.downloaded = fs.statSync(item.partPath).size;
          if (item.total > 0) item.percent = Math.min(99, Math.round((item.downloaded / item.total) * 100));
        }
      } else if (reason === "cancel") {
        unlinkSafe(item.partPath);
        const idx = this.queue.findIndex((q) => q.id === item.id);
        if (idx >= 0) this.queue.splice(idx, 1);
      } else {
        item.status = "error";
        item.speedBps = 0;
        item.error = String(err.message || err);
        this.log(`Indirme hatasi (${item.fileName}): ${item.error}`);
      }
    } finally {
      this.activeItem = null;
      this.abortController = null;
      if (this.abortReason !== "shutdown") this.abortReason = null;
      this._emit();
    }
  }
}

module.exports = {
  getGpuInfo,
  parseLlamaDeviceList,
  pickBestDevice,
  computeVramFit,
  listLocalModels,
  searchHuggingFace,
  listRepoGgufFiles,
  ModelDownloader,
};
