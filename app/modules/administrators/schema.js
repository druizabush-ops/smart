import { validationError } from "../../core/http/errors.js";

const MONTH_PATTERN = /^\d{4}-\d{2}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function parseMonth(value) {
  const month = String(value || "").trim();
  if (!MONTH_PATTERN.test(month)) throw validationError("Укажите месяц в формате ГГГГ-ММ.");
  return month;
}

export function parseDate(value) {
  const date = String(value || "").trim();
  if (!DATE_PATTERN.test(date)) throw validationError("Укажите дату в формате ГГГГ-ММ-ДД.");
  return date;
}

export function parseStaff(input) {
  const displayName = String(input.displayName || "").trim();
  const renovatioUserId = String(input.renovatioUserId || "").trim();
  const isActive = input.isActive === false || input.isActive === "false" || input.isActive === 0 ? 0 : 1;
  const scheduleColor = String(input.scheduleColor || "").trim().toLowerCase();
  if (displayName.length < 2 || displayName.length > 200) throw validationError("Имя администратора должно содержать от 2 до 200 символов.");
  if (renovatioUserId.length > 120) throw validationError("ID пользователя Renovatio слишком длинный.");
  if (!/^#[0-9a-f]{6}$/.test(scheduleColor)) throw validationError("Выберите корректный цвет администратора.");
  return { displayName, renovatioUserId, scheduleColor, isActive };
}

export function parseDaySchedule(input) {
  const date = parseDate(input.date);
  const shifts = Array.isArray(input.shifts) ? input.shifts : [];
  const seen = new Set();
  return {
    date,
    shifts: shifts.map((item) => {
      const staffId = Number(item.staffId);
      const shiftType = String(item.shiftType || "");
      const note = String(item.note || "").trim();
      if (!Number.isInteger(staffId) || staffId <= 0) throw validationError("Выберите администратора для смены.");
      if (!["full", "half"].includes(shiftType)) throw validationError("Тип смены должен быть full или half.");
      if (note.length > 500) throw validationError("Комментарий к смене слишком длинный.");
      if (seen.has(staffId)) throw validationError("Один администратор может быть указан в дне только один раз.");
      seen.add(staffId);
      return { staffId, shiftType, note };
    })
  };
}

export function parseHoliday(input) {
  const date = parseDate(input.date);
  const isHoliday = input.isHoliday === true || input.isHoliday === "true" || input.isHoliday === 1;
  const behavior = String(input.behavior || "pause");
  const note = String(input.note || "").trim();
  if (!['pause', 'consume'].includes(behavior)) throw validationError("Выберите правило обработки выходного дня.");
  if (note.length > 300) throw validationError("Комментарий к выходному слишком длинный.");
  return { date, isHoliday, behavior, note };
}

export function parseAutofill(input) {
  const month = parseMonth(input.month);
  const decisions = Array.isArray(input.holidays) ? input.holidays : [];
  const seen = new Set();
  return {
    month,
    holidays: decisions.map((item) => {
      const date = parseDate(item.date);
      const behavior = String(item.behavior || "");
      if (date.slice(0, 7) !== month) throw validationError("Выходной день не относится к выбранному месяцу.");
      if (!['pause', 'consume'].includes(behavior)) throw validationError("Для каждого выходного выберите правило заполнения.");
      if (seen.has(date)) throw validationError("Выходной день указан повторно.");
      seen.add(date);
      return { date, behavior };
    })
  };
}

export function parseAutofillSettings(input) {
  const fullShiftRunDays = Number(input.fullShiftRunDays);
  if (!Number.isInteger(fullShiftRunDays) || fullShiftRunDays < 1 || fullShiftRunDays > 7) {
    throw validationError("Количество полных смен подряд должно быть от 1 до 7.");
  }
  const halfShiftWeekdays = [...new Set((Array.isArray(input.halfShiftWeekdays) ? input.halfShiftWeekdays : []).map(Number))].sort((a, b) => a - b);
  if (!halfShiftWeekdays.length || halfShiftWeekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    throw validationError("Выберите хотя бы один день недели для коротких смен.");
  }
  const staffOrder = (Array.isArray(input.staffOrder) ? input.staffOrder : []).map(Number);
  if (staffOrder.some((id) => !Number.isInteger(id) || id <= 0) || new Set(staffOrder).size !== staffOrder.length) {
    throw validationError("Последовательность администраторов содержит некорректные значения.");
  }
  return { fullShiftRunDays, halfShiftWeekdays, staffOrder };
}

export function parsePayrollSettings(input) {
  const month = parseMonth(input.month);
  const clinicVisitPlan = positiveNumber(input.clinicVisitPlan, "План визитов");
  const clinicLabRevenuePlan = positiveNumber(input.clinicLabRevenuePlan, "План по анализам");
  const fullShiftRate = positiveNumber(input.fullShiftRate, "Стоимость полной смены");
  const halfShiftRate = positiveNumber(input.halfShiftRate, "Стоимость короткой смены");
  return { month, clinicVisitPlan, clinicLabRevenuePlan, fullShiftRate, halfShiftRate };
}

export function parsePayrollInput(input) {
  const month = parseMonth(input.month);
  const staffId = Number(input.staffId);
  if (!Number.isInteger(staffId) || staffId <= 0) throw validationError("Выберите администратора.");
  const checkedDialogs = boundedInteger(input.checkedDialogs, "Проверено диалогов", 1, 100);
  const correctDialogs = boundedInteger(input.correctDialogs, "Зачтено диалогов", 0, checkedDialogs);
  const paidVisits = nonNegativeNumber(input.paidVisits, "Оплаченные визиты");
  const labRevenue = nonNegativeNumber(input.labRevenue, "Выручка по анализам");
  const note = String(input.note || "").trim();
  if (note.length > 1000) throw validationError("Комментарий к расчету слишком длинный.");
  return {
    month,
    staffId,
    checkedDialogs,
    correctDialogs,
    criticalViolation: flag(input.criticalViolation),
    paidVisits,
    labRevenue,
    hasComplaints: flag(input.hasComplaints),
    upsellViolation: flag(input.upsellViolation),
    medicalAdviceViolation: flag(input.medicalAdviceViolation),
    dataError: flag(input.dataError),
    manipulationViolation: flag(input.manipulationViolation),
    note
  };
}

export function parseMisSettings(input) {
  const baseUrl = String(input.baseUrl || "").trim().replace(/\/+$/, "");
  const apiVersion = String(input.apiVersion || "").trim().replace(/^\/+|\/+$/g, "");
  const apiKey = String(input.apiKey || "").trim();
  if (!/^https?:\/\/.+/i.test(baseUrl)) throw validationError("Укажите корректный URL Renovatio API.");
  return {
    baseUrl,
    apiVersion,
    apiKey,
    clinicsMethod: method(input.clinicsMethod, "getClinics"),
    usersMethod: method(input.usersMethod, "getUsers"),
    appointmentsMethod: method(input.appointmentsMethod, "getAppointments"),
    paymentsMethod: method(input.paymentsMethod, "getPayments"),
    invoicesMethod: method(input.invoicesMethod, "getInvoices"),
    servicesMethod: method(input.servicesMethod, "getServices"),
    serviceCategoriesMethod: method(input.serviceCategoriesMethod, "getServiceCategories")
  };
}

function positiveNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw validationError(`${label}: укажите число больше 0.`);
  return number;
}

function nonNegativeNumber(value, label) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number < 0) throw validationError(`${label}: укажите число от 0.`);
  return number;
}

function boundedInteger(value, label, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw validationError(`${label}: укажите целое число от ${min} до ${max}.`);
  return number;
}

function flag(value) {
  return value === true || value === "true" || value === "1" || value === 1 ? 1 : 0;
}

function method(value, fallback) {
  const clean = String(value || fallback).trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]{1,80}$/.test(clean)) throw validationError("Название метода Renovatio указано некорректно.");
  return clean;
}
