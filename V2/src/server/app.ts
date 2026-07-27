import Fastify from "fastify";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import type { Api } from "@maxhub/max-bot-api";
import type { AppConfig } from "../config.js";
import type { Clinic, RequestCard, RequestDocument, RequestStatus, Service, User, UserRole } from "../domain/types.js";
import type { AppDatabase } from "../storage/database.js";
import { CashService } from "../services/cashService.js";
import { FinanceService } from "../services/financeService.js";
import { IntermediateDocumentService } from "../services/intermediateDocumentService.js";
import { CreateRequestInput, RequestService, UpdateRequestInput } from "../services/requestService.js";
import { CreateInviteCodeInput, SaveClinicInput, SaveServiceInput, SaveUserInput, SettingsService } from "../services/settingsService.js";

export function createServer(database: AppDatabase, config: AppConfig, maxApi: Api | null = null) {
  const app = Fastify({
    logger: true,
    bodyLimit: config.maxBodyMb * 1024 * 1024,
  });
  const publicDir = resolve("public");
  const requestService = new RequestService(database);
  const financeService = new FinanceService(database);
  const cashService = new CashService(database);
  const intermediateDocumentService = new IntermediateDocumentService(database);
  const settingsService = new SettingsService(database);
  const routePath = (path: string) => publicRoutePath(config, path);

  app.get(routePath("/health"), async () => ({
    status: "ready",
    service: "spravki-v2",
    storage: database.health(),
  }));
  if (config.publicBasePath) {
    app.get(config.publicBasePath, async (_request, reply) => reply.redirect(routePath("/reception")));
  }

  app.get(routePath("/api/reception/bootstrap"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    return requestService.receptionBootstrap();
  });

  app.post(routePath("/api/reception/login"), async (request, reply) => {
    try {
      const credentials = parseLoginBody(request.body);
      const user = requireReceptionLogin(database, config, credentials.accessCode);
      const accessToken = signAuthToken(config, {
        role: user.role,
        userId: user.id,
        clinicId: user.clinicId,
      });
      setAuthCookie(reply, accessToken, config);
      return reply.send({ user, accessToken });
    } catch (error: unknown) {
      return reply.code(401).send({
        error: "unauthorized",
        message: error instanceof Error ? error.message : "Неверный логин или пароль",
      });
    }
  });

  app.get(routePath("/api/requests"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    return requestService.listRequests();
  });

  app.get(routePath("/api/intermediate-documents"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    return intermediateDocumentService.list();
  });

  app.get(routePath("/api/intermediate-documents/:id/content"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      const { id } = request.params as { id: string };
      return intermediateDocumentService.getContent(id);
    } catch (error: unknown) {
      return reply.code(404).send({
        error: "not_found",
        message: error instanceof Error ? error.message : "document not found",
      });
    }
  });

  app.delete(routePath("/api/intermediate-documents/:id"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    const { id } = request.params as { id: string };
    await intermediateDocumentService.delete(id);
    return { ok: true };
  });

  app.get(routePath("/api/request-documents/:id/content"), async (request, reply) => {
    const { id } = request.params as { id: string };
    const row = database.raw.prepare(`
      SELECT request_documents.mime_type,
             request_documents.storage_path,
             request_cards.clinic_id
      FROM request_documents
      JOIN request_cards ON request_cards.id = request_documents.request_id
      WHERE request_documents.id = ?
    `).get(id) as { mime_type: string; storage_path: string; clinic_id: string } | undefined;
    if (!row) {
      return reply.code(404).send({ error: "not_found", message: "document not found" });
    }
    if (!canReadDocument(request.headers, config, row.clinic_id)) {
      return unauthorized(reply);
    }
    const content = await readFile(row.storage_path);
    return reply.type(row.mime_type || "application/octet-stream").send(content);
  });

  app.patch(routePath("/api/request-documents/:id/rotate"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      const { id } = request.params as { id: string };
      return reply.send(await requestService.rotateDocumentClockwise(id));
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "Не удалось повернуть документ",
      });
    }
  });

  app.post(routePath("/api/requests"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      const created = requestService.createRequest(parseCreateRequestBody(request.body));
      return reply.code(201).send(created);
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid request",
      });
    }
  });

  app.patch(routePath("/api/requests/:id"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      const { id } = request.params as { id: string };
      return reply.send(requestService.updateRequest(id, parseUpdateRequestBody(request.body)));
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid request update",
      });
    }
  });

  app.patch(routePath("/api/requests/:id/status"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      const { id } = request.params as { id: string };
      const body = parseStatusBody(request.body);
      const updated = requestService.updateStatus(id, body.status, body.actorRole);
      return reply.send(updated);
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid status update",
      });
    }
  });

  app.post(routePath("/api/requests/:id/forward-clinic"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    if (!maxApi) {
      return reply.code(400).send({ error: "bot_disabled", message: "MAX-бот не включен" });
    }

    try {
      const { id } = request.params as { id: string };
      const result = await forwardRequestToClinic(database, requestService, maxApi, id);
      return reply.send(result);
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "Не удалось отправить заявку в MAX",
      });
    }
  });

  app.post(routePath("/api/sync/push"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      const body = parseSyncPushBody(request.body);
      return reply.send(requestService.syncPush(body.requests));
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid sync payload",
      });
    }
  });

  app.get(routePath("/api/finance/clinics"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin"])) {
      return unauthorized(reply);
    }
    return financeService.clinicSummaries();
  });

  app.post(routePath("/api/finance/payments"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin"])) {
      return unauthorized(reply);
    }
    try {
      const body = parsePaymentBody(request.body);
      financeService.createPayment(body);
      return reply.code(201).send({ ok: true });
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid payment",
      });
    }
  });

  app.get(routePath("/api/reception/cash"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    return cashService.dashboard();
  });

  app.post(routePath("/api/reception/cash/collection"), async (request, reply) => {
    if (!requireRoles(request.headers, config, ["admin", "reception"])) {
      return unauthorized(reply);
    }
    try {
      return reply.code(201).send(cashService.createCollectionExpense(parseCashCollectionBody(request.body)));
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid cash collection",
      });
    }
  });

  app.post(routePath("/api/clinic/login"), async (request, reply) => {
    try {
      const code = readPasswordFromBody(request.body);
      if (!code) {
        return reply.code(401).send({ error: "unauthorized", message: "Введите код клиники" });
      }
      const clinic = requireClinicByAccessCode(database, code);
      const accessToken = signAuthToken(config, {
        role: "clinic",
        clinicId: clinic.id,
      });
      setAuthCookie(reply, accessToken, config);
      return reply.send({ clinic, accessToken });
    } catch (error: unknown) {
      return reply.code(401).send({
        error: "unauthorized",
        message: error instanceof Error ? error.message : "Неверный код клиники",
      });
    }
  });

  app.get(routePath("/api/clinic/bootstrap"), async (request, reply) => {
    try {
      const clinic = requireClinicFromRequest(database, config, request.headers);
      const services = requestService.listServices().filter((service) => service.clinicIds.includes(clinic.id));
      const requests = requestService.listRequestsForClinic(clinic.id, ["sent_to_clinic", "in_progress", "ready"]);
      return reply.send({ clinic, services, requests });
    } catch (error: unknown) {
      return reply.code(401).send({
        error: "unauthorized",
        message: error instanceof Error ? error.message : "Неверный код клиники",
      });
    }
  });

  app.patch(routePath("/api/clinic/requests/:id/status"), async (request, reply) => {
    try {
      const clinic = requireClinicFromRequest(database, config, request.headers);
      const { id } = request.params as { id: string };
      const body = parseStatusBody(request.body);
      const current = requestService.getRequest(id);
      if (current.clinicId !== clinic.id) {
        return reply.code(403).send({ error: "forbidden", message: "Заявка относится к другой клинике" });
      }
      const updated = requestService.updateStatus(id, body.status, "clinic");
      return reply.send(updated);
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "Не удалось изменить статус",
      });
    }
  });

  app.post(routePath("/api/admin/login"), async (request, reply) => {
    const password = readPasswordFromBody(request.body);
    if (password !== config.localAdminPassword) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    return reply.send({ ok: true });
  });

  app.get(routePath("/api/admin/bootstrap"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    return settingsService.bootstrap();
  });

  app.patch(routePath("/api/admin/users/:id"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      const { id } = request.params as { id: string };
      return reply.send(settingsService.saveUser({ ...parseSaveUserBody(request.body), id }));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid user" });
    }
  });

  app.post(routePath("/api/admin/clinics"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      return reply.code(201).send(settingsService.saveClinic(parseSaveClinicBody(request.body)));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid clinic" });
    }
  });

  app.patch(routePath("/api/admin/clinics/:id"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      const { id } = request.params as { id: string };
      return reply.send(settingsService.saveClinic({ ...parseSaveClinicBody(request.body), id }));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid clinic" });
    }
  });

  app.post(routePath("/api/admin/services"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      return reply.code(201).send(settingsService.saveService(parseSaveServiceBody(request.body)));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid service" });
    }
  });

  app.patch(routePath("/api/admin/services/:id"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      const { id } = request.params as { id: string };
      return reply.send(settingsService.saveService({ ...parseSaveServiceBody(request.body), id }));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid service" });
    }
  });

  app.post(routePath("/api/admin/invite-codes"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      return reply.code(201).send(settingsService.createInviteCode(parseCreateInviteBody(request.body)));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid invite code" });
    }
  });

  app.patch(routePath("/api/admin/invite-codes/:id"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    try {
      const { id } = request.params as { id: string };
      return reply.send(settingsService.saveInviteCode({ ...parseCreateInviteBody(request.body), id }));
    } catch (error: unknown) {
      return reply.code(400).send({ error: "bad_request", message: error instanceof Error ? error.message : "invalid invite code" });
    }
  });

  app.delete(routePath("/api/admin/invite-codes/:id"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "Неверный пароль" });
    }
    const { id } = request.params as { id: string };
    settingsService.deleteInviteCode(id);
    return reply.send({ ok: true });
  });

  app.get(routePath("/api/admin/finance"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "invalid admin password" });
    }
    return financeService.financeDashboard();
  });

  app.post(routePath("/api/admin/finance/payments"), async (request, reply) => {
    if (!requireLocalAdmin(request.headers, config.localAdminPassword)) {
      return reply.code(401).send({ error: "unauthorized", message: "invalid admin password" });
    }
    try {
      const body = parsePaymentBody(request.body);
      financeService.createPayment({ ...body, createdBy: "local-admin" });
      return reply.code(201).send(financeService.financeDashboard());
    } catch (error: unknown) {
      return reply.code(400).send({
        error: "bad_request",
        message: error instanceof Error ? error.message : "invalid payment",
      });
    }
  });

  app.get(routePath("/"), async (_request, reply) => reply.redirect(routePath("/reception")));

  app.get(routePath("/reception"), async (_request, reply) => {
    const html = await readFile(resolve(publicDir, "reception.html"), "utf-8");
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get(routePath("/clinic"), async (_request, reply) => {
    const html = await readFile(resolve(publicDir, "clinic.html"), "utf-8");
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get(routePath("/download/local-reception-installer.ps1"), async (_request, reply) => {
    return reply
      .type("text/plain; charset=utf-8")
      .header("Content-Disposition", "attachment; filename=\"install-spravki-reception.ps1\"")
      .send(localReceptionInstallerScript(config.publicBaseUrl));
  });

  app.get(routePath("/assets/:file"), async (request, reply) => {
    const { file } = request.params as { file: string };
    const safeFile = file.replace(/[^a-zA-Z0-9._-]/g, "");
    const content = await readFile(resolve(publicDir, "assets", safeFile));
    return reply.type(contentType(safeFile)).send(content);
  });

  return app;
}

function contentType(fileName: string): string {
  const extension = extname(fileName);
  if (extension === ".css") return "text/css; charset=utf-8";
  if (extension === ".js") return "text/javascript; charset=utf-8";
  return "application/octet-stream";
}

function publicRoutePath(config: AppConfig, path: string): string {
  if (!config.publicBasePath) {
    return path;
  }
  if (path === "/") {
    return `${config.publicBasePath}/`;
  }
  return `${config.publicBasePath}${path}`;
}

function localReceptionInstallerScript(publicBaseUrl: string): string {
  const receptionUrl = `${publicBaseUrl.replace(/\/$/, "")}/reception`;
  return `# SPRAVKI V2 local reception installer
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [Console]::OutputEncoding
function Text([string]$Value) {
  return [System.Text.RegularExpressions.Regex]::Replace($Value, "\\u([0-9a-fA-F]{4})", {
    param($Match)
    [char][Convert]::ToInt32($Match.Groups[1].Value, 16)
  })
}
$ReceptionUrl = ${JSON.stringify(receptionUrl)}
$Desktop = [Environment]::GetFolderPath("Desktop")
$Startup = [Environment]::GetFolderPath("Startup")
$ShortcutName = "SPRAVKI V2 - " + (Text "\\u0420\\u0435\\u0441\\u0435\\u043f\\u0448\\u0435\\u043d") + ".url"
$DesktopShortcut = Join-Path $Desktop $ShortcutName
$StartupShortcut = Join-Path $Startup $ShortcutName
$ShortcutContent = @"
[InternetShortcut]
URL=$ReceptionUrl
"@
Set-Content -LiteralPath $DesktopShortcut -Value $ShortcutContent -Encoding ASCII
Set-Content -LiteralPath $StartupShortcut -Value $ShortcutContent -Encoding ASCII
Write-Host (Text "\\u0413\\u043e\\u0442\\u043e\\u0432\\u043e: SPRAVKI V2 \\u0443\\u0441\\u0442\\u0430\\u043d\\u043e\\u0432\\u043b\\u0435\\u043d.")
Write-Host (Text "\\u042f\\u0440\\u043b\\u044b\\u043a \\u0441\\u043e\\u0437\\u0434\\u0430\\u043d \\u043d\\u0430 \\u0440\\u0430\\u0431\\u043e\\u0447\\u0435\\u043c \\u0441\\u0442\\u043e\\u043b\\u0435.")
Write-Host (Text "\\u0410\\u0432\\u0442\\u043e\\u0437\\u0430\\u043f\\u0443\\u0441\\u043a \\u0434\\u043e\\u0431\\u0430\\u0432\\u043b\\u0435\\u043d \\u0434\\u043b\\u044f \\u0442\\u0435\\u043a\\u0443\\u0449\\u0435\\u0433\\u043e \\u043f\\u043e\\u043b\\u044c\\u0437\\u043e\\u0432\\u0430\\u0442\\u0435\\u043b\\u044f Windows.")
Write-Host ((Text "\\u0410\\u0434\\u0440\\u0435\\u0441") + ": $ReceptionUrl")
Read-Host (Text "\\u041d\\u0430\\u0436\\u043c\\u0438\\u0442\\u0435 Enter \\u0434\\u043b\\u044f \\u0437\\u0430\\u043a\\u0440\\u044b\\u0442\\u0438\\u044f")
`;
}

function parseCreateRequestBody(body: unknown): CreateRequestInput {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }

  const payload = body as Record<string, unknown>;
  return {
    localId: readString(payload, "localId", false),
    patientName: readString(payload, "patientName", true),
    patientPhone: readString(payload, "patientPhone", false),
    clinicId: readString(payload, "clinicId", true),
    serviceId: readString(payload, "serviceId", false),
    fields: readObject(payload, "fields"),
    documents: readDocuments(payload),
    comment: readString(payload, "comment", false),
    clientPaid: readBoolean(payload, "clientPaid", false),
  };
}

function parseUpdateRequestBody(body: unknown): UpdateRequestInput {
  const parsed = parseCreateRequestBody(body);
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  return {
    ...parsed,
    editPassword: readString(payload, "editPassword", true),
    removeDocumentIds: readStringArray(payload, "removeDocumentIds"),
  };
}

function readString(payload: Record<string, unknown>, key: string, required: true): string;
function readString(payload: Record<string, unknown>, key: string, required: false): string | undefined;
function readString(payload: Record<string, unknown>, key: string, required: boolean): string | undefined {
  const value = payload[key];
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (required) {
    throw new Error(`${key} is required`);
  }
  return undefined;
}

function readObject(payload: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = payload[key];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

function readDocuments(payload: Record<string, unknown>): CreateRequestInput["documents"] {
  const value = payload.documents;
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    .map((item) => ({
      key: readString(item, "key", true),
      label: readString(item, "label", false),
      fileName: readString(item, "fileName", true),
      mimeType: readString(item, "mimeType", false),
      dataBase64: readString(item, "dataBase64", true),
    }));
}

function parseStatusBody(body: unknown): { status: RequestStatus; actorRole: UserRole } {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }

  const payload = body as Record<string, unknown>;
  const status = readString(payload, "status", true) as RequestStatus;
  const actorRole = (readString(payload, "actorRole", false) ?? "reception") as UserRole;

  if (!isRequestStatus(status)) {
    throw new Error("status is invalid");
  }
  if (!isUserRole(actorRole)) {
    throw new Error("actorRole is invalid");
  }

  return { status, actorRole };
}

function parseSyncPushBody(body: unknown): { requests: CreateRequestInput[] } {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }

  const payload = body as Record<string, unknown>;
  if (!Array.isArray(payload.requests)) {
    throw new Error("requests array is required");
  }

  return {
    requests: payload.requests.map((item) => parseCreateRequestBody(item)),
  };
}

function isRequestStatus(value: string): value is RequestStatus {
  return ["draft", "created", "sent_to_clinic", "in_progress", "ready", "delivered", "cancelled"].includes(value);
}

function isUserRole(value: string): value is UserRole {
  return ["admin", "reception", "clinic"].includes(value);
}

function parsePaymentBody(body: unknown): { clinicId: string; amount: number; comment?: string; createdBy: string } {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  const amount = Number(payload.amount);
  return {
    clinicId: readString(payload, "clinicId", true),
    amount,
    comment: readString(payload, "comment", false),
    createdBy: readString(payload, "createdBy", false) ?? "local-reception",
  };
}

function parseLoginBody(body: unknown): { accessCode: string } {
  if (!body || typeof body !== "object") {
    throw new Error("Введите код доступа");
  }
  const payload = body as Record<string, unknown>;
  const accessCode = readString(payload, "accessCode", false) ?? readString(payload, "password", false);
  if (!accessCode) {
    throw new Error("Введите код доступа");
  }
  return {
    accessCode,
  };
}

function parseCashCollectionBody(body: unknown): { amount: number; occurredAt: string; comment?: string; createdBy: string } {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  return {
    amount: Number(payload.amount),
    occurredAt: readString(payload, "occurredAt", true),
    comment: readString(payload, "comment", false),
    createdBy: readString(payload, "createdBy", false) ?? "local-reception",
  };
}

async function forwardRequestToClinic(
  database: AppDatabase,
  requestService: RequestService,
  maxApi: Api,
  requestId: string,
): Promise<{ ok: true; recipients: number; files: number }> {
  const request = requestService.getRequest(requestId);
  const { clinics, services } = requestService.receptionBootstrap();
  const recipients = database.raw.prepare(`
    SELECT max_user_id
    FROM users
    WHERE role = 'clinic' AND clinic_id = ? AND active = 1 AND max_user_id IS NOT NULL
  `).all(request.clinicId) as Array<{ max_user_id: string }>;

  const userIds = recipients
    .map((recipient) => Number(recipient.max_user_id))
    .filter((userId) => Number.isFinite(userId));
  if (userIds.length === 0) {
    throw new Error("У этой клиники нет подключенного MAX-пользователя");
  }

  const text = formatForwardedRequest(request, clinics, services);
  for (const userId of userIds) {
    await maxApi.sendMessageToUser(userId, text);
    for (const document of request.documents) {
      const attachment = await uploadDocumentAttachment(maxApi, document);
      await maxApi.sendMessageToUser(userId, document.label, {
        attachments: [attachment],
      });
    }
  }

  return { ok: true, recipients: userIds.length, files: request.documents.length };
}

type MaxMessageAttachment = {
  type: "image" | "file";
  payload: Record<string, unknown>;
};

async function uploadDocumentAttachment(maxApi: Api, document: RequestDocument): Promise<MaxMessageAttachment> {
  const source = await readFile(document.storagePath);

  if (document.mimeType.startsWith("image/")) {
    const imageUpload = await maxApi.upload.image({ source } as never) as Record<string, unknown>;
    const imageAttachment = normalizeImageUpload(imageUpload);
    if (imageAttachment) {
      return imageAttachment;
    }
  }

  const fileUpload = await maxApi.upload.file({ source } as never) as Record<string, unknown>;
  if (typeof fileUpload.token === "string" && fileUpload.token) {
    return { type: "file", payload: { token: fileUpload.token } };
  }

  throw new Error("MAX не вернул token для вложения");
}

function normalizeImageUpload(upload: Record<string, unknown>): MaxMessageAttachment | null {
  if (typeof upload.token === "string" && upload.token) {
    return { type: "image", payload: { token: upload.token } };
  }
  if (hasPayloadObject(upload.photos)) {
    return { type: "image", payload: { photos: upload.photos } };
  }
  if (typeof upload.url === "string" && upload.url) {
    return { type: "image", payload: { url: upload.url } };
  }
  return null;
}

function hasPayloadObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  return Object.keys(value).length > 0;
}

function formatForwardedRequest(request: RequestCard, clinics: Clinic[], services: Service[]): string {
  const clinic = clinics.find((item) => item.id === request.clinicId);
  const service = services.find((item) => item.id === request.serviceId);
  return [
    `Заявка ${request.number}`,
    `Пациент: ${request.patientName}`,
    request.patientPhone ? `Телефон: ${request.patientPhone}` : null,
    clinic ? `Клиника: ${clinic.name}` : null,
    service ? `Услуга: ${service.name}` : null,
    ...formatForwardedFields(request, service),
    `Документы: ${request.documents.length}`,
    request.comment ? `Комментарий: ${request.comment}` : null,
  ].filter(Boolean).join("\n");
}

function formatForwardedFields(request: RequestCard, service?: Service): string[] {
  if (!service) {
    return [];
  }
  return service.fields
    .filter((field) => request.fields[field.key] !== undefined && request.fields[field.key] !== "")
    .map((field) => {
      const value = request.fields[field.key] === true ? "да" : request.fields[field.key];
      const textValue = Array.isArray(value) ? value.join(", ") : value;
      const line = `${field.label}: ${textValue}`;
      return field.important && request.fields[field.key] === true ? `ВАЖНО: ${line}` : line;
    });
}

type AuthPayload = {
  role: UserRole;
  userId?: string;
  clinicId?: string;
  exp: number;
};

function signAuthToken(config: AppConfig, input: Omit<AuthPayload, "exp">): string {
  const payload: AuthPayload = {
    ...input,
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = createHmac("sha256", config.authTokenSecret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function readAuthToken(headers: Record<string, unknown>, config: AppConfig): AuthPayload | null {
  const header = headers.authorization;
  const bearer = typeof header === "string" && header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const cookieToken = readCookie(headers, "spravki_auth");
  const token = bearer || cookieToken;
  if (!token) return null;

  const [encoded, signature] = token.split(".");
  if (!encoded || !signature) return null;
  const expected = createHmac("sha256", config.authTokenSecret).update(encoded).digest("base64url");
  if (signature !== expected) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as AuthPayload;
    if (!payload.exp || payload.exp < Date.now()) return null;
    if (!["admin", "reception", "clinic"].includes(payload.role)) return null;
    return payload;
  } catch {
    return null;
  }
}

function setAuthCookie(reply: { header(name: string, value: string): unknown }, token: string, config: AppConfig): void {
  const secure = config.nodeEnv === "production" ? "; Secure" : "";
  const path = config.publicBasePath || "/";
  reply.header("Set-Cookie", `spravki_auth=${token}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=43200${secure}`);
}

function readCookie(headers: Record<string, unknown>, name: string): string {
  const cookie = headers.cookie;
  if (typeof cookie !== "string") return "";
  const prefix = `${name}=`;
  return cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length) ?? "";
}

function requireRoles(headers: Record<string, unknown>, config: AppConfig, roles: UserRole[]): AuthPayload | null {
  const auth = readAuthToken(headers, config);
  return auth && roles.includes(auth.role) ? auth : null;
}

function canReadDocument(headers: Record<string, unknown>, config: AppConfig, clinicId: string): boolean {
  const auth = readAuthToken(headers, config);
  if (!auth) return false;
  if (auth.role === "admin" || auth.role === "reception") return true;
  return auth.role === "clinic" && auth.clinicId === clinicId;
}

function unauthorized(reply: { code(statusCode: number): { send(payload: unknown): unknown } }) {
  return reply.code(401).send({ error: "unauthorized", message: "Требуется вход в систему" });
}

type LocalLoginRow = {
  user_id: string | null;
  user_role: UserRole | null;
  user_name: string | null;
  user_clinic_id: string | null;
  user_active: number | null;
  user_created_at: string | null;
  invite_id: string;
  invite_role: UserRole;
  display_name: string;
  clinic_id: string | null;
  expires_at: string | null;
};

function requireReceptionLogin(database: AppDatabase, config: AppConfig, accessCode: string): User {
  const trimmedCode = accessCode.trim();
  if (!trimmedCode) {
    throw new Error("Введите код доступа");
  }

  if (trimmedCode === config.localAdminPassword || trimmedCode === config.adminInviteCode) {
    const admin = findLocalAdmin(database);
    if (admin) {
      return admin;
    }
  }

  const row = database.raw.prepare(`
    SELECT users.id AS user_id,
           users.role AS user_role,
           users.name AS user_name,
           users.clinic_id AS user_clinic_id,
           users.active AS user_active,
           users.created_at AS user_created_at,
           invite_codes.id AS invite_id,
           invite_codes.role AS invite_role,
           invite_codes.display_name,
           invite_codes.clinic_id,
           invite_codes.expires_at
    FROM invite_codes
    LEFT JOIN users ON users.id = invite_codes.used_by
    WHERE invite_codes.code = @accessCode
    LIMIT 1
  `).get({ accessCode: trimmedCode }) as LocalLoginRow | undefined;

  if (!row) {
    throw new Error("Неверный код доступа");
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error("Срок действия кода доступа истек");
  }
  if (row.invite_role !== "admin" && row.invite_role !== "reception") {
    throw new Error("Этот пользователь не может входить в локальный ресепшен");
  }
  if (row.user_id && row.user_active !== 1) {
    throw new Error("Пользователь отключен");
  }

  return {
    id: row.user_id ?? `invite:${row.invite_id}`,
    role: row.user_role ?? row.invite_role,
    name: row.user_name ?? row.display_name,
    clinicId: row.user_clinic_id ?? row.clinic_id ?? undefined,
    active: true,
    createdAt: row.user_created_at ?? new Date().toISOString(),
  };
}

function findLocalAdmin(database: AppDatabase): User | null {
  const row = database.raw.prepare(`
    SELECT id, role, name, clinic_id, active, created_at
    FROM users
    WHERE active = 1
      AND role = 'admin'
    ORDER BY max_user_id IS NULL ASC, created_at DESC
    LIMIT 1
  `).get() as {
    id: string;
    role: UserRole;
    name: string;
    clinic_id: string | null;
    active: number;
    created_at: string;
  } | undefined;

  if (!row) {
    return null;
  }
  return {
    id: row.id,
    role: row.role,
    name: row.name,
    clinicId: row.clinic_id ?? undefined,
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function requireLocalAdmin(headers: Record<string, unknown>, expectedPassword: string): boolean {
  const value = headers["x-admin-password"];
  return typeof value === "string" && value === expectedPassword;
}

function readClinicCode(headers: Record<string, unknown>): string {
  const value = headers["x-clinic-code"];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Код клиники не передан");
  }
  return value.trim();
}

function requireClinicByAccessCode(database: AppDatabase, code: string): Clinic {
  const row = database.raw.prepare(`
    SELECT clinics.id, clinics.name, clinics.active, clinics.created_at, invite_codes.expires_at
    FROM invite_codes
    JOIN clinics ON clinics.id = invite_codes.clinic_id
    WHERE invite_codes.code = ? AND invite_codes.role = 'clinic' AND clinics.active = 1
  `).get(code.trim()) as { id: string; name: string; active: number; created_at: string; expires_at: string | null } | undefined;
  if (!row) {
    throw new Error("Код клиники не найден");
  }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    throw new Error("Срок действия кода клиники истек");
  }
  return {
    id: row.id,
    name: row.name,
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function requireClinicFromRequest(database: AppDatabase, config: AppConfig, headers: Record<string, unknown>): Clinic {
  const auth = readAuthToken(headers, config);
  if (auth?.role === "clinic" && auth.clinicId) {
    return requireClinicById(database, auth.clinicId);
  }
  return requireClinicByAccessCode(database, readClinicCode(headers));
}

function requireClinicById(database: AppDatabase, id: string): Clinic {
  const row = database.raw.prepare(`
    SELECT id, name, active, created_at
    FROM clinics
    WHERE id = ? AND active = 1
  `).get(id) as { id: string; name: string; active: number; created_at: string } | undefined;
  if (!row) {
    throw new Error("Клиника не найдена");
  }
  return {
    id: row.id,
    name: row.name,
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function readPasswordFromBody(body: unknown): string | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const payload = body as Record<string, unknown>;
  return readString(payload, "password", false);
}

function parseSaveClinicBody(body: unknown): SaveClinicInput {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  return {
    name: readString(payload, "name", true),
    active: readBoolean(payload, "active", true),
  };
}

function parseSaveServiceBody(body: unknown): SaveServiceInput {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  return {
    name: readString(payload, "name", true),
    purchasePrice: Number(payload.purchasePrice ?? 0),
    salePrice: Number(payload.salePrice ?? 0),
    active: readBoolean(payload, "active", true),
    clinicIds: readStringArray(payload, "clinicIds"),
    fields: readJsonArray(payload, "fields"),
    documents: readJsonArray(payload, "documents"),
  };
}

function parseCreateInviteBody(body: unknown): CreateInviteCodeInput {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  return {
    code: readString(payload, "code", true),
    role: readString(payload, "role", true) as UserRole,
    displayName: readString(payload, "displayName", true),
    clinicId: readString(payload, "clinicId", false),
    expiresAt: readString(payload, "expiresAt", false),
  };
}

function parseSaveUserBody(body: unknown): Omit<SaveUserInput, "id"> {
  if (!body || typeof body !== "object") {
    throw new Error("request body is required");
  }
  const payload = body as Record<string, unknown>;
  return {
    name: readString(payload, "name", true),
    role: readString(payload, "role", true) as UserRole,
    clinicId: readString(payload, "clinicId", false),
    active: readBoolean(payload, "active", true),
  };
}

function readBoolean(payload: Record<string, unknown>, key: string, defaultValue: boolean): boolean {
  const value = payload[key];
  return typeof value === "boolean" ? value : defaultValue;
}

function readStringArray(payload: Record<string, unknown>, key: string): string[] {
  const value = payload[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function readJsonArray<T>(payload: Record<string, unknown>, key: string): T[] {
  const value = payload[key];
  return Array.isArray(value) ? value as T[] : [];
}

