import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/spravki/bootstrap", ({ session }) => service.bootstrap(session.user), { permission: "spravki.view" });
  router.get("/api/modules/spravki/requests/:id", ({ params, session }) => service.details(Number(params.id), session.user), { permission: "spravki.view" });
  router.post("/api/modules/spravki/sync", async ({ req, session, requestId }) => service.syncFromMis(await readJson(req), { user: session.user, requestId }), { permission: "spravki.sync" });
  router.put("/api/modules/spravki/requests/:id/reception", async ({ req, params, session, requestId }) =>
    service.saveReception(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.put("/api/modules/spravki/requests/:id/workflow", async ({ req, params, session, requestId }) =>
    service.workflow(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.view" });
  router.post("/api/modules/spravki/requests/:id/documents", async ({ req, params, session, requestId }) =>
    service.addDocument(Number(params.id), await readJson(req, { limit: 14 * 1024 * 1024 }), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.get("/api/modules/spravki/documents/:id", ({ params, session, res }) => service.downloadDocument(Number(params.id), session.user, res), { permission: "spravki.view" });
}
