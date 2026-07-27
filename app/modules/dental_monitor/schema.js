import { validationError } from "../../core/http/errors.js";

export function parseOverview(searchParams) {
  const today = isoDate(new Date());
  const filters = {
    dateTo: parseDate(searchParams.get("dateTo") || today),
    dateFrom: searchParams.get("dateFrom") ? parseDate(searchParams.get("dateFrom")) : "",
    consultationDateFrom: searchParams.get("consultationDateFrom") ? parseDate(searchParams.get("consultationDateFrom")) : "",
    consultationDateTo: searchParams.get("consultationDateTo") ? parseDate(searchParams.get("consultationDateTo")) : "",
    status: enumValue(searchParams.get("status"), ["", "overdue", "watch", "completed", "crown", "prosthesis", "all"]),
    search: text(searchParams.get("search"), 160)
  };
  if (filters.consultationDateFrom && filters.consultationDateTo &&
      filters.consultationDateFrom > filters.consultationDateTo) {
    throw validationError("Начало периода первой консультации не может быть позже окончания.");
  }
  return filters;
}

export function parseSettings(input, current) {
  return {
    doctorExternalId: required(input?.doctorExternalId ?? current.doctorExternalId, "Укажите ID врача.", 80),
    doctorName: required(input?.doctorName ?? current.doctorName, "Укажите ФИО врача.", 200),
    consultationWaitDays: integer(input?.consultationWaitDays, 1, 365, "Срок после консультации"),
    impressionWaitDays: integer(input?.impressionWaitDays, 1, 365, "Срок после слепка"),
    lookbackDays: integer(input?.lookbackDays, 30, 1825, "Период анализа")
  };
}

export function parseSync(input) {
  const dateTo = parseDate(input?.dateTo || isoDate(new Date()));
  const dateFrom = parseDate(input?.dateFrom);
  if (dateFrom > dateTo) throw validationError("Дата начала не может быть позже даты окончания.");
  return { dateFrom, dateTo };
}

export function parseFollowup(input) {
  return {
    nextContactDate: input?.nextContactDate ? parseDate(input.nextContactDate) : null,
    note: text(input?.note, 2000),
    archived: Boolean(input?.archived)
  };
}

export function parsePatientId(value) {
  return required(value, "Некорректный ID пациента.", 100);
}

function parseDate(value) {
  const clean = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) throw validationError("Дата должна быть в формате YYYY-MM-DD.");
  return clean;
}
function integer(value, min, max, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw validationError(`${label}: допустимо от ${min} до ${max} дней.`);
  }
  return number;
}
function enumValue(value, allowed) {
  const clean = String(value || "").trim();
  if (!allowed.includes(clean)) throw validationError("Некорректный фильтр статуса.");
  return clean;
}
function required(value, message, max) {
  const clean = text(value, max);
  if (!clean) throw validationError(message);
  return clean;
}
function text(value, max) {
  const clean = String(value || "").trim();
  if (clean.length > max) throw validationError("Значение слишком длинное.");
  return clean;
}
function isoDate(date) {
  return date.toISOString().slice(0, 10);
}
