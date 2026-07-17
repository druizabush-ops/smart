import { createHash } from "node:crypto";
import { parseFilters, parseSyncInput } from "./schema.js";

export class FinancesService {
  constructor({ storage, repository, audit, events, registry, platform }) {
    this.storage = storage;
    this.repository = repository;
    this.audit = audit;
    this.events = events;
    this.registry = registry;
    this.platform = platform;
  }

  overview(searchParams) {
    const filters = parseFilters(searchParams);
    return { filters, ...this.repository.overview(filters) };
  }

  async sync(input, context) {
    const range = parseSyncInput(input);
    const dateParams = { date_from: toRenovatioDate(range.dateFrom), date_to: toRenovatioDate(range.dateTo), show_deleted: "1" };
    const [paymentsRaw, invoicesRaw] = await Promise.all([
      this.callRenovatio("getPayments", dateParams),
      this.callRenovatio("getInvoices", dateParams)
    ]);
    const payments = Array.isArray(paymentsRaw) ? paymentsRaw.map(normalizePayment) : [];
    const invoices = Array.isArray(invoicesRaw) ? invoicesRaw.map(normalizeInvoice).filter((item) => item.invoiceNumber) : [];
    const services = await this.loadInvoiceServices(invoices);
    const summaries = await this.loadSummaries({ payments, invoices, range });
    this.storage.transaction((tx) => {
      this.repository.saveSync({ payments, invoices, services, summaries, range, actorId: context.user.id }, tx);
      this.events.enqueue({ eventType: "finances.synced.v1", producer: "finances", actorUserId: context.user.id,
        organizationId: context.user.organization_id, entityId: `${range.dateFrom}:${range.dateTo}`,
        payload: { payments: payments.length, invoices: invoices.length, services: services.length, summaries: summaries.length } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "finance.synced", moduleId: "finances",
      entityType: "finance_range", entityId: `${range.dateFrom}:${range.dateTo}`,
      details: { payments: payments.length, invoices: invoices.length, services: services.length, summaries: summaries.length }, requestId: context.requestId });
    return { dateFrom: range.dateFrom, dateTo: range.dateTo, payments: payments.length, invoices: invoices.length, services: services.length, summaries: summaries.length };
  }

  async loadInvoiceServices(invoices) {
    const invoiceNumbers = [...new Set(invoices.map((item) => item.invoiceNumber).filter(Boolean))];
    const services = [];
    for (const chunk of chunks(invoiceNumbers, 100)) {
      if (!chunk.length) continue;
      const data = await this.callRenovatio("getInvoiceServices", { invoice_id: chunk.join(","), show_deleted: "1" }, "v2");
      if (data && typeof data === "object") {
        for (const [invoiceNumber, rows] of Object.entries(data)) {
          if (Array.isArray(rows)) rows.forEach((row, index) => services.push(normalizeInvoiceService(invoiceNumber, row, index)));
        }
      }
      await delay(1100);
    }
    return services;
  }

  async loadSummaries({ payments, invoices, range }) {
    const clinicIds = [...new Set([...payments.map((item) => item.clinicId), ...invoices.map((item) => item.clinicId)].filter(Boolean))];
    const summaries = [];
    for (const clinicId of clinicIds) {
      for (const operationType of [1, 2]) {
        const data = await this.callRenovatio("getPaymentsSummary", {
          date_from: toRenovatioDate(range.dateFrom),
          date_to: toRenovatioDate(range.dateTo),
          type: String(operationType),
          clinic_id: clinicId
        }).catch(() => []);
        if (Array.isArray(data)) data.forEach((row) => summaries.push(normalizeSummary(row, operationType, null)));
        await delay(1100);
      }
    }
    return summaries;
  }

  callRenovatio(method, params, apiVersion = undefined) {
    return this.registry.call("finances", "renovatio", "request", { method, params, apiVersion },
      { storage: this.storage, audit: this.audit, events: this.events, platform: this.platform });
  }
}

function normalizePayment(item) {
  const key = hashJson(item);
  return {
    paymentKey: key,
    operationDate: dateFromRenovatioDateTime(item?.date),
    operationDateRaw: stringValue(item?.date),
    valueMinor: moneyToMinor(item?.value),
    operationType: numberOrNull(item?.type),
    operationTypeName: stringValue(item?.type_name),
    incomeType: numberOrNull(item?.income_type),
    incomeTypeName: stringValue(item?.income_type_name),
    invoiceNumber: stringValue(item?.invoice_number),
    title: stringValue(item?.title),
    comment: stringValue(item?.comment),
    patientId: stringValue(item?.patient_id),
    patientName: stringValue(item?.patient),
    clinicId: stringValue(item?.clinic_id),
    clinicName: stringValue(item?.clinic_name),
    clinicInn: stringValue(item?.clinic_inn),
    isCompany: bool(item?.is_company),
    isOnline: bool(item?.is_online),
    noCheck: bool(item?.no_check),
    authorId: stringValue(item?.author_id),
    authorName: stringValue(item?.author_name),
    device: stringValue(item?.device),
    isDeleted: bool(item?.is_deleted),
    raw: item
  };
}

function normalizeInvoice(item) {
  return {
    invoiceNumber: stringValue(item?.number),
    invoiceId: stringValue(item?.id),
    appointmentId: stringValue(item?.appointment_id),
    invoiceDate: dateFromRenovatioDate(item?.date),
    invoiceTime: stringValue(item?.time),
    valueMinor: moneyToMinor(item?.value),
    status: stringValue(item?.status),
    statusCode: numberOrNull(item?.status_code),
    patientId: stringValue(item?.patient_id),
    patientName: stringValue(item?.patient),
    patientBirthDate: nullable(item?.patient_birth_date),
    patientMobile: stringValue(item?.patient_mobile),
    clinicId: stringValue(item?.clinic_id),
    clinicName: stringValue(item?.clinic),
    companyId: stringValue(item?.company_id),
    companyName: stringValue(item?.company),
    authorId: stringValue(item?.author_id),
    authorName: stringValue(item?.author_name),
    paymentDateRaw: stringValue(item?.payment_date),
    paymentType: stringValue(item?.payment_type),
    paymentTypeName: stringValue(item?.payment_type_name),
    paymentIsOnline: bool(item?.payment_is_online),
    paymentNoCheck: bool(item?.payment_no_check),
    paymentPatientId: stringValue(item?.payment_patient_id),
    servicesCount: Array.isArray(item?.services) ? item.services.length : 0,
    bonusesWrittenOffMinor: moneyToMinor(item?.bonuses_written_off),
    bonusesAccruedMinor: moneyToMinor(item?.bonuses_accrued),
    isDeleted: bool(item?.is_deleted),
    raw: item
  };
}

function normalizeInvoiceService(invoiceNumber, item, index) {
  const serviceId = stringValue(item?.id);
  return {
    serviceKey: `${invoiceNumber}:${serviceId || index}:${hashJson(item).slice(0, 12)}`,
    invoiceNumber: stringValue(invoiceNumber),
    serviceId,
    appointmentId: stringValue(item?.appointment_id),
    doctorId: stringValue(item?.doctor_id),
    clinicId: stringValue(item?.clinic_id),
    priceMinor: moneyToMinor(item?.price),
    originalPriceMinor: moneyToMinor(item?.original_price),
    countValue: stringValue(item?.count),
    discountValue: stringValue(item?.discount),
    discountType: stringValue(item?.discount_type),
    valueMinor: moneyToMinor(item?.value),
    tax: stringValue(item?.tax),
    comissionMinor: moneyToMinor(item?.comission),
    comissionType: stringValue(item?.comission_type),
    comissionValueMinor: moneyToMinor(item?.comission_value),
    agent: stringValue(item?.agent),
    programId: stringValue(item?.program_id),
    programGroupId: stringValue(item?.program_group_id),
    recommendationId: stringValue(item?.recommendation_id),
    providedUsers: Array.isArray(item?.provided_users) ? item.provided_users : [],
    isDeleted: bool(item?.is_deleted),
    raw: item
  };
}

function normalizeSummary(item, operationType, incomeType) {
  const date = dateFromRenovatioDate(item?.date);
  const clinicId = stringValue(item?.clinic_id);
  return {
    summaryKey: `${date}:${clinicId}:${operationType}:${incomeType || ""}`,
    summaryDate: date,
    clinicId,
    clinicName: stringValue(item?.clinic_name),
    clinicInn: stringValue(item?.clinic_inn),
    operationType,
    incomeType,
    valueMinor: moneyToMinor(item?.value),
    raw: item
  };
}

function toRenovatioDate(date) {
  const [year, month, day] = date.split("-");
  return `${day}.${month}.${year}`;
}
function dateFromRenovatioDate(value) {
  const match = String(value || "").match(/^(\d{2})\.(\d{2})\.(\d{4})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
}
function dateFromRenovatioDateTime(value) { return dateFromRenovatioDate(value); }
function stringValue(value) { return value === undefined || value === null ? "" : String(value).trim(); }
function nullable(value) { const clean = stringValue(value); return clean || null; }
function numberOrNull(value) { const number = Number(value); return Number.isFinite(number) ? number : null; }
function bool(value) { return value === true || value === 1 || value === "1" ? 1 : 0; }
function moneyToMinor(value) { const number = Number(value || 0); return Number.isFinite(number) ? Math.round(number * 100) : 0; }
function hashJson(value) { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function chunks(items, size) { const result = []; for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size)); return result; }
function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
