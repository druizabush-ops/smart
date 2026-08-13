import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { Storage } from "../../../core/storage/database.js";
import { readMultipartFile } from "../../../core/http/body.js";
import { migration001 } from "../migrations/001_initial.js";
import { migration002 } from "../migrations/002_mis_workflow.js";
import { migration003 } from "../migrations/003_configurable_tracking.js";
import { migration004 } from "../migrations/004_request_state_and_values.js";
import { migration005 } from "../migrations/005_secure_documents.js";
import { migration006 } from "../migrations/006_print_snapshots.js";
import { migration007 } from "../migrations/007_partners_finance.js";
import { migration008 } from "../migrations/008_partner_exports.js";
import { migration009 } from "../migrations/009_shared_document_blobs.js";
import { migration010 } from "../migrations/010_document_pages.js";
import { migration011 } from "../migrations/011_partner_ledger_reversals.js";
import { migration012 } from "../migrations/012_document_revisions.js";
import { migration013 } from "../migrations/013_service_print_profiles.js";
import { migration014 } from "../migrations/014_attention_acknowledgement.js";
import { SpravkiRepository } from "../repository.js";
import { SpravkiService, detectMimeType } from "../service.js";
import { createPartnerExportPackage } from "../partner-export.js";
import { driverPrintProfile, generateDriverCertificatePdf } from "../print.js";
import { parsePrintProfile, parseSync, parseTemplateDraft } from "../schema.js";
import { requestMatchesFilter, requestStageLabel, requestSummaryCounts } from "../index.js";

test("spravki builds the default MIS period in the clinic timezone", () => {
  assert.deepEqual(parseSync({}, {
    now: "2026-08-12T22:30:00.000Z", timezone: "Asia/Tashkent", syncPastDays: 30, syncFutureDays: 30
  }), { dateFrom: "2026-07-14", dateTo: "2026-09-12" });
});

test("spravki print profile validates font, alignment and separate printer correction", () => {
  const input = { name: "HP M402dn A5", paperWidthMm: 148, paperHeightMm: 210, orientation: "portrait",
    formWidthMm: 148, formHeightMm: 210, offsetXmm: 1.2, offsetYmm: -0.4,
    printerName: "HP LaserJet M402dn Direct", printerOffsetXmm: 0.8, printerOffsetYmm: -1.1,
    copyCount: 2, serviceIds: ["driver"], fields: [{ code: "fio", label: "ФИО", source: "fio",
      prefix: "Пациент: ", xMm: 10, topMm: 20, widthMm: 100, fontFamily: "arial_narrow",
      fontSize: 7, bold: true, alignment: "right", side: "front", renderMode: "text", active: true }] };
  const profile = parsePrintProfile(input);
  assert.equal(profile.printerName, "HP LaserJet M402dn Direct");
  assert.equal(profile.orientation, "portrait");
  assert.equal(profile.printerOffsetXmm, 0.8);
  assert.equal(profile.fields[0].fontFamily, "arial_narrow");
  assert.equal(profile.fields[0].alignment, "right");
  assert.throws(() => parsePrintProfile({ ...input, fields: [{ ...input.fields[0], fontFamily: "comic_sans" }] }),
    (error) => error.code === "VALIDATION_ERROR" && /гарнитура/.test(error.message));
  assert.throws(() => parsePrintProfile({ ...input, orientation: "diagonal" }),
    (error) => error.code === "VALIDATION_ERROR" && /ориентация/.test(error.message));
});

test("spravki print generator applies the configured physical size and landscape orientation", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-landscape-print-"));
  const file = path.join(root, "landscape.pdf");
  try {
    const profile = driverPrintProfile({ paperWidthMm: 148, paperHeightMm: 210, orientation: "landscape",
      calibrationRevision: 2, layoutMode: "a5_duplex", copyCount: 1 });
    await generateDriverCertificatePdf(file, { patient: { fullName: "Иванов Иван", birthDate: "1990-01-02" }, values: {} }, profile);
    const pdf = await PDFDocument.load(fs.readFileSync(file));
    const size = pdf.getPage(0).getSize();
    assert.ok(Math.abs(size.width - 210 * 72 / 25.4) < 0.01);
    assert.ok(Math.abs(size.height - 148 * 72 / 25.4) < 0.01);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("spravki presents partner stages separately from the chief-doctor queue", () => {
  const requests = [
    { routeType: "external", workflowStage: "reception_in_progress", workflowStatus: "reception" },
    { routeType: "external", workflowStage: "external_sent", workflowStatus: "doctor" },
    { routeType: "external", workflowStage: "external_waiting_receipt", workflowStatus: "doctor" },
    { routeType: "external", workflowStage: "external_received", workflowStatus: "delivered" },
    { routeType: "internal", workflowStage: "doctor_in_progress", workflowStatus: "doctor" },
    { routeType: "internal", workflowStage: "ready", workflowStatus: "ready" }
  ];
  assert.deepEqual(requests.slice(0, 4).map(requestStageLabel),
    ["Создана", "Отправлена контрагенту", "Ожидает получения", "Получена пациентом"]);
  assert.deepEqual(requestSummaryCounts(requests),
    { reception: 1, doctor: 1, partner: 2, ready: 1, completed: 1 });
  assert.deepEqual(requests.filter((item) => requestMatchesFilter(item, "external_sent")), [requests[1]]);
  assert.deepEqual(requests.filter((item) => requestMatchesFilter(item, "external_created")), [requests[0]]);
});

test("spravki template accepts one-level checkbox conditions and rejects invalid references", () => {
  const base = { name: "Условный шаблон", defaultRoute: "internal", requiredPatientFields: [], elements: [
    { code: "has_old_license", type: "checkbox", label: "Есть старые права" },
    { code: "old_license", type: "document", label: "Старые права", isRequired: true,
      condition: { checkboxCode: "has_old_license" }, documentRules: { multiple: false, maxFiles: 1 } }
  ] };
  const parsed = parseTemplateDraft(base);
  assert.deepEqual(parsed.elements[1].condition, { checkboxCode: "has_old_license", equals: true });
  assert.throws(() => parseTemplateDraft({ ...base, elements: [base.elements[0],
    { ...base.elements[1], condition: { checkboxCode: "missing_checkbox" } }] }),
  (error) => error.code === "VALIDATION_ERROR" && /существующий checkbox/.test(error.message));
  assert.throws(() => parseTemplateDraft({ ...base, elements: [
    { ...base.elements[0], condition: { checkboxCode: "other_checkbox" } },
    { code: "other_checkbox", type: "checkbox", label: "Другой checkbox" },
    base.elements[1]
  ] }), (error) => error.code === "VALIDATION_ERROR" && /одноуровневым/.test(error.message));
  assert.throws(() => parseTemplateDraft({ ...base, elements: [{ code: "passport", type: "document",
    label: "Паспорт", documentRules: { mimeTypes: [] } }] }),
  (error) => error.code === "VALIDATION_ERROR" && /хотя бы один/.test(error.message));
  assert.throws(() => parseTemplateDraft({ ...base, elements: [{ code: "hidden_required", type: "text",
    label: "Незаполнимое поле", isRequired: true, receptionVisible: false }] }),
  (error) => error.code === "VALIDATION_ERROR" && /виден ресепшену/.test(error.message));
});

test("spravki recognizes every allowed document signature and rejects disguised files", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-signatures-"));
  const samples = [
    ["scan.jpg", Buffer.from([0xff,0xd8,0xff,0xe0]), "image/jpeg"],
    ["scan.png", Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), "image/png"],
    ["scan.webp", Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]), "image/webp"],
    ["scan.heic", Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic"), Buffer.alloc(4)]), "image/heic"],
    ["scan.pdf", Buffer.from("%PDF-1.7\n"), "application/pdf"]
  ];
  for (const [name, bytes, expected] of samples) {
    const file = path.join(root, name);
    fs.writeFileSync(file, bytes);
    assert.equal(detectMimeType(file), expected);
  }
  const disguised = path.join(root, "passport.jpg");
  fs.writeFileSync(disguised, "<script>alert(1)</script>");
  assert.throws(() => detectMimeType(disguised),
    (error) => error.code === "VALIDATION_ERROR" && /Содержимое файла/.test(error.message));
  fs.rmSync(root, { recursive: true, force: true });
});

test("spravki multipart upload stops at the server size limit", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-limit-"));
  const destination = path.join(root, "partial.upload");
  await assert.rejects(readMultipartFile(multipartRequest("passport", "large.jpg", Buffer.alloc(32, 1)),
    { destination, limit: 8 }), (error) => error.code === "BAD_REQUEST" && /10 МБ/.test(error.message));
  fs.rmSync(root, { recursive: true, force: true });
});

test("spravki migrates schema v2 requests, documents and history without data loss", () => {
  const storage = new Storage(":memory:");
  storage.exec(migration001.sql);
  storage.exec(migration002.sql);
  const now = "2026-08-01T10:00:00.000Z";
  const clinicId = Number(storage.prepare("INSERT INTO spravki_clinics(name,created_at,updated_at) VALUES(?,?,?)")
    .run("Legacy clinic", now, now).lastInsertRowid);
  const serviceId = Number(storage.prepare("INSERT INTO spravki_services(name,created_at,updated_at) VALUES(?,?,?)")
    .run("Legacy service", now, now).lastInsertRowid);
  const requestId = Number(storage.prepare(`INSERT INTO spravki_requests
    (number,patient_name,patient_phone,clinic_id,service_id,status,created_by_user_id,created_at,updated_at,
     source,external_appointment_id,external_service_id,external_service_code,workflow_status)
    VALUES(?,?,?,?,?,'created',?,?,?,'mis','legacy-visit','legacy-service','ВУ_1','reception')`)
    .run("СП-LEGACY", "Старый Пациент", "+70000000000", clinicId, serviceId, 1, now, now).lastInsertRowid);
  const documentId = Number(storage.prepare(`INSERT INTO spravki_documents
    (request_id,document_type,original_name,mime_type,size_bytes,storage_path,created_by_user_id,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(requestId, "passport", "legacy.jpg", "image/jpeg", 4,
      "spravki/legacy.jpg", 1, now).lastInsertRowid);
  const historyId = Number(storage.prepare(`INSERT INTO spravki_history
    (request_id,action,comment,actor_user_id,created_at) VALUES(?,?,?,?,?)`)
    .run(requestId, "legacy_created", "Сохранить", 1, now).lastInsertRowid);
  storage.prepare(`INSERT INTO spravki_payments(clinic_id,amount_minor,comment,paid_at,created_by_user_id)
    VALUES(?,?,?,?,?)`).run(clinicId, 125000, "Архивная оплата", now, 1);
  storage.prepare(`INSERT INTO spravki_cash_expenses(amount_minor,occurred_at,comment,created_by_user_id,created_at)
    VALUES(?,?,?,?,?)`).run(45000, now, "Архивный расход", 1, now);
  for (const migration of [migration003, migration004, migration005, migration006, migration007, migration008,
    migration009, migration010, migration011, migration012, migration013, migration014]) storage.exec(migration.sql);
  assert.equal(storage.prepare("SELECT patient_name AS patientName FROM spravki_requests WHERE id=?").get(requestId).patientName,
    "Старый Пациент");
  const migratedDocument = storage.prepare(`SELECT original_name AS originalName,storage_path AS storagePath,
    deleted_at AS deletedAt FROM spravki_documents WHERE id=?`).get(documentId);
  assert.equal(migratedDocument.originalName, "legacy.jpg");
  assert.equal(migratedDocument.storagePath, "spravki/legacy.jpg");
  assert.equal(migratedDocument.deletedAt, null);
  assert.equal(storage.prepare("SELECT action FROM spravki_history WHERE id=?").get(historyId).action, "legacy_created");
  const legacyFinance = new SpravkiRepository(storage).legacyFinanceOverview();
  assert.equal(legacyFinance.paymentsTotalMinor, 125000);
  assert.equal(legacyFinance.cashExpensesTotalMinor, 45000);
  assert.equal(legacyFinance.payments[0].comment, "Архивная оплата");
  storage.close();
});

test("spravki imports a MIS service once and advances the workflow", () => {
  const storage = new Storage(":memory:");
  storage.exec(migration001.sql);
  storage.exec(migration002.sql);
  storage.exec(migration003.sql);
  storage.exec(migration004.sql);
  storage.exec(migration005.sql);
  storage.exec(migration006.sql);
  storage.exec(migration007.sql);
  storage.exec(migration008.sql);
  storage.exec(migration009.sql);
  storage.exec(migration010.sql);
  storage.exec(migration011.sql);
  storage.exec(migration012.sql);
  storage.exec(migration013.sql);
  storage.exec(migration014.sql);
  const repository = new SpravkiRepository(storage);
  const catalog = repository.ensureMisCatalog();
  const now = new Date().toISOString();
  repository.upsertCatalogService({ id: "service-1", code: "ВУ_1", name: "Справка на ВУ", isDeleted: 0, isHidden: 0 }, 1, now);
  const tracked = repository.ensureServiceInfrastructure("service-1", "Справка на ВУ", [], 1);
  repository.linkClinicService(catalog.clinicId, tracked.localServiceId);
  const visit = { appointmentId: "visit-1", patientId: "patient-1", patientName: "Иванов Иван",
    patientPhone: "+998901234567", patientNumber: "42", patientBirthDate: "1990-01-01", visitDate: "2026-08-07",
    doctorId: "45317", doctorName: "01 Лаборатория", authorId: "100", originalAuthorId: "",
    normalizedPatient: { fullName: "Иванов Иван", snils: "" } };
  const service = { id: "service-1", code: "ВУ_1" };
  const first = repository.importRequest(visit, service, tracked, catalog.clinicId, 1, { staffId: 5, platformUserId: 10 });
  const duplicate = repository.importRequest(visit, service, tracked, catalog.clinicId, 1, { staffId: 5, platformUserId: 10 });
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(repository.request(first.id).workflowStatus, "reception");
  assert.equal(repository.request(first.id).workflowStage, "new");
  assert.equal(repository.request(first.id).assignedUserId, 10);
  repository.updateWorkflow(first.id, "reception", "doctor", "", 1);
  repository.updateWorkflow(first.id, "doctor", "ready", "", 2);
  assert.equal(repository.request(first.id).workflowStatus, "ready");
  assert.equal(repository.counts().ready, 1);
  storage.close();
});

test("spravki loads configurable MIS catalogs and creates one assigned request per tracked service", async () => {
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-upload-test-"));
  const storage = new Storage(":memory:");
  storage.exec(migration001.sql);
  storage.exec(migration002.sql);
  storage.exec(migration003.sql);
  storage.exec(migration004.sql);
  storage.exec(migration005.sql);
  storage.exec(migration006.sql);
  storage.exec(migration007.sql);
  storage.exec(migration008.sql);
  storage.exec(migration009.sql);
  storage.exec(migration010.sql);
  storage.exec(migration011.sql);
  storage.exec(migration012.sql);
  storage.exec(migration013.sql);
  storage.exec(migration014.sql);
  const repository = new SpravkiRepository(storage);
  const doctors = [{ id: "45317", name: "01 Лаборатория", isDeleted: 0 }];
  const services = [
    { id: "s-vu", code: "ВУ_1", name: "Справка на ВУ", isDeleted: 0, isHidden: 0 },
    { id: "s-mkc", code: "МКС_1", name: "Медкомиссия", isDeleted: 0, isHidden: 0 },
    { id: "s-other", code: "OTHER", name: "Другая справка", isDeleted: 0, isHidden: 0 }
  ];
  const visit = {
    appointmentId: "appointment-7", visitDate: "2026-08-10", doctorId: "45317", doctorName: "01 Лаборатория",
    patientId: "patient-7", patientNumber: "77", patientName: "Петров Пётр", patientBirthDate: "1988-02-03",
    patientPhone: "+79990000000", authorId: "author-2", originalAuthorId: "author-1", authorName: "Администратор",
    patientData: { passport: { series: "1234", number: "567890" }, legal_address: { city: "Город", street: "Мира", house: "1" } },
    status: "upcoming", statusId: 1, services: [{ id: "s-vu", code: "ВУ_1" }, { id: "s-mkc", code: "МКС_1" }]
  };
  const misVisits = [visit];
  const calls = [];
  const registry = { call(caller, target, operation) {
    calls.push(`${target}.${operation}`);
    if (operation === "catalogDoctors") return doctors;
    if (operation === "catalogServices") return services;
    if (operation === "syncAppointmentsForPeriod") return Promise.resolve({ count: 1 });
    if (operation === "appointmentsForTracking") return misVisits;
    if (operation === "refreshAppointment") return Promise.resolve(visit);
    if (operation === "activeStaff") return [{ id: 9, platformUserId: 19, displayName: "Администратор", renovatioUserId: "author-1" }];
    throw new Error(`Unexpected operation: ${operation}`);
  } };
  const service = new SpravkiService({ storage, repository, registry, audit: { record() {} }, events: { enqueue() {} },
    platform: {}, permissions: { has() { return true; } }, config: { uploadDir, generatedDir: path.join(uploadDir, "generated") } });
  const context = { user: { id: 1, organization_id: 1 }, requestId: "test" };
  const overview = await service.refreshCatalogs(context);
  assert.equal(overview.doctors.find((item) => item.id === "45317").isSelected, 1);
  assert.equal(overview.services.filter((item) => item.isSelected).length, 2);
  assert.equal(overview.services.find((item) => item.id === "s-other").publishedTemplateVersionId, null);
  service.saveTracking({ doctorIds: ["45317"], serviceIds: ["s-vu"] }, context);
  const refreshedSelection = await service.refreshCatalogs(context);
  assert.equal(refreshedSelection.services.find((item) => item.id === "s-vu").isSelected, 1);
  assert.equal(refreshedSelection.services.find((item) => item.id === "s-mkc").isSelected, 0);
  assert.throws(() => service.saveTracking({ doctorIds: ["45317"], serviceIds: ["s-vu", "s-mkc", "s-other"] }, context),
    (error) => error.code === "VALIDATION_ERROR" && /опубликуйте шаблон/.test(error.message));
  const firstDraft = service.createTemplateDraft("s-other", context);
  assert.equal(firstDraft.published, null);
  assert.equal(firstDraft.draft.versionNumber, 1);
  const savedDraft = service.saveTemplateDraft(firstDraft.draft.id, { name: "Другая справка", defaultRoute: "ask",
    requiredPatientFields: [], elements: [], version: firstDraft.draft.version }, context);
  service.publishTemplateDraft(savedDraft.draft.id, context);
  const trackedOverview = service.saveTracking({ doctorIds: ["45317"], serviceIds: ["s-vu", "s-mkc", "s-other"] }, context);
  assert.equal(trackedOverview.services.find((item) => item.id === "s-other").isSelected, 1);

  const first = await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  const versionsAfterFirstSync = repository.requests().map((item) => item.version);
  const second = await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  assert.equal(first.created, 2);
  assert.equal(first.splitVisits, 1);
  assert.equal(second.created, 0);
  assert.equal(second.updated, 0);
  assert.deepEqual(repository.requests().map((item) => item.version), versionsAfterFirstSync);
  assert.equal(repository.requests().length, 2);
  assert.ok(repository.requests().every((item) => item.assignedUserId === 19));
  assert.ok(repository.requests().every((item) => item.patientData.passport.number === "567890"));
  assert.ok(calls.includes("administrators.activeStaff"));

  const unassignedVisit = { ...visit, appointmentId: "appointment-unassigned", originalAuthorId: "unknown-author",
    authorId: "unknown-author", services: [{ id: "s-vu", code: "ВУ_1" }] };
  misVisits.push(unassignedVisit);
  assert.equal((await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context)).created, 1);
  let unassignedRequest = repository.requests().find((item) => item.externalAppointmentId === "appointment-unassigned");
  assert.equal(unassignedRequest.assignedUserId, null);
  const claimed = service.claim(unassignedRequest.id, { version: unassignedRequest.version },
    { user: { id: 19, organization_id: 1 }, requestId: "claim-test" });
  assert.equal(claimed.assignedUserId, 19);
  assert.equal(claimed.assignmentLocked, true);
  assert.equal(claimed.workflowStage, "reception_in_progress");
  const startedReception = service.saveReception(unassignedRequest.id, { version: claimed.version, categories: [], values: {},
    documentsChecked: false, routeType: "internal", routeConfirmed: false, comment: "Начато оформление" },
  { user: { id: 19, organization_id: 1 }, requestId: "claim-test" });
  unassignedVisit.patientName = "Новое имя из фоновой синхронизации";
  await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  assert.notEqual(repository.request(unassignedRequest.id).patientName, unassignedVisit.patientName);
  misVisits.splice(misVisits.indexOf(unassignedVisit), 1);
  const missingStarted = await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  assert.equal(missingStarted.attention, 1);
  assert.equal(repository.request(unassignedRequest.id).attentionRequired, true);
  const resolved = service.action(unassignedRequest.id, "resolve_attention",
    { version: startedReception.version + 1, reason: "Продолжить оформление по согласованию" },
  { user: { id: 19, organization_id: 1 }, requestId: "resolve-test" });
  assert.equal(resolved.attentionRequired, false);
  const acknowledgedSync = await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  assert.equal(acknowledgedSync.attention, 0);

  const cancelledVisit = { ...visit, appointmentId: "appointment-cancelled-before-work", originalAuthorId: "unknown-author",
    authorId: "unknown-author", services: [{ id: "s-vu", code: "ВУ_1" }] };
  misVisits.push(cancelledVisit);
  await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  const cancelledRequest = repository.requests().find((item) => item.externalAppointmentId === cancelledVisit.appointmentId);
  misVisits.splice(misVisits.indexOf(cancelledVisit), 1);
  const removedBeforeWork = await service.syncFromMis({ dateFrom: "2026-08-10", dateTo: "2026-08-10" }, context);
  assert.equal(removedBeforeWork.cancelled, 1);
  assert.equal(repository.request(cancelledRequest.id).workflowStage, "cancelled");

  const driverRequest = repository.requests().find((item) => item.externalAppointmentId === "appointment-7"
    && item.externalServiceId === "s-vu");
  const administratorContext = { user: { id: 19, organization_id: 1 }, requestId: "admin-test" };
  assert.equal(service.details(driverRequest.id, administratorContext.user).readiness.ready, false);
  assert.throws(() => service.action(driverRequest.id, "send_to_doctor", { version: driverRequest.version }, administratorContext),
    (error) => error.code === "VALIDATION_ERROR" && error.details.readiness.missingMisFields.includes("СНИЛС"));

  visit.patientData.snils = "111-222-333 44";
  const refreshedPatient = await service.refreshPatient(driverRequest.id, administratorContext);
  assert.equal(refreshedPatient.patientData.snils, "111-222-333 44");
  assert.ok(calls.includes("visits.refreshAppointment"));
  const validJpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).jpeg().toBuffer();
  await assert.rejects(service.addDocument(driverRequest.id,
    multipartRequest("passport", "passport.exe", validJpeg), administratorContext),
  (error) => error.code === "VALIDATION_ERROR" && /Расширение файла/.test(error.message));
  const uploaded = await service.addDocument(driverRequest.id, multipartRequest("passport", "passport.jpg", validJpeg),
    administratorContext);
  assert.equal(uploaded.mimeType, "image/jpeg");
  assert.match(uploaded.sha256, /^[a-f0-9]{64}$/);
  assert.equal("storagePath" in uploaded, false);
  assert.equal("blobId" in uploaded, false);
  const rotated = service.rotateDocument(uploaded.id, { version: uploaded.version }, administratorContext);
  assert.equal(rotated.rotationDegrees, 90);
  for (const [index, type] of ["registration", "snils"].entries()) {
    repository.addDocument(driverRequest.id, { type, originalName: `${type}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from("file") }, 19, `test/${index}.jpg`);
  }
  const beforeSave = repository.request(driverRequest.id);
  const saved = service.saveReception(driverRequest.id, { version: beforeSave.version, categories: ["B"], values: {},
    documentsChecked: true, routeType: "internal", routeConfirmed: true, comment: "" }, administratorContext);
  assert.equal(saved.readiness.ready, true);
  assert.throws(() => service.saveReception(driverRequest.id, { version: beforeSave.version, categories: ["C"], values: {},
    documentsChecked: true, routeType: "internal", routeConfirmed: true, comment: "устаревший черновик" }, administratorContext),
  (error) => error.status === 409 && Number(error.details.current.version) === Number(saved.version));
  const handedOff = service.action(driverRequest.id, "send_to_doctor", { version: saved.version }, administratorContext);
  assert.equal(handedOff.workflowStage, "awaiting_doctor");
  assert.equal(handedOff.snapshots.length, 1);
  const doctorContext = { user: { id: 2, organization_id: 1 }, requestId: "doctor-test" };
  const started = service.action(driverRequest.id, "start_doctor", { version: handedOff.version }, doctorContext);
  const baseProfile = repository.printProfilesForService("s-vu")[0];
  const alternateProfileId = storage.transaction((tx) => repository.createPrintProfile(baseProfile.id, "Запасной профиль A5", 1, tx));
  storage.transaction((tx) => repository.replacePrintProfileServices(alternateProfileId, ["s-vu"], 1, tx));
  const alternateProfile = service.settingsOverview().printProfiles.find((item) => Number(item.id) === Number(alternateProfileId));
  service.savePrintProfile(alternateProfileId, { ...alternateProfile, serviceIds: ["s-vu"],
    printerName: "HP LaserJet M402dn Direct", printerOffsetXmm: 0.7, printerOffsetYmm: -0.3,
    fields: alternateProfile.fields.map((field, index) => index === 0
      ? { ...field, fontFamily: "arial_narrow", alignment: "right", prefix: "Пациент: " } : field) }, administratorContext);
  assert.equal(service.details(driverRequest.id, doctorContext.user).availablePrintProfiles.length, 2);
  await assert.rejects(service.generatePrint(driverRequest.id,
    { version: started.version, printProfileId: 999999 }, doctorContext),
  (error) => error.code === "VALIDATION_ERROR" && /профиль/.test(error.message));
  const printed = await service.generatePrint(driverRequest.id,
    { version: started.version, printProfileId: alternateProfileId }, doctorContext);
  assert.equal(printed.printRuns.length, 1);
  assert.equal(printed.printRuns[0].checkedAt, null);
  const storedPrint = repository.printRun(printed.printRuns[0].id);
  const pdfBytes = fs.readFileSync(path.join(service.config.generatedDir, storedPrint.storagePath));
  assert.equal(pdfBytes.subarray(0, 5).toString("ascii"), "%PDF-");
  assert.match(pdfBytes.toString("latin1"), /\/MediaBox \[0 0 419\.527559 595\.275591\]/);
  assert.equal((await PDFDocument.load(pdfBytes)).getPageCount(), 4);
  assert.deepEqual(storedPrint.snapshot.values.driver_categories, ["B"]);
  assert.equal(storedPrint.profileSnapshot.id, alternateProfileId);
  assert.equal(storedPrint.profileSnapshot.printerName, "HP LaserJet M402dn Direct");
  assert.equal(storedPrint.profileSnapshot.printerOffsetXmm, 0.7);
  assert.equal(storedPrint.profileSnapshot.fields[0].fontFamily, "arial_narrow");
  assert.equal(storedPrint.profileSnapshot.fields[0].alignment, "right");
  await assert.rejects(service.generatePrint(driverRequest.id,
    { version: printed.version, printProfileId: alternateProfileId }, doctorContext),
  (error) => error.code === "VALIDATION_ERROR" && /причин/.test(error.message));
  await assert.rejects(service.generatePrint(driverRequest.id,
    { version: started.version, reason: "Исправление", printProfileId: alternateProfileId }, doctorContext),
  (error) => error.status === 409);
  const reprinted = await service.generatePrint(driverRequest.id,
    { version: printed.version, reason: "Испорчен бланк", printProfileId: alternateProfileId }, doctorContext);
  assert.equal(reprinted.printRuns.length, 2);
  assert.equal(reprinted.printRuns[0].reprintReason, "Испорчен бланк");
  assert.throws(() => service.confirmPrint(printed.printRuns[0].id, doctorContext),
    (error) => error.code === "VALIDATION_ERROR" && /последнюю/.test(error.message));
  const ready = service.confirmPrint(reprinted.printRuns[0].id, doctorContext);
  const delivered = service.action(driverRequest.id, "deliver", { version: ready.version }, administratorContext);
  assert.equal(delivered.workflowStage, "delivered");
  fs.rmSync(uploadDir, { recursive: true, force: true });
  storage.close();
});

test("spravki publishes immutable template versions and keeps old requests on their original version", () => {
  const storage = new Storage(":memory:");
  for (const migration of [migration001, migration002, migration003, migration004, migration005, migration006, migration007, migration008, migration009, migration010, migration011, migration012, migration013, migration014]) storage.exec(migration.sql);
  const repository = new SpravkiRepository(storage);
  const now = new Date().toISOString();
  repository.upsertCatalogService({ id: "service-template", code: "ВУ_1", name: "Справка на ВУ", isDeleted: 0, isHidden: 0 }, 1, now);
  const v1 = repository.ensureServiceInfrastructure("service-template", "Справка на ВУ", [
    { code: "passport", type: "document", label: "Паспорт", order: 10, required: true,
      documentRules: { multiple: true, maxFiles: 4, mimeTypes: ["image/jpeg"] } }
  ], 1);
  const catalog = repository.ensureMisCatalog();
  repository.linkClinicService(catalog.clinicId, v1.localServiceId);
  const visit = { appointmentId: "old-visit", patientId: "p1", patientName: "Иванов Иван", patientPhone: "",
    patientNumber: "1", patientBirthDate: "1990-01-01", visitDate: "2026-08-11", doctorId: "45317",
    doctorName: "01 Лаборатория", authorId: "", originalAuthorId: "", normalizedPatient: {} };
  const oldRequest = repository.importRequest(visit, { id: "service-template", code: "ВУ_1" }, v1, catalog.clinicId, 1);

  const draftId = storage.transaction((tx) => repository.createTemplateDraft("service-template", 1, tx));
  const draft = repository.template(draftId);
  assert.equal(draft.versionNumber, 2);
  assert.equal(draft.status, "draft");
  repository.saveTemplateDraft(draftId, { name: "Справка на ВУ — расширенная", defaultRoute: "external",
    requiredPatientFields: ["fullName", "birthDate"], version: draft.version, elements: [
      { code: "passport", type: "document", label: "Паспорт", hint: "Все страницы", sortOrder: 10,
        isRequired: true, receptionVisible: true, doctorVisible: true, partnerTextVisible: true,
        condition: {}, options: [], documentRules: { multiple: true, maxFiles: 4, mimeTypes: ["image/jpeg"] } },
      { code: "consent", type: "checkbox", label: "Согласие", hint: "", sortOrder: 20,
        isRequired: true, receptionVisible: true, doctorVisible: true, partnerTextVisible: false,
        condition: {}, options: [], documentRules: {} },
      { code: "has_old_license", type: "checkbox", label: "Есть старые права", hint: "", sortOrder: 30,
        isRequired: false, receptionVisible: true, doctorVisible: true, partnerTextVisible: true,
        condition: {}, options: [], documentRules: {} },
      { code: "old_license", type: "document", label: "Старые права", hint: "", sortOrder: 40,
        isRequired: true, receptionVisible: true, doctorVisible: true, partnerTextVisible: false,
        condition: { checkboxCode: "has_old_license", equals: true }, options: [],
        documentRules: { multiple: false, maxFiles: 1, mimeTypes: ["image/jpeg"], routes: ["external"] } }
    ] }, 1);
  repository.publishTemplateDraft(draftId, 1);
  assert.equal(repository.template(v1.templateVersionId).status, "archived");
  assert.equal(repository.template(v1.templateVersionId).elements.length, 1);
  assert.equal(repository.template(draftId).elements.length, 4);
  assert.equal(repository.request(oldRequest.id).templateVersionId, v1.templateVersionId);
  assert.equal(repository.serviceCatalogItem("service-template").templateVersionId, draftId);
  const newRequest = repository.importRequest({ ...visit, appointmentId: "new-visit",
    normalizedPatient: { fullName: "Иванов Иван", birthDate: "1990-01-01" } },
  { id: "service-template", code: "ВУ_1" }, { ...v1, templateVersionId: draftId }, catalog.clinicId, 1);
  assert.equal(repository.request(newRequest.id).routeType, "external");
  const conditionalService = new SpravkiService({ storage, repository,
    registry: { call() { return []; } }, audit: { record() {} }, events: { enqueue() {} }, platform: {},
    permissions: { has() { return true; } }, config: { uploadDir: os.tmpdir(), generatedDir: os.tmpdir() } });
  assert.equal(conditionalService.details(newRequest.id, { id: 1 }).readiness.items
    .some((item) => item.code === "document:old_license"), false);
  repository.saveRequestValues(newRequest.id, { has_old_license: true }, 1);
  assert.equal(conditionalService.details(newRequest.id, { id: 1 }).readiness.items
    .some((item) => item.code === "document:old_license" && !item.complete), true);
  storage.transaction((tx) => repository.addDocument(newRequest.id, { type: "old_license",
    originalName: "Секретные-старые-права.jpg", mimeType: "image/jpeg", sizeBytes: 4, sha256: "f".repeat(64),
    pageCount: 1 }, 1, "spravki/hidden-old-license.jpg", {}, tx));
  assert.doesNotMatch(conditionalService.partnerText(newRequest.id, { user: { id: 1 } }).text,
    /Секретные-старые-права/);
  storage.close();
});

test("spravki scopes chief-doctor access, counts unique work and never exposes storage paths", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-scope-test-"));
  const storage = new Storage(":memory:");
  for (const migration of [migration001, migration002, migration003, migration004, migration005, migration006,
    migration007, migration008, migration009, migration010, migration011, migration012, migration013, migration014]) {
    storage.exec(migration.sql);
  }
  const repository = new SpravkiRepository(storage);
  const now = new Date().toISOString();
  repository.upsertCatalogService({ id: "scope-service", code: "МКС_1", name: "Медкомиссия", isDeleted: 0, isHidden: 0 }, 1, now);
  const tracked = repository.ensureServiceInfrastructure("scope-service", "Медкомиссия", [
    { code: "doctor_hidden", type: "document", label: "Только ресепшен", order: 10, required: false,
      receptionVisible: true, doctorVisible: false, partnerVisible: false,
      documentRules: { mimeTypes: ["image/jpeg"], multiple: false } },
    { code: "private_note", type: "text", label: "Служебная заметка ресепшена", order: 20, required: false,
      receptionVisible: true, doctorVisible: false, partnerVisible: false }
  ], 1);
  const catalog = repository.ensureMisCatalog();
  repository.linkClinicService(catalog.clinicId, tracked.localServiceId);
  const importOne = (appointmentId) => repository.importRequest({ appointmentId, patientId: appointmentId,
    patientName: `Пациент ${appointmentId}`, patientPhone: "", patientNumber: "", patientBirthDate: "1990-01-01",
    visitDate: "2026-08-13", doctorId: "45317", doctorName: "Лаборатория", authorId: "", originalAuthorId: "",
    normalizedPatient: { fullName: `Пациент ${appointmentId}`, birthDate: "1990-01-01" } },
  { id: "scope-service", code: "МКС_1" }, tracked, catalog.clinicId, 1).id;
  const awaitingId = importOne("awaiting");
  const externalId = importOne("external");
  const doctorWorkId = importOne("doctor-work");
  storage.prepare(`UPDATE spravki_requests SET route_type='internal',workflow_stage='awaiting_doctor',
    workflow_status='doctor',attention_required=1,attention_reason='Проверить изменение' WHERE id=?`).run(awaitingId);
  storage.prepare(`UPDATE spravki_requests SET route_type='external',workflow_stage='external_sent',
    workflow_status='doctor' WHERE id=?`).run(externalId);
  storage.prepare(`UPDATE spravki_requests SET route_type='internal',workflow_stage='doctor_in_progress',
    workflow_status='doctor' WHERE id=?`).run(doctorWorkId);
  repository.saveRequestValues(awaitingId, { private_note: "Секретная заметка" }, 1);

  let externalDocumentId;
  let internalHiddenDocumentId;
  storage.transaction((tx) => {
    const data = { type: "passport", originalName: "passport.jpg", mimeType: "image/jpeg", sizeBytes: 4,
      sha256: "c".repeat(64), pageCount: 1 };
    const blobId = repository.addDocumentBlob(data, "spravki/blobs/cc/secret.jpg", 1, tx);
    externalDocumentId = repository.addDocument(externalId, data, 1, "spravki/blobs/cc/secret.jpg", { blobId }, tx);
    const hiddenData = { ...data, type: "doctor_hidden", originalName: "reception-only.jpg", sha256: "e".repeat(64) };
    const hiddenBlobId = repository.addDocumentBlob(hiddenData, "spravki/blobs/ee/reception-only.jpg", 1, tx);
    internalHiddenDocumentId = repository.addDocument(awaitingId, hiddenData, 1,
      "spravki/blobs/ee/reception-only.jpg", { blobId: hiddenBlobId }, tx);
  });
  const profile = repository.printProfiles()[0];
  const printRunId = storage.transaction((tx) => repository.addPrintRun(externalId, profile,
    "spravki/external/secret.pdf", "d".repeat(64), 10, { patient: {} }, "", 1, tx));
  const profileRow = storage.prepare("SELECT config_json AS configJson FROM spravki_print_profiles WHERE id=?").get(profile.id);
  const profileConfig = JSON.parse(profileRow.configJson);
  profileConfig.backgroundFrontPath = "spravki/print-backgrounds/private-front.jpg";
  profileConfig.backgroundBackPath = "spravki/print-backgrounds/private-back.jpg";
  storage.prepare("UPDATE spravki_print_profiles SET config_json=? WHERE id=?").run(JSON.stringify(profileConfig), profile.id);

  const permissions = { has(user, permission) { return (user.permissions || []).includes(permission); } };
  const service = new SpravkiService({ storage, repository, permissions,
    registry: { call(caller, target, operation) { return operation === "activeStaff" ? [] : []; } },
    audit: { record() {} }, events: { enqueue() {} }, platform: {},
    config: { uploadDir: path.join(root, "uploads"), generatedDir: path.join(root, "generated") } });
  const chief = { id: 2, organization_id: 1, permissions: ["spravki.view", "spravki.doctor"] };
  const administrator = { id: 1, organization_id: 1,
    permissions: ["spravki.view", "spravki.reception", "spravki.administrator", "spravki.admin"] };

  const chiefBootstrap = service.bootstrap(chief);
  assert.deepEqual(chiefBootstrap.requests.map((item) => item.id).sort((a, b) => a - b),
    [awaitingId, doctorWorkId].sort((a, b) => a - b));
  assert.equal(chiefBootstrap.actionableCount, 2);
  assert.equal(chiefBootstrap.queues.attention, 1);
  assert.equal(chiefBootstrap.counts.doctor, 2);
  const chiefDetails = service.details(awaitingId, chief);
  assert.equal(chiefDetails.documents.length, 0);
  assert.equal(chiefDetails.legalSnapshot, null);
  assert.equal(chiefDetails.readiness, null);
  assert.equal("private_note" in chiefDetails.values, false);
  assert.equal(chiefDetails.template.elements.some((item) => item.code === "private_note"), false);
  assert.throws(() => service.details(externalId, chief), (error) => error.status === 404);
  assert.throws(() => service.action(awaitingId, "send_to_doctor",
    { version: repository.request(awaitingId).version }, { user: chief, requestId: "forbidden-handoff" }),
  (error) => error.status === 403);
  assert.throws(() => service.action(awaitingId, "send_to_partner",
    { version: repository.request(awaitingId).version }, { user: chief, requestId: "forbidden-partner" }),
  (error) => error.status === 403);
  assert.throws(() => service.downloadDocument(externalDocumentId, chief, {}), (error) => error.status === 404);
  await assert.rejects(service.previewDocument(externalDocumentId, chief, {}), (error) => error.status === 404);
  await assert.rejects(service.thumbnailDocument(externalDocumentId, chief, {}), (error) => error.status === 404);
  assert.throws(() => service.downloadDocument(internalHiddenDocumentId, chief, {}), (error) => error.status === 404);
  assert.throws(() => service.rotateDocument(internalHiddenDocumentId, { version: 1 }, { user: chief, requestId: "hidden" }),
    (error) => error.status === 404);
  assert.throws(() => service.downloadPrint(printRunId, chief, {}), (error) => error.status === 404);

  const externalDetails = service.details(externalId, administrator);
  assert.equal(externalDetails.documents.length, 1);
  assert.equal("storagePath" in externalDetails.documents[0], false);
  assert.equal("blobId" in externalDetails.documents[0], false);
  assert.equal(service.details(awaitingId, administrator).documents.length, 1);
  assert.equal(service.details(awaitingId, administrator).values.private_note, "Секретная заметка");
  const settings = service.settingsOverview();
  assert.equal(settings.printProfiles[0].backgroundFrontUploaded, true);
  assert.equal(settings.printProfiles[0].backgroundBackUploaded, true);
  assert.equal("backgroundFrontPath" in settings.printProfiles[0], false);
  assert.equal("backgroundBackPath" in settings.printProfiles[0], false);

  const completed = service.action(doctorWorkId, "mark_ready", { version: repository.request(doctorWorkId).version },
    { user: chief, requestId: "mark-ready" });
  assert.equal(completed.workflowStage, "ready");
  assert.throws(() => service.details(doctorWorkId, chief), (error) => error.status === 404);
  service.recordAutoSyncFailure(new Error("МИС временно недоступна"), 1);
  assert.equal(repository.lastSync().status, "error");
  assert.ok(new Date(repository.lastSync().nextAttemptAt) > new Date(repository.lastSync().failedAt));
  storage.close();
  fs.rmSync(root, { recursive: true, force: true });
});

test("spravki partner charge is idempotent and payments reduce the shared clinic debt", () => {
  const storage = new Storage(":memory:");
  for (const migration of [migration001, migration002, migration003, migration004, migration005, migration006, migration007, migration008, migration009, migration010, migration011, migration012, migration013, migration014]) storage.exec(migration.sql);
  const repository = new SpravkiRepository(storage);
  const now = new Date().toISOString();
  repository.upsertCatalogService({ id: "external-service", code: "МКС_1", name: "Внешняя справка", isDeleted: 0, isHidden: 0 }, 1, now);
  const tracked = repository.ensureServiceInfrastructure("external-service", "Внешняя справка", [], 1);
  const source = repository.ensureMisCatalog();
  repository.linkClinicService(source.clinicId, tracked.localServiceId);
  const imported = repository.importRequest({ appointmentId: "external-visit", patientId: "p2", patientName: "Петров Пётр",
    patientPhone: "", patientNumber: "2", patientBirthDate: "1991-02-02", visitDate: "2026-08-11",
    doctorId: "45317", doctorName: "01 Лаборатория", authorId: "", originalAuthorId: "", normalizedPatient: {
      fullName: "Петров Пётр", birthDate: "1991-02-02", snils: "111-222-333 44",
      passport: { series: "1234", number: "567890" }, registrationAddressText: "г. Тест, ул. Мира, 1" } },
  { id: "external-service", code: "МКС_1" }, tracked, source.clinicId, 1);
  const partnerId = repository.savePartner({ name: "Клиника-партнёр", active: true, contactName: "", phone: "", comment: "" }, 1);
  repository.savePartnerTariff(partnerId, "external-service", 550000, 1);
  const externalService = new SpravkiService({ storage, repository,
    registry: { call(caller,target,operation) { if (operation === "activeStaff") return [{ id: 1, platformUserId: 1 }]; return []; } },
    audit: { record() {} }, events: { enqueue() {} }, platform: {}, permissions: { has() { return true; } },
    config: { uploadDir: os.tmpdir(), generatedDir: os.tmpdir() } });
  const claimed = externalService.claim(imported.id, { version: repository.request(imported.id).version },
    { user: { id: 1, organization_id: 1 }, requestId: "external" });
  const prepared = externalService.saveReception(imported.id, { version: claimed.version, categories: [], values: {},
    documentsChecked: true, routeType: "external", routeConfirmed: true, partnerClinicId: partnerId, comment: "" },
  { user: { id: 1, organization_id: 1 }, requestId: "external" });
  const sent = externalService.action(imported.id, "send_to_partner", { version: prepared.version },
    { user: { id: 1, organization_id: 1 }, requestId: "external" });
  assert.equal(sent.workflowStage, "external_sent");
  const firstCharge = sent.partnerChargeId;
  const duplicateCharge = repository.createPartnerCharge(repository.request(imported.id), 1);
  assert.equal(firstCharge, duplicateCharge);
  assert.equal(repository.partner(partnerId).balanceMinor, 550000);
  const waiting = externalService.action(imported.id, "partner_waiting_receipt", { version: sent.version },
    { user: { id: 1, organization_id: 1 }, requestId: "external" });
  assert.equal(waiting.workflowStage, "external_waiting_receipt");
  const received = externalService.action(imported.id, "partner_received", { version: waiting.version },
    { user: { id: 1, organization_id: 1 }, requestId: "external" });
  assert.equal(received.workflowStage, "external_received");
  const paymentId = repository.addPartnerPayment(partnerId, 200000, now, "Частичная оплата", 1);
  assert.equal(repository.partner(partnerId).balanceMinor, 350000);
  assert.equal(repository.partner(partnerId).paidMinor, 200000);
  const paymentReversal = repository.reversePartnerLedgerEntry(paymentId, "Ошибочная оплата", 1);
  assert.ok(paymentReversal);
  assert.equal(repository.reversePartnerLedgerEntry(paymentId, "Повтор", 1), null);
  assert.equal(repository.partner(partnerId).balanceMinor, 550000);
  assert.equal(repository.partner(partnerId).paidMinor, 0);
  const chargeReversal = repository.reversePartnerLedgerEntry(firstCharge, "Отмена заявки", 1);
  assert.ok(chargeReversal);
  assert.equal(repository.partner(partnerId).balanceMinor, 0);
  assert.equal(repository.partner(partnerId).chargedMinor, 0);

  const cancelledImport = repository.importRequest({ appointmentId: "external-cancel-visit", patientId: "p3",
    patientName: "Сидоров Сергей", patientPhone: "", patientNumber: "3", patientBirthDate: "1992-03-03",
    visitDate: "2026-08-11", doctorId: "45317", doctorName: "01 Лаборатория", authorId: "", originalAuthorId: "",
    normalizedPatient: { fullName: "Сидоров Сергей", birthDate: "1992-03-03", snils: "222-333-444 55",
      passport: { series: "4321", number: "098765" }, registrationAddressText: "г. Тест, ул. Садовая, 2" } },
  { id: "external-service", code: "МКС_1" }, tracked, source.clinicId, 1);
  const cancelledClaim = externalService.claim(cancelledImport.id,
    { version: repository.request(cancelledImport.id).version }, { user: { id: 1, organization_id: 1 }, requestId: "cancel" });
  const cancelledPrepared = externalService.saveReception(cancelledImport.id, { version: cancelledClaim.version,
    categories: [], values: {}, documentsChecked: true, routeType: "external", routeConfirmed: true,
    partnerClinicId: partnerId, comment: "" }, { user: { id: 1, organization_id: 1 }, requestId: "cancel" });
  const cancelledSent = externalService.action(cancelledImport.id, "send_to_partner",
    { version: cancelledPrepared.version }, { user: { id: 1, organization_id: 1 }, requestId: "cancel" });
  assert.throws(() => externalService.action(cancelledImport.id, "cancel",
    { version: cancelledSent.version, reason: "Пациент отказался" },
    { user: { id: 1, organization_id: 1 }, requestId: "cancel" }),
  (error) => error.code === "VALIDATION_ERROR" && /начисленный долг/.test(error.message));
  const cancelled = externalService.action(cancelledImport.id, "cancel",
    { version: cancelledSent.version, reason: "Пациент отказался", reverseCharge: true },
    { user: { id: 1, organization_id: 1 }, requestId: "cancel" });
  assert.equal(cancelled.workflowStage, "cancelled");
  assert.equal(repository.partner(partnerId).balanceMinor, 0);
  storage.close();
});

test("spravki creates an immutable partner ZIP with safe signed document names", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-partner-export-"));
  const uploadDir = path.join(root, "uploads");
  const generatedDir = path.join(root, "generated");
  const relativeSource = path.join("spravki", "44", "passport.jpg");
  fs.mkdirSync(path.dirname(path.join(uploadDir, relativeSource)), { recursive: true });
  fs.writeFileSync(path.join(uploadDir, relativeSource),
    await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).jpeg().toBuffer());
  const relativePng = path.join("spravki", "44", "registration.png");
  fs.writeFileSync(path.join(uploadDir, relativePng), Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
  const result = await createPartnerExportPackage({
    request: { id: 44, number: "СП-000044", patientName: "Иванов Иван", serviceName: "Справка" },
    documents: [{ id: 7, documentType: "passport", exportLabel: "../../Паспорт", mimeType: "image/jpeg",
      storagePath: relativeSource, rotationDegrees: 0, pageRotations: {} },
    { id: 8, documentType: "registration", exportLabel: "Регистрация", mimeType: "image/png",
      storagePath: relativePng, rotationDegrees: 90, pageRotations: {} }],
    text: "Заявка СП-000044\nФИО: Иванов Иван\n",
    snapshot: { patient: { fullName: "Иванов Иван" } }, uploadDir, generatedDir, sequence: 1
  });
  const directory = path.join(generatedDir, result.relativeDirectory);
  const files = fs.readdirSync(directory).sort();
  assert.deepEqual(files, ["01_Паспорт_Иванов_Иван.jpg", "02_Регистрация_Иванов_Иван.png", "manifest.json", "Заявка_СП-000044.txt"]);
  assert.ok(path.resolve(directory).startsWith(`${path.resolve(generatedDir)}${path.sep}`));
  assert.equal(result.manifest.files.length, 3);
  assert.ok(fs.readFileSync(path.join(directory, "02_Регистрация_Иванов_Иван.png")).subarray(0, 8)
    .equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])));
  const zip = fs.readFileSync(path.join(generatedDir, result.relativeZip));
  assert.ok(zip.subarray(0, 2).equals(Buffer.from("PK")));
  assert.match(zip.toString("utf8"), /СП-000044_Иванов_Иван\/01_Паспорт_Иванов_Иван\.jpg/);
  fs.rmSync(root, { recursive: true, force: true });
});

test("spravki shares one immutable blob while keeping per-request rotation and deletion", () => {
  const storage = new Storage(":memory:");
  for (const migration of [migration001, migration002, migration003, migration004, migration005, migration006,
    migration007, migration008, migration009, migration010, migration011, migration012, migration013, migration014]) storage.exec(migration.sql);
  const repository = new SpravkiRepository(storage);
  const now = new Date().toISOString();
  const sourceClinic = repository.ensureMisCatalog();
  const requestIds = [];
  for (const [externalServiceId, code] of [["shared-1", "ВУ_1"], ["shared-2", "ВУ_2"]]) {
    repository.upsertCatalogService({ id: externalServiceId, code, name: code, isDeleted: 0, isHidden: 0 }, 1, now);
    const tracked = repository.ensureServiceInfrastructure(externalServiceId, code, [], 1);
    repository.linkClinicService(sourceClinic.clinicId, tracked.localServiceId);
    requestIds.push(repository.importRequest({ appointmentId: "one-visit", patientId: "p", patientName: "Иванов",
      patientPhone: "", patientNumber: "", patientBirthDate: "1990-01-01", visitDate: "2026-08-13",
      doctorId: "45317", doctorName: "Лаборатория", authorId: "", originalAuthorId: "", normalizedPatient: {} },
    { id: externalServiceId, code }, tracked, sourceClinic.clinicId, 1).id);
  }
  let sourceDocumentId;
  let linkedDocumentId;
  storage.transaction((tx) => {
    const data = { type: "passport", originalName: "passport.jpg", mimeType: "image/jpeg", sizeBytes: 4, sha256: "abc" };
    const blobId = repository.addDocumentBlob(data, "spravki/blobs/ab/blob.jpg", 1, tx);
    sourceDocumentId = repository.addDocument(requestIds[0], data, 1, "spravki/blobs/ab/blob.jpg", { blobId }, tx);
    linkedDocumentId = repository.linkDocument(requestIds[1], repository.document(sourceDocumentId), 1, tx);
  });
  const sourceDocument = repository.document(sourceDocumentId);
  const linkedDocument = repository.document(linkedDocumentId);
  assert.equal(sourceDocument.blobId, linkedDocument.blobId);
  assert.equal(sourceDocument.storagePath, linkedDocument.storagePath);
  assert.equal(linkedDocument.sharedFromDocumentId, sourceDocumentId);
  repository.rotateDocument(linkedDocumentId, null, 1);
  assert.equal(repository.document(linkedDocumentId).rotationDegrees, 90);
  assert.equal(repository.document(sourceDocumentId).rotationDegrees, 0);
  repository.softDeleteDocument(linkedDocumentId, 1);
  assert.ok(repository.document(sourceDocumentId));
  assert.equal(repository.document(linkedDocumentId), null);
  assert.equal(storage.prepare("SELECT COUNT(*) AS count FROM spravki_document_blobs").get().count, 1);
  storage.close();
});

test("spravki replaces a document immutably and keeps a validated PDF page order", async () => {
  const storage = new Storage(":memory:");
  for (const migration of [migration001, migration002, migration003, migration004, migration005, migration006,
    migration007, migration008, migration009, migration010, migration011, migration012, migration013, migration014]) storage.exec(migration.sql);
  const repository = new SpravkiRepository(storage);
  const now = new Date().toISOString();
  const catalog = repository.ensureMisCatalog();
  repository.upsertCatalogService({ id: "pdf-service", code: "ВУ_1", name: "Справка ВУ", isDeleted: 0, isHidden: 0 }, 1, now);
  const tracked = repository.ensureServiceInfrastructure("pdf-service", "Справка ВУ", [], 1);
  repository.linkClinicService(catalog.clinicId, tracked.localServiceId);
  const requestId = repository.importRequest({ appointmentId: "pdf-visit", patientId: "p", patientName: "Иванов",
    patientPhone: "", patientNumber: "", patientBirthDate: "1990-01-01", visitDate: "2026-08-13",
    doctorId: "45317", doctorName: "Лаборатория", authorId: "", originalAuthorId: "", normalizedPatient: {} },
  { id: "pdf-service", code: "ВУ_1" }, tracked, catalog.clinicId, 1).id;
  let originalId;
  storage.transaction((tx) => {
    const data = { type: "passport", originalName: "old.pdf", mimeType: "application/pdf", sizeBytes: 120,
      sha256: "a".repeat(64), pageCount: 3 };
    const blobId = repository.addDocumentBlob(data, "spravki/blobs/aa/old.pdf", 1, tx);
    originalId = repository.addDocument(requestId, data, 1, "spravki/blobs/aa/old.pdf", { blobId }, tx);
  });
  assert.equal(repository.reorderDocumentPages(originalId, [3, 1, 2], 1, 1), true);
  assert.deepEqual(repository.document(originalId).pageOrder, [3, 1, 2]);
  repository.rotateDocument(originalId, 3, 1);
  assert.equal(repository.document(originalId).pageRotations[3], 90);
  const current = repository.document(originalId);
  let replacementId;
  storage.transaction((tx) => {
    const data = { type: "passport", originalName: "new.pdf", mimeType: "application/pdf", sizeBytes: 100,
      sha256: "b".repeat(64), pageCount: 2 };
    const blobId = repository.addDocumentBlob(data, "spravki/blobs/bb/new.pdf", 1, tx);
    replacementId = repository.replaceDocument(originalId, data, 1, "spravki/blobs/bb/new.pdf", blobId,
      current.version, tx);
  });
  assert.ok(replacementId);
  assert.equal(repository.document(originalId), null);
  assert.equal(repository.document(replacementId).replacesDocumentId, originalId);
  assert.deepEqual(repository.document(replacementId).pageOrder, [1, 2]);
  const storedOriginal = storage.prepare("SELECT replaced_by_document_id AS replacementId,deleted_at AS deletedAt FROM spravki_documents WHERE id=?")
    .get(originalId);
  assert.equal(storedOriginal.replacementId, replacementId);
  assert.ok(storedOriginal.deletedAt);
  assert.equal(storage.prepare("SELECT COUNT(*) AS count FROM spravki_document_blobs").get().count, 2);
  storage.close();

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "spravki-pdf-order-test-"));
  const uploadDir = path.join(root, "uploads");
  const generatedDir = path.join(root, "generated");
  fs.mkdirSync(path.join(uploadDir, "spravki"), { recursive: true });
  const sourcePdf = await PDFDocument.create();
  sourcePdf.addPage([200, 300]);
  sourcePdf.addPage([300, 200]);
  fs.writeFileSync(path.join(uploadDir, "spravki", "ordered.pdf"), Buffer.from(await sourcePdf.save()));
  const result = await createPartnerExportPackage({ request: { id: 7, number: "СП-7", patientName: "Иванов" },
    documents: [{ id: 1, documentType: "passport", exportLabel: "Паспорт", mimeType: "application/pdf",
      storagePath: "spravki/ordered.pdf", pageOrder: [2, 1], pageRotations: { 2: 90 } }], text: "Заявка",
    snapshot: { patient: { fullName: "Иванов" } }, uploadDir, generatedDir, sequence: 1 });
  const exportedName = result.manifest.files.find((item) => item.documentId === 1).name;
  const exported = await PDFDocument.load(fs.readFileSync(path.join(generatedDir, result.relativeDirectory, exportedName)));
  assert.equal(exported.getPageCount(), 2);
  assert.equal(exported.getPages()[0].getWidth(), 300);
  assert.equal(exported.getPages()[0].getRotation().angle, 90);
  fs.rmSync(root, { recursive: true, force: true });
});

function multipartRequest(documentType, fileName, bytes) {
  const boundary = "----smart-spravki-test-boundary";
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="documentType"\r\n\r\n${documentType}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  ]);
  const request = Readable.from([body]);
  request.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  return request;
}
