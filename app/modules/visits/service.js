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
    const params = {
      date_from: toRenovatioDateTime(range.dateFrom, "00:00"),
      date_to: toRenovatioDateTime(range.dateTo, "23:59"),
      show_patient_data: "1",
      ...(doctorId ? { doctor_id: doctorId } : {})
    };
    const [data, v2Data] = await Promise.all([
      this.callRenovatio("getAppointments", params),
      this.callRenovatio("getAppointments", params, "v2").catch(() => [])
    ]);
    if (!Array.isArray(data)) throw conflict("Renovatio вернула список визитов не в ожидаемом формате.");
    const v2ById = new Map((Array.isArray(v2Data) ? v2Data : []).map((item) => [stringValue(item?.id), item]));
    const appointments = data.map((item) => normalizeAppointment(item, v2ById.get(stringValue(item?.id)))).filter((item) => item.externalAppointmentId && item.visitDate);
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

function normalizeAppointment(item, v2 = {}) {
  const services = Array.isArray(item?.services) ? item.services : [];
  const patientData = Array.isArray(item?.patient_data) ? item.patient_data : [];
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
    patientId: stringValue(item?.patient_id),
    patientNumber: stringValue(item?.patient_number),
    patientName: stringValue(item?.patient_name),
    patientBirthDate: nullable(item?.patient_birth_date),
    patientGender: stringValue(item?.patient_gender),
    patientPhone: stringValue(item?.patient_phone),
    patientEmail: stringValue(item?.patient_email),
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

function dateFromRenovatioDateTime(value) {
  const match = String(value || "").match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  if (!match) return "";
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function stringValue(value) { return value === undefined || value === null ? "" : String(value).trim(); }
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
