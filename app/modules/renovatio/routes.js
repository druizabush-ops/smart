import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/renovatio/overview", () => service.overview(), { permission: "renovatio.view" });
  router.put("/api/modules/renovatio/settings", async ({ req, session, requestId }) => {
    service.saveSettings(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "renovatio.manage" });
  router.post("/api/modules/renovatio/sync-users", async ({ session, requestId }) => {
    return service.syncUsers({ user: session.user, requestId });
  }, { permission: "renovatio.manage" });
  router.put("/api/modules/renovatio/employee-link", async ({ req, session, requestId }) => {
    service.saveEmployeeLink(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "renovatio.link" });
}
