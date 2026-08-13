import { sqlNow } from "../../core/storage/database.js";

export class VisitsRepository {
  constructor(storage) { this.storage = storage; }

  upsertAppointments(appointments, actorId, range, tx = this.storage) {
    const syncedAt = sqlNow();
    const upsert = tx.prepare(`INSERT INTO visits_appointments
      (external_appointment_id, visit_date, time_start_raw, time_end_raw, clinic_id, clinic_name, room,
       doctor_id, doctor_name, patient_id, patient_number, patient_name, patient_birth_date, patient_gender,
       patient_phone, patient_email, status, status_id, confirm_status, not_handled, channel_id, channel, source,
       visit_type, is_first, is_first_doctor, is_first_clinic, is_outside, is_telemedicine, is_prof, moved_from,
       moved_to, author_id, original_author_id, author_name, cancel_user_id, cancel_user_name, date_created_raw,
       date_updated_raw, date_canceled_raw, sum_value_minor, services_count, invoice_numbers, services_json,
       patient_data_json, raw_json, date_completed_raw, wait_user_id, cancellation_reason_id, schedule_category_id,
       visit_number, is_queue, utm_source, utm_medium, utm_campaign, raw_v2_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(external_appointment_id) DO UPDATE SET visit_date = excluded.visit_date,
      time_start_raw = excluded.time_start_raw, time_end_raw = excluded.time_end_raw, clinic_id = excluded.clinic_id,
      clinic_name = excluded.clinic_name, room = excluded.room, doctor_id = excluded.doctor_id, doctor_name = excluded.doctor_name,
      patient_id = excluded.patient_id, patient_number = excluded.patient_number, patient_name = excluded.patient_name,
      patient_birth_date = excluded.patient_birth_date, patient_gender = excluded.patient_gender, patient_phone = excluded.patient_phone,
      patient_email = excluded.patient_email, status = excluded.status, status_id = excluded.status_id,
      confirm_status = excluded.confirm_status, not_handled = excluded.not_handled, channel_id = excluded.channel_id,
      channel = excluded.channel, source = excluded.source, visit_type = excluded.visit_type, is_first = excluded.is_first,
      is_first_doctor = excluded.is_first_doctor, is_first_clinic = excluded.is_first_clinic, is_outside = excluded.is_outside,
      is_telemedicine = excluded.is_telemedicine, is_prof = excluded.is_prof, moved_from = excluded.moved_from,
      moved_to = excluded.moved_to, author_id = excluded.author_id, original_author_id = excluded.original_author_id,
      author_name = excluded.author_name, cancel_user_id = excluded.cancel_user_id, cancel_user_name = excluded.cancel_user_name,
      date_created_raw = excluded.date_created_raw, date_updated_raw = excluded.date_updated_raw,
      date_canceled_raw = excluded.date_canceled_raw, sum_value_minor = excluded.sum_value_minor,
      services_count = excluded.services_count, invoice_numbers = excluded.invoice_numbers, services_json = excluded.services_json,
      patient_data_json = excluded.patient_data_json, raw_json = excluded.raw_json,
      date_completed_raw = excluded.date_completed_raw, wait_user_id = excluded.wait_user_id,
      cancellation_reason_id = excluded.cancellation_reason_id, schedule_category_id = excluded.schedule_category_id,
      visit_number = excluded.visit_number, is_queue = excluded.is_queue, utm_source = excluded.utm_source,
      utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign, raw_v2_json = excluded.raw_v2_json,
      synced_at = excluded.synced_at`);
    for (const item of appointments) {
      upsert.run(item.externalAppointmentId, item.visitDate, item.timeStartRaw, item.timeEndRaw, item.clinicId, item.clinicName,
        item.room, item.doctorId, item.doctorName, item.patientId, item.patientNumber, item.patientName, item.patientBirthDate,
        item.patientGender, item.patientPhone, item.patientEmail, item.status, item.statusId, item.confirmStatus, item.notHandled,
        item.channelId, item.channel, item.source, item.visitType, item.isFirst, item.isFirstDoctor, item.isFirstClinic,
        item.isOutside, item.isTelemedicine, item.isProf, item.movedFrom, item.movedTo, item.authorId, item.originalAuthorId,
        item.authorName, item.cancelUserId, item.cancelUserName, item.dateCreatedRaw, item.dateUpdatedRaw, item.dateCanceledRaw,
        item.sumValueMinor, item.servicesCount, item.invoiceNumbers, JSON.stringify(item.services), JSON.stringify(item.patientData),
        JSON.stringify(item.raw), item.dateCompletedRaw, item.waitUserId, item.cancellationReasonId, item.scheduleCategoryId,
        item.visitNumber, item.isQueue, item.utmSource, item.utmMedium, item.utmCampaign, JSON.stringify(item.rawV2 || {}), syncedAt);
    }
    tx.prepare(`INSERT INTO visits_sync_runs(sync_type, date_from, date_to, items_count, created_at, created_by_user_id)
      VALUES ('appointments', ?, ?, ?, ?, ?)`).run(range.dateFrom, range.dateTo, appointments.length, syncedAt, actorId);
  }

  list(filters) {
    const query = buildVisitQuery(filters);
    return this.storage.prepare(`${baseSelect()} ${query.where} ORDER BY visit_date DESC, time_start_raw DESC LIMIT ?`)
      .all(...query.params, filters.limit).map(publicVisit);
  }

  summary(filters) {
    const query = buildVisitQuery(filters);
    const total = this.storage.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(sum_value_minor), 0) AS sumValueMinor FROM visits_appointments ${query.where}`).get(...query.params);
    const byStatus = this.storage.prepare(`SELECT status, status_id AS statusId, COUNT(*) AS count, COALESCE(SUM(sum_value_minor), 0) AS sumValueMinor
      FROM visits_appointments ${query.where} GROUP BY status, status_id ORDER BY count DESC`).all(...query.params);
    return { total, byStatus };
  }

  facets(filters) {
    const monthRange = monthWhere(filters);
    return {
      clinics: facet(this.storage, "clinic_id", "clinic_name", monthRange),
      doctors: facet(this.storage, "doctor_id", "doctor_name", monthRange),
      authors: facet(this.storage, "author_id", "author_name", monthRange),
      rooms: values(this.storage, "room", monthRange),
      channels: values(this.storage, "channel", monthRange),
      sources: values(this.storage, "source", monthRange),
      visitTypes: values(this.storage, "visit_type", monthRange),
      lastSync: this.storage.prepare("SELECT created_at AS createdAt, date_from AS dateFrom, date_to AS dateTo, items_count AS itemsCount FROM visits_sync_runs WHERE sync_type = 'appointments' ORDER BY created_at DESC LIMIT 1").get() || null
    };
  }

  timelineByDoctor({ doctorId, dateFrom, dateTo }) {
    return this.storage.prepare(`SELECT external_appointment_id AS appointmentId, visit_date AS visitDate,
      time_start_raw AS timeStart, doctor_id AS doctorId, doctor_name AS doctorName,
      patient_id AS patientId, patient_number AS patientNumber, patient_name AS patientName,
      patient_phone AS patientPhone, status, status_id AS statusId, services_json AS servicesJson
      FROM visits_appointments
      WHERE doctor_id = ? AND visit_date >= ? AND visit_date <= ?
        AND status <> 'refused' AND COALESCE(status_id, 0) <> 5
        AND (status = 'completed' OR status_id = 4)
      ORDER BY visit_date, time_start_raw, external_appointment_id`)
      .all(doctorId, dateFrom, dateTo)
      .map((row) => ({ ...row, services: safeArray(row.servicesJson), servicesJson: undefined }));
  }

  appointmentsByDoctor({ doctorId, dateFrom, dateTo }) {
    return this.storage.prepare(`SELECT external_appointment_id AS appointmentId, visit_date AS visitDate,
      time_start_raw AS timeStart, clinic_id AS clinicId, clinic_name AS clinicName,
      doctor_id AS doctorId, doctor_name AS doctorName, patient_id AS patientId,
      patient_number AS patientNumber, patient_name AS patientName, patient_birth_date AS patientBirthDate,
      patient_phone AS patientPhone, patient_email AS patientEmail, status, status_id AS statusId,
      services_json AS servicesJson FROM visits_appointments
      WHERE doctor_id = ? AND visit_date >= ? AND visit_date <= ?
        AND status <> 'refused' AND COALESCE(status_id, 0) <> 5
      ORDER BY visit_date, time_start_raw, external_appointment_id`)
      .all(doctorId, dateFrom, dateTo)
      .map((row) => ({ ...row, services: safeArray(row.servicesJson), servicesJson: undefined }));
  }

  appointmentsForTracking({ doctorIds = [], dateFrom, dateTo }) {
    const ids = [...new Set((Array.isArray(doctorIds) ? doctorIds : []).map(String).map((id) => id.trim()).filter(Boolean))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    return this.storage.prepare(`SELECT external_appointment_id AS appointmentId, visit_date AS visitDate,
      time_start_raw AS timeStart, clinic_id AS clinicId, clinic_name AS clinicName,
      doctor_id AS doctorId, doctor_name AS doctorName, patient_id AS patientId,
      patient_number AS patientNumber, patient_name AS patientName, patient_birth_date AS patientBirthDate,
      patient_phone AS patientPhone, patient_email AS patientEmail, patient_data_json AS patientDataJson,
      author_id AS authorId, original_author_id AS originalAuthorId, author_name AS authorName,
      status, status_id AS statusId, date_canceled_raw AS dateCanceledRaw, services_json AS servicesJson
      FROM visits_appointments WHERE doctor_id IN (${placeholders}) AND visit_date >= ? AND visit_date <= ?
      ORDER BY visit_date, time_start_raw, external_appointment_id`)
      .all(...ids, dateFrom, dateTo)
      .map(trackingVisit);
  }

  appointmentById(appointmentId) {
    const row = this.storage.prepare(`SELECT external_appointment_id AS appointmentId, visit_date AS visitDate,
      time_start_raw AS timeStart, clinic_id AS clinicId, clinic_name AS clinicName,
      doctor_id AS doctorId, doctor_name AS doctorName, patient_id AS patientId,
      patient_number AS patientNumber, patient_name AS patientName, patient_birth_date AS patientBirthDate,
      patient_phone AS patientPhone, patient_email AS patientEmail, patient_data_json AS patientDataJson,
      author_id AS authorId, original_author_id AS originalAuthorId, author_name AS authorName,
      status, status_id AS statusId, date_canceled_raw AS dateCanceledRaw, services_json AS servicesJson
      FROM visits_appointments WHERE external_appointment_id = ?`).get(String(appointmentId));
    return row ? trackingVisit(row) : null;
  }

  appointmentsForPayroll(month, authorIds, doctorIdsInput = []) {
    const ids = [...new Set(authorIds.map(String).map((id) => id.trim()).filter(Boolean))];
    if (!ids.length) return [];
    const doctorIds = [...new Set(doctorIdsInput.map(String).map((id) => id.trim()).filter(Boolean))];
    const placeholders = ids.map(() => "?").join(",");
    const doctorClause = doctorIds.length ? ` AND doctor_id IN (${doctorIds.map(() => "?").join(",")})` : "";
    return this.storage.prepare(`SELECT external_appointment_id AS appointmentId,
      CASE WHEN original_author_id != '' THEN original_author_id ELSE author_id END AS authorId,
      status, status_id AS statusId, sum_value_minor AS sumValueMinor
      FROM visits_appointments
      WHERE visit_date >= ? AND visit_date < ? AND (original_author_id IN (${placeholders}) OR (original_author_id = '' AND author_id IN (${placeholders})))${doctorClause}`)
      .all(`${month}-01`, nextMonth(month), ...ids, ...ids, ...doctorIds);
  }

  doctorsForMonth(month) {
    return this.storage.prepare(`SELECT doctor_id AS id, doctor_name AS label, COUNT(*) AS count
      FROM visits_appointments
      WHERE visit_date >= ? AND visit_date < ? AND doctor_id != ''
      GROUP BY doctor_id, doctor_name ORDER BY label, id`).all(`${month}-01`, nextMonth(month));
  }

  profitabilityAppointments({ dateFrom, dateTo }) {
    return this.storage.prepare(`SELECT external_appointment_id AS appointmentId, visit_date AS visitDate,
      time_start_raw AS timeStart, time_end_raw AS timeEnd, date_completed_raw AS dateCompleted,
      doctor_id AS doctorId, doctor_name AS doctorName, patient_number AS patientNumber,
      patient_name AS patientName, status, status_id AS statusId, services_json AS servicesJson
      FROM visits_appointments WHERE visit_date >= ? AND visit_date <= ?
        AND status <> 'refused' AND COALESCE(status_id, 0) <> 5
      ORDER BY visit_date, time_start_raw, doctor_name`).all(dateFrom, dateTo)
      .map((row) => ({ ...row, services: safeArray(row.servicesJson), servicesJson: undefined }));
  }

  nursingMonthFacts({ month, dentistNames = [] }) {
    const rows = this.storage.prepare(`SELECT visit_date AS visitDate, doctor_id AS doctorId, doctor_name AS doctorName,
      time_start_raw AS timeStart, time_end_raw AS timeEnd, services_json AS servicesJson
      FROM visits_appointments WHERE visit_date >= ? AND visit_date < ?
        AND status <> 'refused' AND COALESCE(status_id, 0) <> 5
      ORDER BY visit_date, doctor_id, time_start_raw`).all(`${month}-01`, nextMonth(month));
    const needles = dentistNames.map((v) => normalize(v)).filter(Boolean);
    const doctorMap = new Map();
    const manipulationMap = new Map();
    for (const row of rows) {
      const services = safeArray(row.servicesJson);
      const counts = manipulationCounts(services);
      if (Object.values(counts).some(Boolean)) {
        const day = manipulationMap.get(row.visitDate) || { date: row.visitDate, im: 0, iv: 0, drip: 0, sc: 0 };
        for (const key of Object.keys(counts)) day[key] += counts[key];
        manipulationMap.set(row.visitDate, day);
      }
      if (!needles.some((needle) => normalize(row.doctorName).includes(needle))) continue;
      const key = `${row.visitDate}:${row.doctorId}`;
      const item = doctorMap.get(key) || { date: row.visitDate, doctorId: row.doctorId, doctorName: row.doctorName, starts: [], ends: [], visits: 0 };
      const start = minutes(row.timeStart), end = minutes(row.timeEnd);
      if (start !== null) item.starts.push(start);
      if (end !== null) item.ends.push(end);
      item.visits += 1; doctorMap.set(key, item);
    }
    const doctorDays = [...doctorMap.values()].map((item) => {
      const start = item.starts.length ? Math.min(...item.starts) : null;
      const end = item.ends.length ? Math.max(...item.ends) : null;
      return { date:item.date,doctorId:item.doctorId,doctorName:item.doctorName,visits:item.visits,
        start:clock(start),end:clock(end),hours:start!==null&&end!==null&&end>=start?Math.round(((end-start)/60)*100)/100:0 };
    }).sort((a,b) => a.date.localeCompare(b.date) || String(a.start || "99:99").localeCompare(String(b.start || "99:99")) || a.doctorName.localeCompare(b.doctorName, "ru"));
    return { doctorDays, manipulations: [...manipulationMap.values()] };
  }
}

function baseSelect() {
  return `SELECT external_appointment_id AS externalAppointmentId, visit_date AS visitDate,
    time_start_raw AS timeStartRaw, time_end_raw AS timeEndRaw, clinic_id AS clinicId, clinic_name AS clinicName,
    room, doctor_id AS doctorId, doctor_name AS doctorName, patient_id AS patientId, patient_number AS patientNumber,
    patient_name AS patientName, patient_birth_date AS patientBirthDate, patient_gender AS patientGender,
    patient_phone AS patientPhone, patient_email AS patientEmail, status, status_id AS statusId,
    confirm_status AS confirmStatus, not_handled AS notHandled, channel_id AS channelId, channel, source,
    visit_type AS visitType, is_first AS isFirst, is_first_doctor AS isFirstDoctor, is_first_clinic AS isFirstClinic,
    is_outside AS isOutside, is_telemedicine AS isTelemedicine, is_prof AS isProf, moved_from AS movedFrom,
    moved_to AS movedTo, author_id AS authorId, original_author_id AS originalAuthorId, author_name AS authorName,
    cancel_user_id AS cancelUserId, cancel_user_name AS cancelUserName, date_created_raw AS dateCreatedRaw,
    date_updated_raw AS dateUpdatedRaw, date_canceled_raw AS dateCanceledRaw, sum_value_minor AS sumValueMinor,
    services_count AS servicesCount, invoice_numbers AS invoiceNumbers, services_json AS servicesJson,
    patient_data_json AS patientDataJson, raw_json AS rawJson, date_completed_raw AS dateCompletedRaw,
    wait_user_id AS waitUserId, cancellation_reason_id AS cancellationReasonId, schedule_category_id AS scheduleCategoryId,
    visit_number AS visitNumber, is_queue AS isQueue, utm_source AS utmSource, utm_medium AS utmMedium,
    utm_campaign AS utmCampaign, raw_v2_json AS rawV2Json, synced_at AS syncedAt FROM visits_appointments`;
}

function buildVisitQuery(filters) {
  const clauses = [];
  const params = [];
  const add = (sql, value) => { clauses.push(sql); params.push(value); };
  const dateFrom = filters.dateFrom || `${filters.month}-01`;
  const dateTo = filters.dateTo || `${filters.month}-31`;
  add("visit_date >= ?", dateFrom);
  add("visit_date <= ?", dateTo);
  if (filters.status) add("status = ?", filters.status);
  if (filters.statusId) add("CAST(status_id AS TEXT) = ?", filters.statusId);
  if (filters.clinicId) add("clinic_id = ?", filters.clinicId);
  if (filters.doctorId) add("doctor_id = ?", filters.doctorId);
  if (filters.authorId) add("author_id = ?", filters.authorId);
  if (filters.originalAuthorId) add("original_author_id = ?", filters.originalAuthorId);
  if (filters.cancelUserId) add("cancel_user_id = ?", filters.cancelUserId);
  if (filters.room) add("room = ?", filters.room);
  if (filters.channel) add("channel = ?", filters.channel);
  if (filters.source) add("source = ?", filters.source);
  if (filters.visitType) add("visit_type = ?", filters.visitType);
  if (filters.isFirst) add("is_first = ?", Number(filters.isFirst));
  if (filters.isOutside) add("is_outside = ?", Number(filters.isOutside));
  if (filters.isTelemedicine) add("is_telemedicine = ?", Number(filters.isTelemedicine));
  if (filters.isProf) add("is_prof = ?", Number(filters.isProf));
  if (filters.amountMin !== null) add("sum_value_minor >= ?", filters.amountMin);
  if (filters.amountMax !== null) add("sum_value_minor <= ?", filters.amountMax);
  likeAny(clauses, params, filters.patient, ["patient_name", "patient_number", "patient_id"]);
  likeAny(clauses, params, filters.phone, ["patient_phone"]);
  likeAny(clauses, params, filters.invoice, ["invoice_numbers"]);
  likeAny(clauses, params, filters.service, ["services_json"]);
  likeAny(clauses, params, filters.search, ["external_appointment_id", "patient_name", "patient_phone", "doctor_name", "clinic_name", "author_name", "services_json", "raw_json"]);
  return { where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
}

function likeAny(clauses, params, value, fields) {
  if (!value) return;
  clauses.push(`(${fields.map((field) => `${field} LIKE ?`).join(" OR ")})`);
  for (const field of fields) params.push(`%${value}%`);
}

function monthWhere(filters) {
  const dateFrom = filters.dateFrom || `${filters.month}-01`;
  const dateTo = filters.dateTo || `${filters.month}-31`;
  return { where: "WHERE visit_date >= ? AND visit_date <= ?", params: [dateFrom, dateTo] };
}

function facet(storage, idColumn, labelColumn, range) {
  return storage.prepare(`SELECT ${idColumn} AS id, ${labelColumn} AS label, COUNT(*) AS count FROM visits_appointments
    ${range.where} AND ${idColumn} != '' GROUP BY ${idColumn}, ${labelColumn} ORDER BY count DESC, label LIMIT 200`).all(...range.params);
}

function values(storage, column, range) {
  return storage.prepare(`SELECT ${column} AS value, COUNT(*) AS count FROM visits_appointments
    ${range.where} AND ${column} != '' GROUP BY ${column} ORDER BY count DESC, value LIMIT 200`).all(...range.params);
}

function publicVisit(row) {
  return { ...row, notHandled: Boolean(row.notHandled), isFirst: Boolean(row.isFirst), isFirstDoctor: Boolean(row.isFirstDoctor),
    isFirstClinic: Boolean(row.isFirstClinic), isOutside: Boolean(row.isOutside), isTelemedicine: Boolean(row.isTelemedicine),
    isProf: Boolean(row.isProf), isQueue: Boolean(row.isQueue), services: parseJson(row.servicesJson, []),
    patientData: parseJson(row.patientDataJson, []), raw: parseJson(row.rawJson, {}), rawV2: parseJson(row.rawV2Json, {}),
    servicesJson: undefined, patientDataJson: undefined, rawJson: undefined, rawV2Json: undefined };
}

function trackingVisit(row) {
  return { ...row, services: safeArray(row.servicesJson), patientData: parseJson(row.patientDataJson, {}),
    servicesJson: undefined, patientDataJson: undefined };
}

function safeArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function manipulationCounts(services) {
  const result = { im:0, iv:0, drip:0, sc:0 };
  for (const service of services) {
    if (!String(service?.invoice_number || service?.invoiceNumber || "").trim()) continue;
    const text = normalize([service?.title,service?.name,service?.service,service?.description].filter(Boolean).join(" "));
    const quantity = Math.max(1, Number(service?.quantity || service?.count || service?.amount || 1) || 1);
    if (/(в\/м|внутримышеч)/.test(text)) result.im += quantity;
    else if (/(капельниц|инфуз)/.test(text)) result.drip += quantity;
    else if (/(подкож)/.test(text)) result.sc += quantity;
    else if (/(в\/в|внутривенн)/.test(text)) result.iv += quantity;
  }
  return result;
}
function normalize(value) { return String(value || "").toLocaleLowerCase("ru-RU").replace(/ё/g,"е").replace(/\s+/g," ").trim(); }
export function minutes(value) {
  const match=String(value||"").match(/(?:T|\s|^)(\d{1,2}):(\d{2})/);
  if(!match)return null;
  const hours=Number(match[1]),minutes=Number(match[2]);
  return hours>=0&&hours<=23&&minutes>=0&&minutes<=59?hours*60+minutes:null;
}
function clock(value) { return value===null?null:`${String(Math.floor(value/60)).padStart(2,"0")}:${String(value%60).padStart(2,"0")}`; }

function parseJson(value, fallback) { try { return JSON.parse(value); } catch { return fallback; } }
function nextMonth(month) {
  const [year, monthIndex] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthIndex, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
