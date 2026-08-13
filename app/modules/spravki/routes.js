import { readJson } from "../../core/http/body.js";

export function registerRoutes(router, { service }) {
  router.get("/api/modules/spravki/bootstrap", ({ session }) => service.bootstrap(session.user), { permission: "spravki.view" });
  router.get("/api/modules/spravki/settings", () => service.settingsOverview(), { permission: "spravki.admin" });
  router.get("/api/modules/spravki/settings/mobile-access", () => service.mobileAccess(), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/catalogs/refresh", ({ session, requestId }) =>
    service.refreshCatalogs({ user: session.user, requestId }), { permission: "spravki.admin" });
  router.put("/api/modules/spravki/settings/tracking", async ({ req, session, requestId }) =>
    service.saveTracking(await readJson(req), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.get("/api/modules/spravki/settings/services/:id/template", ({ params }) =>
    service.templateOverview(params.id), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/settings/services/:id/template/draft", ({ params, session, requestId }) =>
    service.createTemplateDraft(params.id, { user: session.user, requestId }), { permission: "spravki.admin" });
  router.put("/api/modules/spravki/settings/templates/:id", async ({ req, params, session, requestId }) =>
    service.saveTemplateDraft(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/settings/templates/:id/publish", ({ params, session, requestId }) =>
    service.publishTemplateDraft(Number(params.id), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.put("/api/modules/spravki/settings/print-profiles/:id", async ({ req, params, session, requestId }) =>
    service.savePrintProfile(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/settings/print-profiles", async ({ req, session, requestId }) =>
    service.createPrintProfile(await readJson(req), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/settings/print-profiles/:id/calibration", ({ params, session, requestId }) =>
    service.generatePrintCalibration(Number(params.id), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/settings/print-profiles/:id/background/:side", ({ req, params, session, requestId }) =>
    service.uploadPrintBackground(Number(params.id), params.side, req, { user: session.user, requestId }), { permission: "spravki.admin" });
  router.get("/api/modules/spravki/print-calibrations/:token", ({ params, res }) =>
    service.downloadPrintCalibration(params.token, res), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/settings/partners", async ({ req, session, requestId }) =>
    service.savePartner(await readJson(req), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.put("/api/modules/spravki/settings/partners/:id/tariff", async ({ req, params, session, requestId }) =>
    service.savePartnerTariff(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.admin" });
  router.post("/api/modules/spravki/partners/:id/payments", async ({ req, params, session, requestId }) =>
    service.addPartnerPayment(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.finance" });
  router.get("/api/modules/spravki/finance", () => service.financeOverview(), { permission: "spravki.finance" });
  router.post("/api/modules/spravki/partner-ledger/:id/reverse", async ({ req, params, session, requestId }) =>
    service.reversePartnerEntry(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.finance" });
  router.get("/api/modules/spravki/requests/:id/partner-text", ({ params, session, requestId }) =>
    service.partnerText(Number(params.id), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.post("/api/modules/spravki/requests/:id/partner-exports", async ({ req, params, session, requestId }) =>
    service.preparePartnerExport(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.get("/api/modules/spravki/partner-exports/:id/download", ({ params, res }) =>
    service.downloadPartnerExport(Number(params.id), res), { permission: "spravki.reception" });
  router.post("/api/modules/spravki/partner-exports/:id/open-folder", ({ req, params, session, requestId }) =>
    service.openPartnerExportFolder(Number(params.id), req, { user: session.user, requestId }), { permission: "spravki.reception" });
  router.get("/api/modules/spravki/requests/:id", ({ params, session }) => service.details(Number(params.id), session.user), { permission: "spravki.view" });
  router.post("/api/modules/spravki/sync", async ({ req, session, requestId }) => service.syncFromMis(await readJson(req), { user: session.user, requestId }), { permission: "spravki.sync" });
  router.put("/api/modules/spravki/requests/:id/reception", async ({ req, params, session, requestId }) =>
    service.saveReception(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.post("/api/modules/spravki/requests/:id/refresh-patient", ({ params, session, requestId }) =>
    service.refreshPatient(Number(params.id), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.post("/api/modules/spravki/requests/:id/claim", async ({ req, params, session, requestId }) =>
    service.claim(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.reception" });
  const actionPermissions = {
    send_to_doctor: { permission: "spravki.reception" },
    send_to_partner: { permission: "spravki.reception" },
    partner_waiting_receipt: { permission: "spravki.reception" },
    start_doctor: { permission: "spravki.doctor" },
    return_to_reception: { permission: "spravki.doctor" },
    mark_ready: { permission: "spravki.doctor" },
    deliver: { permission: "spravki.administrator" },
    partner_received: { permission: "spravki.administrator" },
    cancel: { anyPermission: ["spravki.reception", "spravki.doctor"] },
    resolve_attention: { anyPermission: ["spravki.reception", "spravki.doctor", "spravki.administrator"] }
  };
  for (const [action, permission] of Object.entries(actionPermissions)) {
    router.post(`/api/modules/spravki/requests/:id/actions/${action}`, async ({ req, params, session, requestId }) =>
      service.action(Number(params.id), action, await readJson(req), { user: session.user, requestId }), permission);
  }
  router.put("/api/modules/spravki/requests/:id/workflow", async ({ req, params, session, requestId }) =>
    service.workflow(Number(params.id), await readJson(req), { user: session.user, requestId }),
  { anyPermission: ["spravki.reception", "spravki.doctor", "spravki.administrator"] });
  router.post("/api/modules/spravki/requests/:id/documents", ({ req, params, session, requestId }) =>
    service.addDocument(Number(params.id), req, { user: session.user, requestId }), { permission: "spravki.reception" });
  router.post("/api/modules/spravki/documents/:id/replacement", ({ req, params, session, requestId }) =>
    service.replaceDocument(Number(params.id), req, { user: session.user, requestId }), { permission: "spravki.reception" });
  router.put("/api/modules/spravki/requests/:id/documents/order", async ({ req, params, session, requestId }) =>
    service.reorderDocuments(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.get("/api/modules/spravki/documents/:id", ({ params, session, res }) => service.downloadDocument(Number(params.id), session.user, res), { permission: "spravki.view" });
  router.get("/api/modules/spravki/documents/:id/preview", ({ params, session, res }) => service.previewDocument(Number(params.id), session.user, res), { permission: "spravki.view" });
  router.get("/api/modules/spravki/documents/:id/thumbnail", ({ params, session, res }) => service.thumbnailDocument(Number(params.id), session.user, res), { permission: "spravki.view" });
  router.put("/api/modules/spravki/documents/:id/rotation", async ({ req, params, session, requestId }) =>
    service.rotateDocument(Number(params.id), await readJson(req), { user: session.user, requestId }),
  { anyPermission: ["spravki.reception", "spravki.doctor"] });
  router.put("/api/modules/spravki/documents/:id/pages/order", async ({ req, params, session, requestId }) =>
    service.reorderDocumentPages(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.delete("/api/modules/spravki/documents/:id", ({ params, session, requestId }) =>
    service.deleteDocument(Number(params.id), { user: session.user, requestId }), { permission: "spravki.reception" });
  router.post("/api/modules/spravki/requests/:id/prints", async ({ req, params, session, requestId }) =>
    service.generatePrint(Number(params.id), await readJson(req), { user: session.user, requestId }), { permission: "spravki.doctor" });
  router.get("/api/modules/spravki/prints/:id", ({ params, session, res }) => service.downloadPrint(Number(params.id), session.user, res), { permission: "spravki.view" });
  router.post("/api/modules/spravki/prints/:id/confirm", ({ params, session, requestId }) =>
    service.confirmPrint(Number(params.id), { user: session.user, requestId }), { permission: "spravki.doctor" });
}
