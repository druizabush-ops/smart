import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { manifest } from "./manifest.js";

const here = path.dirname(fileURLToPath(import.meta.url));
let legacy = null;

function loadLegacy(context) {
  if (legacy) return legacy;
  const dataDir = path.join(context.config.dataDir, "lab-monitor");
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.SMART_DATA_DIR = dataDir;
  process.env.SMART_DISABLE_MONITOR = "1";
  legacy = createRequire(import.meta.url)("./legacy/app/main.js");
  legacy.startMonitor();
  return legacy;
}

function isLoopback(req) {
  const address = String(req.socket?.remoteAddress || "");
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

export const labMonitorModule = {
  manifest,
  migrations: [],
  registerRoutes() {},
  publicServices: {},
  registerSubscriptions() {},
  async handleRequest(req, res, context) {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname !== "/lab-monitor-app" && !url.pathname.startsWith("/lab-monitor-app/")) return false;
    const session = context.auth.resolveSession(req);
    if ((!session || !context.permissions.has(session.user, "lab_monitor.view")) && !isLoopback(req)) {
      res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Требуется вход в SMART PO." }));
      return true;
    }
    const originalUrl = req.url;
    req.url = `${url.pathname.slice("/lab-monitor-app".length) || "/"}${url.search}`;
    await new Promise((resolve) => loadLegacy(context).app(req, res, resolve));
    req.url = originalUrl;
    if (!res.writableEnded) {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Ресурс лабораторного модуля не найден." }));
    }
    return true;
  },
  close() {
    legacy?.stopMonitor();
  }
};
