import { conflict } from "../../core/http/errors.js";
import { parseOverviewFilters, parseSyncInput } from "./schema.js";

export class VisitsService {
  constructor({ storage, repository, audit, events, registry, platform }) {
    this.storage = storage;
    this.repository = repository;
    this.audit = audit;
    this.events = events;
    this.registry = registry;
    this.platform = platform;
  }

  overview(searchParams) {
    const filters = parseOverviewFilters(searchParams);
    const visits = this.repository.list({ ...filters, limit: filters.paymentState ? Math.max(filters.limit, 500) : filters.limit });
    const finances = this.registry.call("visits", "finances", "appointmentSummaries",
      { appointmentIds: visits.map((visit) => visit.externalAppointmentId) }, { storage: this.storage });
    const financeByAppointment = new Map(finances.map((item) => [String(item.appointmentId), item]));
    const enrichedVisits = visits.map((visit) => ({ ...visit, finance: financeByAppointment.get(String(visit.externalAppointmentId)) || null }))
      .filter((visit) => matchesPaymentState(visit.finance, filters.paymentState))
      .slice(0, filters.limit);
    return {
      filters,
      summary: this.repository.summary(filters),
      facets: this.repository.facets(filters),
      visits: enrichedVisits
    };
  }

  async syncAll(input, context) {
    const visitsSync = await this.syncAppointments(input, context);
    const financesSync = await this.registry.call("visits", "finances", "sync", input || {},
      { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, platform: this.platform, user: context.user, requestId: context.requestId });
    return { ...visitsSync, visitsSync, financesSync };
  }

  async syncAppointments(input, context) {
    const range = parseSyncInput(input);
    const doctorId = String(input?.doctorId || "").trim();
    const dataById = new Map();
    const v2ById = new Map();
    for (const chunk of dateChunks(range.dateFrom, range.dateTo, 31)) {
      const params = {
        date_from: toRenovatioDateTime(chunk.dateFrom, "00:00"),
        date_to: toRenovatioDateTime(chunk.dateTo, "23:59"),
        show_patient_data: "1",
        ...(doctorId ? { doctor_id: doctorId } : {})
      };
      const [data, v2Data] = await Promise.all([
        this.callRenovatio("getAppointments", params),
        this.callRenovatio("getAppointments", params, "v2").catch(() => [])
      ]);
      if (!Array.isArray(data)) throw conflict("Renovatio вернула список визитов не в ожидаемом формате.");
      for (const item of data) dataById.set(stringValue(item?.id), item);
      for (const item of Array.isArray(v2Data) ? v2Data : []) v2ById.set(stringValue(item?.id), item);
    }
    const patientIds = [...new Set([...dataById.values()].filter(needsPatientEnrichment)
      .map((item) => stringValue(item?.patient_id)).filter(Boolean))];
    const patientsById = new Map();
    for (const ids of arrayChunks(patientIds, 100)) {
      const response = await this.callRenovatio("getPatient", { id: ids.join(","), with_documents: "1" });
      for (const patient of patientCollection(response)) {
        const patientId = stringValue(patient?.patient_id ?? patient?.id);
        if (patientId) patientsById.set(patientId, patient);
      }
    }
    const appointments = [...dataById.values()].map((item) => normalizeAppointment(item,
      v2ById.get(stringValue(item?.id)), patientsById.get(stringValue(item?.patient_id))))
      .filter((item) => item.externalAppointmentId && item.visitDate);
    this.storage.transaction((tx) => {
      this.repository.upsertAppointments(appointments, context.user.id, range, tx);
      this.events.enqueue({ eventType: "visits.appointments.synced.v1", producer: "visits", actorUserId: context.user.id,
        organizationId: context.user.organization_id, entityId: `${range.dateFrom}:${range.dateTo}`, payload: { count: appointments.length } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "appointments.synced", moduleId: "visits",
      entityType: "appointments_range", entityId: `${range.dateFrom}:${range.dateTo}`, details: { count: appointments.length }, requestId: context.requestId });
    return { count: appointments.length, dateFrom: range.dateFrom, dateTo: range.dateTo };
  }

  payrollStatsByAuthors(input) {
    const month = String(input?.month || "").trim();
    const authorIds = Array.isArray(input?.authorIds) ? input.authorIds : [];
    const doctorIds = Array.isArray(input?.doctorIds) ? input.doctorIds : [];
    const appointments = this.repository.appointmentsForPayroll(month, authorIds, doctorIds);
    const finances = this.registry.call("visits", "finances", "appointmentSummaries",
      { appointmentIds: appointments.map((visit) => visit.appointmentId) }, { storage: this.storage });
    const financeByAppointment = new Map(finances.map((item) => [String(item.appointmentId), item]));
    const result = new Map(authorIds.map((id) => [String(id), emptyPayrollStat(String(id))]));
    for (const visit of appointments) {
      const key = String(visit.authorId);
      const stat = result.get(key) || emptyPayrollStat(key);
      const finance = financeByAppointment.get(String(visit.appointmentId)) || {};
      stat.totalVisits += 1;
      if (String(visit.status) === "completed" || Number(visit.statusId) === 4) stat.completedVisits += 1;
      if (String(visit.status) === "refused" || Number(visit.statusId) === 5) stat.refusedVisits += 1;
      if (Number(finance.paidMinor || 0) > 0) stat.paidVisits += 1;
      stat.visitSumMinor += Number(visit.sumValueMinor || 0);
      stat.billedMinor += Number(finance.billedMinor || 0);
      stat.paidMinor += Number(finance.paidMinor || 0);
      stat.debtMinor += Number(finance.debtMinor || 0);
      stat.invoiceNumbers.push(...(finance.invoiceNumbers || []));
      result.set(key, stat);
    }
    return [...result.values()].map((stat) => ({ ...stat, invoiceNumbers: [...new Set(stat.invoiceNumbers)] }));
  }

  syncForPeriod(input, context) {
    return this.syncAll(input, context);
  }

  payrollDoctors(input) {
    const month = String(input?.month || "").trim();
    return this.repository.doctorsForMonth(month);
  }

  async catalogDoctors() {
    const data = await this.callRenovatio("getUsers", { show_all: "1" });
    return remoteCollection(data).map((item) => ({
      id: stringValue(item?.id),
      name: stringValue(item?.name),
      isDeleted: bool(item?.is_deleted)
    })).filter((item) => item.id && item.name);
  }

  async catalogServices() {
    const data = await this.callRenovatio("getServices", { show_all: "1" });
    return remoteCollection(data).map((item) => ({
      id: stringValue(item?.service_id ?? item?.id),
      code: stringValue(item?.code),
      name: stringValue(item?.title ?? item?.name),
      isDeleted: bool(item?.is_deleted),
      isHidden: bool(item?.is_hidden)
    })).filter((item) => item.id && item.name);
  }

  async refreshAppointment(input, context) {
    const appointmentId = stringValue(input?.appointmentId);
    const visitDate = stringValue(input?.visitDate);
    if (!appointmentId || !/^\d{4}-\d{2}-\d{2}$/.test(visitDate)) throw conflict("Не удалось определить визит для обновления.");
    await this.syncAppointments({ dateFrom: visitDate, dateTo: visitDate }, context);
    const appointment = this.repository.appointmentById(appointmentId);
    if (!appointment) throw conflict("После обновления МИС визит не найден.");
    return appointment;
  }

  profitabilityFacts(input) {
    const range = parseSyncInput(input);
    const visits = this.repository.profitabilityAppointments(range);
    const finances = this.registry.call("visits", "finances", "appointmentSummaries",
      { appointmentIds: visits.map((item) => item.appointmentId) }, { storage: this.storage });
    const byAppointment = new Map(finances.map((item) => [String(item.appointmentId), item]));
    return { ...range, visits: visits.map((item) => ({ ...item, finance: byAppointment.get(String(item.appointmentId)) || null })) };
  }

  async probeFinance(input, context) {
    const range = parseSyncInput(input);
    const params = { date_from: toRenovatioDate(range.dateFrom), date_to: toRenovatioDate(range.dateTo) };
    const result = {
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      methods: [],
      linkStrategy: [
        "getPayments дает операции оплаты: дата, сумма, invoice_number, patient_id, author_id, clinic_id.",
        "getInvoices дает счета: number, patient_id, status_code, value, payment_date и прямой appointment_id.",
        "getInvoiceServices дает услуги счета и содержит appointment_id, поэтому это самый надежный мост счет -> визит.",
        "getAppointmentServices тоже содержит invoice_id/appointment_id и подходит для проверки связки со стороны визита."
      ]
    };
    for (const method of ["getPayments", "getInvoices"]) {
      try {
        const data = await this.callRenovatio(method, params);
        result.methods.push(summarizeRemoteData(method, data));
      } catch (error) {
        result.methods.push({ method, error: error.message });
      }
    }
    this.audit.record({ actorUserId: context.user.id, action: "finance.probed", moduleId: "visits",
      entityType: "finance_range", entityId: `${range.dateFrom}:${range.dateTo}`, requestId: context.requestId });
    return result;
  }

  callRenovatio(method, params, apiVersion = undefined) {
    return this.registry.call("visits", "renovatio", "request", { method, params, apiVersion },
      { storage: this.storage, audit: this.audit, events: this.events, platform: this.platform });
  }
}

function normalizeAppointment(item, v2 = {}, patient = null) {
  const services = Array.isArray(item?.services) ? item.services : [];
  const patientData = mergePatientData(item?.patient_data, patient);
  const invoiceNumbers = [...new Set(services.map((service) => stringValue(service?.invoice_number)).filter(Boolean))].join(", ");
  const timeStart = stringValue(item?.time_start);
  return {
    externalAppointmentId: stringValue(item?.id),
    visitDate: dateFromRenovatioDateTime(timeStart || item?.date_created),
    timeStartRaw: timeStart,
    timeEndRaw: stringValue(item?.time_end),
    clinicId: stringValue(item?.clinic_id),
    clinicName: stringValue(item?.clinic),
    room: stringValue(item?.room),
    doctorId: stringValue(item?.doctor_id),
    doctorName: stringValue(item?.doctor),
    patientId: stringValue(item?.patient_id) || stringValue(patient?.patient_id),
    patientNumber: stringValue(item?.patient_number) || stringValue(patient?.number),
    patientName: stringValue(item?.patient_name) || [patient?.last_name, patient?.first_name, patient?.third_name]
      .map(stringValue).filter(Boolean).join(" "),
    patientBirthDate: normalizeRenovatioDate(item?.patient_birth_date) || normalizeRenovatioDate(patient?.birth_date),
    patientGender: stringValue(item?.patient_gender),
    patientPhone: stringValue(item?.patient_phone) || stringValue(patient?.mobile) || stringValue(patient?.phone),
    patientEmail: stringValue(item?.patient_email) || stringValue(patient?.email),
    status: stringValue(item?.status),
    statusId: numberOrNull(item?.status_id),
    confirmStatus: nullable(item?.confirm_status),
    notHandled: bool(item?.not_handled),
    channelId: stringValue(item?.channel_id),
    channel: stringValue(item?.channel),
    source: stringValue(item?.source),
    visitType: stringValue(item?.type),
    isFirst: bool(item?.is_first),
    isFirstDoctor: bool(item?.is_first_doctor),
    isFirstClinic: bool(item?.is_first_clinic),
    isOutside: bool(item?.is_outside),
    isTelemedicine: bool(item?.is_telemedicine),
    isProf: bool(item?.is_prof),
    movedFrom: stringValue(item?.moved_from),
    movedTo: stringValue(item?.moved_to),
    authorId: stringValue(item?.author_id),
    originalAuthorId: stringValue(item?.original_author_id),
    authorName: stringValue(item?.author_name),
    cancelUserId: stringValue(item?.cancel_user_id),
    cancelUserName: stringValue(item?.cancel_user_name),
    dateCreatedRaw: stringValue(item?.date_created),
    dateUpdatedRaw: stringValue(item?.date_updated),
    dateCanceledRaw: stringValue(item?.date_canceled),
    sumValueMinor: moneyToMinor(item?.sum_value),
    servicesCount: services.length,
    invoiceNumbers,
    services,
    patientData,
    raw: item,
    dateCompletedRaw: stringValue(v2?.date_completed),
    waitUserId: stringValue(v2?.wait_user_id),
    cancellationReasonId: stringValue(v2?.cancellation_reason_id),
    scheduleCategoryId: stringValue(v2?.schedule_category_id),
    visitNumber: stringValue(v2?.number),
    isQueue: bool(v2?.is_queue),
    utmSource: stringValue(v2?.utm_source),
    utmMedium: stringValue(v2?.utm_medium),
    utmCampaign: stringValue(v2?.utm_campaign),
    rawV2: v2 || {}
  };
}

function summarizeRemoteData(method, data) {
  const items = Array.isArray(data) ? data : data && typeof data === "object" ? Object.values(data).flat() : [];
  const keys = [...new Set(items.flatMap((item) => item && typeof item === "object" ? Object.keys(item) : []))].sort();
  const types = {};
  for (const key of keys) types[key] = [...new Set(items.slice(0, 20).map((item) => Array.isArray(item?.[key]) ? "array" : item?.[key] === null ? "null" : typeof item?.[key]))].join("|");
  return { method, count: items.length, keys, types, sample: items.slice(0, 2).map(redactRecord) };
}

function redactRecord(item) {
  return Object.fromEntries(Object.entries(item || {}).map(([key, value]) => {
    if (/(name|phone|email|patient|clinic|inn|comment|title|document)/i.test(key)) return [key, "[скрыто]"];
    if (value && typeof value === "object") return [key, Array.isArray(value) ? `[массив:${value.length}]` : "[объект]"];
    return [key, value];
  }));
}

function toRenovatioDate(date) {
  const [year, month, day] = date.split("-");
  return `${day}.${month}.${year}`;
}

function toRenovatioDateTime(date, time) {
  return `${toRenovatioDate(date)} ${time}`;
}

export function dateChunks(dateFrom, dateTo, maxDays = 31) {
  const chunks = [];
  let cursor = new Date(`${dateFrom}T12:00:00.000Z`);
  const end = new Date(`${dateTo}T12:00:00.000Z`);
  while (cursor <= end) {
    const chunkEnd = new Date(cursor);
    chunkEnd.setUTCDate(chunkEnd.getUTCDate() + maxDays - 1);
    if (chunkEnd > end) chunkEnd.setTime(end.getTime());
    chunks.push({ dateFrom: cursor.toISOString().slice(0, 10), dateTo: chunkEnd.toISOString().slice(0, 10) });
    cursor = new Date(chunkEnd);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return chunks;
}

function dateFromRenovatioDateTime(value) {
  const match = String(value || "").match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (!match) return "";
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function normalizeRenovatioDate(value) {
  const clean = stringValue(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  return dateFromRenovatioDateTime(clean) || null;
}

function stringValue(value) { return value === undefined || value === null ? "" : String(value).trim(); }
function arrayChunks(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) chunks.push(items.slice(index, index + size));
  return chunks;
}

function needsPatientEnrichment(item) {
  const data = objectValue(item?.patient_data);
  const documents = objectValue(data.documents);
  const passport = documentValue(data.passport ?? documents.passport);
  const snils = stringValue(data.snils ?? data.snils_number ?? data.snilsNumber)
    || documentNumber(documents.insurance ?? data.insurance);
  const registration = addressValue(data.legal_address ?? data.legalAddress ?? data.address_legal);
  return !snils || !stringValue(passport.series) || !stringValue(passport.number)
    || !Object.values(registration).some((value) => stringValue(value));
}

export function mergePatientData(rawData, patient) {
  const data = objectValue(rawData);
  if (!patient || typeof patient !== "object") return data;
  const patientDocuments = objectValue(patient.documents);
  const existingDocuments = objectValue(data.documents);
  const existingPassport = documentValue(data.passport ?? existingDocuments.passport);
  const remotePassport = documentValue(patientDocuments.passport ?? patient.passport);
  const passport = {
    series: stringValue(existingPassport.series ?? remotePassport.series),
    number: stringValue(existingPassport.number ?? remotePassport.number ?? remotePassport.document_number),
    date: stringValue(existingPassport.date ?? existingPassport.issue_date ?? remotePassport.date ?? remotePassport.issue_date),
    place: stringValue(existingPassport.place ?? existingPassport.issued_by ?? remotePassport.place ?? remotePassport.issued_by),
    code: stringValue(existingPassport.code ?? existingPassport.department_code ?? remotePassport.code ?? remotePassport.department_code)
  };
  const insurance = patientDocuments.insurance ?? patient.insurance;
  const snils = stringValue(data.snils ?? data.snils_number ?? data.snilsNumber) || documentNumber(insurance);
  const legalAddress = addressValue(data.legal_address ?? data.legalAddress ?? data.address_legal);
  const actualAddress = addressValue(data.home_address ?? data.homeAddress ?? data.address);
  return { ...data, passport, snils,
    legal_address: Object.values(legalAddress).some((value) => stringValue(value))
      ? legalAddress : addressValue(patient.address_legal),
    home_address: Object.values(actualAddress).some((value) => stringValue(value))
      ? actualAddress : addressValue(patient.address),
    patient_record_updated_at: stringValue(patient.date_updated || patient.time_updated) };
}

function objectValue(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function documentValue(value) {
  const item = Array.isArray(value) ? value.find(Boolean) : value;
  return item && typeof item === "object" ? item : item ? { number: String(item) } : {};
}
function documentNumber(value) {
  const document = documentValue(value);
  return stringValue(document.number ?? document.value ?? document.document_number ?? document.insurance);
}
function addressValue(value) {
  const item = Array.isArray(value) ? value.find((entry) => entry && typeof entry === "object") : value;
  return item && typeof item === "object" ? item : {};
}
function remoteCollection(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap((item) => Array.isArray(item) ? item : [item]).filter((item) => item && typeof item === "object");
}
function patientCollection(value) {
  if (value && typeof value === "object" && !Array.isArray(value)
    && (value.patient_id !== undefined || value.id !== undefined)) return [value];
  return remoteCollection(value);
}
function nullable(value) { const clean = stringValue(value); return clean || null; }
function numberOrNull(value) { const number = Number(value); return Number.isFinite(number) ? number : null; }
function bool(value) { return value === true || value === 1 || value === "1" ? 1 : 0; }
function moneyToMinor(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) ? Math.round(number * 100) : 0;
}
function emptyPayrollStat(authorId) {
  return { authorId, totalVisits: 0, completedVisits: 0, refusedVisits: 0, paidVisits: 0, visitSumMinor: 0, billedMinor: 0, paidMinor: 0, debtMinor: 0, invoiceNumbers: [] };
}

function matchesPaymentState(finance, paymentState) {
  if (!paymentState) return true;
  const billed = Number(finance?.billedMinor || 0);
  const paid = Number(finance?.paidMinor || 0);
  const debt = Number(finance?.debtMinor || 0);
  if (paymentState === "paid") return paid > 0 && debt <= 0;
  if (paymentState === "partial") return paid > 0 && debt > 0;
  if (paymentState === "debt") return billed > 0 && debt > 0;
  if (paymentState === "unpaid") return billed > 0 && paid <= 0;
  if (paymentState === "no_invoice") return billed <= 0;
  return true;
}
