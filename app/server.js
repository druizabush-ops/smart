import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./core/config.js";
import { log } from "./core/logger.js";
import { Storage } from "./core/storage/database.js";
import { startDailyBackups } from "./core/storage/backup.js";
import { coreMigrations, runMigrations, seedPlatform } from "./core/storage/migrations.js";
import { PermissionService } from "./core/permissions.js";
import { AuthService } from "./core/auth/service.js";
import { AuditService } from "./core/audit/service.js";
import { EventBus } from "./core/events/bus.js";
import { ModuleRegistry } from "./core/module_registry.js";
import { PlatformService } from "./core/platform_service.js";
import { Router } from "./core/http/router.js";
import { registerCoreRoutes } from "./core/routes.js";
import { exampleModule } from "./modules/example/module.js";
import { administratorsModule } from "./modules/administrators/module.js";
import { nursesModule } from "./modules/nurses/module.js";
import { renovatioModule } from "./modules/renovatio/module.js";
import { visitsModule } from "./modules/visits/module.js";
import { financesModule } from "./modules/finances/module.js";
import { labMonitorModule } from "./modules/lab_monitor/module.js";
import { spravkiModule } from "./modules/spravki/module.js";
import { dentalMonitorModule } from "./modules/dental_monitor/module.js";
import { doctorProfitabilityModule } from "./modules/doctor_profitability/module.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };

export function createApplication(overrides = {}) {
  const config = loadConfig(overrides);
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const storage = new Storage(config.databasePath);
  runMigrations(storage, "platform", coreMigrations);
  seedPlatform(storage);

  const registry = new ModuleRegistry([renovatioModule, visitsModule, financesModule, spravkiModule, dentalMonitorModule, labMonitorModule, administratorsModule, nursesModule, doctorProfitabilityModule, exampleModule]);
  for (const module of registry.modules) runMigrations(storage, module.manifest.id, module.migrations || []);

  const permissions = new PermissionService(storage);
  const audit = new AuditService(storage);
  const events = new EventBus(storage);
  const auth = new AuthService(storage, config, permissions);
  const platform = new PlatformService({ storage, permissions, registry, audit });
  platform.seedAdminPermissions();
  platform.ensureDefaultSuperAdmin();
  const router = new Router({ auth, permissions, config });
  const context = { config, storage, permissions, auth, audit, events, registry, platform };
  registerCoreRoutes(router, context);
  registry.registerRoutes(router, context);
  registry.registerSubscriptions(events, context);
  auth.purgeExpired();
  const stopBackups = config.environment === "test" ? () => {} : startDailyBackups(storage, config, {
    onSuccess: (file) => audit.record({ action: "backup.daily_created", moduleId: "platform", entityType: "backup",
      details: { file: path.basename(file) } }),
    onError: (error) => { log("error", "daily_backup_failed", { error: error?.message || String(error) });
      audit.record({ action: "backup.daily_failed", moduleId: "platform", entityType: "backup",
        details: { error: String(error?.message || error).slice(0, 500) } }); }
  });

  const server = http.createServer(async (req, res) => {
    if (await router.handle(req, res)) return;
    if (await registry.handleRequest(req, res, context)) return;
    serveStatic(req, res);
  });
  return { server, context, close: () => { stopBackups(); for (const module of registry.modules) module.close?.(); storage.close(); } };
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  let file;
  if (url.pathname.startsWith("/static/")) file = path.join(here, "core", "ui", url.pathname);
  else if (url.pathname.startsWith("/modules/")) file = path.join(here, url.pathname);
  else if (!url.pathname.startsWith("/api/")) file = path.join(here, "core", "ui", "templates", "base.html");
  if (!file) return sendNotFound(res);

  const allowedRoots = [path.join(here, "core", "ui"), path.join(here, "modules")];
  const resolved = path.resolve(file);
  if (!allowedRoots.some((root) => resolved.startsWith(path.resolve(root) + path.sep)) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) return sendNotFound(res);
  const body = fs.readFileSync(resolved);
  res.writeHead(200, { "content-type": MIME[path.extname(resolved)] || "application/octet-stream", "content-length": body.length, "x-content-type-options": "nosniff" });
  res.end(body);
}

function sendNotFound(res) {
  const body = JSON.stringify({ error: { code: "NOT_FOUND", message: "Ресурс не найден." } });
  res.writeHead(404, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createApplication();
  app.server.listen(app.context.config.port, app.context.config.host, () => {
    log("info", "server_started", { host: app.context.config.host, port: app.context.config.port, dataDir: app.context.config.dataDir });
  });
  const shutdown = () => app.server.close(() => { app.close(); process.exit(0); });
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
