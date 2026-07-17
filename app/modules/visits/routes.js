import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/visits/overview", ({ url }) => service.overview(url.searchParams), { permission: "visits.view" });
  router.post("/api/modules/visits/sync", async ({ req, session, requestId }) => {
    return service.syncAll(await readJson(req), { user: session.user, requestId });
  }, { permission: "visits.sync" });
  router.post("/api/modules/visits/finance-probe", async ({ req, session, requestId }) => {
    return service.probeFinance(await readJson(req), { user: session.user, requestId });
  }, { permission: "visits.sync" });
}
