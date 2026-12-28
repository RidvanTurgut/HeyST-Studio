"use strict";

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const UNPACKED_DIR = path.join(ROOT, "dist", "win-unpacked");
const STUB_EXE = path.join(ROOT, "bin", "heyst-setup.exe");
const UNINSTALL_EXE = path.join(ROOT, "bin", "Uninstall.exe");
const TEMP_ZIP = path.join(ROOT, "dist", "_heyst-payload.zip");
const OUT_SETUP_EXE = path.join(ROOT, "dist", "HeyST-Studio-Setup.exe");
const MAGIC = Buffer.from("HEYSTSFX", "ascii");

function ensureExists(filePath, label) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`${label} bulunamadi: ${filePath}`);
  }
}

function appendFileStream(srcPath, destFd) {
  const bufSize = 1024 * 1024;
  const buf = Buffer.allocUnsafe(bufSize);
  const srcFd = fs.openSync(srcPath, "r");
  let total = 0;
  try {
    while (true) {
      const bytesRead = fs.readSync(srcFd, buf, 0, bufSize, null);
      if (bytesRead <= 0) break;
      let offset = 0;
      while (offset < bytesRead) {
        offset += fs.writeSync(destFd, buf, offset, bytesRead - offset);
      }
      total += bytesRead;
    }
  } finally {
    fs.closeSync(srcFd);
  }
  return total;
}

function buildPayloadZip() {
  if (fs.existsSync(TEMP_ZIP)) fs.unlinkSync(TEMP_ZIP);
  console.log("[build-setup] Paketleniyor:", UNPACKED_DIR);
  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `[System.IO.Compression.ZipFile]::CreateFromDirectory('${UNPACKED_DIR.replace(/'/g, "''")}', '${TEMP_ZIP.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Optimal, $false)`,
  ].join("; ");
  execFileSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
    stdio: "inherit",
    windowsHide: true,
  });
}

function main() {
  ensureExists(UNPACKED_DIR, "dist/win-unpacked");
  ensureExists(STUB_EXE, "bin/heyst-setup.exe");
  ensureExists(UNINSTALL_EXE, "bin/Uninstall.exe");

  // Uninstall.exe'yi paket kokune kopyala
  const bundledUninstall = path.join(UNPACKED_DIR, "Uninstall.exe");
  fs.copyFileSync(UNINSTALL_EXE, bundledUninstall);

  buildPayloadZip();
  ensureExists(TEMP_ZIP, "Gecici ZIP");

  if (fs.existsSync(OUT_SETUP_EXE)) fs.unlinkSync(OUT_SETUP_EXE);

  const destFd = fs.openSync(OUT_SETUP_EXE, "w");
  try {
    const zipOffset = appendFileStream(STUB_EXE, destFd);
    const zipLength = appendFileStream(TEMP_ZIP, destFd);

    const footer = Buffer.alloc(24);
    MAGIC.copy(footer, 0);
    footer.writeBigUInt64LE(BigInt(zipOffset), 8);
    footer.writeBigUInt64LE(BigInt(zipLength), 16);
    fs.writeSync(destFd, footer, 0, footer.length);

    console.log(
      `[build-setup] Hazir: ${OUT_SETUP_EXE} (${((zipOffset + zipLength + 24) / (1024 * 1024)).toFixed(1)} MB)`
    );
  } finally {
    fs.closeSync(destFd);
    if (fs.existsSync(TEMP_ZIP)) fs.unlinkSync(TEMP_ZIP);
  }
}

main();
