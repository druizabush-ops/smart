import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/dental-monitor/overview", ({ url }) => service.overview(url.searchParams),
    { permission: "dental_monitor.view" });
  router.post("/api/modules/dental-monitor/sync", async ({ req, session, requestId }) =>
    service.sync(await readJson(req), { user: session.user, requestId }),
  { permission: "dental_monitor.sync" });
  router.put("/api/modules/dental-monitor/settings", async ({ req, session, requestId }) =>
    service.saveSettings(await readJson(req), { user: session.user, requestId }),
  { permission: "dental_monitor.manage" });
  router.put("/api/modules/dental-monitor/patients/:id/followup", async ({ req, params, session, requestId }) =>
    service.saveFollowup(params.id, await readJson(req), { user: session.user, requestId }),
  { permission: "dental_monitor.manage" });
}
