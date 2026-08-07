import { validationError } from "../../core/http/errors.js";

export const workflowStatuses = ["reception", "doctor", "ready", "delivered", "cancelled"];
export const documentTypes = ["passport", "registration", "snils", "old_license", "deprivation_tests", "other"];

export function parseWorkflow(input) {
  const status = text(input?.status, 40);
  if (!workflowStatuses.includes(status)) throw validationError("Некорректный статус заявки.");
  return { status, comment: text(input?.comment, 1000) };
}
export function parseReception(input) {
  const categories = [...new Set((Array.isArray(input?.categories) ? input.categories : []).map((v) => text(v, 20)).filter(Boolean))];
  return { categories, comment: text(input?.comment, 2000) };
}
export function parseDocument(input) {
  const type = text(input?.documentType, 40);
  if (!documentTypes.includes(type)) throw validationError("Некорректный тип документа.");
  const originalName = required(input?.originalName, "Укажите название файла.", 255);
  const mimeType = required(input?.mimeType, "Не указан тип файла.", 100);
  if (!/^(image\/(jpeg|png|heic)|application\/pdf)$/.test(mimeType)) throw validationError("Разрешены JPG, PNG, HEIC и PDF.");
  const content = String(input?.contentBase64 || "").replace(/^data:[^;]+;base64,/, "");
  let buffer;
  try { buffer = Buffer.from(content, "base64"); } catch { throw validationError("Файл повреждён."); }
  if (!buffer.length || buffer.length > 10 * 1024 * 1024) throw validationError("Размер файла должен быть от 1 байта до 10 МБ.");
  return { type, originalName, mimeType, buffer };
}
export function parseSync(input) {
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(); from.setDate(from.getDate() - 30);
  return { dateFrom: cleanDate(input?.dateFrom) || from.toISOString().slice(0, 10), dateTo: cleanDate(input?.dateTo) || today };
}
function cleanDate(value) { const v=text(value,10); if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw validationError("Некорректная дата."); return v; }
function required(value,message,max){const result=text(value,max);if(!result)throw validationError(message);return result;}
function text(value,max){const result=String(value??"").trim();if(result.length>max)throw validationError("Значение слишком длинное.");return result;}
