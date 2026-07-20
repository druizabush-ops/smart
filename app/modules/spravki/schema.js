import { validationError } from "../../core/http/errors.js";

export const statuses = ["draft", "created", "sent_to_clinic", "in_progress", "ready", "delivered", "cancelled"];

export function parseRequest(input) {
  return {
    localId: text(input?.localId, 100), patientName: required(input?.patientName, "Укажите ФИО пациента.", 200),
    patientPhone: required(input?.patientPhone, "Укажите телефон пациента.", 80), clinicId: positiveId(input?.clinicId, "Выберите клинику."),
    serviceId: positiveId(input?.serviceId, "Выберите услугу."), comment: text(input?.comment, 2000),
    fields: input?.fields && typeof input.fields === "object" && !Array.isArray(input.fields) ? input.fields : {}, clientPaid: Boolean(input?.clientPaid)
  };
}
export function parseClinic(input) { return { id: optionalId(input?.id), name: required(input?.name, "Укажите название клиники.", 200), active: input?.active !== false }; }
export function parseService(input) {
  const clinicIds = [...new Set((Array.isArray(input?.clinicIds) ? input.clinicIds : []).map((id) => positiveId(id, "Выберите клинику.")))];
  if (!clinicIds.length) throw validationError("Выберите хотя бы одну клинику.");
  return { id: optionalId(input?.id), name: required(input?.name, "Укажите название услуги.", 200), clinicIds,
    purchasePriceMinor: money(input?.purchasePrice), salePriceMinor: money(input?.salePrice), active: input?.active !== false };
}
export function parseStatus(input) { const status = text(input?.status, 40); if (!statuses.includes(status)) throw validationError("Некорректный статус."); return status; }
export function parseMoneyAction(input) { return { clinicId: input?.clinicId ? positiveId(input.clinicId, "Выберите клинику.") : null, amountMinor: moneyRequired(input?.amount), comment: text(input?.comment, 500), occurredAt: text(input?.occurredAt, 40) || new Date().toISOString() }; }
function money(value) { const n = Number(String(value ?? 0).replace(",", ".")); if (!Number.isFinite(n) || n < 0) throw validationError("Сумма указана неверно."); return Math.round(n * 100); }
function moneyRequired(value) { const n = money(value); if (!n) throw validationError("Сумма должна быть больше нуля."); return n; }
function positiveId(value, message) { const n = Number(value); if (!Number.isInteger(n) || n <= 0) throw validationError(message); return n; }
function optionalId(value) { return value ? positiveId(value, "Некорректный идентификатор.") : null; }
function required(value, message, max) { const result = text(value, max); if (!result) throw validationError(message); return result; }
function text(value, max) { const result = String(value ?? "").trim(); if (result.length > max) throw validationError("Значение слишком длинное."); return result; }
