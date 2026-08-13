import { readJson } from "./http/body.js";
import { json, noContent } from "./http/response.js";
import { createFullBackup } from "./storage/backup.js";

export function registerCoreRoutes(router, context) {
  const { storage, auth, platform, registry, config, events } = context;

  router.get("/api/health", () => ({ status: "ok", version: "0.1.0", database: "ready", modules: registry.manifests().length }), { auth: false });
  router.get("/api/platform/status", () => ({ initialized: storage.prepare("SELECT COUNT(*) AS count FROM platform_users").get().count > 0 }), { auth: false });

  router.post("/api/auth/login", async ({ req, res }) => {
    const input = await readJson(req);
    const result = auth.login(input.username, input.password);
    auth.setCookie(res, result.token, result.session.expiresAt);
    return platform.sessionView(result.session);
  }, { auth: false });

  router.post("/api/auth/logout", ({ req, res }) => {
    auth.logout(req);
    auth.clearCookie(res);
    noContent(res);
  });

  router.get("/api/session", ({ session }) => platform.sessionView(auth.sessionPayload(session.user, session.csrfToken, session.expiresAt)));
  router.get("/api/modules", ({ session }) => ({ modules: platform.moduleNavigation(session.user) }));

  router.get("/api/admin", () => platform.adminOverview(), { permission: "platform.settings.view" });
  router.put("/api/admin/organization", async ({ req, session, requestId }) => {
    platform.updateOrganization(await readJson(req), session.user, requestId);
    return { ok: true };
  }, { permission: "platform.settings.manage" });
  router.post("/api/admin/users", async ({ req, session, requestId }) => {
    const id = platform.createUser(await readJson(req), session.user, requestId);
    return { id };
  }, { permission: "platform.users.manage" });
  router.post("/api/admin/employees", async ({ req, session, requestId }) => {
    const id = platform.saveEmployee(await readJson(req), session.user, requestId);
    return { id };
  }, { permission: "platform.users.manage" });
  router.put("/api/admin/employees/:id", async ({ req, params, session, requestId }) => {
    const id = platform.saveEmployee(await readJson(req), session.user, requestId, params.id);
    return { id };
  }, { permission: "platform.users.manage" });
  router.put("/api/admin/sidebar-order", async ({ req, session, requestId }) => {
    platform.saveSidebarOrder(await readJson(req), session.user, requestId);
    return { ok: true };
  }, { permission: "platform.settings.manage" });
  router.post("/api/admin/backup", ({ session, requestId }) => {
    const file = createFullBackup(storage, config, "ui");
    context.audit.record({ actorUserId: session.user.id, action: "backup.created", moduleId: "platform", entityType: "backup", details: { file: file.split(/[\\/]/).pop() }, requestId });
    return { file: file.split(/[\\/]/).pop() };
  }, { permission: "platform.backup.manage" });
  router.post("/api/admin/events/dispatch", async () => ({ processed: await events.dispatchPending() }), { permission: "platform.settings.manage" });
}
