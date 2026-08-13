import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import sharp from "sharp";
import { conflict, forbidden, notFound, validationError } from "../../core/http/errors.js";
import { readMultipartFile } from "../../core/http/body.js";
import { parseAction, parseDocument, parseDocumentOrder, parseDocumentPageOrder, parseDocumentRotation, parsePartner, parsePartnerPayment,
  parsePartnerReversal, parsePartnerTariff,
  parsePrintAction, parsePrintProfile, parsePrintProfileCreate, parseReception, parseSync, parseTemplateDraft, parseTracking, parseWorkflow } from "./schema.js";
import { driverPrintProfile, generateDriverCertificatePdf } from "./print.js";
import { PDFDocument, degrees } from "pdf-lib";
import QRCode from "qrcode";
import { createPartnerExportPackage } from "./partner-export.js";
import { inspectDocumentImage, renderDocumentImageBuffer } from "./image.js";

const LEGACY_CODES = new Set(["by_1", "by_2", "mkc_1", "mkc_2"]);
const transitions = {
  reception: ["doctor", "cancelled"],
  doctor: ["reception", "ready", "cancelled"],
  ready: ["doctor", "delivered"],
  delivered: [],
  cancelled: []
};

export class SpravkiService {
  constructor({ storage, repository, audit, events, registry, platform, config, permissions }) {
    Object.assign(this, { storage, repository, audit, events, registry, platform, config, permissions });
  }

  bootstrap(user) {
    const capabilities = this.capabilities(user);
    let queues = this.repository.actionableCounts(user.id);
    const bootstrap = this.repository.bootstrap();
    const pureDoctor = this.isPureDoctor(capabilities);
    if (pureDoctor) {
      bootstrap.requests = bootstrap.requests.filter((item) => this.canPureDoctorView(item));
      bootstrap.counts = countBy(bootstrap.requests, "workflowStatus");
      bootstrap.queueCounts = countBy(bootstrap.requests, "workflowStage");
      queues = { mine: 0, unassigned: 0, returned: 0, ready: 0,
        attention: bootstrap.requests.filter((item) => item.attentionRequired).length,
        awaitingDoctor: bootstrap.requests.filter((item) => item.workflowStage === "awaiting_doctor").length,
        doctorInProgress: bootstrap.requests.filter((item) => item.workflowStage === "doctor_in_progress").length };
    }
    const actionableCount = bootstrap.requests.filter((item) => requestRequiresAction(item, user, capabilities)).length;
    return { ...bootstrap, capabilities, queues, actionableCount, tracking: this.repository.selectedTracking(),
      timezone: this.config?.timezone || "Asia/Tashkent" };
  }

  details(id, user, options = {}) {
    const item = this.repository.details(id);
    if (!item) throw notFound("Заявка не найдена.");
    if (!options.allowHidden) this.assertRequestVisible(item, user);
    const capabilities = this.capabilities(user);
    const visibleItem = this.isPureDoctor(capabilities) ? doctorVisibleRequest(item) : item;
    const staff = this.registry.call("spravki", "administrators", "activeStaff", {}, this.moduleContext({ user }));
    const assignee = staff.find((entry) => Number(entry.id) === Number(item.assignedStaffId)) || null;
    return publicRequestDetails({ ...visibleItem, assignee,
      readiness: this.isPureDoctor(capabilities) ? null : readinessFor(item), capabilities,
      availablePrintProfiles: this.repository.printProfilesForService(item.externalServiceId).map((profile) => ({
        id: profile.id, name: profile.name, isDefault: profile.isDefault })),
      partners: this.repository.partners().filter((entry) => entry.active) });
  }

  settingsOverview() {
    const data = this.repository.catalogOverview();
    return { ...data, printProfiles: (data.printProfiles || []).map((profile) => publicPrintProfile(driverPrintProfile(profile))) };
  }

  savePrintProfile(id, input, ctx) {
    const data = parsePrintProfile(input);
    let changed;
    this.storage.transaction((tx) => {
      changed = this.repository.savePrintProfile(id, data, ctx.user.id, tx);
      if (changed) this.repository.replacePrintProfileServices(id, data.serviceIds, ctx.user.id, tx);
    });
    if (!changed) throw conflict("Печатный профиль уже изменён другим пользователем.");
    this.audit.record({ actorUserId: ctx.user.id, action: "print_profile.updated", moduleId: "spravki",
      entityType: "print_profile", entityId: String(id), requestId: ctx.requestId });
    return this.settingsOverview();
  }

  createPrintProfile(input, ctx) {
    const data = parsePrintProfileCreate(input);
    const source = data.sourceProfileId || this.repository.printProfiles()[0]?.id;
    if (!source) throw validationError("Сначала создайте базовый печатный профиль.");
    let id;
    this.storage.transaction((tx) => { id = this.repository.createPrintProfile(source, data.name, ctx.user.id, tx); });
    if (!id) throw notFound("Исходный печатный профиль не найден.");
    this.audit.record({ actorUserId: ctx.user.id, action: "print_profile.created", moduleId: "spravki",
      entityType: "print_profile", entityId: String(id), requestId: ctx.requestId, details: { sourceProfileId: source } });
    return this.settingsOverview();
  }

  async generatePrintCalibration(id, ctx) {
    const stored = this.repository.printProfiles().find((item) => Number(item.id) === Number(id));
    if (!stored) throw notFound("Печатный профиль не найден.");
    const profile = this.printProfileWithBackgroundFiles(stored);
    const token = randomUUID();
    const directory = path.join(this.config.generatedDir, "spravki", "calibration");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, `${token}.pdf`);
    await generateDriverCertificatePdf(file, { requestNumber: "КАЛИБРОВКА", patient: {
      fullName: "ИВАНОВ ИВАН ИВАНОВИЧ", birthDate: "1990-12-31", registrationAddressText: "Тестовый адрес регистрации",
      registrationAddress: { region: "РЕГИОН", district: "РАЙОН", city: "ГОРОД", locality: "НАС. ПУНКТ",
        street: "УЛИЦА", house: "10", building: "2", corpus: "1", flat: "25", room: "3" } },
      values: { driver_categories: ["A", "B", "C", "D", "M"] } }, profile,
    { includeCalibrationBackground: true });
    this.audit.record({ actorUserId: ctx.user.id, action: "print_profile.calibration_generated", moduleId: "spravki",
      entityType: "print_profile", entityId: String(id), requestId: ctx.requestId, details: { token } });
    return { url: `/api/modules/spravki/print-calibrations/${token}` };
  }

  async uploadPrintBackground(id, sideValue, req, ctx) {
    const side = String(sideValue || "").toLowerCase();
    if (!["front", "back"].includes(side)) throw validationError("Выберите лицевую сторону или оборот.");
    const stored = this.repository.printProfiles().find((item) => Number(item.id) === Number(id));
    if (!stored) throw notFound("Печатный профиль не найден.");
    const printProfile = driverPrintProfile(stored);
    const profileWidthMm = printProfile.orientation === "landscape"
      ? Math.max(printProfile.paperWidthMm, printProfile.paperHeightMm) : Math.min(printProfile.paperWidthMm, printProfile.paperHeightMm);
    const profileHeightMm = printProfile.orientation === "landscape"
      ? Math.min(printProfile.paperWidthMm, printProfile.paperHeightMm) : Math.max(printProfile.paperWidthMm, printProfile.paperHeightMm);
    const directory = path.join(this.config.uploadDir, "spravki", "print-backgrounds");
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${randomUUID()}.background`);
    const outputName = `${id}-${side}-${randomUUID()}.jpg`;
    const target = path.join(directory, outputName);
    let committed = false;
    try {
      const upload = await readMultipartFile(req, { destination: temporary, limit: 15 * 1024 * 1024 });
      const mimeType = detectMimeType(temporary);
      if (!/^image\/(jpeg|png|webp|heic)$/.test(mimeType)) throw validationError("Фон калибровки должен быть JPG, PNG, WebP или HEIC.");
      const expected = parseAction({ version: upload.fields.version }).version;
      if (!expected) throw validationError("Не указана версия печатного профиля.");
      let pipeline = sharp(temporary, { failOn: "error", limitInputPixels: 100_000_000 }).autoOrient();
      const metadata = await pipeline.metadata();
      const expectedAspect = profileWidthMm / profileHeightMm;
      if (Number(metadata.width || 0) / Math.max(1, Number(metadata.height || 0)) > expectedAspect * 1.7) {
        const halfWidth = Math.floor(Number(metadata.width) / 2);
        pipeline = pipeline.extract({ left: 0, top: 0, width: halfWidth, height: Number(metadata.height) });
      }
      await pipeline.resize(Math.round(profileWidthMm * 10), Math.round(profileHeightMm * 10), { fit: "fill" })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 90, mozjpeg: true }).toFile(target);
      fs.chmodSync(target, 0o600);
      const relative = path.relative(this.config.uploadDir, target);
      let changed;
      this.storage.transaction((tx) => { changed = this.repository.setPrintBackground(id, side, relative, expected, ctx.user.id, tx); });
      if (!changed) throw conflict("Печатный профиль уже изменён другим пользователем.");
      committed = true;
      this.audit.record({ actorUserId: ctx.user.id, action: "print_profile.background_uploaded", moduleId: "spravki",
        entityType: "print_profile", entityId: String(id), requestId: ctx.requestId,
        details: { side, mimeType, sizeBytes: fs.statSync(target).size } });
      return this.settingsOverview();
    } catch (error) {
      if (!committed) fs.rmSync(target, { force: true });
      throw error;
    } finally { fs.rmSync(temporary, { force: true }); }
  }

  printProfileWithBackgroundFiles(stored) {
    const profile = driverPrintProfile(stored);
    for (const side of ["Front", "Back"]) {
      const relative = profile[`background${side}Path`];
      if (!relative) continue;
      const file = path.resolve(this.config.uploadDir, relative);
      const root = `${path.resolve(this.config.uploadDir)}${path.sep}`;
      if (file.startsWith(root) && fs.existsSync(file)) profile[`background${side}File`] = file;
    }
    return profile;
  }

  downloadPrintCalibration(token, res) {
    if (!/^[0-9a-f-]{36}$/i.test(String(token))) throw notFound("Калибровочный PDF не найден.");
    const file = secureGeneratedPath(this.config.generatedDir, path.join("spravki", "calibration", `${token}.pdf`));
    if (!fs.existsSync(file)) throw notFound("Калибровочный PDF не найден.");
    res.writeHead(200, { "content-type": "application/pdf", "content-length": fs.statSync(file).size,
      "content-disposition": "inline; filename=003-vu-calibration.pdf", "cache-control": "no-store",
      "x-content-type-options": "nosniff" });
    fs.createReadStream(file).pipe(res);
  }

  async mobileAccess() {
    const protocol = this.config.cookieSecure ? "https" : "http";
    const lanEnabled = !["127.0.0.1", "localhost", "::1"].includes(String(this.config.host));
    const addresses = Object.values(os.networkInterfaces()).flat().filter((item) => item?.family === "IPv4" && !item.internal)
      .map((item) => item.address);
    const urls = [...new Set(addresses)].map((address) => `${protocol}://${address}:${this.config.port}/spravki/mobile`);
    const primary = urls[0] || `${protocol}://127.0.0.1:${this.config.port}/spravki/mobile`;
    return { primary, urls, lanEnabled, qrSvg: await QRCode.toString(primary, { type: "svg", margin: 1, width: 180,
      color: { dark: "#0f3f38", light: "#ffffff" } }) };
  }

  savePartner(input, ctx) {
    const data = parsePartner(input);
    let id;
    this.storage.transaction((tx) => { id = this.repository.savePartner(data, ctx.user.id, tx); });
    this.audit.record({ actorUserId: ctx.user.id, action: data.id ? "partner.updated" : "partner.created", moduleId: "spravki",
      entityType: "partner", entityId: String(id), requestId: ctx.requestId });
    return this.settingsOverview();
  }

  savePartnerTariff(clinicId, input, ctx) {
    const data = parsePartnerTariff(input);
    const partner = this.repository.partner(clinicId);
    if (!partner) throw notFound("Клиника-контрагент не найдена.");
    if (!this.repository.serviceCatalogItem(data.externalServiceId)) throw notFound("Услуга МИС не найдена.");
    this.storage.transaction((tx) => {
      this.repository.savePartnerTariff(clinicId, data.externalServiceId, data.amountMinor, ctx.user.id, tx);
    });
    this.audit.record({ actorUserId: ctx.user.id, action: "partner.tariff_saved", moduleId: "spravki",
      entityType: "partner", entityId: String(clinicId), requestId: ctx.requestId, details: data });
    return this.settingsOverview();
  }

  addPartnerPayment(clinicId, input, ctx) {
    const data = parsePartnerPayment(input);
    if (!this.repository.partner(clinicId)) throw notFound("Клиника-контрагент не найдена.");
    let id;
    this.storage.transaction((tx) => {
      id = this.repository.addPartnerPayment(clinicId, data.amountMinor, data.occurredAt, data.comment, ctx.user.id, tx);
    });
    this.audit.record({ actorUserId: ctx.user.id, action: "partner.payment_added", moduleId: "spravki",
      entityType: "partner_ledger", entityId: String(id), requestId: ctx.requestId });
    return this.financeOverview();
  }

  financeOverview() { return { partners: this.repository.partners(), legacy: this.repository.legacyFinanceOverview() }; }

  reversePartnerEntry(id, input, ctx) {
    const data = parsePartnerReversal(input);
    const current = this.repository.partnerLedgerEntry(id);
    if (!current) throw notFound("Финансовая операция не найдена.");
    let reversalId;
    this.storage.transaction((tx) => { reversalId = this.repository.reversePartnerLedgerEntry(id, data.reason, ctx.user.id, tx); });
    if (!reversalId) throw conflict("Операция уже сторнирована или не допускает сторно.");
    this.audit.record({ actorUserId: ctx.user.id, action: "partner.ledger_reversed", moduleId: "spravki",
      entityType: "partner_ledger", entityId: String(reversalId), requestId: ctx.requestId,
      details: { reversesEntryId: id, reason: data.reason } });
    return this.financeOverview();
  }

  partnerText(id, ctx) {
    const request = this.repository.details(id);
    if (!request) throw notFound("Заявка не найдена.");
    if (request.routeType !== "external") throw validationError("Текст контрагенту доступен только для внешнего маршрута.");
    const snapshot = request.legalSnapshot || buildLegalSnapshot(request, ctx.user.id);
    return { text: buildPartnerText(request, snapshot) };
  }

  async preparePartnerExport(id, input, ctx) {
    const data = parseAction(input);
    const request = this.repository.details(id);
    if (!request) throw notFound("Заявка не найдена.");
    if (request.routeType !== "external") throw validationError("Пакет документов доступен только для внешнего маршрута.");
    if (!request.partnerClinicId) throw validationError("Выберите клинику-контрагента.");
    if (data.version && Number(data.version) !== Number(request.version)) {
      throw conflict("Заявка уже изменилась. Обновите страницу перед подготовкой документов.", { current: this.details(id, ctx.user) });
    }
    if (["new", "reception_in_progress", "returned_reception"].includes(request.workflowStage)) {
      this.assertReceptionOwner(request, ctx.user);
      const readiness = readinessFor(request);
      if (!readiness.ready) throw validationError("Сначала заполните обязательные данные и проверьте документы.", { readiness });
    }
    if (request.workflowStage === "cancelled") throw validationError("Для отменённой заявки нельзя готовить новый пакет.");
    const sequence = this.repository.nextPartnerExportSequence(id);
    const snapshot = request.legalSnapshot || buildLegalSnapshot(request, ctx.user.id);
    const documents = request.documents.filter((item) => documentAllowedForRoute(request, item, "external")).map((item) => {
      const stored = this.repository.document(item.id);
      return { ...stored, exportLabel: request.template?.elements?.find((element) =>
        element.type === "document" && element.code === item.documentType)?.label || item.documentType };
    });
    let result;
    let committed = false;
    try {
      result = await createPartnerExportPackage({ request, documents, snapshot,
        text: buildPartnerText(request, snapshot), uploadDir: this.config.uploadDir,
        generatedDir: this.config.generatedDir, sequence });
      const exportId = this.repository.addPartnerExport(id, result, ctx.user.id);
      committed = true;
      this.audit.record({ actorUserId: ctx.user.id, action: "partner.export_prepared", moduleId: "spravki",
        entityType: "partner_export", entityId: String(exportId), requestId: ctx.requestId,
        details: { requestId: id, sequence, files: result.manifest.files, zipSha256: result.zipSha256 } });
      return this.details(id, ctx.user);
    } catch (error) {
      if (!committed && result?.relativeDirectory) {
        fs.rmSync(secureGeneratedPath(this.config.generatedDir, path.dirname(result.relativeDirectory)),
          { recursive: true, force: true });
      }
      throw error;
    }
  }

  downloadPartnerExport(id, res) {
    const item = this.repository.partnerExport(id);
    if (!item) throw notFound("Пакет документов не найден.");
    const file = secureGeneratedPath(this.config.generatedDir, item.zipPath);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw notFound("ZIP-пакет отсутствует на сервере.");
    res.writeHead(200, { "content-type": "application/zip", "content-length": fs.statSync(file).size,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(item.zipPath))}`,
      "cache-control": "no-store", "x-content-type-options": "nosniff" });
    fs.createReadStream(file).pipe(res);
  }

  async openPartnerExportFolder(id, req, ctx) {
    if (!isLoopback(req)) throw forbidden("Открыть папку можно только непосредственно на серверном Mac.");
    const item = this.repository.partnerExport(id);
    if (!item) throw notFound("Пакет документов не найден.");
    const directory = secureGeneratedPath(this.config.generatedDir, item.directoryPath);
    if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) throw notFound("Папка пакета отсутствует на сервере.");
    await new Promise((resolve, reject) => execFile("open", [directory], (error) => error ? reject(error) : resolve()));
    this.audit.record({ actorUserId: ctx.user.id, action: "partner.export_folder_opened", moduleId: "spravki",
      entityType: "partner_export", entityId: String(id), requestId: ctx.requestId });
    return { opened: true };
  }

  templateOverview(externalServiceId) {
    const result = this.repository.templateOverview(externalServiceId);
    if (!result) throw notFound("Услуга МИС не найдена.");
    return result;
  }

  createTemplateDraft(externalServiceId, ctx) {
    const service = this.repository.serviceCatalogItem(externalServiceId);
    if (!service) throw notFound("Услуга МИС не найдена.");
    let draftId;
    this.storage.transaction((tx) => {
      this.repository.ensureLocalService(externalServiceId, service.name, ctx.user.id, tx);
      draftId = this.repository.createTemplateDraft(externalServiceId, ctx.user.id, tx);
    });
    this.audit.record({ actorUserId: ctx.user.id, action: "template.draft_created", moduleId: "spravki",
      entityType: "mis_service", entityId: String(externalServiceId), requestId: ctx.requestId });
    return this.templateOverview(externalServiceId);
  }

  saveTemplateDraft(templateId, input, ctx) {
    const data = parseTemplateDraft(input);
    let result;
    this.storage.transaction((tx) => { result = this.repository.saveTemplateDraft(templateId, data, ctx.user.id, tx); });
    if (!result?.found) throw notFound("Черновик шаблона не найден.");
    if (!result.changed) throw conflict("Шаблон уже изменён другим пользователем. Обновите редактор.");
    const template = this.repository.template(templateId);
    this.audit.record({ actorUserId: ctx.user.id, action: "template.draft_saved", moduleId: "spravki",
      entityType: "template_version", entityId: String(templateId), requestId: ctx.requestId });
    return this.templateOverview(template.externalServiceId);
  }

  publishTemplateDraft(templateId, ctx) {
    const current = this.repository.template(templateId);
    if (!current) throw notFound("Черновик шаблона не найден.");
    if (current.status !== "draft") throw validationError("Опубликованную версию нельзя изменять или публиковать повторно.");
    parseTemplateDraft({ ...current, version: null });
    let externalServiceId;
    this.storage.transaction((tx) => {
      const service = this.repository.serviceCatalogItem(current.externalServiceId, tx);
      this.repository.ensureLocalService(current.externalServiceId, service.name, ctx.user.id, tx);
      externalServiceId = this.repository.publishTemplateDraft(templateId, ctx.user.id, tx);
      this.repository.ensureDefaultPrintProfile(current.externalServiceId, service.code, ctx.user.id, tx);
    });
    if (!externalServiceId) throw conflict("Черновик уже был опубликован другим пользователем.");
    this.audit.record({ actorUserId: ctx.user.id, action: "template.published", moduleId: "spravki",
      entityType: "template_version", entityId: String(templateId), requestId: ctx.requestId });
    return this.templateOverview(externalServiceId);
  }

  capabilities(user) {
    return {
      reception: this.has(user, "spravki.reception") || this.has(user, "spravki.manage"),
      doctor: this.has(user, "spravki.doctor"),
      administrator: this.has(user, "spravki.administrator"),
      sync: this.has(user, "spravki.sync"),
      finance: this.has(user, "spravki.finance"),
      settings: this.has(user, "spravki.admin")
    };
  }

  isPureDoctor(capabilities) {
    return capabilities.doctor && !capabilities.reception && !capabilities.administrator && !capabilities.settings;
  }

  canPureDoctorView(request) {
    return request.routeType === "internal" && ["awaiting_doctor", "doctor_in_progress"].includes(request.workflowStage);
  }

  assertRequestVisible(request, user) {
    const capabilities = this.capabilities(user);
    if (this.isPureDoctor(capabilities) && !this.canPureDoctorView(request)) throw notFound("Заявка недоступна.");
  }

  assertDocumentVisible(request, document, user) {
    this.assertRequestVisible(request, user);
    const capabilities = this.capabilities(user);
    if (this.isPureDoctor(capabilities) && !documentVisibleForDoctor(request, document)) {
      throw notFound("Документ недоступен.");
    }
  }

  has(user, permission) { return this.permissions.has(user, permission); }

  async refreshCatalogs(ctx) {
    try {
      const firstCatalogSync = !this.repository.settings().lastCatalogSyncAt;
      const [doctors, services] = await Promise.all([
        this.registry.call("spravki", "visits", "catalogDoctors", {}, this.moduleContext(ctx)),
        this.registry.call("spravki", "visits", "catalogServices", {}, this.moduleContext(ctx))
      ]);
      const catalogTime = new Date().toISOString();
      this.storage.transaction((tx) => {
        this.repository.markCatalogInactive(tx);
        for (const doctor of doctors) this.repository.upsertCatalogDoctor(doctor, ctx.user.id, catalogTime, tx);
        for (const service of services) this.repository.upsertCatalogService(service, ctx.user.id, catalogTime, tx);

        const overview = this.repository.catalogOverview();
        const doctorIds = overview.doctors.filter((item) => item.isSelected && item.isActive).map((item) => String(item.id));
        const selectedServices = new Set(overview.services.filter((item) => item.isSelected && item.isActive
          && item.publishedTemplateVersionId).map((item) => String(item.id)));
        if (firstCatalogSync) for (const item of overview.services) {
          if (item.isActive && LEGACY_CODES.has(canonicalCode(item.code))) selectedServices.add(String(item.id));
        }
        for (const id of selectedServices) {
          const item = this.repository.serviceCatalogItem(id, tx);
          this.repository.ensureServiceInfrastructure(id, item.name, compatibilityElements(item.code), ctx.user.id, tx);
        }
        this.repository.saveTracking(doctorIds, [...selectedServices], ctx.user.id, tx);
        this.repository.setCatalogSuccess(doctors.length, services.length, ctx.user.id, tx);
      });
      this.audit.record({ actorUserId: ctx.user.id, action: "catalogs.synced", moduleId: "spravki",
        entityType: "mis_catalogs", entityId: "all", details: { doctors: doctors.length, services: services.length }, requestId: ctx.requestId });
      return this.repository.catalogOverview();
    } catch (error) {
      this.storage.transaction((tx) => this.repository.setCatalogError(safeError(error), ctx.user.id, tx));
      this.audit.record({ actorUserId: ctx.user.id, action: "catalogs.sync_failed", moduleId: "spravki",
        entityType: "mis_catalogs", entityId: "all", details: { safeError: safeError(error) }, requestId: ctx.requestId });
      throw error;
    }
  }

  saveTracking(input, ctx) {
    const data = parseTracking(input);
    this.storage.transaction((tx) => {
      for (const id of data.doctorIds) {
        const item = this.repository.doctorCatalogItem(id, tx);
        if (!item?.isActive) throw validationError(`Врач МИС ${id} не найден или неактивен.`);
      }
      for (const id of data.serviceIds) {
        const item = this.repository.serviceCatalogItem(id, tx);
        if (!item?.isActive) throw validationError(`Услуга МИС ${id} не найдена или неактивна.`);
        if (!item.templateVersionId) throw validationError(`Сначала опубликуйте шаблон услуги «${item.name}».`);
      }
      this.repository.saveTracking(data.doctorIds, data.serviceIds, ctx.user.id, tx);
    });
    this.audit.record({ actorUserId: ctx.user.id, action: "tracking.updated", moduleId: "spravki",
      entityType: "settings", entityId: "tracking", details: { doctors: data.doctorIds.length, services: data.serviceIds.length }, requestId: ctx.requestId });
    return this.repository.catalogOverview();
  }

  async syncFromMis(input, ctx) {
    const settings = this.repository.settings();
    const range = parseSync(input, { ...settings, timezone: this.config?.timezone || "Asia/Tashkent" });
    const tracking = this.repository.selectedTracking();
    if (!tracking.doctors.length) throw validationError("В настройках не выбраны врачи МИС.");
    if (!tracking.services.length) throw validationError("В настройках не выбраны услуги с опубликованными шаблонами.");

    await this.registry.call("spravki", "visits", "syncAppointmentsForPeriod", range, this.moduleContext(ctx));
    const visits = this.registry.call("spravki", "visits", "appointmentsForTracking",
      { ...range, doctorIds: tracking.doctors.map((item) => item.id) }, this.moduleContext(ctx));
    const staff = this.registry.call("spravki", "administrators", "activeStaff", {}, this.moduleContext(ctx));
    const staffByRenovatio = new Map(staff.filter((item) => item.renovatioUserId)
      .map((item) => [String(item.renovatioUserId), item]));
    const servicesById = new Map(tracking.services.map((item) => [String(item.id), item]));
    const foundKeys = new Set();
    let created = 0;
    let matched = 0;
    let updated = 0;
    let cancelled = 0;
    let attention = 0;
    let splitVisits = 0;

    this.storage.transaction((tx) => {
      const catalog = this.repository.ensureMisCatalog(tx);
      for (const tracked of tracking.services) this.repository.linkClinicService(catalog.clinicId, tracked.localServiceId, tx);
      for (const visit of visits) {
        if (isCancelledVisit(visit)) continue;
        const assignmentId = String(visit.originalAuthorId || visit.authorId || "");
        const assignment = staffByRenovatio.get(assignmentId) || {};
        const normalizedVisit = { ...visit, normalizedPatient: normalizePatient(visit) };
        const trackedServicesInVisit = (visit.services || []).filter((service) =>
          servicesById.has(String(service?.id ?? service?.service_id ?? ""))).length;
        if (trackedServicesInVisit > 1) splitVisits += 1;
        for (const service of visit.services || []) {
          const serviceId = String(service?.id ?? service?.service_id ?? "");
          const tracked = servicesById.get(serviceId);
          if (!tracked) continue;
          matched += 1;
          const key = `${visit.appointmentId}:${serviceId}`;
          foundKeys.add(key);
          const result = this.repository.importRequest(normalizedVisit, service, tracked, catalog.clinicId, ctx.user.id, assignment);
          if (result.created) {
            created += 1;
            this.repository.addHistory(result.id, "imported_from_mis", null, "new", `Визит ${visit.appointmentId}`, ctx.user.id);
            this.events.enqueue({ eventType: "spravki.request.created.v1", producer: "spravki", actorUserId: ctx.user.id,
              organizationId: ctx.user.organization_id, entityId: String(result.id), payload: { requestId: result.id } }, tx);
          } else if (result.updated) updated += 1;
        }
      }
      const candidates = this.repository.reconciliationCandidates({ ...range,
        doctorIds: tracking.doctors.map((item) => String(item.id)), serviceIds: tracking.services.map((item) => String(item.id)) });
      for (const item of candidates) {
        if (foundKeys.has(`${item.appointmentId}:${item.serviceId}`)) continue;
        const outcome = this.repository.markMissingFromMis(item, "Визит отменён или отслеживаемая услуга удалена в МИС.", ctx.user.id);
        if (outcome === "cancelled") cancelled += 1;
        else if (outcome === "attention") attention += 1;
      }
      const result = { ...range, doctors: tracking.doctors.length, visits: visits.length, matched, created, updated, splitVisits,
        cancelled, attention, finishedAt: new Date().toISOString(), status: "success" };
      this.repository.saveLastSync(result, ctx.user.id, tx);
    });
    const result = this.repository.lastSync();
    this.audit.record({ actorUserId: ctx.user.id, action: "mis.synced", moduleId: "spravki", entityType: "requests",
      entityId: `${range.dateFrom}:${range.dateTo}`, details: { ...result, visits: result.visits }, requestId: ctx.requestId });
    return result;
  }

  recordAutoSyncFailure(error, userId = 1) {
    const current = this.repository.lastSync() || {};
    this.storage.transaction((tx) => this.repository.saveLastSync({ ...current, status: "error", safeError: safeError(error),
      failedAt: new Date().toISOString(), nextAttemptAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() }, userId, tx));
    this.audit.record({ actorUserId: userId, action: "mis.sync_failed", moduleId: "spravki",
      entityType: "requests", entityId: "auto", details: { safeError: safeError(error) }, requestId: "spravki-auto-sync" });
  }

  async refreshPatient(id, ctx) {
    const current = this.repository.request(id);
    if (!current) throw notFound("Заявка не найдена.");
    if (!["new", "reception_in_progress", "returned_reception"].includes(current.workflowStage)) {
      throw validationError("Данные пациента можно обновить только на этапе ресепшена.");
    }
    this.assertReceptionOwner(current, ctx.user);
    if (current.legalSnapshot) throw validationError("После передачи заявки юридический снимок данных не обновляется.");
    const visit = await this.registry.call("spravki", "visits", "refreshAppointment",
      { appointmentId: current.externalAppointmentId, visitDate: current.visitDate }, this.moduleContext(ctx));
    if (!visit || String(visit.appointmentId || "") !== String(current.externalAppointmentId)) {
      throw validationError("МИС не вернула запрошенный визит. Данные заявки не изменены.");
    }
    const service = (visit.services || []).find((item) => String(item?.id ?? item?.service_id ?? "") === String(current.externalServiceId));
    if (!service) throw validationError("После обновления услуга больше не найдена в визите МИС.");
    const tracked = this.repository.serviceCatalogItem(current.externalServiceId);
    if (!tracked?.localServiceId || !tracked?.templateVersionId) throw validationError("Для услуги не настроен опубликованный шаблон.");
    const staff = this.registry.call("spravki", "administrators", "activeStaff", {}, this.moduleContext(ctx));
    const assignmentId = String(visit.originalAuthorId || visit.authorId || "");
    const assignment = staff.find((item) => String(item.renovatioUserId || "") === assignmentId) || {};
    this.repository.importRequest({ ...visit, normalizedPatient: normalizePatient(visit) }, service, tracked,
      this.repository.ensureMisCatalog().clinicId, ctx.user.id, assignment, { forceRefresh: true });
    this.audit.record({ actorUserId: ctx.user.id, action: "patient.refreshed_from_mis", moduleId: "spravki",
      entityType: "request", entityId: String(id), requestId: ctx.requestId });
    return this.details(id, ctx.user, { allowHidden: true });
  }

  claim(id, input, ctx) {
    const data = parseAction(input);
    const current = this.repository.request(id);
    if (!current) throw notFound("Заявка не найдена.");
    const staff = this.registry.call("spravki", "administrators", "activeStaff", {}, this.moduleContext(ctx));
    const profile = staff.find((item) => Number(item.platformUserId) === Number(ctx.user.id));
    if (!profile) throw validationError("Ваш пользователь не связан с активным сотрудником в модуле «Администраторы». Настройте связь и повторите.");
    let changed;
    this.storage.transaction((tx) => {
      changed = this.repository.claimRequest(id, profile, data.version, tx);
      if (changed) this.repository.addHistory(id, "claimed", null, current.workflowStage, "", ctx.user.id, tx);
    });
    if (!changed) throw conflict("Заявка уже назначена или изменена другим пользователем.", { current: this.details(id, ctx.user) });
    this.audit.record({ actorUserId: ctx.user.id, action: "request.claimed", moduleId: "spravki",
      entityType: "request", entityId: String(id), requestId: ctx.requestId });
    return this.details(id, ctx.user, { allowHidden: true });
  }

  saveReception(id, input, ctx) {
    const current = this.repository.request(id);
    if (!current) throw notFound("Заявка не найдена.");
    if (!["new", "reception_in_progress", "returned_reception"].includes(current.workflowStage)) throw validationError("Эту заявку уже нельзя редактировать на ресепшене.");
    if (!current.assignedUserId) throw validationError("Сначала нажмите «Взять себе».");
    if (current.assignedUserId && Number(current.assignedUserId) !== Number(ctx.user.id)) throw forbidden("Заявка назначена другому администратору.");
    const data = parseReception(input);
    if (data.routeType === "external") {
      const partner = this.repository.partner(data.partnerClinicId);
      if (!partner?.active) throw validationError("Для внешнего маршрута выберите активную клинику-контрагента.");
    }
    const template = this.repository.template(current.templateVersionId);
    const values = validateTemplateValues(template, { ...data.values, driver_categories: data.categories });
    let changed = 0;
    this.storage.transaction((tx) => {
      changed = this.repository.updateReception(id, data, ctx.user.id, tx);
      if (changed) this.repository.saveRequestValues(id, values, ctx.user.id, tx);
    });
    if (!changed) throw conflict("Заявка уже изменена другим пользователем. Обновите страницу.", { current: this.repository.details(id) });
    this.audit.record({ actorUserId: ctx.user.id, action: "request.reception_saved", moduleId: "spravki",
      entityType: "request", entityId: String(id), requestId: ctx.requestId });
    return this.details(id, ctx.user);
  }

  action(id, actionName, input, ctx) {
    const data = parseAction(input);
    const current = this.repository.details(id);
    if (!current) throw notFound("Заявка не найдена.");
    this.assertRequestVisible(current, ctx.user);
    const capabilities = this.capabilities(ctx.user);
    const action = String(actionName || "");
    if (data.version && Number(data.version) !== Number(current.version)) {
      throw conflict("Заявка уже изменена другим пользователем. Обновите страницу.", { current: this.details(id, ctx.user) });
    }
    if (action === "send_to_doctor") {
      if (!capabilities.reception) throw forbidden();
      this.assertReceptionOwner(current, ctx.user);
      if (!["new", "reception_in_progress", "returned_reception"].includes(current.workflowStage)) throw validationError("Заявка не находится на этапе ресепшена.");
      if (current.routeType !== "internal") throw validationError("Для передачи главному врачу выберите маршрут «Наша клиника».");
      const readiness = readinessFor(current);
      if (!readiness.ready) throw validationError("Заявку нельзя передать главному врачу. Заполните недостающие данные.", { readiness });
      const snapshot = buildLegalSnapshot(current, ctx.user.id);
      this.storage.transaction((tx) => {
        this.repository.setLegalSnapshot(id, snapshot, ctx.user.id, tx);
        this.events.enqueue({ eventType: "spravki.request.status_changed.v1", producer: "spravki", actorUserId: ctx.user.id,
          organizationId: ctx.user.organization_id, entityId: String(id), payload: { stage: "awaiting_doctor" } }, tx);
      });
    } else if (action === "send_to_partner") {
      if (!capabilities.reception) throw forbidden();
      this.assertReceptionOwner(current, ctx.user);
      if (!["new", "reception_in_progress", "returned_reception"].includes(current.workflowStage)) throw validationError("Заявка не находится на этапе ресепшена.");
      if (current.routeType !== "external") throw validationError("Выберите маршрут «Клиника-контрагент».");
      const partner = this.repository.partner(current.partnerClinicId);
      if (!partner?.active) throw validationError("Выберите активную клинику-контрагента.");
      const tariff = partner.tariffs.find((item) => String(item.externalServiceId) === String(current.externalServiceId));
      if (!tariff) throw validationError("Для выбранной клиники не настроен тариф этой услуги.");
      const readiness = readinessFor(current);
      if (!readiness.ready) throw validationError("Заявка не готова к передаче контрагенту.", { readiness });
      const snapshot = buildLegalSnapshot(current, ctx.user.id);
      this.storage.transaction((tx) => {
        this.repository.setPartnerSnapshot(id, snapshot, ctx.user.id, tx);
        this.repository.createPartnerCharge(current, ctx.user.id, tx);
      });
    } else if (action === "partner_waiting_receipt") {
      if (!capabilities.reception && !capabilities.administrator) throw forbidden();
      if (current.workflowStage !== "external_sent") throw validationError("Заявка ещё не отправлена контрагенту.");
      this.storage.transaction((tx) => this.repository.transitionStage(id, current.workflowStage,
        "external_waiting_receipt", "doctor", "", ctx.user.id, tx));
    } else if (action === "partner_received") {
      if (!capabilities.administrator) throw forbidden();
      if (current.workflowStage !== "external_waiting_receipt") throw validationError("Заявка ещё не ожидает получения пациентом.");
      this.storage.transaction((tx) => this.repository.transitionStage(id, current.workflowStage,
        "external_received", "delivered", "", ctx.user.id, tx));
    } else if (action === "start_doctor") {
      if (!capabilities.doctor) throw forbidden();
      if (current.workflowStage !== "awaiting_doctor") throw validationError("Заявка не ожидает главного врача.");
      this.storage.transaction((tx) => this.repository.transitionStage(id, current.workflowStage,
        "doctor_in_progress", "doctor", "", ctx.user.id, tx));
    } else if (action === "return_to_reception") {
      if (!capabilities.doctor) throw forbidden();
      if (!["awaiting_doctor", "doctor_in_progress"].includes(current.workflowStage)) throw validationError("Заявку нельзя вернуть с этого этапа.");
      if (!data.reason) throw validationError("Укажите причину возврата заявки.");
      this.storage.transaction((tx) => this.repository.transitionStage(id, current.workflowStage,
        "returned_reception", "reception", data.reason, ctx.user.id, tx));
    } else if (action === "mark_ready") {
      if (!capabilities.doctor) throw forbidden();
      if (current.workflowStage !== "doctor_in_progress") throw validationError("Сначала возьмите заявку в работу.");
      if (/^by_/.test(canonicalCode(current.externalServiceCode))) throw validationError("Сначала сформируйте, распечатайте и подтвердите проверку справки.");
      this.storage.transaction((tx) => this.repository.transitionStage(id, current.workflowStage,
        "ready", "ready", "", ctx.user.id, tx));
    } else if (action === "deliver") {
      if (!capabilities.administrator) throw forbidden();
      if (current.workflowStage !== "ready") throw validationError("Справка ещё не готова к выдаче.");
      this.storage.transaction((tx) => this.repository.transitionStage(id, current.workflowStage,
        "delivered", "delivered", data.reason, ctx.user.id, tx));
    } else if (action === "cancel") {
      if (!capabilities.reception && !capabilities.doctor) throw forbidden();
      if (!data.reason) throw validationError("Укажите причину отмены.");
      if (["delivered", "external_received", "cancelled"].includes(current.workflowStage)) throw validationError("Заявку нельзя отменить с этого этапа.");
      const charge = current.partnerChargeId ? this.repository.partnerLedgerEntry(current.partnerChargeId) : null;
      if (charge && !charge.isReversed && data.reverseCharge === null) {
        throw validationError("Выберите, оставить начисленный долг контрагенту или сторнировать его.");
      }
      this.storage.transaction((tx) => {
        if (charge && !charge.isReversed && data.reverseCharge) {
          this.repository.reversePartnerLedgerEntry(charge.id, `Отмена заявки ${current.number}: ${data.reason}`, ctx.user.id, tx);
        }
        this.repository.transitionStage(id, current.workflowStage, "cancelled", "cancelled", data.reason, ctx.user.id, tx);
      });
    } else if (action === "resolve_attention") {
      if (!current.attentionRequired) throw validationError("У заявки нет неразрешённого изменения МИС.");
      if (["delivered", "external_received", "cancelled"].includes(current.workflowStage)) {
        throw validationError("На завершённом этапе отметку внимания изменить нельзя.");
      }
      if (["new", "reception_in_progress", "returned_reception"].includes(current.workflowStage)) {
        if (!capabilities.reception) throw forbidden();
        this.assertReceptionOwner(current, ctx.user);
      } else if (["awaiting_doctor", "doctor_in_progress"].includes(current.workflowStage)) {
        if (!capabilities.doctor) throw forbidden();
      } else if (!capabilities.reception && !capabilities.administrator) throw forbidden();
      if (!data.reason) throw validationError("Опишите принятое решение по изменению МИС.");
      this.storage.transaction((tx) => this.repository.clearAttention(id, data.reason, ctx.user.id, tx));
    } else throw validationError("Неизвестное действие с заявкой.");
    this.audit.record({ actorUserId: ctx.user.id, action: `request.${action}`, moduleId: "spravki",
      entityType: "request", entityId: String(id), requestId: ctx.requestId });
    return this.details(id, ctx.user, { allowHidden: true });
  }

  assertReceptionOwner(current, user) {
    if (!current.assignedUserId) throw validationError("Сначала нажмите «Взять себе».");
    if (Number(current.assignedUserId) !== Number(user.id)) throw forbidden("Заявка назначена другому администратору.");
  }

  workflow(id, input, ctx) {
    const current = this.repository.request(id);
    if (!current) throw notFound("Заявка не найдена.");
    const data = parseWorkflow(input);
    if (!(transitions[current.workflowStatus] || []).includes(data.status)) throw validationError("Такой переход статуса недоступен.");
    const action = data.status === "doctor" ? "send_to_doctor" : data.status === "ready" ? "mark_ready"
      : data.status === "delivered" ? "deliver" : data.status === "cancelled" ? "cancel" : "return_to_reception";
    return this.action(id, action, { reason: data.comment, version: current.version }, ctx);
  }

  async addDocument(id, req, ctx) {
    const request = this.repository.details(id);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentEditable(request, ctx.user);
    const dir = path.join(this.config.uploadDir, "spravki", String(id));
    fs.mkdirSync(dir, { recursive: true });
    const temporary = path.join(dir, `.${randomUUID()}.upload`);
    let target = temporary;
    let committed = false;
    try {
      const upload = await readMultipartFile(req, { destination: temporary, limit: 10 * 1024 * 1024 });
      const mimeType = detectMimeType(temporary);
      await inspectImageFile(temporary, mimeType);
      let pageCount = 1;
      if (mimeType === "application/pdf") {
        try {
          const pdf = await PDFDocument.load(fs.readFileSync(temporary));
          pageCount = pdf.getPageCount();
          if (pageCount < 1 || pageCount > 100) throw validationError("PDF должен содержать от 1 до 100 страниц.");
        } catch (error) {
          if (error?.status) throw error;
          throw validationError("PDF повреждён, защищён паролем или имеет неподдерживаемую структуру.");
        }
      }
      const data = { ...parseDocument({ documentType: upload.fields.documentType,
        originalName: path.basename(upload.file.originalName || "scan"), mimeType,
        sizeBytes: upload.file.sizeBytes, sha256: upload.file.sha256 }), pageCount };
      validateOriginalExtension(data.originalName, data.mimeType);
      validateDocumentForRequest(request, data);
      if (this.repository.duplicateDocument(id, data.sha256)) throw validationError("Этот файл уже загружен в заявку.");
      const shareWithSiblings = ["1", "true", "on", "yes"].includes(String(upload.fields.shareWithSiblings || "").toLowerCase());
      const sharedTargets = [];
      const sharedSkipped = [];
      if (shareWithSiblings) {
        for (const sibling of request.siblings || []) {
          const targetRequest = this.repository.details(sibling.id);
          if (!targetRequest || !["new", "reception_in_progress", "returned_reception"].includes(targetRequest.workflowStage)) {
            sharedSkipped.push({ requestId: sibling.id, reason: "Заявка уже передана дальше." });
            continue;
          }
          if (targetRequest.assignedUserId && Number(targetRequest.assignedUserId) !== Number(ctx.user.id)) {
            sharedSkipped.push({ requestId: sibling.id, reason: "Заявка назначена другому администратору." });
            continue;
          }
          try {
            validateDocumentForRequest(targetRequest, data);
            if (!this.repository.duplicateDocument(targetRequest.id, data.sha256)) sharedTargets.push(targetRequest);
            else sharedSkipped.push({ requestId: sibling.id, reason: "Такой файл уже прикреплён." });
          } catch (error) { sharedSkipped.push({ requestId: sibling.id, reason: safeError(error) }); }
        }
      }
      const relative = path.join("spravki", "blobs", data.sha256.slice(0, 2), `${randomUUID()}${extension(data.mimeType)}`);
      target = path.join(this.config.uploadDir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.renameSync(temporary, target);
      let documentId;
      const sharedToRequestIds = [];
      this.storage.transaction((tx) => {
        const blobId = this.repository.addDocumentBlob(data, relative, ctx.user.id, tx);
        documentId = this.repository.addDocument(id, data, ctx.user.id, relative, { blobId }, tx);
        const source = { id: documentId, documentType: data.type, originalName: data.originalName,
          mimeType: data.mimeType, sizeBytes: data.sizeBytes, sha256: data.sha256, pageCount: data.pageCount,
          storagePath: relative, blobId };
        for (const targetRequest of sharedTargets) {
          this.repository.linkDocument(targetRequest.id, source, ctx.user.id, tx);
          sharedToRequestIds.push(targetRequest.id);
        }
      });
      committed = true;
      this.audit.record({ actorUserId: ctx.user.id, action: "document.uploaded", moduleId: "spravki",
        entityType: "document", entityId: String(documentId), requestId: ctx.requestId,
        details: { requestId: id, mimeType: data.mimeType, sizeBytes: data.sizeBytes, sha256: data.sha256,
          sharedToRequestIds, sharedSkipped } });
      return { ...publicDocument(this.repository.document(documentId)), sharedToRequestIds, sharedSkipped };
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      if (!committed && target !== temporary) fs.rmSync(target, { force: true });
      throw error;
    }
  }

  async replaceDocument(id, req, ctx) {
    const previous = this.repository.document(id);
    if (!previous) throw notFound("Документ не найден.");
    const request = this.repository.details(previous.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentEditable(request, ctx.user);
    const dir = path.join(this.config.uploadDir, "spravki", String(previous.requestId));
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temporary = path.join(dir, `.${randomUUID()}.replacement`);
    let target = temporary;
    let committed = false;
    try {
      const upload = await readMultipartFile(req, { destination: temporary, limit: 10 * 1024 * 1024 });
      const mimeType = detectMimeType(temporary);
      await inspectImageFile(temporary, mimeType);
      const pageCount = await inspectPageCount(temporary, mimeType);
      const data = { ...parseDocument({ documentType: previous.documentType,
        originalName: path.basename(upload.file.originalName || "scan"), mimeType,
        sizeBytes: upload.file.sizeBytes, sha256: upload.file.sha256 }), pageCount };
      validateOriginalExtension(data.originalName, data.mimeType);
      const parsedVersion = parseDocumentRotation({ version: upload.fields.version });
      validateDocumentForRequest(request, data);
      if (data.sha256 === previous.sha256) throw validationError("Выбран тот же файл; замена не требуется.");
      const duplicate = this.repository.duplicateDocument(previous.requestId, data.sha256);
      if (duplicate && Number(duplicate.id) !== Number(previous.id)) throw validationError("Этот файл уже загружен в заявку.");
      const relative = path.join("spravki", "blobs", data.sha256.slice(0, 2), `${randomUUID()}${extension(data.mimeType)}`);
      target = path.join(this.config.uploadDir, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.renameSync(temporary, target);
      let replacementId;
      this.storage.transaction((tx) => {
        const blobId = this.repository.addDocumentBlob(data, relative, ctx.user.id, tx);
        replacementId = this.repository.replaceDocument(previous.id, data, ctx.user.id, relative, blobId,
          parsedVersion.version, tx);
        if (!replacementId) throw conflict("Документ уже изменён другим пользователем.");
      });
      committed = true;
      this.audit.record({ actorUserId: ctx.user.id, action: "document.replaced", moduleId: "spravki",
        entityType: "document", entityId: String(replacementId), requestId: ctx.requestId,
        details: { requestId: previous.requestId, replacesDocumentId: previous.id, sha256: data.sha256,
          mimeType: data.mimeType, sizeBytes: data.sizeBytes } });
      return publicDocument(this.repository.document(replacementId));
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      if (!committed && target !== temporary) fs.rmSync(target, { force: true });
      throw error;
    }
  }

  rotateDocument(id, input, ctx) {
    const document = this.repository.document(id);
    if (!document) throw notFound("Документ не найден.");
    const request = this.repository.details(document.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentVisible(request, document, ctx.user);
    const capabilities = this.capabilities(ctx.user);
    if (["new", "reception_in_progress", "returned_reception"].includes(request.workflowStage)) {
      if (!capabilities.reception) throw forbidden();
      this.assertReceptionOwner(request, ctx.user);
    } else if (["awaiting_doctor", "doctor_in_progress"].includes(request.workflowStage)) {
      if (!capabilities.doctor) throw forbidden();
    } else throw validationError("На этом этапе поворот документов заблокирован.");
    const data = parseDocumentRotation(input);
    if (data.version && Number(data.version) !== Number(document.version)) throw conflict("Документ уже изменён другим пользователем.");
    if (document.mimeType === "application/pdf" && Number(data.page || 1) > Number(document.pageCount || 1)) {
      throw validationError("В PDF нет такой страницы.");
    }
    let updated;
    this.storage.transaction((tx) => { updated = this.repository.rotateDocument(id, data.page, ctx.user.id, tx); });
    this.audit.record({ actorUserId: ctx.user.id, action: "document.rotated", moduleId: "spravki",
      entityType: "document", entityId: String(id), requestId: ctx.requestId });
    return publicDocument(updated);
  }

  reorderDocumentPages(id, input, ctx) {
    const document = this.repository.document(id);
    if (!document) throw notFound("Документ не найден.");
    if (document.mimeType !== "application/pdf") throw validationError("Порядок страниц можно менять только у PDF.");
    const request = this.repository.details(document.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentEditable(request, ctx.user);
    const data = parseDocumentPageOrder(input);
    const expected = Array.from({ length: Number(document.pageCount || 1) }, (_, index) => index + 1);
    const submitted = [...data.pageOrder].sort((left, right) => left - right);
    if (submitted.length !== expected.length || submitted.some((value, index) => value !== expected[index])) {
      throw validationError("Порядок должен содержать каждую страницу PDF ровно один раз.");
    }
    let changed;
    this.storage.transaction((tx) => {
      changed = this.repository.reorderDocumentPages(id, data.pageOrder, data.version, ctx.user.id, tx);
    });
    if (!changed) throw conflict("Документ уже изменён другим пользователем.");
    this.audit.record({ actorUserId: ctx.user.id, action: "document.pages_reordered", moduleId: "spravki",
      entityType: "document", entityId: String(id), requestId: ctx.requestId, details: { pageOrder: data.pageOrder } });
    return publicDocument(this.repository.document(id));
  }

  reorderDocuments(id, input, ctx) {
    const request = this.repository.details(id);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentEditable(request, ctx.user);
    const data = parseDocumentOrder(input);
    const currentIds = request.documents.map((item) => Number(item.id)).sort((left, right) => left - right);
    const submittedIds = [...data.documentIds].sort((left, right) => left - right);
    if (currentIds.length !== submittedIds.length || currentIds.some((value, index) => value !== submittedIds[index])) {
      throw validationError("Порядок должен содержать все действующие документы заявки ровно один раз.");
    }
    let changed;
    this.storage.transaction((tx) => { changed = this.repository.reorderDocuments(id, data.documentIds, data.version, ctx.user.id, tx); });
    if (!changed) throw conflict("Заявка уже изменена другим пользователем.", { current: this.details(id, ctx.user) });
    this.audit.record({ actorUserId: ctx.user.id, action: "documents.reordered", moduleId: "spravki",
      entityType: "request", entityId: String(id), requestId: ctx.requestId, details: { documentIds: data.documentIds } });
    return this.details(id, ctx.user);
  }

  deleteDocument(id, ctx) {
    const document = this.repository.document(id);
    if (!document) throw notFound("Документ не найден.");
    const request = this.repository.request(document.requestId);
    this.assertDocumentEditable(request, ctx.user);
    this.storage.transaction((tx) => this.repository.softDeleteDocument(id, ctx.user.id, tx));
    this.audit.record({ actorUserId: ctx.user.id, action: "document.soft_deleted", moduleId: "spravki",
      entityType: "document", entityId: String(id), requestId: ctx.requestId });
    return { deleted: true };
  }

  async generatePrint(requestId, input, ctx) {
    if (!this.capabilities(ctx.user).doctor) throw forbidden();
    const request = this.repository.details(requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertRequestVisible(request, ctx.user);
    if (request.workflowStage !== "doctor_in_progress") throw validationError("Справку можно сформировать только после взятия заявки врачом в работу.");
    if (!/^by_/.test(canonicalCode(request.externalServiceCode))) throw validationError("Для этой услуги печатный шаблон пока не настроен.");
    const data = parsePrintAction(input);
    if (data.version && Number(data.version) !== Number(request.version)) {
      throw conflict("Заявка уже изменилась. Обновите страницу перед формированием справки.",
        { current: this.details(requestId, ctx.user) });
    }
    if (request.printRuns.length && !data.reason) throw validationError("Для повторного формирования укажите причину: брак, испорченный бланк, исправление, дубликат или другое.");
    const storedProfile = this.repository.printProfileForService(request.externalServiceId, data.printProfileId);
    if (!storedProfile) throw validationError("Печатный профиль 003-В/у не настроен.");
    const profile = driverPrintProfile(storedProfile);
    const snapshot = request.legalSnapshot || buildLegalSnapshot(request, ctx.user.id);
    const directory = path.join(this.config.generatedDir, "spravki", String(requestId));
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const token = randomUUID();
    const temporary = path.join(directory, `.${token}.partial.pdf`);
    const relative = path.join("spravki", String(requestId), `${token}.pdf`);
    const target = path.join(this.config.generatedDir, relative);
    let committed = false;
    try {
      await generateDriverCertificatePdf(temporary, snapshot, profile);
      const bytes = fs.readFileSync(temporary);
      if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("Генератор вернул повреждённый PDF.");
      fs.renameSync(temporary, target);
      let printRunId;
      this.storage.transaction((tx) => {
        printRunId = this.repository.addPrintRun(requestId, profile, relative,
          createHash("sha256").update(bytes).digest("hex"), bytes.length, snapshot, data.reason, ctx.user.id, tx);
        this.repository.createSnapshot(requestId, "print", { printRunId, profile, snapshot }, ctx.user.id, tx);
      });
      committed = true;
      this.audit.record({ actorUserId: ctx.user.id, action: request.printRuns.length ? "print.reprint_generated" : "print.generated",
        moduleId: "spravki", entityType: "print_run", entityId: String(printRunId), requestId: ctx.requestId,
        details: { requestId, reason: data.reason, sha256: createHash("sha256").update(bytes).digest("hex") } });
      return this.details(requestId, ctx.user);
    } catch (error) {
      fs.rmSync(temporary, { force: true });
      if (!committed) fs.rmSync(target, { force: true });
      throw error;
    }
  }

  confirmPrint(printRunId, ctx) {
    if (!this.capabilities(ctx.user).doctor) throw forbidden();
    const run = this.repository.printRun(printRunId);
    if (!run) throw notFound("Версия печати не найдена.");
    const request = this.repository.request(run.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertRequestVisible(request, ctx.user);
    if (request.workflowStage !== "doctor_in_progress") throw validationError("Печать уже подтверждена или заявка находится на другом этапе.");
    if (Number(request.latestPrintRunId) !== Number(run.id)) {
      throw validationError("Подтвердить можно только последнюю сформированную версию справки.");
    }
    this.storage.transaction((tx) => this.repository.confirmPrint(printRunId, ctx.user.id, tx));
    this.audit.record({ actorUserId: ctx.user.id, action: "print.checked", moduleId: "spravki",
      entityType: "print_run", entityId: String(printRunId), requestId: ctx.requestId });
    return this.details(run.requestId, ctx.user, { allowHidden: true });
  }

  downloadPrint(id, user, res) {
    const run = this.repository.printRun(id);
    if (!run) throw notFound("Версия печати не найдена.");
    const request = this.repository.request(run.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertRequestVisible(request, user);
    const file = path.resolve(this.config.generatedDir, run.storagePath);
    const root = `${path.resolve(this.config.generatedDir)}${path.sep}`;
    if (!file.startsWith(root) || !fs.existsSync(file)) throw notFound("PDF печати не найден.");
    res.writeHead(200, { "content-type": "application/pdf", "content-length": fs.statSync(file).size,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(`Справка-${run.requestId}-v${run.sequenceNumber}.pdf`)}`,
      "cache-control": "no-store", "x-content-type-options": "nosniff" });
    fs.createReadStream(file).pipe(res);
  }

  assertDocumentEditable(request, user) {
    if (!["new", "reception_in_progress", "returned_reception"].includes(request.workflowStage)) throw validationError("Сканы уже нельзя изменять на этом этапе.");
    this.assertReceptionOwner(request, user);
  }

  downloadDocument(id, user, res) {
    const doc = this.repository.document(id);
    if (!doc) throw notFound("Документ не найден.");
    const request = this.repository.details(doc.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentVisible(request, doc, user);
    const file = path.resolve(this.config.uploadDir, doc.storagePath);
    const root = `${path.resolve(this.config.uploadDir)}${path.sep}`;
    if (!file.startsWith(root) || !fs.existsSync(file)) throw notFound("Файл документа не найден.");
    res.writeHead(200, { "content-type": doc.mimeType, "content-length": fs.statSync(file).size,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(doc.originalName)}`,
      "cache-control": "no-store", "x-content-type-options": "nosniff" });
    fs.createReadStream(file).pipe(res);
  }

  async previewDocument(id, user, res) {
    const document = this.repository.document(id);
    if (!document) throw notFound("Документ не найден.");
    const request = this.repository.details(document.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentVisible(request, document, user);
    const file = path.resolve(this.config.uploadDir, document.storagePath);
    const root = `${path.resolve(this.config.uploadDir)}${path.sep}`;
    if (!file.startsWith(root) || !fs.existsSync(file)) throw notFound("Файл документа не найден.");
    let output;
    let contentType;
    try {
      if (document.mimeType === "application/pdf") {
        output = await renderPdfState(file, document);
        contentType = "application/pdf";
      } else {
        output = await renderImagePreview(file, document, 2400, 2400, 90);
        contentType = "image/jpeg";
      }
    } catch { throw validationError("Документ повреждён или имеет неподдерживаемую структуру и не может быть показан."); }
    res.writeHead(200, { "content-type": contentType, "content-length": output.length,
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(document.originalName)}`,
      "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(output);
  }

  async thumbnailDocument(id, user, res) {
    const document = this.repository.document(id);
    if (!document) throw notFound("Документ не найден.");
    const request = this.repository.details(document.requestId);
    if (!request) throw notFound("Заявка не найдена.");
    this.assertDocumentVisible(request, document, user);
    let output;
    let contentType;
    if (document.mimeType === "application/pdf") {
      output = Buffer.from(pdfThumbnailSvg(document.pageCount), "utf8");
      contentType = "image/svg+xml; charset=utf-8";
    } else {
      const file = path.resolve(this.config.uploadDir, document.storagePath);
      const root = `${path.resolve(this.config.uploadDir)}${path.sep}`;
      if (!file.startsWith(root) || !fs.existsSync(file)) throw notFound("Файл документа не найден.");
      try { output = await renderImagePreview(file, document, 360, 280, 82); }
      catch { output = Buffer.from(imageThumbnailSvg(), "utf8"); contentType = "image/svg+xml; charset=utf-8"; }
      contentType ||= "image/jpeg";
    }
    res.writeHead(200, { "content-type": contentType, "content-length": output.length,
      "cache-control": "private, max-age=300", "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" });
    res.end(output);
  }

  moduleContext(ctx) {
    return { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, platform: this.platform,
      user: ctx.user, requestId: ctx.requestId };
  }
}

function publicDocument(document) {
  if (!document) return document;
  const { storagePath: _storagePath, blobId: _blobId, ...safe } = document;
  return safe;
}

function documentTemplateElement(request, document) {
  const code = document?.documentType || document?.type;
  return request.template?.elements?.find((element) => element.type === "document" && element.code === code) || null;
}

function documentVisibleForDoctor(request, document) {
  const element = documentTemplateElement(request, document);
  return !element || element.doctorVisible !== false
    && elementApplies(element, request.values || {}, request.routeType);
}

function documentVisibleInPartnerText(request, document) {
  const element = documentTemplateElement(request, document);
  return !element || element.partnerTextVisible !== false
    && elementApplies(element, request.values || {}, "external");
}

function doctorVisibleRequest(item) {
  const documents = (item.documents || []).filter((document) => documentVisibleForDoctor(item, document));
  const visibleIds = new Set(documents.map((document) => Number(document.id)));
  const visibleElements = item.template?.elements?.filter((element) => element.doctorVisible !== false
    && elementApplies(element, item.values || {}, item.routeType)) || [];
  const visibleCodes = new Set(visibleElements.filter((element) => element.type !== "document").map((element) => element.code));
  const values = item.template ? Object.fromEntries(Object.entries(item.values || {})
    .filter(([code]) => visibleCodes.has(code))) : item.values;
  const legalSnapshot = item.legalSnapshot ? { ...item.legalSnapshot,
    values: item.template ? Object.fromEntries(Object.entries(item.legalSnapshot.values || {})
      .filter(([code]) => visibleCodes.has(code))) : item.legalSnapshot.values,
    documents: (item.legalSnapshot.documents || []).filter((document) => visibleIds.has(Number(document.id))) } : null;
  const template = item.template ? { ...item.template, elements: visibleElements } : item.template;
  return { ...item, documents, legalSnapshot, template, values };
}

function validateOriginalExtension(originalName, mimeType) {
  const allowed = {
    "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/webp": [".webp"],
    "image/heic": [".heic", ".heif"], "application/pdf": [".pdf"]
  }[mimeType] || [];
  if (!allowed.includes(path.extname(String(originalName || "")).toLowerCase())) {
    throw validationError("Расширение файла не соответствует его содержимому.");
  }
}

function publicPrintProfile(profile) {
  const { backgroundFrontPath, backgroundBackPath, backgroundFrontFile: _frontFile,
    backgroundBackFile: _backFile, ...safe } = profile;
  return { ...safe, backgroundFrontUploaded: Boolean(backgroundFrontPath),
    backgroundBackUploaded: Boolean(backgroundBackPath) };
}

function publicRequestDetails(item) {
  return { ...item, documents: (item.documents || []).map(publicDocument),
    printRuns: (item.printRuns || []).map((run) => {
      const { storagePath: _storagePath, ...safe } = run;
      return safe;
    }) };
}

function countBy(items, key) {
  const result = {};
  for (const item of items || []) result[item[key]] = Number(result[item[key]] || 0) + 1;
  return result;
}

function requestRequiresAction(request, user, capabilities) {
  const receptionStages = ["new", "reception_in_progress", "returned_reception"];
  if (capabilities.doctor && !capabilities.reception && !capabilities.administrator && !capabilities.settings) {
    return request.routeType === "internal" && ["awaiting_doctor", "doctor_in_progress"].includes(request.workflowStage);
  }
  if (request.attentionRequired && !["delivered", "external_received", "cancelled"].includes(request.workflowStage)
    && (capabilities.reception || capabilities.doctor || capabilities.administrator)) return true;
  if (capabilities.reception && receptionStages.includes(request.workflowStage)
    && (!request.assignedUserId || Number(request.assignedUserId) === Number(user.id))) return true;
  if (capabilities.reception && request.workflowStage === "external_sent") return true;
  if (capabilities.administrator && ["ready", "external_waiting_receipt"].includes(request.workflowStage)) return true;
  return capabilities.doctor && ["awaiting_doctor", "doctor_in_progress"].includes(request.workflowStage);
}

function compatibilityElements(code) {
  const documents = [
    { code: "passport", type: "document", label: "Паспорт", order: 10, required: true,
      documentRules: { mimeTypes: ["image/jpeg","image/png","image/webp","image/heic","application/pdf"], multiple: true, routes: ["internal","external"] } },
    { code: "registration", type: "document", label: "Регистрация / прописка", order: 20, required: true,
      documentRules: { mimeTypes: ["image/jpeg","image/png","image/webp","image/heic","application/pdf"], multiple: true, routes: ["internal","external"] } },
    { code: "snils", type: "document", label: "СНИЛС", order: 30, required: true,
      documentRules: { mimeTypes: ["image/jpeg","image/png","image/webp","image/heic","application/pdf"], multiple: false, routes: ["internal","external"] } },
    { code: "old_license", type: "document", label: "Старые водительские права", order: 40, required: false,
      documentRules: { mimeTypes: ["image/jpeg","image/png","image/webp","image/heic","application/pdf"], multiple: true, routes: ["internal","external"] } },
    { code: "deprivation_tests", type: "document", label: "Анализы при лишении", order: 50, required: false,
      documentRules: { mimeTypes: ["image/jpeg","image/png","image/webp","image/heic","application/pdf"], multiple: true, routes: ["internal","external"] } }
  ];
  if (/^by_/.test(canonicalCode(code))) documents.push({ code: "driver_categories", type: "multi_choice",
    label: "Категории водительского удостоверения", order: 60, required: true,
    options: ["A","A1","B","B1","BE","C","C1","CE","C1E","D","D1","DE","D1E","M","Tm","Tb"] });
  return documents;
}

function assertTemplateDocument(template, code) {
  if (code === "other") return null;
  const element = template?.elements?.find((item) => item.type === "document" && item.code === code);
  if (!element) {
    throw validationError("Этот тип документа не предусмотрен шаблоном заявки.");
  }
  return element;
}

function validateDocumentForRequest(request, data) {
  const templateElement = assertTemplateDocument(request.template, data.type);
  if (!templateElement) return;
  if (!documentAllowedForRoute(request, data, request.routeType)) {
    throw validationError(`Документ «${templateElement.label}» не предусмотрен для выбранного маршрута.`);
  }
  if (Array.isArray(templateElement.documentRules?.mimeTypes)
    && !templateElement.documentRules.mimeTypes.includes(data.mimeType)) {
    throw validationError(`Формат файла не разрешён для документа «${templateElement.label}».`);
  }
  const count = request.documents.filter((item) => item.documentType === data.type).length;
  const maximum = templateElement.documentRules?.multiple ? Number(templateElement.documentRules?.maxFiles || 10) : 1;
  if (count >= maximum) throw validationError(`Для документа «${templateElement.label}» разрешено файлов: ${maximum}.`);
}

function documentAllowedForRoute(request, document, routeType) {
  const element = documentTemplateElement(request, document);
  return !element || elementApplies(element, request.values || {}, routeType)
    && documentAppliesToRoute(element, routeType);
}

export function detectMimeType(file) {
  const descriptor = fs.openSync(file, "r");
  const buffer = Buffer.alloc(32);
  let bytes;
  try { bytes = fs.readSync(descriptor, buffer, 0, buffer.length, 0); }
  finally { fs.closeSync(descriptor); }
  const head = buffer.subarray(0, bytes);
  if (head.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return "image/png";
  if (head.length >= 12 && head.subarray(0, 4).toString("ascii") === "RIFF" && head.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  const brand = head.length >= 12 && head.subarray(4, 8).toString("ascii") === "ftyp" ? head.subarray(8, 12).toString("ascii") : "";
  if (["heic","heix","hevc","hevx","heim","heis","mif1","msf1"].includes(brand)) return "image/heic";
  throw validationError("Содержимое файла не соответствует JPG, PNG, WebP, HEIC или PDF.");
}

function normalizePatient(visit) {
  const patientData = visit.patientData && typeof visit.patientData === "object" && !Array.isArray(visit.patientData)
    ? visit.patientData : {};
  const passport = object(Array.isArray(patientData.passport) ? patientData.passport[0] : patientData.passport);
  const registration = object(addressRecord(patientData.legal_address ?? patientData.legalAddress ?? patientData.address_legal));
  const actual = object(addressRecord(patientData.home_address ?? patientData.homeAddress ?? patientData.address));
  return {
    patientId: String(visit.patientId || ""),
    patientNumber: String(visit.patientNumber || ""),
    fullName: String(visit.patientName || ""),
    birthDate: visit.patientBirthDate || null,
    phone: String(visit.patientPhone || ""),
    snils: firstText(patientData.snils, patientData.snils_number, patientData.snilsNumber),
    passport: {
      series: firstText(passport.series), number: firstText(passport.number, passport.document_number),
      issueDate: firstText(passport.date, passport.issue_date, passport.issueDate),
      issuedBy: firstText(passport.place, passport.issued_by, passport.issuedBy),
      departmentCode: firstText(passport.code, passport.department_code, passport.departmentCode)
    },
    registrationAddress: registration,
    registrationAddressText: formatAddress(registration),
    actualAddress: actual,
    actualAddressText: formatAddress(actual)
  };
}

function isCancelledVisit(visit) {
  return String(visit.status || "").toLowerCase() === "refused" || Number(visit.statusId) === 5 || Boolean(visit.dateCanceledRaw);
}

function readinessFor(request) {
  const items = [];
  const missingMisFields = [];
  const patient = request.patientData || {};
  const patientFields = {
    fullName: [patient.fullName || request.patientName, "ФИО"],
    birthDate: [patient.birthDate || request.patientBirthDate, "дата рождения"],
    phone: [patient.phone || request.patientPhone, "телефон"],
    snils: [patient.snils, "СНИЛС"],
    passportSeries: [patient.passport?.series, "серия паспорта"],
    passportNumber: [patient.passport?.number, "номер паспорта"],
    passportIssueDate: [patient.passport?.issueDate, "дата выдачи паспорта"],
    passportIssuedBy: [patient.passport?.issuedBy, "кем выдан паспорт"],
    passportDepartmentCode: [patient.passport?.departmentCode, "код подразделения"],
    registrationAddress: [patient.registrationAddressText, "адрес регистрации"]
  };
  if (!request.template) items.push({ code: "template", label: "Опубликованный шаблон услуги", complete: false, source: "settings" });
  for (const code of request.template?.requiredPatientFields || []) {
    const [value, label] = patientFields[code] || [null, code];
    const complete = Boolean(String(value || "").trim());
    items.push({ code: `mis:${code}`, label, complete, source: "mis" });
    if (!complete) missingMisFields.push(label);
  }
  const values = { ...(request.values || {}), driver_categories: request.values?.driver_categories || request.categories || [] };
  for (const element of request.template?.elements || []) {
    if (!elementApplies(element, values, request.routeType)) continue;
    if (element.type === "document") {
      if (!element.isRequired || !documentAppliesToRoute(element, request.routeType)) continue;
      const complete = request.documents.some((document) => document.documentType === element.code);
      items.push({ code: `document:${element.code}`, label: element.label, complete, source: "document" });
      continue;
    }
    if (!element.isRequired) continue;
    const value = values[element.code];
    const complete = element.type === "checkbox" ? value === true : Array.isArray(value) ? value.length > 0 : Boolean(String(value ?? "").trim());
    items.push({ code: `value:${element.code}`, label: element.label, complete, source: "template" });
  }
  items.push({ code: "route", label: "Маршрут выполнения подтверждён", complete: Boolean(request.routeConfirmed), source: "request" });
  items.push({ code: "documents_checked", label: "Документы проверены", complete: Boolean(request.documentsChecked), source: "request" });
  const missing = items.filter((item) => !item.complete);
  const destination = request.routeType === "external" ? "контрагенту" : "главному врачу";
  return {
    ready: missing.length === 0,
    items,
    missing,
    missingMisFields,
    message: missingMisFields.length ? `Заявку нельзя передать ${destination}. В МИС не заполнены: ${missingMisFields.join(", ")}. Заполните карточку пациента в МИС, нажмите «Обновить данные из МИС» и повторите отправку.` : ""
  };
}

function validateTemplateValues(template, inputValues) {
  if (!template) return inputValues || {};
  const elements = new Map(template.elements.map((element) => [element.code, element]));
  const result = {};
  for (const [code, value] of Object.entries(inputValues || {})) {
    const element = elements.get(code);
    if (!element || element.type === "document") continue;
    if (["single_choice", "multi_choice"].includes(element.type)) {
      const allowed = new Set((element.options || []).map(String));
      const selected = Array.isArray(value) ? value.map(String) : [String(value || "")].filter(Boolean);
      if (selected.some((item) => !allowed.has(item))) throw validationError(`Поле «${element.label}» содержит неизвестное значение.`);
      result[code] = element.type === "single_choice" ? selected[0] || "" : [...new Set(selected)];
    } else if (element.type === "checkbox") result[code] = value === true;
    else if (element.type === "date") {
      const clean = String(value || "");
      if (clean && !/^\d{4}-\d{2}-\d{2}$/.test(clean)) throw validationError(`Поле «${element.label}» должно содержать дату.`);
      result[code] = clean;
    } else result[code] = String(value ?? "");
  }
  return result;
}

function elementApplies(element, values, routeType) {
  const condition = element.condition || {};
  if (condition.route && condition.route !== routeType) return false;
  const code = condition.checkboxCode || condition.code;
  if (!code) return true;
  return Boolean(values[code]) === (condition.equals === undefined ? true : Boolean(condition.equals));
}

function documentAppliesToRoute(element, routeType) {
  const routes = element.documentRules?.routes;
  return !Array.isArray(routes) || !routes.length || routes.includes(routeType);
}

function buildLegalSnapshot(request, actorUserId) {
  return {
    createdAt: new Date().toISOString(),
    createdByUserId: actorUserId,
    requestNumber: request.number,
    routeType: request.routeType,
    patient: request.patientData,
    visit: { appointmentId: request.externalAppointmentId, visitDate: request.visitDate,
      doctorId: request.doctorId, doctorName: request.doctorName, authorId: request.authorId,
      originalAuthorId: request.originalAuthorId, authorName: request.authorName },
    service: { externalId: request.externalServiceId, code: request.externalServiceCode, name: request.serviceName },
    template: { id: request.templateVersionId, version: request.templateVersionNumber, name: request.templateName },
    values: request.values,
    documents: request.documents.map((document) => ({ id: document.id, type: document.documentType,
      name: document.originalName, mimeType: document.mimeType, sizeBytes: document.sizeBytes,
      sha256: document.sha256, rotationDegrees: document.rotationDegrees, pageCount: document.pageCount,
      pageRotations: document.pageRotations, pageOrder: document.pageOrder }))
  };
}

function buildPartnerText(request, snapshot) {
  const patient = snapshot.patient || {};
  const passport = patient.passport || {};
  const values = snapshot.values || request.values || {};
  const lines = [
    `Заявка ${snapshot.requestNumber || request.number}`,
    `Клиника-контрагент: ${request.partnerClinicName || "не указана"}`,
    "",
    `Услуга: ${snapshot.service?.name || request.serviceName}`,
    `Код услуги: ${snapshot.service?.code || request.externalServiceCode || "—"}`,
    `Дата визита: ${snapshot.visit?.visitDate || request.visitDate || "—"}`,
    `Врач: ${snapshot.visit?.doctorName || request.doctorName || "—"}`,
    "",
    `ФИО: ${patient.fullName || request.patientName || "—"}`,
    `Дата рождения: ${patient.birthDate || request.patientBirthDate || "—"}`,
    `Телефон: ${patient.phone || request.patientPhone || "—"}`,
    `СНИЛС: ${patient.snils || "—"}`,
    `Паспорт: ${[passport.series, passport.number].filter(Boolean).join(" ") || "—"}`,
    `Дата выдачи паспорта: ${passport.issueDate || "—"}`,
    `Кем выдан: ${passport.issuedBy || "—"}`,
    `Код подразделения: ${passport.departmentCode || "—"}`,
    `Адрес регистрации: ${patient.registrationAddressText || "—"}`,
    `Фактический адрес: ${patient.actualAddressText || "—"}`,
    `Номер карты: ${patient.patientNumber || request.patientNumber || "—"}`,
    `ID пациента МИС: ${patient.patientId || request.externalPatientId || "—"}`
  ];
  const elements = (request.template?.elements || []).filter((element) => element.type !== "document"
    && element.partnerTextVisible !== false && elementApplies(element, values, "external"));
  if (elements.length) {
    lines.push("", "Дополнительные данные:");
    for (const element of elements) lines.push(`${element.label}: ${partnerValue(element, values[element.code])}`);
  }
  const documents = (snapshot.documents || []).filter((document) => documentVisibleInPartnerText(request, document));
  if (documents.length) {
    lines.push("", "Приложенные документы:");
    documents.forEach((document, index) => lines.push(`${index + 1}. ${document.name}`));
  }
  if (request.comment) lines.push("", `Комментарий: ${request.comment}`);
  return `${lines.join("\n")}\n`;
}

function partnerValue(element, value) {
  if (element.type === "checkbox") return value === true ? "Да" : "Нет";
  if (Array.isArray(value)) return value.join(", ") || "—";
  return String(value ?? "").trim() || "—";
}

function secureGeneratedPath(root, relative) {
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(absoluteRoot, relative);
  if (!absolute.startsWith(`${absoluteRoot}${path.sep}`)) throw forbidden("Недопустимый путь пакета.");
  return absolute;
}

function isLoopback(req) {
  const address = String(req?.socket?.remoteAddress || "");
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function formatAddress(value) {
  if (firstText(value.fullAddress, value.full_address)) return firstText(value.fullAddress, value.full_address);
  const parts = [value.zip_code, value.region, value.district, value.city, value.street,
    value.house && `д. ${value.house}`, value.building && `стр. ${value.building}`, value.flat && `кв. ${value.flat}`];
  return parts.map((item) => String(item || "").trim()).filter(Boolean).join(", ");
}

function object(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function addressRecord(value) {
  return Array.isArray(value) ? value.find((item) => item && typeof item === "object") || {} : value;
}
function firstText(...values) { return values.map((value) => String(value ?? "").trim()).find(Boolean) || ""; }
function safeError(error) { return String(error?.message || "Неизвестная ошибка").replace(/[\r\n]+/g, " ").slice(0, 500); }
function canonicalCode(value) {
  return String(value || "").trim().toLocaleLowerCase("ru-RU")
    .replace(/[вb]/g, "b").replace(/[уy]/g, "y").replace(/[мm]/g, "m")
    .replace(/[кk]/g, "k").replace(/[сcs]/g, "c");
}
function extension(mime) {
  return mime === "application/pdf" ? ".pdf" : mime === "image/png" ? ".png" : mime === "image/heic" ? ".heic" : mime === "image/webp" ? ".webp" : ".jpg";
}

async function inspectPageCount(file, mimeType) {
  if (mimeType !== "application/pdf") return 1;
  try {
    const pdf = await PDFDocument.load(fs.readFileSync(file));
    const pageCount = pdf.getPageCount();
    if (pageCount < 1 || pageCount > 100) throw validationError("PDF должен содержать от 1 до 100 страниц.");
    return pageCount;
  } catch (error) {
    if (error?.status) throw error;
    throw validationError("PDF повреждён, защищён паролем или имеет неподдерживаемую структуру.");
  }
}

async function inspectImageFile(file, mimeType) {
  if (!String(mimeType).startsWith("image/")) return;
  try {
    await inspectDocumentImage(file, mimeType);
  } catch {
    throw validationError("Изображение повреждено, слишком велико или имеет неподдерживаемую структуру.");
  }
}

async function renderPdfState(file, document) {
  const sourcePdf = await PDFDocument.load(fs.readFileSync(file));
  const pageCount = sourcePdf.getPageCount();
  const fallback = Array.from({ length: pageCount }, (_, index) => index + 1);
  const pageOrder = validPageOrder(document.pageOrder, pageCount) ? document.pageOrder : fallback;
  const outputPdf = await PDFDocument.create();
  const pages = await outputPdf.copyPages(sourcePdf, pageOrder.map((page) => Number(page) - 1));
  pages.forEach((page, index) => {
    const originalNumber = Number(pageOrder[index]);
    page.setRotation(degrees((Number(page.getRotation().angle || 0)
      + Number(document.pageRotations?.[originalNumber] || 0)) % 360));
    outputPdf.addPage(page);
  });
  return Buffer.from(await outputPdf.save());
}

function validPageOrder(value, pageCount) {
  return Array.isArray(value) && value.length === pageCount && new Set(value.map(Number)).size === pageCount
    && value.every((item) => Number(item) >= 1 && Number(item) <= pageCount);
}

async function renderImagePreview(file, document, width, height, quality) {
  return renderDocumentImageBuffer(file, document.mimeType,
    { rotation: document.rotationDegrees, width, height, quality });
}

function pdfThumbnailSvg(pageCount) {
  const count = Math.max(1, Math.min(100, Number(pageCount || 1)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="280" viewBox="0 0 360 280">
    <rect width="360" height="280" rx="24" fill="#e8f1ef"/><path d="M118 35h82l45 45v165H118z" fill="#fff" stroke="#0f766e" stroke-width="8"/>
    <path d="M200 35v50h45" fill="none" stroke="#0f766e" stroke-width="8"/><text x="181" y="155" text-anchor="middle" font-family="Arial,sans-serif" font-size="42" font-weight="700" fill="#0f766e">PDF</text>
    <text x="181" y="203" text-anchor="middle" font-family="Arial,sans-serif" font-size="24" fill="#475569">${count} стр.</text></svg>`;
}

function imageThumbnailSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="280" viewBox="0 0 360 280">
    <rect width="360" height="280" rx="24" fill="#e8f1ef"/><path d="M75 62h210v156H75z" fill="#fff" stroke="#0f766e" stroke-width="8"/>
    <circle cx="126" cy="108" r="18" fill="#5eead4"/><path d="m92 198 58-57 38 37 28-28 52 48" fill="none" stroke="#0f766e" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
