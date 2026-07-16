import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/administrators/overview", ({ url }) => service.overview(url.searchParams.get("month")), { permission: "administrators.view" });

  router.put("/api/modules/administrators/staff/:id", async ({ req, params, session, requestId }) => {
    service.updateStaff(params.id, await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.manage" });

  router.put("/api/modules/administrators/schedule/day", async ({ req, session, requestId }) => {
    service.replaceDaySchedule(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.manage" });

  router.put("/api/modules/administrators/schedule/holiday", async ({ req, session, requestId }) => {
    service.setHoliday(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.manage" });

  router.post("/api/modules/administrators/schedule/autofill", async ({ req, session, requestId }) => {
    return service.autofillSchedule(await readJson(req), { user: session.user, requestId });
  }, { permission: "administrators.manage" });

  router.put("/api/modules/administrators/schedule/autofill-settings", async ({ req, session, requestId }) => {
    service.saveAutofillSettings(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.manage" });

  router.put("/api/modules/administrators/payroll/settings", async ({ req, session, requestId }) => {
    service.savePayrollSettings(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.payroll" });

  router.put("/api/modules/administrators/payroll/input", async ({ req, session, requestId }) => {
    service.savePayrollInput(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.payroll" });

  router.put("/api/modules/administrators/mis/settings", async ({ req, session, requestId }) => {
    service.saveMisSettings(await readJson(req), { user: session.user, requestId });
    return { ok: true };
  }, { permission: "administrators.integration" });

  router.post("/api/modules/administrators/mis/test", () => service.misConnectionInfo(), { permission: "administrators.integration" });
}
