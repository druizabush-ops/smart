import { sqlNow } from "../../core/storage/database.js";

const requestSelect = `SELECT r.id,r.number,r.patient_name AS patientName,r.patient_phone AS patientPhone,
 r.patient_birth_date AS patientBirthDate,r.patient_number AS patientNumber,r.visit_date AS visitDate,
 r.external_appointment_id AS externalAppointmentId,r.external_patient_id AS externalPatientId,
 r.external_service_id AS externalServiceId,r.external_service_code AS externalServiceCode,
 r.doctor_id AS doctorId,r.doctor_name AS doctorName,r.author_id AS authorId,
 r.original_author_id AS originalAuthorId,r.author_name AS authorName,
 r.assigned_staff_id AS assignedStaffId,r.assigned_user_id AS assignedUserId,
 r.assignment_locked AS assignmentLocked,r.patient_data_json AS patientDataJson,
 r.legal_snapshot_json AS legalSnapshotJson,r.template_version_id AS templateVersionId,
 r.latest_print_run_id AS latestPrintRunId,
 r.workflow_status AS workflowStatus,r.workflow_stage AS workflowStage,r.route_type AS routeType,
 r.partner_clinic_id AS partnerClinicId,r.partner_charge_id AS partnerChargeId,pc.name AS partnerClinicName,
 r.route_confirmed AS routeConfirmed,r.documents_checked AS documentsChecked,
 r.attention_required AS attentionRequired,r.attention_reason AS attentionReason,
 r.categories_json AS categoriesJson,r.comment,r.created_at AS createdAt,r.updated_at AS updatedAt,r.version,
 c.name AS clinicName,s.name AS serviceName,t.version_number AS templateVersionNumber,t.name AS templateName
 FROM spravki_requests r
 JOIN spravki_clinics c ON c.id=r.clinic_id
 JOIN spravki_services s ON s.id=r.service_id
 LEFT JOIN spravki_clinics pc ON pc.id=r.partner_clinic_id
 LEFT JOIN spravki_template_versions t ON t.id=r.template_version_id`;

export class SpravkiRepository {
  constructor(storage) { this.storage = storage; }

  bootstrap() {
    return { requests: this.requests(), counts: this.counts(), queueCounts: this.queueCounts(), sync: this.lastSync() };
  }

  requests() {
    return this.storage.prepare(`${requestSelect}
      ORDER BY r.attention_required DESC,
      CASE r.workflow_stage WHEN 'ready' THEN 0 WHEN 'awaiting_doctor' THEN 1 WHEN 'new' THEN 2 ELSE 3 END,
      r.updated_at DESC LIMIT 500`).all().map(mapRequest);
  }

  request(id) {
    const row = this.storage.prepare(`${requestSelect} WHERE r.id=?`).get(id);
    return row ? mapRequest(row) : null;
  }

  details(id) {
    const request = this.request(id);
    if (!request) return null;
    return { ...request, documents: this.documents(id), history: this.history(id), template: this.template(request.templateVersionId),
      values: this.requestValues(id), snapshots: this.snapshots(id), printRuns: this.printRuns(id),
      partnerExports: this.partnerExports(id), siblings: this.siblingRequests(request) };
  }

  siblingRequests(request) {
    if (!request.externalAppointmentId) return [];
    return this.storage.prepare(`${requestSelect} WHERE r.external_appointment_id=? AND r.id!=? ORDER BY r.id`)
      .all(String(request.externalAppointmentId), Number(request.id)).map(mapRequest);
  }

  counts() {
    const rows = this.storage.prepare("SELECT workflow_status AS status,COUNT(*) AS count FROM spravki_requests GROUP BY workflow_status").all();
    return Object.fromEntries(rows.map((row) => [row.status, row.count]));
  }

  queueCounts() {
    const rows = this.storage.prepare("SELECT workflow_stage AS stage,COUNT(*) AS count FROM spravki_requests GROUP BY workflow_stage").all();
    return Object.fromEntries(rows.map((row) => [row.stage, row.count]));
  }

  actionableCounts(userId) {
    const row = this.storage.prepare(`SELECT
      SUM(CASE WHEN assigned_user_id=? AND workflow_stage IN ('new','reception_in_progress','returned_reception') THEN 1 ELSE 0 END) AS mine,
      SUM(CASE WHEN assigned_user_id IS NULL AND workflow_stage IN ('new','reception_in_progress','returned_reception') THEN 1 ELSE 0 END) AS unassigned,
      SUM(CASE WHEN workflow_stage='returned_reception' THEN 1 ELSE 0 END) AS returned,
      SUM(CASE WHEN workflow_stage='ready' THEN 1 ELSE 0 END) AS ready,
      SUM(CASE WHEN attention_required=1 AND workflow_stage NOT IN ('delivered','external_received','cancelled') THEN 1 ELSE 0 END) AS attention,
      SUM(CASE WHEN workflow_stage='awaiting_doctor' THEN 1 ELSE 0 END) AS awaitingDoctor,
      SUM(CASE WHEN workflow_stage='doctor_in_progress' THEN 1 ELSE 0 END) AS doctorInProgress
      FROM spravki_requests`).get(Number(userId));
    return Object.fromEntries(Object.entries(row || {}).map(([key, value]) => [key, Number(value || 0)]));
  }

  lastSync() {
    const row = this.storage.prepare("SELECT value_json FROM spravki_sync_state WHERE id=1").get();
    return safeJson(row?.value_json, null);
  }

  saveLastSync(value, userId, tx = this.storage) {
    tx.prepare(`INSERT INTO spravki_sync_state(id,value_json,updated_at,updated_by_user_id) VALUES(1,?,?,?)
      ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at,
      updated_by_user_id=excluded.updated_by_user_id`).run(JSON.stringify(value), sqlNow(), userId);
  }

  settings() {
    return this.storage.prepare(`SELECT sync_past_days AS syncPastDays,sync_future_days AS syncFutureDays,
      sync_interval_minutes AS syncIntervalMinutes,last_catalog_sync_at AS lastCatalogSyncAt,
      last_catalog_error AS lastCatalogError,updated_at AS updatedAt FROM spravki_settings WHERE id=1`).get();
  }

  catalogOverview() {
    const doctors = this.storage.prepare(`SELECT external_id AS id,name,is_active AS isActive,is_selected AS isSelected,
      catalog_updated_at AS catalogUpdatedAt,version FROM spravki_mis_doctors ORDER BY is_active DESC,name,id`).all();
    const services = this.storage.prepare(`SELECT s.external_id AS id,s.external_code AS code,s.name,s.is_active AS isActive,
      s.is_hidden AS isHidden,s.is_selected AS isSelected,s.local_service_id AS localServiceId,
      s.published_template_version_id AS publishedTemplateVersionId,s.catalog_updated_at AS catalogUpdatedAt,s.version,
      t.version_number AS templateVersionNumber,t.name AS templateName
      FROM spravki_mis_services s LEFT JOIN spravki_template_versions t ON t.id=s.published_template_version_id
      ORDER BY s.is_active DESC,s.name,s.external_id`).all();
    return { settings: this.settings(), doctors, services, partners: this.partners(), printProfiles: this.printProfiles() };
  }

  selectedTracking() {
    return {
      doctors: this.storage.prepare(`SELECT external_id AS id,name FROM spravki_mis_doctors
        WHERE is_selected=1 AND is_active=1 ORDER BY name`).all(),
      services: this.storage.prepare(`SELECT external_id AS id,external_code AS code,name,local_service_id AS localServiceId,
        published_template_version_id AS templateVersionId FROM spravki_mis_services
        WHERE is_selected=1 AND is_active=1 AND local_service_id IS NOT NULL AND published_template_version_id IS NOT NULL
        ORDER BY name`).all()
    };
  }

  markCatalogInactive(tx = this.storage) {
    tx.prepare("UPDATE spravki_mis_doctors SET is_active=0").run();
    tx.prepare("UPDATE spravki_mis_services SET is_active=0").run();
  }

  upsertCatalogDoctor(item, actorId, catalogTime, tx = this.storage) {
    tx.prepare(`INSERT INTO spravki_mis_doctors
      (external_id,name,is_active,is_selected,catalog_updated_at,updated_at,updated_by_user_id)
      VALUES(?,?,?,0,?,?,?) ON CONFLICT(external_id) DO UPDATE SET name=excluded.name,is_active=excluded.is_active,
      catalog_updated_at=excluded.catalog_updated_at,updated_at=excluded.updated_at,
      updated_by_user_id=excluded.updated_by_user_id,version=spravki_mis_doctors.version+1`)
      .run(item.id, item.name, item.isDeleted ? 0 : 1, catalogTime, catalogTime, actorId);
  }

  upsertCatalogService(item, actorId, catalogTime, tx = this.storage) {
    tx.prepare(`INSERT INTO spravki_mis_services
      (external_id,external_code,name,is_active,is_hidden,is_selected,catalog_updated_at,updated_at,updated_by_user_id)
      VALUES(?,?,?,?,?,0,?,?,?) ON CONFLICT(external_id) DO UPDATE SET external_code=excluded.external_code,
      name=excluded.name,is_active=excluded.is_active,is_hidden=excluded.is_hidden,
      catalog_updated_at=excluded.catalog_updated_at,updated_at=excluded.updated_at,
      updated_by_user_id=excluded.updated_by_user_id,version=spravki_mis_services.version+1`)
      .run(item.id, item.code || "", item.name, item.isDeleted ? 0 : 1, item.isHidden ? 1 : 0, catalogTime, catalogTime, actorId);
  }

  setCatalogSuccess(doctorsCount, servicesCount, actorId, tx = this.storage) {
    const now = sqlNow();
    tx.prepare(`UPDATE spravki_settings SET last_catalog_sync_at=?,last_catalog_error='',updated_at=?,updated_by_user_id=? WHERE id=1`)
      .run(now, now, actorId);
    tx.prepare(`INSERT INTO spravki_catalog_sync_runs(status,doctors_count,services_count,created_at,created_by_user_id)
      VALUES('success',?,?,?,?)`).run(doctorsCount, servicesCount, now, actorId);
  }

  setCatalogError(message, actorId, tx = this.storage) {
    const now = sqlNow();
    tx.prepare(`UPDATE spravki_settings SET last_catalog_error=?,updated_at=?,updated_by_user_id=? WHERE id=1`)
      .run(message, now, actorId);
    tx.prepare(`INSERT INTO spravki_catalog_sync_runs(status,safe_error,created_at,created_by_user_id)
      VALUES('error',?,?,?)`).run(message, now, actorId);
  }

  serviceCatalogItem(id, tx = this.storage) {
    return tx.prepare(`SELECT external_id AS id,external_code AS code,name,is_active AS isActive,
      local_service_id AS localServiceId,published_template_version_id AS templateVersionId
      FROM spravki_mis_services WHERE external_id=?`).get(String(id));
  }

  doctorCatalogItem(id, tx = this.storage) {
    return tx.prepare("SELECT external_id AS id,name,is_active AS isActive FROM spravki_mis_doctors WHERE external_id=?").get(String(id));
  }

  saveTracking(doctorIds, serviceIds, actorId, tx = this.storage) {
    const now = sqlNow();
    tx.prepare("UPDATE spravki_mis_doctors SET is_selected=0,updated_at=?,updated_by_user_id=?,version=version+1 WHERE is_selected!=0")
      .run(now, actorId);
    tx.prepare("UPDATE spravki_mis_services SET is_selected=0,updated_at=?,updated_by_user_id=?,version=version+1 WHERE is_selected!=0")
      .run(now, actorId);
    const selectDoctor = tx.prepare("UPDATE spravki_mis_doctors SET is_selected=1,updated_at=?,updated_by_user_id=?,version=version+1 WHERE external_id=? AND is_active=1");
    const selectService = tx.prepare("UPDATE spravki_mis_services SET is_selected=1,updated_at=?,updated_by_user_id=?,version=version+1 WHERE external_id=? AND is_active=1 AND local_service_id IS NOT NULL AND published_template_version_id IS NOT NULL");
    for (const id of doctorIds) selectDoctor.run(now, actorId, id);
    for (const id of serviceIds) selectService.run(now, actorId, id);
    tx.prepare("UPDATE spravki_settings SET updated_at=?,updated_by_user_id=? WHERE id=1").run(now, actorId);
  }

  ensureServiceInfrastructure(externalServiceId, serviceName, elements, actorId, tx = this.storage) {
    const catalog = this.serviceCatalogItem(externalServiceId, tx);
    if (!catalog) return null;
    const now = sqlNow();
    const localServiceId = this.ensureLocalService(externalServiceId, serviceName, actorId, tx);
    let templateVersionId = Number(catalog.templateVersionId || 0);
    if (!templateVersionId) {
      const existingTemplate = tx.prepare(`SELECT id FROM spravki_template_versions
        WHERE external_service_id=? AND status='published' ORDER BY version_number DESC LIMIT 1`).get(String(externalServiceId));
      templateVersionId = Number(existingTemplate?.id || 0);
    }
    if (!templateVersionId) {
      const nextVersion = Number(tx.prepare(`SELECT COALESCE(MAX(version_number),0)+1 AS value
        FROM spravki_template_versions WHERE external_service_id=?`).get(String(externalServiceId)).value);
      templateVersionId = Number(tx.prepare(`INSERT INTO spravki_template_versions
        (external_service_id,version_number,name,status,default_route,required_patient_fields_json,published_at,
         published_by_user_id,created_at,created_by_user_id,updated_at,updated_by_user_id)
        VALUES(?,?,?,'published','ask',?,?,?,?,?,?,?)`)
        .run(String(externalServiceId), nextVersion, serviceName,
          JSON.stringify(["fullName","birthDate","snils","passportSeries","passportNumber","registrationAddress"]),
          now, actorId, now, actorId, now, actorId).lastInsertRowid);
      const insertElement = tx.prepare(`INSERT INTO spravki_template_elements
        (template_version_id,element_code,element_type,label,hint,sort_order,is_required,reception_visible,
         doctor_visible,partner_text_visible,condition_json,options_json,document_rules_json,created_at,created_by_user_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const element of elements) insertElement.run(templateVersionId, element.code, element.type, element.label,
        element.hint || "", element.order, element.required ? 1 : 0, element.receptionVisible === false ? 0 : 1,
        element.doctorVisible === false ? 0 : 1,
        element.partnerTextVisible === false || element.partnerVisible === false ? 0 : 1,
        JSON.stringify(element.condition || {}), JSON.stringify(element.options || []),
        JSON.stringify(element.documentRules || {}), now, actorId);
    }
    tx.prepare(`UPDATE spravki_mis_services SET local_service_id=?,published_template_version_id=?,updated_at=?,
      updated_by_user_id=?,version=version+1 WHERE external_id=?`)
      .run(localServiceId, templateVersionId, now, actorId, String(externalServiceId));
    this.ensureDefaultPrintProfile(externalServiceId, catalog.code, actorId, tx);
    return { localServiceId, templateVersionId };
  }

  ensureLocalService(externalServiceId, serviceName, actorId, tx = this.storage) {
    const catalog = this.serviceCatalogItem(externalServiceId, tx);
    if (!catalog) return null;
    let localServiceId = Number(catalog.localServiceId || 0);
    const now = sqlNow();
    if (!localServiceId) {
      const existing = tx.prepare("SELECT id FROM spravki_services WHERE name=? ORDER BY id LIMIT 1").get(serviceName);
      localServiceId = Number(existing?.id || 0);
      if (!localServiceId) {
        localServiceId = Number(tx.prepare(`INSERT INTO spravki_services(name,active,created_at,updated_at)
          VALUES(?,1,?,?)`).run(serviceName, now, now).lastInsertRowid);
      }
      tx.prepare(`UPDATE spravki_mis_services SET local_service_id=?,updated_at=?,updated_by_user_id=?,version=version+1
        WHERE external_id=?`).run(localServiceId, now, actorId, String(externalServiceId));
    }
    tx.prepare("UPDATE spravki_services SET name=?,active=1,updated_at=? WHERE id=?")
      .run(serviceName, now, localServiceId);
    return localServiceId;
  }

  ensureDefaultPrintProfile(externalServiceId, externalCode, actorId, tx = this.storage) {
    if (!/^(ву|by)_/iu.test(String(externalCode || ""))) return;
    tx.prepare(`INSERT OR IGNORE INTO spravki_service_print_profiles
      (external_service_id,print_profile_id,is_default,created_at,created_by_user_id)
      SELECT ?,id,1,?,? FROM spravki_print_profiles WHERE profile_code='form003_hp_m402dn_a5_v1'`)
      .run(String(externalServiceId), sqlNow(), actorId);
  }

  template(id) {
    if (!id) return null;
    const version = this.storage.prepare(`SELECT id,external_service_id AS externalServiceId,version_number AS versionNumber,
      name,status,default_route AS defaultRoute,required_patient_fields_json AS requiredPatientFieldsJson
      FROM spravki_template_versions WHERE id=?`).get(Number(id));
    if (!version) return null;
    const elements = this.storage.prepare(`SELECT id,element_code AS code,element_type AS type,label,hint,
      sort_order AS sortOrder,is_required AS isRequired,reception_visible AS receptionVisible,
      doctor_visible AS doctorVisible,partner_text_visible AS partnerTextVisible,condition_json AS conditionJson,
      options_json AS optionsJson,document_rules_json AS documentRulesJson
      FROM spravki_template_elements WHERE template_version_id=? ORDER BY sort_order,id`).all(Number(id)).map(mapTemplateElement);
    return { ...version, requiredPatientFields: safeJson(version.requiredPatientFieldsJson, []), requiredPatientFieldsJson: undefined, elements };
  }

  templateOverview(externalServiceId) {
    const service = this.storage.prepare(`SELECT external_id AS id,external_code AS code,name,
      published_template_version_id AS publishedTemplateVersionId FROM spravki_mis_services WHERE external_id=?`)
      .get(String(externalServiceId));
    if (!service) return null;
    const versions = this.storage.prepare(`SELECT id,version_number AS versionNumber,name,status,default_route AS defaultRoute,
      published_at AS publishedAt,updated_at AS updatedAt,version FROM spravki_template_versions
      WHERE external_service_id=? ORDER BY version_number DESC`).all(String(externalServiceId));
    const draft = versions.find((item) => item.status === "draft");
    const published = versions.find((item) => Number(item.id) === Number(service.publishedTemplateVersionId))
      || versions.find((item) => item.status === "published");
    return { service, versions, draft: draft ? this.template(draft.id) : null,
      published: published ? this.template(published.id) : null };
  }

  createTemplateDraft(externalServiceId, actorId, tx = this.storage) {
    const service = tx.prepare(`SELECT external_id AS id,name,published_template_version_id AS publishedTemplateVersionId
      FROM spravki_mis_services WHERE external_id=?`).get(String(externalServiceId));
    if (!service) return null;
    const existingDraft = tx.prepare(`SELECT id FROM spravki_template_versions
      WHERE external_service_id=? AND status='draft' ORDER BY version_number DESC LIMIT 1`).get(String(externalServiceId));
    if (existingDraft) return Number(existingDraft.id);
    const sourceId = Number(service.publishedTemplateVersionId || 0);
    const source = sourceId ? this.template(sourceId) : null;
    const nextVersion = Number(tx.prepare(`SELECT COALESCE(MAX(version_number),0)+1 AS value
      FROM spravki_template_versions WHERE external_service_id=?`).get(String(externalServiceId)).value);
    const now = sqlNow();
    const draftId = Number(tx.prepare(`INSERT INTO spravki_template_versions
      (external_service_id,version_number,name,status,default_route,required_patient_fields_json,
       created_at,created_by_user_id,updated_at,updated_by_user_id)
      VALUES(?,?,?,'draft',?,?,?,?,?,?)`).run(String(externalServiceId), nextVersion, source?.name || service.name,
        source?.defaultRoute || "ask", JSON.stringify(source?.requiredPatientFields || []), now, actorId, now, actorId).lastInsertRowid);
    if (source?.elements?.length) this.replaceTemplateElements(draftId, source.elements, actorId, tx);
    return draftId;
  }

  saveTemplateDraft(templateId, data, actorId, tx = this.storage) {
    const current = tx.prepare(`SELECT id,status,version FROM spravki_template_versions WHERE id=?`).get(Number(templateId));
    if (!current || current.status !== "draft") return { found: Boolean(current), changed: false };
    if (data.version && Number(current.version) !== Number(data.version)) return { found: true, changed: false, conflict: true };
    const now = sqlNow();
    tx.prepare(`UPDATE spravki_template_versions SET name=?,default_route=?,required_patient_fields_json=?,
      updated_at=?,updated_by_user_id=?,version=version+1 WHERE id=? AND status='draft'`)
      .run(data.name, data.defaultRoute, JSON.stringify(data.requiredPatientFields), now, actorId, Number(templateId));
    this.replaceTemplateElements(Number(templateId), data.elements, actorId, tx);
    return { found: true, changed: true };
  }

  replaceTemplateElements(templateId, elements, actorId, tx = this.storage) {
    tx.prepare("DELETE FROM spravki_template_elements WHERE template_version_id=?").run(Number(templateId));
    const insert = tx.prepare(`INSERT INTO spravki_template_elements
      (template_version_id,element_code,element_type,label,hint,sort_order,is_required,reception_visible,
       doctor_visible,partner_text_visible,condition_json,options_json,document_rules_json,created_at,created_by_user_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const now = sqlNow();
    for (const element of elements) insert.run(Number(templateId), element.code, element.type, element.label,
      element.hint || "", element.sortOrder, element.isRequired ? 1 : 0, element.receptionVisible ? 1 : 0,
      element.doctorVisible ? 1 : 0, element.partnerTextVisible ? 1 : 0,
      JSON.stringify(element.condition || {}), JSON.stringify(element.options || []),
      JSON.stringify(element.documentRules || {}), now, actorId);
  }

  publishTemplateDraft(templateId, actorId, tx = this.storage) {
    const draft = tx.prepare(`SELECT id,external_service_id AS externalServiceId,status
      FROM spravki_template_versions WHERE id=?`).get(Number(templateId));
    if (!draft || draft.status !== "draft") return null;
    const now = sqlNow();
    tx.prepare(`UPDATE spravki_template_versions SET status='archived',updated_at=?,updated_by_user_id=?,version=version+1
      WHERE external_service_id=? AND status='published' AND id!=?`)
      .run(now, actorId, String(draft.externalServiceId), Number(templateId));
    tx.prepare(`UPDATE spravki_template_versions SET status='published',published_at=?,published_by_user_id=?,
      updated_at=?,updated_by_user_id=?,version=version+1 WHERE id=? AND status='draft'`)
      .run(now, actorId, now, actorId, Number(templateId));
    tx.prepare(`UPDATE spravki_mis_services SET published_template_version_id=?,updated_at=?,updated_by_user_id=?,
      version=version+1 WHERE external_id=?`).run(Number(templateId), now, actorId, String(draft.externalServiceId));
    return String(draft.externalServiceId);
  }

  requestValues(requestId) {
    return Object.fromEntries(this.storage.prepare(`SELECT element_code AS code,value_json AS valueJson
      FROM spravki_request_values WHERE request_id=? ORDER BY id`).all(Number(requestId))
      .map((row) => [row.code, safeJson(row.valueJson, null)]));
  }

  saveRequestValues(requestId, values, userId, tx = this.storage) {
    const now = sqlNow();
    const upsert = tx.prepare(`INSERT INTO spravki_request_values
      (request_id,element_code,value_json,created_at,created_by_user_id,updated_at,updated_by_user_id)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(request_id,element_code) DO UPDATE SET value_json=excluded.value_json,
      updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id,version=spravki_request_values.version+1`);
    for (const [code, value] of Object.entries(values || {})) upsert.run(requestId, code, JSON.stringify(value), now, userId, now, userId);
  }

  claimRequest(id, staff, expectedVersion, tx = this.storage) {
    const now = sqlNow();
    const result = tx.prepare(`UPDATE spravki_requests SET assigned_staff_id=?,assigned_user_id=?,assignment_locked=1,
      workflow_stage=CASE WHEN workflow_stage='new' THEN 'reception_in_progress' ELSE workflow_stage END,
      started_at=COALESCE(started_at,?),updated_at=?,version=version+1
      WHERE id=? AND workflow_stage IN ('new','reception_in_progress','returned_reception')
      AND (assigned_user_id IS NULL OR assigned_user_id=?) AND (? IS NULL OR version=?)`)
      .run(staff.id, staff.platformUserId, now, now, id, staff.platformUserId, expectedVersion, expectedVersion);
    return Number(result.changes);
  }

  createSnapshot(requestId, type, snapshot, userId, tx = this.storage) {
    const sequence = Number(tx.prepare(`SELECT COALESCE(MAX(sequence_number),0)+1 AS value
      FROM spravki_request_snapshots WHERE request_id=? AND snapshot_type=?`).get(requestId, type).value);
    const result = tx.prepare(`INSERT INTO spravki_request_snapshots
      (request_id,snapshot_type,sequence_number,snapshot_json,created_at,created_by_user_id) VALUES(?,?,?,?,?,?)`)
      .run(requestId, type, sequence, JSON.stringify(snapshot), sqlNow(), userId);
    return Number(result.lastInsertRowid);
  }

  snapshots(requestId) {
    return this.storage.prepare(`SELECT id,snapshot_type AS snapshotType,sequence_number AS sequenceNumber,
      created_at AS createdAt,created_by_user_id AS createdByUserId FROM spravki_request_snapshots
      WHERE request_id=? ORDER BY id DESC`).all(Number(requestId));
  }

  setLegalSnapshot(requestId, snapshot, userId, tx = this.storage) {
    const now = sqlNow();
    this.createSnapshot(requestId, "doctor_handoff", snapshot, userId, tx);
    tx.prepare(`UPDATE spravki_requests SET legal_snapshot_json=?,workflow_stage='awaiting_doctor',workflow_status='doctor',
      assignment_locked=1,reception_completed_at=?,updated_at=?,version=version+1 WHERE id=?`)
      .run(JSON.stringify(snapshot), now, now, requestId);
    this.addHistory(requestId, "sent_to_doctor", "reception", "doctor", "", userId, tx);
  }

  transitionStage(requestId, fromStage, toStage, legacyStatus, comment, userId, tx = this.storage) {
    const now = sqlNow();
    const doctorDone = toStage === "ready" ? now : null;
    const delivered = toStage === "delivered" ? now : null;
    tx.prepare(`UPDATE spravki_requests SET workflow_stage=?,workflow_status=?,doctor_completed_at=COALESCE(?,doctor_completed_at),
      delivered_at=COALESCE(?,delivered_at),updated_at=?,version=version+1 WHERE id=? AND workflow_stage=?`)
      .run(toStage, legacyStatus, doctorDone, delivered, now, requestId, fromStage);
    this.addHistory(requestId, "stage_changed", fromStage, toStage, comment || "", userId, tx);
  }

  ensureMisCatalog(tx = this.storage) {
    const now = sqlNow();
    tx.prepare("INSERT OR IGNORE INTO spravki_clinics(name,active,created_at,updated_at) VALUES('МИС — 01 Лаборатория',1,?,?)").run(now, now);
    const clinicId = tx.prepare("SELECT id FROM spravki_clinics WHERE name='МИС — 01 Лаборатория'").get().id;
    return {
      clinicId,
      ensureService: (code, title) => {
        let row = tx.prepare("SELECT id FROM spravki_services WHERE name=? ORDER BY id LIMIT 1").get(title);
        if (!row) row = { id: Number(tx.prepare("INSERT INTO spravki_services(name,active,created_at,updated_at) VALUES(?,1,?,?)").run(title, now, now).lastInsertRowid) };
        tx.prepare("INSERT OR IGNORE INTO spravki_clinic_services(clinic_id,service_id) VALUES(?,?)").run(clinicId, row.id);
        return row.id;
      }
    };
  }

  linkClinicService(clinicId, serviceId, tx = this.storage) {
    tx.prepare("INSERT OR IGNORE INTO spravki_clinic_services(clinic_id,service_id) VALUES(?,?)").run(clinicId, serviceId);
  }

  importRequest(visit, service, trackedService, clinicId, userId, assignment = {}, options = {}) {
    const now = sqlNow();
    const externalAppointmentId = String(visit.appointmentId);
    const externalServiceId = String(service.id);
    const existing = this.storage.prepare(`SELECT id,workflow_stage AS workflowStage,started_at AS startedAt,
      assignment_locked AS assignmentLocked,
      legal_snapshot_json AS legalSnapshotJson,patient_name AS patientName,patient_phone AS patientPhone,
      patient_birth_date AS patientBirthDate,patient_number AS patientNumber,service_id AS serviceId,
      external_patient_id AS externalPatientId,external_service_code AS externalServiceCode,visit_date AS visitDate,
      doctor_id AS doctorId,doctor_name AS doctorName,author_id AS authorId,original_author_id AS originalAuthorId,
      author_name AS authorName,patient_data_json AS patientDataJson,template_version_id AS templateVersionId,
      assigned_staff_id AS assignedStaffId,assigned_user_id AS assignedUserId,
      attention_required AS attentionRequired,attention_reason AS attentionReason,
      attention_acknowledged_reason AS attentionAcknowledgedReason FROM spravki_requests
      WHERE external_appointment_id=? AND external_service_id=?`).get(externalAppointmentId, externalServiceId);
    const patientDataJson = JSON.stringify(visit.normalizedPatient || {});
    if (existing) {
      let updated = false;
      if (!existing.legalSnapshotJson && (options.forceRefresh || (existing.workflowStage === "new" && !existing.startedAt))) {
        const proposed = {
          patientName: visit.patientName || "Без имени", patientPhone: visit.patientPhone || "",
          patientBirthDate: visit.patientBirthDate || null, patientNumber: visit.patientNumber || "",
          serviceId: trackedService.localServiceId, externalPatientId: String(visit.patientId || ""),
          externalServiceCode: String(service.code || ""), visitDate: visit.visitDate,
          doctorId: String(visit.doctorId || ""), doctorName: visit.doctorName || "",
          authorId: String(visit.authorId || ""), originalAuthorId: String(visit.originalAuthorId || ""),
          authorName: visit.authorName || "", patientDataJson,
          templateVersionId: existing.templateVersionId || trackedService.templateVersionId,
          assignedStaffId: existing.assignmentLocked ? existing.assignedStaffId : assignment.staffId || null,
          assignedUserId: existing.assignmentLocked ? existing.assignedUserId : assignment.platformUserId || null
        };
        updated = Object.entries(proposed).some(([key, value]) => String(existing[key] ?? "") !== String(value ?? ""))
          || Boolean(existing.attentionRequired) || Boolean(existing.attentionAcknowledgedReason);
        if (updated) this.storage.prepare(`UPDATE spravki_requests SET patient_name=?,patient_phone=?,patient_birth_date=?,patient_number=?,service_id=?,
          external_patient_id=?,external_service_code=?,visit_date=?,doctor_id=?,doctor_name=?,author_id=?,original_author_id=?,
          author_name=?,patient_data_json=?,template_version_id=?,assigned_staff_id=?,assigned_user_id=?,attention_required=0,
          attention_reason='',attention_acknowledged_reason=NULL,updated_at=?,version=version+1 WHERE id=?`)
          .run(proposed.patientName, proposed.patientPhone, proposed.patientBirthDate, proposed.patientNumber,
            proposed.serviceId, proposed.externalPatientId, proposed.externalServiceCode, proposed.visitDate,
            proposed.doctorId, proposed.doctorName, proposed.authorId, proposed.originalAuthorId, proposed.authorName,
            proposed.patientDataJson, proposed.templateVersionId, proposed.assignedStaffId, proposed.assignedUserId, now, existing.id);
      } else if (existing.attentionRequired || existing.attentionAcknowledgedReason) {
        this.storage.prepare(`UPDATE spravki_requests SET attention_required=0,attention_reason='',attention_acknowledged_reason=NULL,
          updated_at=?,version=version+1 WHERE id=?`).run(now, existing.id);
        updated = true;
      }
      if (existing.attentionRequired) this.addHistory(existing.id, "mis_attention_resolved_automatically",
        existing.workflowStage, existing.workflowStage, "Визит и услуга снова найдены в МИС.", userId);
      return { id: existing.id, created: false, updated, attentionResolved: Boolean(existing.attentionRequired) };
    }
    const sequence = this.storage.prepare("SELECT COALESCE(MAX(id),0)+1 AS value FROM spravki_requests").get().value;
    const templateDefaultRoute = this.template(trackedService.templateVersionId)?.defaultRoute;
    const routeType = templateDefaultRoute === "external" ? "external" : "internal";
    const result = this.storage.prepare(`INSERT INTO spravki_requests
      (number,patient_name,patient_phone,clinic_id,service_id,status,fields_json,comment,created_by_user_id,created_at,
       updated_at,source,external_appointment_id,external_patient_id,external_service_id,external_service_code,visit_date,
       patient_birth_date,patient_number,workflow_status,doctor_id,doctor_name,author_id,original_author_id,author_name,
       assigned_staff_id,assigned_user_id,patient_data_json,template_version_id,workflow_stage,route_type)
      VALUES(?,?,?,?,?,'created','{}','',?,?,?,'mis',?,?,?,?,?,?,?,'reception',?,?,?,?,?,?,?,?,?,'new',?)`)
      .run(`СП-${String(sequence).padStart(6, "0")}`, visit.patientName || "Без имени", visit.patientPhone || "",
        clinicId, trackedService.localServiceId, userId, now, now, externalAppointmentId, String(visit.patientId || ""),
        externalServiceId, String(service.code || ""), visit.visitDate, visit.patientBirthDate || null,
        visit.patientNumber || "", String(visit.doctorId || ""), visit.doctorName || "", String(visit.authorId || ""),
        String(visit.originalAuthorId || ""), visit.authorName || "", assignment.staffId || null,
        assignment.platformUserId || null, patientDataJson, trackedService.templateVersionId, routeType);
    return { id: Number(result.lastInsertRowid), created: true };
  }

  reconciliationCandidates({ dateFrom, dateTo, doctorIds, serviceIds }) {
    if (!doctorIds.length || !serviceIds.length) return [];
    const doctorPlaceholders = doctorIds.map(() => "?").join(",");
    const servicePlaceholders = serviceIds.map(() => "?").join(",");
    return this.storage.prepare(`SELECT id,external_appointment_id AS appointmentId,external_service_id AS serviceId,
      workflow_stage AS workflowStage,started_at AS startedAt,legal_snapshot_json AS legalSnapshotJson,
      attention_required AS attentionRequired,attention_reason AS attentionReason,
      attention_acknowledged_reason AS attentionAcknowledgedReason
      FROM spravki_requests WHERE source='mis' AND visit_date>=? AND visit_date<=?
      AND doctor_id IN (${doctorPlaceholders}) AND external_service_id IN (${servicePlaceholders})
      AND workflow_stage NOT IN ('delivered','external_received','cancelled')`)
      .all(dateFrom, dateTo, ...doctorIds, ...serviceIds);
  }

  markMissingFromMis(item, reason, userId) {
    const now = sqlNow();
    if (["new"].includes(item.workflowStage) && !item.startedAt && !item.legalSnapshotJson) {
      this.storage.prepare(`UPDATE spravki_requests SET workflow_stage='cancelled',workflow_status='cancelled',
        attention_required=0,attention_reason=?,updated_at=?,version=version+1 WHERE id=?`).run(reason, now, item.id);
      this.addHistory(item.id, "cancelled_from_mis", item.workflowStage, "cancelled", reason, userId);
      return "cancelled";
    }
    if (item.attentionAcknowledgedReason === reason) return "acknowledged";
    if (item.attentionRequired && item.attentionReason === reason) return "attention";
    this.storage.prepare(`UPDATE spravki_requests SET attention_required=1,attention_reason=?,attention_acknowledged_reason=NULL,
      updated_at=?,version=version+1 WHERE id=?`)
      .run(reason, now, item.id);
    this.addHistory(item.id, "mis_change_requires_attention", item.workflowStage, item.workflowStage, reason, userId);
    return "attention";
  }

  clearAttention(id, reason, userId, tx = this.storage) {
    const current = tx.prepare(`SELECT workflow_stage AS workflowStage,attention_reason AS attentionReason FROM spravki_requests
      WHERE id=? AND attention_required=1`).get(Number(id));
    if (!current) return 0;
    const result = tx.prepare(`UPDATE spravki_requests SET attention_required=0,attention_reason='',
      attention_acknowledged_reason=?,updated_at=?,version=version+1 WHERE id=? AND attention_required=1`)
      .run(current.attentionReason, sqlNow(), Number(id));
    if (Number(result.changes)) this.addHistory(id, "mis_attention_resolved_manually", current.workflowStage,
      current.workflowStage, reason, userId, tx);
    return Number(result.changes);
  }

  updateReception(id, data, userId, tx = this.storage) {
    const now = sqlNow();
    const params = [JSON.stringify(data.categories), data.comment, data.documentsChecked ? 1 : 0,
      data.routeType, data.routeConfirmed ? 1 : 0, data.partnerClinicId, now, id];
    let sql = `UPDATE spravki_requests SET categories_json=?,comment=?,documents_checked=?,assignment_locked=1,workflow_stage=CASE
      WHEN workflow_stage='new' THEN 'reception_in_progress' ELSE workflow_stage END,
      route_type=?,route_confirmed=?,partner_clinic_id=?,started_at=COALESCE(started_at,?),updated_at=?,version=version+1 WHERE id=?`;
    params.splice(6, 0, now);
    if (data.version) { sql += " AND version=?"; params.push(data.version); }
    const result = tx.prepare(sql).run(...params);
    if (Number(result.changes)) this.addHistory(id, "reception_saved", null, null, "", userId, tx);
    return Number(result.changes);
  }

  updateWorkflow(id, from, to, comment, userId) {
    const now = sqlNow();
    const stage = legacyStage(to, from);
    const completionColumn = to === "doctor" ? "reception_completed_at" : to === "ready" ? "doctor_completed_at" : to === "delivered" ? "delivered_at" : null;
    const completionSql = completionColumn ? `,${completionColumn}=?` : "";
    const params = [to, stage, now];
    if (completionColumn) params.push(now);
    params.push(to === "reception" ? 0 : 1, id);
    this.storage.prepare(`UPDATE spravki_requests SET workflow_status=?,workflow_stage=?,updated_at=?${completionSql},
      assignment_locked=?,version=version+1 WHERE id=?`).run(...params);
    this.addHistory(id, "status_changed", from, to, comment, userId);
  }

  addDocumentBlob(data, storagePath, userId, tx = this.storage) {
    return Number(tx.prepare(`INSERT INTO spravki_document_blobs
      (storage_path,sha256,mime_type,size_bytes,created_at,created_by_user_id) VALUES(?,?,?,?,?,?)`)
      .run(storagePath, data.sha256 || "", data.mimeType, data.sizeBytes, sqlNow(), userId).lastInsertRowid);
  }

  addDocument(id, data, userId, storagePath, options = {}, tx = this.storage) {
    const now = sqlNow();
    const sortOrder = Number(tx.prepare("SELECT COALESCE(MAX(sort_order),0)+10 AS value FROM spravki_documents WHERE request_id=?").get(id).value);
    const result = tx.prepare(`INSERT INTO spravki_documents
      (request_id,document_type,original_name,mime_type,size_bytes,storage_path,created_by_user_id,created_at,
       sha256,sort_order,updated_at,updated_by_user_id,blob_id,shared_from_document_id,page_count)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, data.type, data.originalName, data.mimeType,
        data.sizeBytes ?? data.buffer?.length, storagePath, userId, now, data.sha256 || "", sortOrder, now, userId,
        options.blobId || null, options.sharedFromDocumentId || null, Number(data.pageCount || 1));
    tx.prepare("UPDATE spravki_requests SET updated_at=?,version=version+1 WHERE id=?").run(now, Number(id));
    this.addHistory(id, options.sharedFromDocumentId ? "document_shared" : "document_added", null, null, data.originalName, userId, tx);
    return Number(result.lastInsertRowid);
  }

  linkDocument(requestId, source, userId, tx = this.storage) {
    const linkStoragePath = `@blob/${source.blobId}/${Number(requestId)}/${source.id}`;
    return this.addDocument(requestId, { type: source.documentType, originalName: source.originalName,
      mimeType: source.mimeType, sizeBytes: source.sizeBytes, sha256: source.sha256, pageCount: source.pageCount }, userId, linkStoragePath,
    { blobId: source.blobId, sharedFromDocumentId: source.id }, tx);
  }

  document(id, tx = this.storage) {
    const row = tx.prepare(`SELECT d.id,d.request_id AS requestId,d.document_type AS documentType,d.original_name AS originalName,
      d.mime_type AS mimeType,d.size_bytes AS sizeBytes,COALESCE(b.storage_path,d.storage_path) AS storagePath,d.sha256,
      d.rotation_degrees AS rotationDegrees,d.page_rotations_json AS pageRotationsJson,d.sort_order AS sortOrder,d.blob_id AS blobId,
      d.shared_from_document_id AS sharedFromDocumentId,d.page_count AS pageCount,d.page_order_json AS pageOrderJson,
      d.replaces_document_id AS replacesDocumentId,d.replaced_by_document_id AS replacedByDocumentId,
      d.created_at AS createdAt,d.updated_at AS updatedAt,d.version
      FROM spravki_documents d LEFT JOIN spravki_document_blobs b ON b.id=d.blob_id
      WHERE d.id=? AND d.deleted_at IS NULL`).get(id);
    return row ? mapDocument(row) : null;
  }

  documents(id) {
    return this.storage.prepare(`SELECT id,document_type AS documentType,original_name AS originalName,mime_type AS mimeType,
      size_bytes AS sizeBytes,sha256,rotation_degrees AS rotationDegrees,page_rotations_json AS pageRotationsJson,
      sort_order AS sortOrder,blob_id AS blobId,shared_from_document_id AS sharedFromDocumentId,page_count AS pageCount,
      page_order_json AS pageOrderJson,replaces_document_id AS replacesDocumentId,replaced_by_document_id AS replacedByDocumentId,
      created_at AS createdAt,updated_at AS updatedAt,version
      FROM spravki_documents WHERE request_id=? AND deleted_at IS NULL ORDER BY sort_order,created_at`).all(id).map(mapDocument);
  }

  duplicateDocument(requestId, sha256) {
    return this.storage.prepare(`SELECT id FROM spravki_documents WHERE request_id=? AND sha256=? AND deleted_at IS NULL LIMIT 1`)
      .get(Number(requestId), String(sha256));
  }

  reorderDocuments(requestId, documentIds, expectedVersion, userId, tx = this.storage) {
    const now = sqlNow();
    const requestResult = tx.prepare(`UPDATE spravki_requests SET updated_at=?,version=version+1
      WHERE id=? AND (? IS NULL OR version=?)`).run(now, Number(requestId), expectedVersion, expectedVersion);
    if (!Number(requestResult.changes)) return false;
    const update = tx.prepare(`UPDATE spravki_documents SET sort_order=?,updated_at=?,updated_by_user_id=?,version=version+1
      WHERE id=? AND request_id=? AND deleted_at IS NULL`);
    documentIds.forEach((documentId, index) => update.run((index + 1) * 10, now, userId, Number(documentId), Number(requestId)));
    this.addHistory(requestId, "documents_reordered", null, null, documentIds.join(","), userId, tx);
    return true;
  }

  rotateDocument(id, page, userId, tx = this.storage) {
    const document = this.document(id, tx);
    if (!document) return null;
    const now = sqlNow();
    if (document.mimeType === "application/pdf") {
      const rotations = safeJson(document.pageRotationsJson, {});
      const pageNumber = Number(page || 1);
      rotations[pageNumber] = (Number(rotations[pageNumber] || 0) + 90) % 360;
      tx.prepare(`UPDATE spravki_documents SET page_rotations_json=?,updated_at=?,updated_by_user_id=?,
        version=version+1 WHERE id=? AND deleted_at IS NULL`).run(JSON.stringify(rotations), now, userId, Number(id));
    } else {
      tx.prepare(`UPDATE spravki_documents SET rotation_degrees=(rotation_degrees+90)%360,
        updated_at=?,updated_by_user_id=?,version=version+1 WHERE id=? AND deleted_at IS NULL`).run(now, userId, Number(id));
    }
    this.addHistory(document.requestId, "document_rotated", null, null,
      document.mimeType === "application/pdf" ? `Страница ${Number(page || 1)}` : document.originalName, userId, tx);
    return this.document(id, tx);
  }

  reorderDocumentPages(id, pageOrder, expectedVersion, userId, tx = this.storage) {
    const document = this.document(id);
    if (!document) return null;
    const now = sqlNow();
    const result = tx.prepare(`UPDATE spravki_documents SET page_order_json=?,updated_at=?,updated_by_user_id=?,version=version+1
      WHERE id=? AND deleted_at IS NULL AND (? IS NULL OR version=?)`)
      .run(JSON.stringify(pageOrder), now, userId, Number(id), expectedVersion, expectedVersion);
    if (!Number(result.changes)) return false;
    tx.prepare("UPDATE spravki_requests SET updated_at=?,version=version+1 WHERE id=?").run(now, document.requestId);
    this.addHistory(document.requestId, "document_pages_reordered", null, null, pageOrder.join(","), userId, tx);
    return true;
  }

  replaceDocument(id, data, userId, storagePath, blobId, expectedVersion, tx = this.storage) {
    const previous = this.document(id);
    if (!previous) return null;
    const now = sqlNow();
    const deactivated = tx.prepare(`UPDATE spravki_documents SET deleted_at=?,deleted_by_user_id=?,updated_at=?,updated_by_user_id=?,
      version=version+1 WHERE id=? AND deleted_at IS NULL AND (? IS NULL OR version=?)`)
      .run(now, userId, now, userId, Number(id), expectedVersion, expectedVersion);
    if (!Number(deactivated.changes)) return false;
    const replacement = tx.prepare(`INSERT INTO spravki_documents
      (request_id,document_type,original_name,mime_type,size_bytes,storage_path,created_by_user_id,created_at,
       sha256,sort_order,updated_at,updated_by_user_id,blob_id,page_count,page_order_json,replaces_document_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(previous.requestId, previous.documentType, data.originalName,
        data.mimeType, data.sizeBytes, storagePath, userId, now, data.sha256, previous.sortOrder, now, userId,
        blobId, Number(data.pageCount || 1), "[]", previous.id);
    const replacementId = Number(replacement.lastInsertRowid);
    tx.prepare("UPDATE spravki_documents SET replaced_by_document_id=? WHERE id=?").run(replacementId, previous.id);
    tx.prepare("UPDATE spravki_requests SET updated_at=?,version=version+1 WHERE id=?").run(now, previous.requestId);
    this.addHistory(previous.requestId, "document_replaced", null, null,
      `${previous.originalName} → ${data.originalName}`, userId, tx);
    return replacementId;
  }

  softDeleteDocument(id, userId, tx = this.storage) {
    const document = this.document(id, tx);
    if (!document) return null;
    const now = sqlNow();
    tx.prepare(`UPDATE spravki_documents SET deleted_at=?,deleted_by_user_id=?,updated_at=?,updated_by_user_id=?,
      version=version+1 WHERE id=? AND deleted_at IS NULL`).run(now, userId, now, userId, Number(id));
    this.addHistory(document.requestId, "document_deleted", null, null, document.originalName, userId, tx);
    return document;
  }

  partners() {
    const partners = this.storage.prepare(`SELECT c.id,c.name,c.active,c.contact_name AS contactName,c.phone,
      c.partner_comment AS comment,c.version FROM spravki_clinics c
      WHERE c.is_partner=1 ORDER BY c.active DESC,c.name`).all();
    const tariffs = this.storage.prepare(`SELECT clinic_id AS clinicId,external_service_id AS externalServiceId,
      amount_minor AS amountMinor,version FROM spravki_partner_tariffs ORDER BY clinic_id,external_service_id`).all();
    const ledger = this.storage.prepare(`SELECT l.id,l.clinic_id AS clinicId,l.request_id AS requestId,
      l.operation_type AS operationType,l.amount_minor AS amountMinor,l.comment,l.reverses_entry_id AS reversesEntryId,
      l.occurred_at AS occurredAt,l.created_at AS createdAt,l.created_by_user_id AS createdByUserId,
      original.operation_type AS reversedOperationType,
      EXISTS(SELECT 1 FROM spravki_partner_ledger reversal WHERE reversal.reverses_entry_id=l.id) AS isReversed
      FROM spravki_partner_ledger l LEFT JOIN spravki_partner_ledger original ON original.id=l.reverses_entry_id
      ORDER BY l.occurred_at DESC,l.id DESC`).all().map((item) => ({ ...item, isReversed: Boolean(item.isReversed) }));
    return partners.map((partner) => {
      const entries = ledger.filter((item) => Number(item.clinicId) === Number(partner.id));
      const balanceMinor = entries.reduce((sum, item) => sum + Number(item.amountMinor), 0);
      const chargedMinor = entries.reduce((sum, item) => sum + (item.operationType === "charge"
        || (item.operationType === "reversal" && item.reversedOperationType === "charge") ? Number(item.amountMinor) : 0), 0);
      const paidNet = entries.reduce((sum, item) => sum + (item.operationType === "payment"
        || (item.operationType === "reversal" && item.reversedOperationType === "payment") ? Number(item.amountMinor) : 0), 0);
      const paidMinor = paidNet === 0 ? 0 : -paidNet;
      return { ...partner, active: Boolean(partner.active), balanceMinor, chargedMinor, paidMinor, ledger: entries,
        tariffs: tariffs.filter((item) => Number(item.clinicId) === Number(partner.id)) };
    });
  }

  partner(id) { return this.partners().find((item) => Number(item.id) === Number(id)) || null; }

  legacyFinanceOverview() {
    const payments = this.storage.prepare(`SELECT p.id,p.clinic_id AS clinicId,c.name AS clinicName,
      p.amount_minor AS amountMinor,p.comment,p.paid_at AS occurredAt,p.created_by_user_id AS createdByUserId
      FROM spravki_payments p JOIN spravki_clinics c ON c.id=p.clinic_id ORDER BY p.paid_at DESC,p.id DESC`).all();
    const cashExpenses = this.storage.prepare(`SELECT id,amount_minor AS amountMinor,comment,
      occurred_at AS occurredAt,created_by_user_id AS createdByUserId,created_at AS createdAt
      FROM spravki_cash_expenses ORDER BY occurred_at DESC,id DESC`).all();
    return { payments, cashExpenses,
      paymentsTotalMinor: payments.reduce((sum, item) => sum + Number(item.amountMinor || 0), 0),
      cashExpensesTotalMinor: cashExpenses.reduce((sum, item) => sum + Number(item.amountMinor || 0), 0) };
  }

  savePartner(data, userId, tx = this.storage) {
    const now = sqlNow();
    if (data.id) {
      tx.prepare(`UPDATE spravki_clinics SET name=?,active=?,contact_name=?,phone=?,partner_comment=?,
        updated_at=?,version=version+1 WHERE id=? AND is_partner=1`).run(data.name, data.active ? 1 : 0,
          data.contactName, data.phone, data.comment, now, data.id);
      return Number(data.id);
    }
    return Number(tx.prepare(`INSERT INTO spravki_clinics
      (name,active,created_at,updated_at,is_partner,contact_name,phone,partner_comment)
      VALUES(?,?,?,?,1,?,?,?)`).run(data.name, data.active ? 1 : 0, now, now,
        data.contactName, data.phone, data.comment).lastInsertRowid);
  }

  savePartnerTariff(clinicId, externalServiceId, amountMinor, userId, tx = this.storage) {
    const now = sqlNow();
    tx.prepare(`INSERT INTO spravki_partner_tariffs
      (clinic_id,external_service_id,amount_minor,created_at,created_by_user_id,updated_at,updated_by_user_id)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(clinic_id,external_service_id) DO UPDATE SET amount_minor=excluded.amount_minor,
      updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id,version=spravki_partner_tariffs.version+1`)
      .run(clinicId, externalServiceId, amountMinor, now, userId, now, userId);
  }

  setPartnerSnapshot(requestId, snapshot, userId, tx = this.storage) {
    const now = sqlNow();
    this.createSnapshot(requestId, "partner_handoff", snapshot, userId, tx);
    tx.prepare(`UPDATE spravki_requests SET legal_snapshot_json=?,workflow_stage='external_sent',workflow_status='doctor',
      assignment_locked=1,reception_completed_at=?,updated_at=?,version=version+1 WHERE id=?`)
      .run(JSON.stringify(snapshot), now, now, requestId);
    this.addHistory(requestId, "sent_to_partner", "reception", "external_sent", "", userId, tx);
  }

  createPartnerCharge(request, userId, tx = this.storage) {
    const existing = tx.prepare("SELECT id FROM spravki_partner_ledger WHERE request_id=? AND operation_type='charge'").get(request.id);
    if (existing) return Number(existing.id);
    const tariff = tx.prepare(`SELECT amount_minor AS amountMinor FROM spravki_partner_tariffs
      WHERE clinic_id=? AND external_service_id=?`).get(request.partnerClinicId, request.externalServiceId);
    if (!tariff) return null;
    const now = sqlNow();
    const id = Number(tx.prepare(`INSERT INTO spravki_partner_ledger
      (clinic_id,request_id,operation_type,amount_minor,tariff_snapshot_json,comment,occurred_at,created_at,created_by_user_id)
      VALUES(?,?,'charge',?,?,?, ?,?,?)`).run(request.partnerClinicId, request.id, tariff.amountMinor,
        JSON.stringify({ externalServiceId: request.externalServiceId, amountMinor: tariff.amountMinor }),
        `Начисление по заявке ${request.number}`, now, now, userId).lastInsertRowid);
    tx.prepare("UPDATE spravki_requests SET partner_charge_id=? WHERE id=?").run(id, request.id);
    return id;
  }

  addPartnerPayment(clinicId, amountMinor, occurredAt, comment, userId, tx = this.storage) {
    const now = sqlNow();
    return Number(tx.prepare(`INSERT INTO spravki_partner_ledger
      (clinic_id,operation_type,amount_minor,comment,occurred_at,created_at,created_by_user_id)
      VALUES(?,'payment',?,?,?,?,?)`).run(clinicId, -Math.abs(amountMinor), comment || "", occurredAt, now, userId).lastInsertRowid);
  }

  partnerLedgerEntry(id, tx = this.storage) {
    return tx.prepare(`SELECT l.id,l.clinic_id AS clinicId,l.request_id AS requestId,l.operation_type AS operationType,
      l.amount_minor AS amountMinor,l.comment,l.reverses_entry_id AS reversesEntryId,l.occurred_at AS occurredAt,
      EXISTS(SELECT 1 FROM spravki_partner_ledger reversal WHERE reversal.reverses_entry_id=l.id) AS isReversed
      FROM spravki_partner_ledger l WHERE l.id=?`).get(Number(id));
  }

  reversePartnerLedgerEntry(id, reason, userId, tx = this.storage) {
    const original = this.partnerLedgerEntry(id, tx);
    if (!original || original.operationType === "reversal" || original.isReversed) return null;
    const now = sqlNow();
    return Number(tx.prepare(`INSERT INTO spravki_partner_ledger
      (clinic_id,request_id,operation_type,amount_minor,comment,reverses_entry_id,occurred_at,created_at,created_by_user_id)
      VALUES(?,?,'reversal',?,?,?,?,?,?)`).run(original.clinicId, original.requestId || null,
        -Number(original.amountMinor), reason, original.id, now, now, userId).lastInsertRowid);
  }

  nextPartnerExportSequence(requestId) {
    return Number(this.storage.prepare(`SELECT COALESCE(MAX(sequence_number),0)+1 AS value
      FROM spravki_partner_exports WHERE request_id=?`).get(Number(requestId)).value);
  }

  addPartnerExport(requestId, result, userId, tx = this.storage) {
    const now = sqlNow();
    const id = Number(tx.prepare(`INSERT INTO spravki_partner_exports
      (request_id,sequence_number,directory_path,zip_path,zip_sha256,zip_size_bytes,snapshot_json,manifest_json,
       created_at,created_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(Number(requestId), Number(result.manifest.sequence), result.relativeDirectory, result.relativeZip,
        result.zipSha256, result.zipSizeBytes, JSON.stringify(result.snapshot), JSON.stringify(result.manifest),
        now, userId).lastInsertRowid);
    this.addHistory(requestId, "partner_export_prepared", null, null,
      `Пакет v${result.manifest.sequence}, ${result.manifest.files.length} файлов`, userId, tx);
    return id;
  }

  partnerExport(id) {
    const row = this.storage.prepare(`SELECT id,request_id AS requestId,sequence_number AS sequenceNumber,
      directory_path AS directoryPath,zip_path AS zipPath,zip_sha256 AS zipSha256,
      zip_size_bytes AS zipSizeBytes,snapshot_json AS snapshotJson,manifest_json AS manifestJson,
      created_at AS createdAt,created_by_user_id AS createdByUserId
      FROM spravki_partner_exports WHERE id=?`).get(Number(id));
    return row ? mapPartnerExport(row) : null;
  }

  partnerExports(requestId) {
    return this.storage.prepare(`SELECT id,request_id AS requestId,sequence_number AS sequenceNumber,
      zip_sha256 AS zipSha256,zip_size_bytes AS zipSizeBytes,manifest_json AS manifestJson,
      created_at AS createdAt,created_by_user_id AS createdByUserId
      FROM spravki_partner_exports WHERE request_id=? ORDER BY sequence_number DESC`)
      .all(Number(requestId)).map(mapPartnerExport);
  }

  printProfile(code = "form003_hp_m402dn_a5_v1") {
    const row = this.storage.prepare(`SELECT id,profile_code AS code,name,paper_width_mm AS paperWidthMm,
      paper_height_mm AS paperHeightMm,offset_x_mm AS offsetXmm,offset_y_mm AS offsetYmm,
      config_json AS configJson,version FROM spravki_print_profiles WHERE profile_code=? AND is_active=1`).get(code);
    return row ? { ...row, ...safeJson(row.configJson, {}), configJson: undefined } : null;
  }

  printProfiles() {
    const profiles = this.storage.prepare(`SELECT id,profile_code AS code,name,paper_width_mm AS paperWidthMm,
      paper_height_mm AS paperHeightMm,offset_x_mm AS offsetXmm,offset_y_mm AS offsetYmm,
      config_json AS configJson,is_active AS isActive,version FROM spravki_print_profiles ORDER BY id`)
      .all().map((row) => ({ ...row, ...safeJson(row.configJson, {}), configJson: undefined, isActive: Boolean(row.isActive) }));
    const links = this.storage.prepare(`SELECT external_service_id AS externalServiceId,print_profile_id AS printProfileId,
      is_default AS isDefault FROM spravki_service_print_profiles ORDER BY is_default DESC,external_service_id`).all();
    return profiles.map((profile) => ({ ...profile,
      serviceIds: links.filter((link) => Number(link.printProfileId) === Number(profile.id)).map((link) => link.externalServiceId),
      defaultServiceIds: links.filter((link) => Number(link.printProfileId) === Number(profile.id) && link.isDefault).map((link) => link.externalServiceId) }));
  }

  printProfilesForService(externalServiceId) {
    const allowed = this.storage.prepare(`SELECT print_profile_id AS id,is_default AS isDefault
      FROM spravki_service_print_profiles WHERE external_service_id=? ORDER BY is_default DESC,print_profile_id`)
      .all(String(externalServiceId));
    const byId = new Map(this.printProfiles().filter((profile) => profile.isActive).map((profile) => [Number(profile.id), profile]));
    return allowed.map((link) => ({ ...byId.get(Number(link.id)), isDefault: Boolean(link.isDefault) })).filter((item) => item.id);
  }

  printProfileForService(externalServiceId, requestedId = null) {
    const profiles = this.printProfilesForService(externalServiceId);
    if (requestedId) return profiles.find((profile) => Number(profile.id) === Number(requestedId)) || null;
    return profiles.find((profile) => profile.isDefault) || profiles[0] || null;
  }

  replacePrintProfileServices(id, serviceIds, userId, tx = this.storage) {
    const affected = new Set(tx.prepare("SELECT external_service_id AS id FROM spravki_service_print_profiles WHERE print_profile_id=?")
      .all(Number(id)).map((item) => String(item.id)));
    serviceIds.forEach((serviceId) => affected.add(String(serviceId)));
    tx.prepare("DELETE FROM spravki_service_print_profiles WHERE print_profile_id=?").run(Number(id));
    const insert = tx.prepare(`INSERT INTO spravki_service_print_profiles
      (external_service_id,print_profile_id,is_default,created_at,created_by_user_id) VALUES(?,?,?, ?,?)`);
    const hasDefault = tx.prepare(`SELECT 1 FROM spravki_service_print_profiles
      WHERE external_service_id=? AND is_default=1 LIMIT 1`);
    serviceIds.forEach((serviceId) => insert.run(String(serviceId), Number(id), hasDefault.get(String(serviceId)) ? 0 : 1, sqlNow(), userId));
    for (const serviceId of affected) {
      if (!hasDefault.get(serviceId)) tx.prepare(`UPDATE spravki_service_print_profiles SET is_default=1
        WHERE external_service_id=? AND print_profile_id=(SELECT MIN(print_profile_id) FROM spravki_service_print_profiles WHERE external_service_id=?)`)
        .run(serviceId, serviceId);
    }
  }

  createPrintProfile(sourceId, name, userId, tx = this.storage) {
    const source = tx.prepare(`SELECT paper_width_mm AS paperWidthMm,paper_height_mm AS paperHeightMm,
      offset_x_mm AS offsetXmm,offset_y_mm AS offsetYmm,config_json AS configJson FROM spravki_print_profiles WHERE id=?`)
      .get(Number(sourceId));
    if (!source) return null;
    const now = sqlNow();
    const code = `custom_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
    return Number(tx.prepare(`INSERT INTO spravki_print_profiles
      (profile_code,name,paper_width_mm,paper_height_mm,offset_x_mm,offset_y_mm,config_json,is_active,
       created_at,created_by_user_id,updated_at,updated_by_user_id)
      VALUES(?,?,?,?,?,?,?,1,?,?,?,?)`).run(code, name, source.paperWidthMm, source.paperHeightMm,
        source.offsetXmm, source.offsetYmm, source.configJson, now, userId, now, userId).lastInsertRowid);
  }

  savePrintProfile(id, data, userId, tx = this.storage) {
    const now = sqlNow();
    const current = tx.prepare("SELECT config_json AS configJson FROM spravki_print_profiles WHERE id=?").get(Number(id));
    const currentConfig = safeJson(current?.configJson, {});
    const config = { formWidthMm: data.formWidthMm, formHeightMm: data.formHeightMm, orientation: data.orientation,
      layoutMode: data.layoutMode, calibrationRevision: data.calibrationRevision, copyCount: data.copyCount,
      printerName: data.printerName, printerOffsetXmm: data.printerOffsetXmm, printerOffsetYmm: data.printerOffsetYmm,
      backgroundPrinted: data.backgroundPrinted, backgroundFrontPath: currentConfig.backgroundFrontPath || null,
      backgroundBackPath: currentConfig.backgroundBackPath || null, fields: data.fields };
    const result = tx.prepare(`UPDATE spravki_print_profiles SET name=?,paper_width_mm=?,paper_height_mm=?,
      offset_x_mm=?,offset_y_mm=?,config_json=?,updated_at=?,updated_by_user_id=?,version=version+1
      WHERE id=? AND version=?`).run(data.name, data.paperWidthMm, data.paperHeightMm, data.offsetXmm,
        data.offsetYmm, JSON.stringify(config), now, userId, Number(id), Number(data.version));
    return Number(result.changes);
  }

  setPrintBackground(id, side, storagePath, expectedVersion, userId, tx = this.storage) {
    const row = tx.prepare("SELECT config_json AS configJson FROM spravki_print_profiles WHERE id=?").get(Number(id));
    if (!row) return null;
    const config = safeJson(row.configJson, {});
    config[side === "back" ? "backgroundBackPath" : "backgroundFrontPath"] = storagePath;
    const result = tx.prepare(`UPDATE spravki_print_profiles SET config_json=?,updated_at=?,updated_by_user_id=?,version=version+1
      WHERE id=? AND version=?`).run(JSON.stringify(config), sqlNow(), userId, Number(id), Number(expectedVersion));
    return Number(result.changes);
  }

  addPrintRun(requestId, profile, storagePath, sha256, sizeBytes, snapshot, reason, userId, tx = this.storage) {
    const sequence = Number(tx.prepare("SELECT COALESCE(MAX(sequence_number),0)+1 AS value FROM spravki_print_runs WHERE request_id=?")
      .get(Number(requestId)).value);
    const now = sqlNow();
    const id = Number(tx.prepare(`INSERT INTO spravki_print_runs
      (request_id,print_profile_id,sequence_number,storage_path,sha256,size_bytes,snapshot_json,profile_snapshot_json,
       reprint_reason,created_at,created_by_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(Number(requestId), profile.id, sequence, storagePath, sha256, sizeBytes, JSON.stringify(snapshot),
        JSON.stringify(profile), reason || "", now, userId).lastInsertRowid);
    tx.prepare("UPDATE spravki_requests SET latest_print_run_id=?,updated_at=?,version=version+1 WHERE id=?")
      .run(id, now, Number(requestId));
    this.addHistory(requestId, sequence === 1 ? "print_generated" : "reprint_generated", null, null, reason || "", userId, tx);
    return id;
  }

  printRun(id) {
    const row = this.storage.prepare(`SELECT id,request_id AS requestId,print_profile_id AS printProfileId,
      sequence_number AS sequenceNumber,storage_path AS storagePath,sha256,size_bytes AS sizeBytes,
      snapshot_json AS snapshotJson,profile_snapshot_json AS profileSnapshotJson,reprint_reason AS reprintReason,
      created_at AS createdAt,created_by_user_id AS createdByUserId,checked_at AS checkedAt,
      checked_by_user_id AS checkedByUserId,version FROM spravki_print_runs WHERE id=?`).get(Number(id));
    return row ? mapPrintRun(row) : null;
  }

  printRuns(requestId) {
    return this.storage.prepare(`SELECT id,request_id AS requestId,print_profile_id AS printProfileId,
      sequence_number AS sequenceNumber,sha256,size_bytes AS sizeBytes,reprint_reason AS reprintReason,
      created_at AS createdAt,created_by_user_id AS createdByUserId,checked_at AS checkedAt,
      checked_by_user_id AS checkedByUserId,version FROM spravki_print_runs WHERE request_id=?
      ORDER BY sequence_number DESC`).all(Number(requestId));
  }

  confirmPrint(printRunId, userId, tx = this.storage) {
    const run = tx.prepare(`SELECT id,request_id AS requestId,checked_at AS checkedAt FROM spravki_print_runs WHERE id=?`).get(Number(printRunId));
    if (!run) return null;
    const now = sqlNow();
    if (!run.checkedAt) tx.prepare(`UPDATE spravki_print_runs SET checked_at=?,checked_by_user_id=?,version=version+1 WHERE id=?`)
      .run(now, userId, Number(printRunId));
    const request = tx.prepare("SELECT workflow_stage AS workflowStage FROM spravki_requests WHERE id=?").get(run.requestId);
    if (request?.workflowStage === "doctor_in_progress") this.transitionStage(run.requestId, "doctor_in_progress", "ready", "ready", "Печать подтверждена", userId, tx);
    return Number(run.requestId);
  }

  history(id) {
    return this.storage.prepare(`SELECT action,from_status AS fromStatus,to_status AS toStatus,comment,
      actor_user_id AS actorUserId,created_at AS createdAt FROM spravki_history
      WHERE request_id=? ORDER BY created_at DESC`).all(id);
  }

  addHistory(id, action, from, to, comment, userId, tx = this.storage) {
    tx.prepare(`INSERT INTO spravki_history
      (request_id,action,from_status,to_status,comment,actor_user_id,created_at) VALUES(?,?,?,?,?,?,?)`)
      .run(id, action, from, to, comment || "", userId, sqlNow());
  }
}

function mapRequest(row) {
  return { ...row, categories: safeJson(row.categoriesJson, []), patientData: safeJson(row.patientDataJson, {}),
    legalSnapshot: safeJson(row.legalSnapshotJson, null), categoriesJson: undefined, patientDataJson: undefined,
    legalSnapshotJson: undefined, assignmentLocked: Boolean(row.assignmentLocked), routeConfirmed: Boolean(row.routeConfirmed),
    documentsChecked: Boolean(row.documentsChecked), attentionRequired: Boolean(row.attentionRequired) };
}

function mapTemplateElement(row) {
  return { ...row, isRequired: Boolean(row.isRequired), receptionVisible: Boolean(row.receptionVisible),
    doctorVisible: Boolean(row.doctorVisible), partnerTextVisible: Boolean(row.partnerTextVisible),
    condition: safeJson(row.conditionJson, {}), options: safeJson(row.optionsJson, []),
    documentRules: safeJson(row.documentRulesJson, {}), conditionJson: undefined, optionsJson: undefined,
    documentRulesJson: undefined };
}

function mapDocument(row) {
  return { ...row, rotationDegrees: Number(row.rotationDegrees || 0), pageRotations: safeJson(row.pageRotationsJson, {}),
    pageOrder: normalizedPageOrder(safeJson(row.pageOrderJson, []), Number(row.pageCount || 1)),
    pageRotationsJson: undefined, pageOrderJson: undefined };
}

function normalizedPageOrder(value, pageCount) {
  const fallback = Array.from({ length: Math.max(1, pageCount) }, (_, index) => index + 1);
  if (!Array.isArray(value) || value.length !== fallback.length) return fallback;
  const numbers = value.map(Number);
  return new Set(numbers).size === fallback.length && numbers.every((item) => item >= 1 && item <= fallback.length)
    ? numbers : fallback;
}

function mapPrintRun(row) {
  return { ...row, snapshot: safeJson(row.snapshotJson, null), profileSnapshot: safeJson(row.profileSnapshotJson, null),
    snapshotJson: undefined, profileSnapshotJson: undefined };
}

function mapPartnerExport(row) {
  return { ...row, snapshot: safeJson(row.snapshotJson, null), manifest: safeJson(row.manifestJson, { files: [] }),
    snapshotJson: undefined, manifestJson: undefined };
}

function legacyStage(to, from) {
  if (to === "doctor") return "awaiting_doctor";
  if (to === "ready") return "ready";
  if (to === "delivered") return "delivered";
  if (to === "cancelled") return "cancelled";
  if (to === "reception" && from === "doctor") return "returned_reception";
  return "reception_in_progress";
}

function safeJson(value, fallback) {
  try { return value === null || value === undefined ? fallback : JSON.parse(value); }
  catch { return fallback; }
}
