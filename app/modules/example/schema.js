import { validationError } from "../../core/http/errors.js";

export function parseItem(input) {
  const title = String(input.title || "").trim();
  const note = String(input.note || "").trim();
  if (title.length < 2 || title.length > 120) throw validationError("Название должно содержать от 2 до 120 символов.");
  if (note.length > 2000) throw validationError("Примечание слишком длинное.");
  return { title, note };
}
