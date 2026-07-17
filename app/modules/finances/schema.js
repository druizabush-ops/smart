import { validationError } from "../../core/http/errors.js";

export function parseFilters(searchParams) {
  const month = parseMonth(searchParams.get("month") || currentMonth());
  return {
    month,
    dateFrom: parseDate(searchParams.get("dateFrom")),
    dateTo: parseDate(searchParams.get("dateTo")),
    source: enumValue(searchParams.get("source"), new Set(["payments", "invoices", "services"]), "Некорректный тип данных."),
    clinicId: clean(searchParams.get("clinicId"), 80),
    patient: clean(searchParams.get("patient"), 160),
    invoice: clean(searchParams.get("invoice"), 120),
    appointmentId: clean(searchParams.get("appointmentId"), 120),
    authorId: clean(searchParams.get("authorId"), 80),
    statusCode: intString(searchParams.get("statusCode")),
    operationType: intString(searchParams.get("operationType")),
    incomeType: intString(searchParams.get("incomeType")),
    search: clean(searchParams.get("search"), 200),
    limit: Math.min(Math.max(Number(searchParams.get("limit") || 100), 20), 500)
  };
}

export function parseSyncInput(input) {
  const month = parseMonth(input?.month || currentMonth());
  const dateFrom = parseDate(input?.dateFrom) || `${month}-01`;
  const dateTo = parseDate(input?.dateTo) || lastDayOfMonth(month);
  if (dateFrom > dateTo) throw validationError("Дата начала не может быть позже даты окончания.");
  return { month, dateFrom, dateTo };
}

function parseMonth(value) {
  const cleanValue = String(value || "").trim();
  if (!/^\d{4}-\d{2}$/.test(cleanValue)) throw validationError("Месяц должен быть в формате YYYY-MM.");
  return cleanValue;
}

function parseDate(value) {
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
  const cleanValue = String(value || "payments").trim();
  if (!allowed.has(cleanValue)) throw validationError(message);
  return cleanValue;
}

function intString(value) {
  const cleanValue = String(value || "").trim();
  if (!cleanValue) return "";
  if (!/^\d+$/.test(cleanValue)) throw validationError("Числовой фильтр должен содержать только цифры.");
  return cleanValue;
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function lastDayOfMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, "0")}`;
}
