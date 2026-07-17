import { validationError } from "../../core/http/errors.js";

const STATUS_VALUES = new Set(["", "upcoming", "completed", "refused"]);
const BOOLEAN_FILTERS = new Set(["", "1", "0"]);
const PAYMENT_STATES = new Set(["", "paid", "partial", "debt", "unpaid", "no_invoice"]);

export function parseOverviewFilters(searchParams) {
  const month = parseMonth(searchParams.get("month") || currentMonth());
  const filters = {
    month,
    dateFrom: parseOptionalDate(searchParams.get("dateFrom")),
    dateTo: parseOptionalDate(searchParams.get("dateTo")),
    status: enumValue(searchParams.get("status"), STATUS_VALUES, "Некорректный статус визита."),
    statusId: intString(searchParams.get("statusId")),
    clinicId: clean(searchParams.get("clinicId"), 80),
    doctorId: clean(searchParams.get("doctorId"), 80),
    authorId: clean(searchParams.get("authorId"), 80),
    originalAuthorId: clean(searchParams.get("originalAuthorId"), 80),
    cancelUserId: clean(searchParams.get("cancelUserId"), 80),
    room: clean(searchParams.get("room"), 120),
    channel: clean(searchParams.get("channel"), 120),
    source: clean(searchParams.get("source"), 120),
    visitType: clean(searchParams.get("visitType"), 120),
    patient: clean(searchParams.get("patient"), 160),
    phone: clean(searchParams.get("phone"), 80),
    invoice: clean(searchParams.get("invoice"), 120),
    paymentState: enumValue(searchParams.get("paymentState"), PAYMENT_STATES, "Некорректный фильтр оплаты визита."),
    service: clean(searchParams.get("service"), 160),
    search: clean(searchParams.get("search"), 200),
    isFirst: enumValue(searchParams.get("isFirst"), BOOLEAN_FILTERS, "Некорректный фильтр первичности."),
    isOutside: enumValue(searchParams.get("isOutside"), BOOLEAN_FILTERS, "Некорректный фильтр выезда."),
    isTelemedicine: enumValue(searchParams.get("isTelemedicine"), BOOLEAN_FILTERS, "Некорректный фильтр телемедицины."),
    isProf: enumValue(searchParams.get("isProf"), BOOLEAN_FILTERS, "Некорректный фильтр профосмотра."),
    amountMin: moneyFilter(searchParams.get("amountMin")),
    amountMax: moneyFilter(searchParams.get("amountMax")),
    limit: Math.min(Math.max(Number(searchParams.get("limit") || 100), 20), 500)
  };
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) throw validationError("Дата начала не может быть позже даты окончания.");
  return filters;
}

export function parseSyncInput(input) {
  const month = parseMonth(input?.month || currentMonth());
  const dateFrom = parseOptionalDate(input?.dateFrom) || `${month}-01`;
  const dateTo = parseOptionalDate(input?.dateTo) || lastDayOfMonth(month);
  if (dateFrom > dateTo) throw validationError("Дата начала не может быть позже даты окончания.");
  return { month, dateFrom, dateTo };
}

function parseMonth(value) {
  const cleanValue = String(value || "").trim();
  if (!/^\d{4}-\d{2}$/.test(cleanValue)) throw validationError("Месяц должен быть в формате YYYY-MM.");
  return cleanValue;
}

function parseOptionalDate(value) {
  const cleanValue = String(value || "").trim();
  if (!cleanValue) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanValue)) throw validationError("Дата должна быть в формате YYYY-MM-DD.");
  return cleanValue;
}

function clean(value, maxLength) {
  const cleanValue = String(value || "").trim();
  if (cleanValue.length > maxLength) throw validationError("Слишком длинное значение фильтра.");
  return cleanValue;
}

function enumValue(value, allowed, message) {
  const cleanValue = String(value || "").trim();
  if (!allowed.has(cleanValue)) throw validationError(message);
  return cleanValue;
}

function intString(value) {
  const cleanValue = String(value || "").trim();
  if (!cleanValue) return "";
  if (!/^\d+$/.test(cleanValue)) throw validationError("Числовой фильтр должен содержать только цифры.");
  return cleanValue;
}

function moneyFilter(value) {
  const cleanValue = String(value || "").trim();
  if (!cleanValue) return null;
  const number = Number(cleanValue.replace(",", "."));
  if (!Number.isFinite(number) || number < 0) throw validationError("Сумма должна быть положительным числом.");
  return Math.round(number * 100);
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function lastDayOfMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
}
