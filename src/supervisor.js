"use strict";

const { spawn, execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const parentPid = Number(process.argv[2] || 0);
const jobGuardPath = process.argv[3] ? String(process.argv[3]) : "";

const slots = new Map(); // slotId -> { child, fd, logPath }
let shuttingDown = false;
let guardProc = null;
let guardReady = false;
const guardWaiters = new Map();

function isChildAlive(child) {
  return Boolean(child && child.pid && child.exitCode === null && child.signalCode === null);
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === "EPERM");
  }
}

function send(msg) {
  if (typeof process.send === "function" && process.connected) {
    try { process.send(msg); } catch {}
  }
}

function closeSlotFd(entry) {
  if (entry && entry.fd !== null && entry.fd !== undefined) {
    try { fs.closeSync(entry.fd); } catch {}
    entry.fd = null;
  }
}

function sendState() {
  const primary = slots.get("primary");
  const slotStates = {};
  for (const [sid, entry] of slots.entries()) {
    if (entry && isChildAlive(entry.child)) {
      slotStates[sid] = { running: true, pid: entry.child.pid };
    }
  }
  send({
    type: "state",
    llmRunning: Boolean(primary && isChildAlive(primary.child)),
    llmPid: primary && isChildAlive(primary.child) ? primary.child.pid : 0,
    slots: slotStates,
    jobGuardActive: guardReady,
  });
}

function killTreeSync(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } else {
      process.kill(pid, "SIGKILL");
    }
  } catch {}
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function initJobGuard() {
  if (!jobGuardPath || process.platform !== "win32" || !fs.existsSync(jobGuardPath)) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    try {
      guardProc = spawn(jobGuardPath, [String(parentPid || process.ppid || 0)], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
    } catch {
      guardProc = null;
      guardReady = false;
      return finish(false);
    }

    const timer = setTimeout(() => finish(guardReady), 2000);
    const rl = readline.createInterface({ input: guardProc.stdout });

    rl.on("line", (rawLine) => {
      const line = String(rawLine || "").trim();
      if (line === "READY") {
        guardReady = true;
        clearTimeout(timer);
        sendState();
        finish(true);
      } else if (line.startsWith("OK ") || line.startsWith("ERR ")) {
        const parts = line.split(" ");
        const pid = Number(parts[1] || 0);
        if (pid && guardWaiters.has(pid)) {
          const fn = guardWaiters.get(pid);
          guardWaiters.delete(pid);
          fn(line.startsWith("OK "));
        }
      } else if (line.startsWith("FATAL ")) {
        guardReady = false;
        clearTimeout(timer);
        finish(false);
      }
    });

    guardProc.on("error", () => {
      guardReady = false;
      guardProc = null;
      clearTimeout(timer);
      finish(false);
    });

    guardProc.on("exit", () => {
      guardReady = false;
      guardProc = null;
      for (const [, fn] of guardWaiters) fn(false);
      guardWaiters.clear();
      clearTimeout(timer);
      sendState();
      finish(false);
    });
  });
}

function assignToJobGuard(pid) {
  if (!guardReady || !guardProc || !guardProc.stdin || !pid) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      guardWaiters.delete(pid);
      resolve(false);
    }, 1500);
    guardWaiters.set(pid, (ok) => {
      clearTimeout(timer);
      resolve(ok);
    });
    try {
      guardProc.stdin.write(`ASSIGN ${pid}\n`);
    } catch {
      clearTimeout(timer);
      guardWaiters.delete(pid);
      resolve(false);
    }
  });
}

function closeJobGuard(command) {
  if (!guardProc || !guardProc.stdin) return;
  try {
    guardProc.stdin.write(`${command}\n`);
    guardProc.stdin.end();
  } catch {}
}

async function stopSlot(slotId = "primary", graceful = true) {
  const sid = String(slotId || "primary");
  const entry = slots.get(sid);
  if (entry && entry.child && entry.child.pid && isChildAlive(entry.child)) {
    const child = entry.child;
    if (graceful) {
      try { child.kill(); } catch {}
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline && isChildAlive(child)) {
        await sleep(100);
      }
    }
    if (isChildAlive(child)) {
      killTreeSync(child.pid);
    }
  }
  if (entry) {
    closeSlotFd(entry);
    slots.delete(sid);
  }
  sendState();
}

async function stopAllSlots(graceful = true) {
  const ids = [...slots.keys()];
  if (ids.length === 0) {
    sendState();
    return;
  }
  await Promise.all(ids.map((id) => stopSlot(id, graceful)));
}

async function startSlot(payload) {
  const slotId = String((payload && payload.slotId) || "primary");
  await stopSlot(slotId, true);
  fs.mkdirSync(path.dirname(payload.logPath), { recursive: true });
  const fd = fs.openSync(payload.logPath, "w");

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;

  const child = spawn(payload.exe, payload.args || [], {
    cwd: payload.cwd,
    env,
    stdio: ["ignore", fd, fd],
    windowsHide: true,
  });

  const entry = { child, fd, logPath: payload.logPath };
  slots.set(slotId, entry);
  if (child.pid) {
    await assignToJobGuard(child.pid);
  }

  child.on("error", (err) => {
    if (slots.get(slotId) === entry) {
      closeSlotFd(entry);
      slots.delete(slotId);
    }
    send({ type: "exit", slotId, code: -1, error: String(err.message || err) });
    sendState();
  });

  child.on("close", (code, signal) => {
    if (slots.get(slotId) === entry) {
      closeSlotFd(entry);
      slots.delete(slotId);
    }
    send({ type: "exit", slotId, code, signal });
    sendState();
  });

  sendState();
}

async function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  await stopAllSlots(true);
  closeJobGuard("QUIT");
  await sleep(150);
  process.exit(0);
}

function emergencyShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  closeJobGuard("KILLALL");
  for (const [, entry] of slots.entries()) {
    if (entry && entry.child && entry.child.pid && isChildAlive(entry.child)) {
      killTreeSync(entry.child.pid);
    }
    closeSlotFd(entry);
  }
  slots.clear();
  process.exit(0);
}

const guardInitPromise = initJobGuard();

process.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  try {
    if (msg.type === "ping") {
      await guardInitPromise;
      sendState();
      if (msg.reqId) send({ type: "ack", reqId: msg.reqId, ok: true });
    } else if (msg.type === "start-llm") {
      await guardInitPromise;
      await startSlot(msg.payload);
      if (msg.reqId) send({ type: "ack", reqId: msg.reqId, ok: true });
    } else if (msg.type === "stop-llm") {
      await stopSlot(msg.slotId || "primary", true);
      if (msg.reqId) send({ type: "ack", reqId: msg.reqId, ok: true });
    } else if (msg.type === "stop-all-llm") {
      await stopAllSlots(true);
      if (msg.reqId) send({ type: "ack", reqId: msg.reqId, ok: true });
    } else if (msg.type === "shutdown") {
      await gracefulShutdown();
    }
  } catch (err) {
    if (msg.reqId) {
      send({ type: "ack", reqId: msg.reqId, ok: false, error: String(err.message || err) });
    }
  }
});

process.stdin.resume();
process.stdin.on("end", emergencyShutdown);
process.stdin.on("close", emergencyShutdown);
process.on("disconnect", emergencyShutdown);
process.on("SIGINT", emergencyShutdown);
process.on("SIGTERM", emergencyShutdown);
process.on("uncaughtException", emergencyShutdown);

if (parentPid > 0) {
  setInterval(() => {
    if (!isPidAlive(parentPid)) emergencyShutdown();
  }, 500).unref();
}
