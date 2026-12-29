"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const https = require("https");
const path = require("path");
const { tMain } = require("./i18n-main");

const REPO = "RidvanTurgut/HeyST-Studio";
const SETUP_ASSET_NAME = "HeyST-Studio-Setup.exe";

function parseSemver(ver) {
  const clean = String(ver || "").trim().replace(/^v/i, "").split("-")[0];
  const parts = clean.split(".").map((n) => parseInt(n, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function httpsGetJson(url, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": "HeyST-Studio-Updater",
          Accept: "application/vnd.github+json",
        },
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          resolve(httpsGetJson(res.headers.location, timeoutMs));
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => {
          if (res.statusCode === 404) {
            resolve({ _notFound: true });
            return;
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`GitHub API HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error(tMain("en", "upd_timeout")));
    });
    req.on("error", reject);
  });
}

async function checkForUpdates(currentVersion) {
  const url = `https://api.github.com/repos/${REPO}/releases/latest`;
  try {
    const rel = await httpsGetJson(url, 10000);
    if (!rel || rel._notFound || !rel.tag_name) {
      return {
        ok: true,
        hasUpdate: false,
        currentVersion,
        latestVersion: currentVersion,
        message: tMain("en", "upd_no_release"),
      };
    }

    const latestVersion = String(rel.tag_name).replace(/^v/i, "");
    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0;
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const setupAsset =
      assets.find((a) => String(a.name || "").toLowerCase() === SETUP_ASSET_NAME.toLowerCase()) ||
      assets.find((a) => String(a.name || "").toLowerCase().endsWith("-setup.exe")) ||
      null;

    return {
      ok: true,
      hasUpdate,
      currentVersion,
      latestVersion,
      releaseName: rel.name || `v${latestVersion}`,
      releaseNotes: rel.body || "",
      releaseUrl: rel.html_url || `https://github.com/${REPO}/releases`,
      assetName: setupAsset ? setupAsset.name : "",
      assetUrl: setupAsset ? setupAsset.browser_download_url : "",
      assetSize: setupAsset ? Number(setupAsset.size || 0) : 0,
    };
  } catch (err) {
    return {
      ok: false,
      hasUpdate: false,
      currentVersion,
      error: err.message || String(err),
    };
  }
}

function downloadFileWithRedirects(url, destPath, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": "HeyST-Studio-Updater",
          Accept: "application/octet-stream",
        },
        timeout: 30000,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error(tMain("en", "upd_too_many_redirects")));
            return;
          }
          resolve(downloadFileWithRedirects(res.headers.location, destPath, onProgress, redirectsLeft - 1));
          return;
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(tMain("en", "upd_dl_http_err", { status: res.statusCode })));
          return;
        }

        const totalBytes = Number(res.headers["content-length"] || 0);
        let downloadedBytes = 0;
        let lastEmit = 0;
        const out = fs.createWriteStream(destPath);

        res.on("data", (chunk) => {
          downloadedBytes += chunk.length;
          const now = Date.now();
          if (onProgress && (now - lastEmit > 120 || downloadedBytes === totalBytes)) {
            lastEmit = now;
            const percent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress({ percent, downloadedBytes, totalBytes });
          }
        });

        out.on("finish", () => {
          out.close(() => resolve(destPath));
        });
        out.on("error", (err) => {
          try { fs.unlinkSync(destPath); } catch {}
          reject(err);
        });
        res.on("error", (err) => {
          out.destroy();
          try { fs.unlinkSync(destPath); } catch {}
          reject(err);
        });
        res.pipe(out);
      }
    );
    req.on("timeout", () => req.destroy(new Error(tMain("en", "upd_dl_timeout"))));
    req.on("error", reject);
  });
}

async function downloadUpdate(assetUrl, stagingDir, onProgress) {
  const updateDir = path.join(stagingDir, "update");
  fs.mkdirSync(updateDir, { recursive: true });
  const destPath = path.join(updateDir, SETUP_ASSET_NAME);
  await downloadFileWithRedirects(assetUrl, destPath, onProgress);
  return destPath;
}

function launchUpdaterAndQuit(installerPath, appRoot, onQuit) {
  const child = spawn(
    installerPath,
    ["--update-dir", appRoot, "--wait-pid", String(process.pid), "--relaunch"],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    }
  );
  child.unref();
  if (typeof onQuit === "function") {
    setTimeout(onQuit, 250);
  }
}

module.exports = {
  compareSemver,
  checkForUpdates,
  downloadUpdate,
  launchUpdaterAndQuit,
};
