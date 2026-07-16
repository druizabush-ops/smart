import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/example/items", () => ({ items: service.list() }), { permission: "example.view" });
  router.post("/api/modules/example/items", async ({ req, session, requestId }) => {
    const id = service.create(await readJson(req), { user: session.user, requestId });
    return { id };
  }, { permission: "example.edit" });
  router.delete("/api/modules/example/items/:id", ({ params, session, requestId }) => {
    service.archive(Number(params.id), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "example.edit" });
}
