import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/finances/overview", ({ url }) => service.overview(url.searchParams), { permission: "finances.view" });
  router.post("/api/modules/finances/sync", async ({ req, session, requestId }) => {
    return service.sync(await readJson(req), { user: session.user, requestId });
  }, { permission: "finances.sync" });
}
