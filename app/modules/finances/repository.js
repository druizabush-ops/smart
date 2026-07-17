import { sqlNow } from "../../core/storage/database.js";

export class FinancesRepository {
  constructor(storage) { this.storage = storage; }

  saveSync({ payments, invoices, services, summaries, range, actorId }, tx = this.storage) {
    const syncedAt = sqlNow();
    const paymentStmt = tx.prepare(`INSERT INTO finances_payments
      (payment_key, operation_date, operation_date_raw, value_minor, operation_type, operation_type_name,
       income_type, income_type_name, invoice_number, title, comment, patient_id, patient_name, clinic_id,
       clinic_name, clinic_inn, is_company, is_online, no_check, author_id, author_name, device, is_deleted,
       raw_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(payment_key) DO UPDATE SET operation_date = excluded.operation_date,
      operation_date_raw = excluded.operation_date_raw, value_minor = excluded.value_minor, operation_type = excluded.operation_type,
      operation_type_name = excluded.operation_type_name, income_type = excluded.income_type, income_type_name = excluded.income_type_name,
      invoice_number = excluded.invoice_number, title = excluded.title, comment = excluded.comment, patient_id = excluded.patient_id,
      patient_name = excluded.patient_name, clinic_id = excluded.clinic_id, clinic_name = excluded.clinic_name,
      clinic_inn = excluded.clinic_inn, is_company = excluded.is_company, is_online = excluded.is_online,
      no_check = excluded.no_check, author_id = excluded.author_id, author_name = excluded.author_name,
      device = excluded.device, is_deleted = excluded.is_deleted, raw_json = excluded.raw_json, synced_at = excluded.synced_at`);
    for (const item of payments) paymentStmt.run(item.paymentKey, item.operationDate, item.operationDateRaw, item.valueMinor,
      item.operationType, item.operationTypeName, item.incomeType, item.incomeTypeName, item.invoiceNumber, item.title,
      item.comment, item.patientId, item.patientName, item.clinicId, item.clinicName, item.clinicInn, item.isCompany,
      item.isOnline, item.noCheck, item.authorId, item.authorName, item.device, item.isDeleted, JSON.stringify(item.raw), syncedAt);

    const invoiceStmt = tx.prepare(`INSERT INTO finances_invoices
      (invoice_number, invoice_id, appointment_id, invoice_date, invoice_time, value_minor, status, status_code,
       patient_id, patient_name, patient_birth_date, patient_mobile, clinic_id, clinic_name, company_id, company_name,
       author_id, author_name, payment_date_raw, payment_type, payment_type_name, payment_is_online, payment_no_check,
       payment_patient_id, services_count, bonuses_written_off_minor, bonuses_accrued_minor, is_deleted, raw_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(invoice_number) DO UPDATE SET invoice_id = excluded.invoice_id, appointment_id = excluded.appointment_id,
      invoice_date = excluded.invoice_date, invoice_time = excluded.invoice_time, value_minor = excluded.value_minor,
      status = excluded.status, status_code = excluded.status_code, patient_id = excluded.patient_id,
      patient_name = excluded.patient_name, patient_birth_date = excluded.patient_birth_date,
      patient_mobile = excluded.patient_mobile, clinic_id = excluded.clinic_id, clinic_name = excluded.clinic_name,
      company_id = excluded.company_id, company_name = excluded.company_name, author_id = excluded.author_id,
      author_name = excluded.author_name, payment_date_raw = excluded.payment_date_raw, payment_type = excluded.payment_type,
      payment_type_name = excluded.payment_type_name, payment_is_online = excluded.payment_is_online,
      payment_no_check = excluded.payment_no_check, payment_patient_id = excluded.payment_patient_id,
      services_count = excluded.services_count, bonuses_written_off_minor = excluded.bonuses_written_off_minor,
      bonuses_accrued_minor = excluded.bonuses_accrued_minor, is_deleted = excluded.is_deleted,
      raw_json = excluded.raw_json, synced_at = excluded.synced_at`);
    for (const item of invoices) invoiceStmt.run(item.invoiceNumber, item.invoiceId, item.appointmentId, item.invoiceDate,
      item.invoiceTime, item.valueMinor, item.status, item.statusCode, item.patientId, item.patientName, item.patientBirthDate,
      item.patientMobile, item.clinicId, item.clinicName, item.companyId, item.companyName, item.authorId, item.authorName,
      item.paymentDateRaw, item.paymentType, item.paymentTypeName, item.paymentIsOnline, item.paymentNoCheck,
      item.paymentPatientId, item.servicesCount, item.bonusesWrittenOffMinor, item.bonusesAccruedMinor,
      item.isDeleted, JSON.stringify(item.raw), syncedAt);

    const deleteServices = tx.prepare("DELETE FROM finances_invoice_services WHERE invoice_number = ?");
    const serviceStmt = tx.prepare(`INSERT INTO finances_invoice_services
      (service_key, invoice_number, service_id, appointment_id, doctor_id, clinic_id, price_minor, original_price_minor,
       count_value, discount_value, discount_type, value_minor, tax, comission_minor, comission_type,
       comission_value_minor, agent, program_id, program_group_id, recommendation_id, provided_users_json,
       is_deleted, raw_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(service_key) DO UPDATE SET invoice_number = excluded.invoice_number,
      service_id = excluded.service_id, appointment_id = excluded.appointment_id, doctor_id = excluded.doctor_id,
      clinic_id = excluded.clinic_id, price_minor = excluded.price_minor,
      original_price_minor = excluded.original_price_minor, count_value = excluded.count_value,
      discount_value = excluded.discount_value, discount_type = excluded.discount_type,
      value_minor = excluded.value_minor, tax = excluded.tax, comission_minor = excluded.comission_minor,
      comission_type = excluded.comission_type, comission_value_minor = excluded.comission_value_minor,
      agent = excluded.agent, program_id = excluded.program_id, program_group_id = excluded.program_group_id,
      recommendation_id = excluded.recommendation_id, provided_users_json = excluded.provided_users_json,
      is_deleted = excluded.is_deleted, raw_json = excluded.raw_json, synced_at = excluded.synced_at`);
    for (const invoiceNumber of [...new Set(services.map((item) => item.invoiceNumber))]) deleteServices.run(invoiceNumber);
    for (const item of services) serviceStmt.run(item.serviceKey, item.invoiceNumber, item.serviceId, item.appointmentId,
      item.doctorId, item.clinicId, item.priceMinor, item.originalPriceMinor, item.countValue, item.discountValue,
      item.discountType, item.valueMinor, item.tax, item.comissionMinor, item.comissionType, item.comissionValueMinor,
      item.agent, item.programId, item.programGroupId, item.recommendationId, JSON.stringify(item.providedUsers),
      item.isDeleted, JSON.stringify(item.raw), syncedAt);

    const summaryStmt = tx.prepare(`INSERT INTO finances_payment_summaries
      (summary_key, summary_date, clinic_id, clinic_name, clinic_inn, operation_type, income_type, value_minor, raw_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(summary_key) DO UPDATE SET clinic_name = excluded.clinic_name, clinic_inn = excluded.clinic_inn,
      value_minor = excluded.value_minor, raw_json = excluded.raw_json, synced_at = excluded.synced_at`);
    for (const item of summaries) summaryStmt.run(item.summaryKey, item.summaryDate, item.clinicId, item.clinicName,
      item.clinicInn, item.operationType, item.incomeType, item.valueMinor, JSON.stringify(item.raw), syncedAt);

    tx.prepare(`INSERT INTO finances_sync_runs(sync_type, date_from, date_to, payments_count, invoices_count,
      services_count, summaries_count, created_at, created_by_user_id) VALUES ('full', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(range.dateFrom, range.dateTo, payments.length, invoices.length, services.length, summaries.length, syncedAt, actorId);
  }

  overview(filters) {
    const rows = this.list(filters);
    return { rows, summary: this.summary(filters), facets: this.facets(filters), lastSync: this.lastSync() };
  }

  list(filters) {
    if (filters.source === "invoices") return this.listInvoices(filters);
    if (filters.source === "services") return this.listServices(filters);
    return this.listPayments(filters);
  }

  summary(filters) {
    const range = dateRange(filters);
    const payments = this.storage.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(value_minor), 0) AS valueMinor FROM finances_payments WHERE operation_date >= ? AND operation_date <= ?`).get(...range);
    const invoices = this.storage.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(value_minor), 0) AS valueMinor FROM finances_invoices WHERE invoice_date >= ? AND invoice_date <= ?`).get(...range);
    const services = this.storage.prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(value_minor), 0) AS valueMinor FROM finances_invoice_services WHERE invoice_number IN (SELECT invoice_number FROM finances_invoices WHERE invoice_date >= ? AND invoice_date <= ?)`).get(...range);
    return { payments, invoices, services };
  }

  facets(filters) {
    const range = dateRange(filters);
    return {
      clinics: this.storage.prepare(`SELECT clinic_id AS id, clinic_name AS label, COUNT(*) AS count FROM finances_invoices WHERE invoice_date >= ? AND invoice_date <= ? AND clinic_id != '' GROUP BY clinic_id, clinic_name ORDER BY count DESC LIMIT 200`).all(...range),
      statuses: this.storage.prepare(`SELECT status_code AS value, status AS label, COUNT(*) AS count FROM finances_invoices WHERE invoice_date >= ? AND invoice_date <= ? GROUP BY status_code, status ORDER BY count DESC`).all(...range),
      incomeTypes: this.storage.prepare(`SELECT income_type AS value, income_type_name AS label, COUNT(*) AS count FROM finances_payments WHERE operation_date >= ? AND operation_date <= ? GROUP BY income_type, income_type_name ORDER BY count DESC`).all(...range),
      operationTypes: this.storage.prepare(`SELECT operation_type AS value, operation_type_name AS label, COUNT(*) AS count FROM finances_payments WHERE operation_date >= ? AND operation_date <= ? GROUP BY operation_type, operation_type_name ORDER BY count DESC`).all(...range)
    };
  }

  lastSync() {
    return this.storage.prepare("SELECT * FROM finances_sync_runs ORDER BY created_at DESC LIMIT 1").get() || null;
  }

  appointmentSummaries(appointmentIds) {
    const ids = [...new Set(appointmentIds.map(String).map((id) => id.trim()).filter(Boolean))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const invoices = this.storage.prepare(`SELECT appointment_id AS appointmentId, invoice_number AS invoiceNumber,
      value_minor AS valueMinor, status, status_code AS statusCode, payment_date_raw AS paymentDateRaw
      FROM finances_invoices WHERE appointment_id IN (${placeholders}) ORDER BY invoice_number`).all(...ids);
    if (!invoices.length) return ids.map((appointmentId) => emptyAppointmentSummary(appointmentId));
    const invoiceNumbers = [...new Set(invoices.map((item) => item.invoiceNumber).filter(Boolean))];
    const paymentByInvoice = new Map();
    if (invoiceNumbers.length) {
      const paymentPlaceholders = invoiceNumbers.map(() => "?").join(",");
      const payments = this.storage.prepare(`SELECT invoice_number AS invoiceNumber, COUNT(*) AS paymentsCount,
        COALESCE(SUM(value_minor), 0) AS paidMinor FROM finances_payments
        WHERE invoice_number IN (${paymentPlaceholders}) AND is_deleted = 0 GROUP BY invoice_number`).all(...invoiceNumbers);
      for (const payment of payments) paymentByInvoice.set(String(payment.invoiceNumber), payment);
    }
    const byAppointment = new Map(ids.map((appointmentId) => [appointmentId, emptyAppointmentSummary(appointmentId)]));
    for (const invoice of invoices) {
      const summary = byAppointment.get(String(invoice.appointmentId)) || emptyAppointmentSummary(String(invoice.appointmentId));
      const payment = paymentByInvoice.get(String(invoice.invoiceNumber)) || { paidMinor: 0, paymentsCount: 0 };
      summary.invoiceNumbers.push(String(invoice.invoiceNumber));
      summary.invoices.push({ ...invoice, paidMinor: Number(payment.paidMinor || 0), paymentsCount: Number(payment.paymentsCount || 0) });
      summary.billedMinor += Number(invoice.valueMinor || 0);
      summary.paidMinor += Number(payment.paidMinor || 0);
      summary.paymentsCount += Number(payment.paymentsCount || 0);
      byAppointment.set(String(invoice.appointmentId), summary);
    }
    for (const summary of byAppointment.values()) {
      summary.debtMinor = Math.max(0, summary.billedMinor - summary.paidMinor);
      summary.invoiceNumbers = [...new Set(summary.invoiceNumbers)];
      summary.financesPath = `/finances?source=invoices&appointmentId=${encodeURIComponent(summary.appointmentId)}`;
    }
    return [...byAppointment.values()];
  }

  listPayments(filters) {
    const query = buildPaymentQuery(filters);
    return this.storage.prepare(`SELECT * FROM finances_payments ${query.where} ORDER BY operation_date DESC, operation_date_raw DESC LIMIT ?`).all(...query.params, filters.limit).map(parseRaw);
  }

  listInvoices(filters) {
    const query = buildInvoiceQuery(filters);
    return this.storage.prepare(`SELECT * FROM finances_invoices ${query.where} ORDER BY invoice_date DESC, invoice_number DESC LIMIT ?`).all(...query.params, filters.limit).map(parseRaw);
  }

  listServices(filters) {
    const query = buildServiceQuery(filters);
    return this.storage.prepare(`SELECT * FROM finances_invoice_services ${query.where} ORDER BY invoice_number DESC LIMIT ?`).all(...query.params, filters.limit).map(parseRaw);
  }
}

function dateRange(filters) {
  return [filters.dateFrom || `${filters.month}-01`, filters.dateTo || `${filters.month}-31`];
}

function addRange(clauses, params, column, filters) {
  const [from, to] = dateRange(filters);
  clauses.push(`${column} >= ?`, `${column} <= ?`);
  params.push(from, to);
}

function buildPaymentQuery(filters) {
  const clauses = []; const params = [];
  addRange(clauses, params, "operation_date", filters);
  if (filters.clinicId) add(clauses, params, "clinic_id = ?", filters.clinicId);
  if (filters.invoice) like(clauses, params, "invoice_number", filters.invoice);
  if (filters.patient) likeAny(clauses, params, filters.patient, ["patient_id", "patient_name"]);
  if (filters.authorId) add(clauses, params, "author_id = ?", filters.authorId);
  if (filters.operationType) add(clauses, params, "CAST(operation_type AS TEXT) = ?", filters.operationType);
  if (filters.incomeType) add(clauses, params, "CAST(income_type AS TEXT) = ?", filters.incomeType);
  if (filters.search) likeAny(clauses, params, filters.search, ["title", "comment", "patient_name", "clinic_name", "author_name", "raw_json"]);
  return { where: `WHERE ${clauses.join(" AND ")}`, params };
}

function buildInvoiceQuery(filters) {
  const clauses = []; const params = [];
  addRange(clauses, params, "invoice_date", filters);
  if (filters.clinicId) add(clauses, params, "clinic_id = ?", filters.clinicId);
  if (filters.invoice) like(clauses, params, "invoice_number", filters.invoice);
  if (filters.appointmentId) like(clauses, params, "appointment_id", filters.appointmentId);
  if (filters.patient) likeAny(clauses, params, filters.patient, ["patient_id", "patient_name", "patient_mobile"]);
  if (filters.authorId) add(clauses, params, "author_id = ?", filters.authorId);
  if (filters.statusCode) add(clauses, params, "CAST(status_code AS TEXT) = ?", filters.statusCode);
  if (filters.search) likeAny(clauses, params, filters.search, ["patient_name", "clinic_name", "author_name", "status", "raw_json"]);
  return { where: `WHERE ${clauses.join(" AND ")}`, params };
}

function buildServiceQuery(filters) {
  const clauses = ["invoice_number IN (SELECT invoice_number FROM finances_invoices WHERE invoice_date >= ? AND invoice_date <= ?)"];
  const params = dateRange(filters);
  if (filters.invoice) like(clauses, params, "invoice_number", filters.invoice);
  if (filters.appointmentId) like(clauses, params, "appointment_id", filters.appointmentId);
  if (filters.clinicId) add(clauses, params, "clinic_id = ?", filters.clinicId);
  if (filters.search) likeAny(clauses, params, filters.search, ["service_id", "doctor_id", "raw_json"]);
  return { where: `WHERE ${clauses.join(" AND ")}`, params };
}

function add(clauses, params, sql, value) { clauses.push(sql); params.push(value); }
function like(clauses, params, column, value) { clauses.push(`${column} LIKE ?`); params.push(`%${value}%`); }
function likeAny(clauses, params, value, columns) {
  clauses.push(`(${columns.map((column) => `${column} LIKE ?`).join(" OR ")})`);
  for (const column of columns) params.push(`%${value}%`);
}
function parseRaw(row) { return { ...row, raw: JSON.parse(row.raw_json), raw_json: undefined }; }
function emptyAppointmentSummary(appointmentId) {
  return { appointmentId, billedMinor: 0, paidMinor: 0, debtMinor: 0, paymentsCount: 0, invoiceNumbers: [], invoices: [], financesPath: `/finances?source=invoices&appointmentId=${encodeURIComponent(appointmentId)}` };
}
