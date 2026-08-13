import { validationError } from "../../core/http/errors.js";

export const workflowStatuses = ["reception", "doctor", "ready", "delivered", "cancelled"];
export const documentTypes = ["passport", "registration", "snils", "old_license", "deprivation_tests", "other"];
export const templateElementTypes = ["document", "checkbox", "text", "textarea", "single_choice", "multi_choice", "date"];
export const requiredPatientFields = ["fullName", "birthDate", "snils", "passportSeries", "passportNumber", "passportIssuedBy", "passportIssueDate", "passportDepartmentCode", "registrationAddress", "phone"];

export function parseWorkflow(input) {
  const status = text(input?.status, 40);
  if (!workflowStatuses.includes(status)) throw validationError("Некорректный статус заявки.");
  return { status, comment: text(input?.comment, 1000) };
}
export function parseReception(input) {
  const categories = [...new Set((Array.isArray(input?.categories) ? input.categories : []).map((v) => text(v, 20)).filter(Boolean))];
  const routeType = text(input?.routeType || "internal", 20);
  if (!["internal", "external"].includes(routeType)) throw validationError("Некорректный маршрут заявки.");
  return { categories, comment: text(input?.comment, 2000), documentsChecked: Boolean(input?.documentsChecked),
    routeType, routeConfirmed: Boolean(input?.routeConfirmed), partnerClinicId: routeType === "external" ? positiveOptionalInt(input?.partnerClinicId) : null,
    values: valueMap(input?.values), version: positiveOptionalInt(input?.version) };
}
export function parseAction(input) {
  return { reason: text(input?.reason, 1000), version: positiveOptionalInt(input?.version),
    reverseCharge: input?.reverseCharge === undefined ? null : Boolean(input.reverseCharge) };
}
export function parseDocument(input) {
  const type = text(input?.documentType, 80).toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,79}$/.test(type)) throw validationError("Некорректный тип документа.");
  const originalName = required(input?.originalName, "Укажите название файла.", 255);
  const mimeType = required(input?.mimeType, "Не указан тип файла.", 100);
  if (!/^(image\/(jpeg|png|heic|webp)|application\/pdf)$/.test(mimeType)) throw validationError("Разрешены JPG, PNG, WebP, HEIC и PDF.");
  const sizeBytes = Number(input?.sizeBytes || 0);
  if (!Number.isInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 10 * 1024 * 1024) throw validationError("Размер файла должен быть от 1 байта до 10 МБ.");
  const sha256 = text(input?.sha256, 64).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw validationError("Не удалось проверить целостность файла.");
  return { type, originalName, mimeType, sizeBytes, sha256 };
}
export function parseDocumentRotation(input) { return { version: positiveOptionalInt(input?.version), page: positiveOptionalInt(input?.page) }; }
export function parseDocumentPageOrder(input) {
  if (!Array.isArray(input?.pageOrder) || input.pageOrder.length < 1 || input.pageOrder.length > 100) {
    throw validationError("Некорректный порядок страниц PDF.");
  }
  const pageOrder = input.pageOrder.map((value) => positiveOptionalInt(value));
  if (pageOrder.some((value) => value === null) || new Set(pageOrder).size !== pageOrder.length) {
    throw validationError("Порядок страниц содержит повторы или некорректные номера.");
  }
  return { pageOrder, version: positiveOptionalInt(input?.version) };
}
export function parseDocumentOrder(input) {
  if (!Array.isArray(input?.documentIds) || input.documentIds.length > 100) throw validationError("Некорректный порядок документов.");
  const documentIds = input.documentIds.map((value) => positiveOptionalInt(value));
  if (documentIds.some((value) => value === null) || new Set(documentIds).size !== documentIds.length) {
    throw validationError("Список документов содержит повторы или некорректные идентификаторы.");
  }
  return { documentIds, version: positiveOptionalInt(input?.version) };
}
export function parseSync(input, settings = {}) {
  const now = settings.now === undefined ? new Date() : new Date(settings.now);
  const today = dateInTimeZone(now, settings.timezone || "Asia/Tashkent");
  const from = new Date(`${today}T12:00:00.000Z`); from.setUTCDate(from.getUTCDate() - Number(settings.syncPastDays || 30));
  const to = new Date(`${today}T12:00:00.000Z`); to.setUTCDate(to.getUTCDate() + Number(settings.syncFutureDays ?? 30));
  const dateFrom = cleanDate(input?.dateFrom) || from.toISOString().slice(0, 10);
  const dateTo = cleanDate(input?.dateTo) || to.toISOString().slice(0, 10);
  if (dateFrom > dateTo) throw validationError("Дата начала не может быть позже даты окончания.");
  return { dateFrom, dateTo };
}

function dateInTimeZone(value, timeZone) {
  if (Number.isNaN(value.getTime())) throw validationError("Некорректная текущая дата синхронизации.");
  let parts;
  try {
    parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(value).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  } catch {
    throw validationError("Некорректный часовой пояс организации.");
  }
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function parseTracking(input) {
  return { doctorIds: stringArray(input?.doctorIds, 200), serviceIds: stringArray(input?.serviceIds, 5000) };
}
export function parseTemplateDraft(input) {
  const name = required(input?.name, "Укажите название шаблона.", 200);
  const defaultRoute = text(input?.defaultRoute || "ask", 20);
  if (!["internal", "external", "ask"].includes(defaultRoute)) throw validationError("Некорректный маршрут по умолчанию.");
  const patientFields = stringArray(input?.requiredPatientFields || [], 20);
  if (patientFields.some((item) => !requiredPatientFields.includes(item))) throw validationError("В шаблоне указано неизвестное поле пациента.");
  if (!Array.isArray(input?.elements) || input.elements.length > 100) throw validationError("Некорректный список элементов шаблона.");
  const codes = new Set();
  const elements = input.elements.map((item, index) => {
    const code = text(item?.code, 80).toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(code)) throw validationError("Код элемента должен начинаться с латинской буквы и содержать только a-z, 0-9, _ или -.");
    if (codes.has(code)) throw validationError(`Код элемента «${code}» повторяется.`);
    codes.add(code);
    const type = text(item?.type, 30);
    if (!templateElementTypes.includes(type)) throw validationError("Некорректный тип элемента шаблона.");
    const label = required(item?.label, "Укажите название элемента шаблона.", 200);
    const options = type === "single_choice" || type === "multi_choice" ? stringArray(item?.options || [], 100) : [];
    if ((type === "single_choice" || type === "multi_choice") && !options.length) throw validationError(`Для поля «${label}» добавьте варианты ответа.`);
    const route = text(item?.condition?.route || "any", 20);
    if (!["any", "internal", "external"].includes(route)) throw validationError("Некорректное условие маршрута.");
    const checkboxCode = text(item?.condition?.checkboxCode || item?.condition?.code, 80).toLowerCase();
    if (checkboxCode && !/^[a-z][a-z0-9_-]{0,79}$/.test(checkboxCode)) {
      throw validationError("Некорректный код checkbox в условии шаблона.");
    }
    const documentRules = type === "document" ? {
      multiple: Boolean(item?.documentRules?.multiple),
      maxFiles: boundedInt(item?.documentRules?.maxFiles, 1, 20, item?.documentRules?.multiple ? 10 : 1),
      mimeTypes: mimeTypes(item?.documentRules?.mimeTypes),
      routes: route === "any" ? ["internal", "external"] : [route]
    } : {};
    const isRequired = Boolean(item?.isRequired);
    const receptionVisible = item?.receptionVisible !== false;
    if (isRequired && !receptionVisible) {
      throw validationError(`Обязательный элемент «${label}» должен быть виден ресепшену.`);
    }
    return { code, type, label, hint: text(item?.hint, 500), sortOrder: index * 10 + 10,
      isRequired, receptionVisible,
      doctorVisible: item?.doctorVisible !== false, partnerTextVisible: item?.partnerTextVisible !== false,
      condition: { ...(route === "any" ? {} : { route }), ...(checkboxCode ? { checkboxCode, equals: true } : {}) },
      options, documentRules };
  });
  const byCode = new Map(elements.map((element) => [element.code, element]));
  for (const element of elements) {
    const checkboxCode = element.condition?.checkboxCode;
    if (!checkboxCode) continue;
    const checkbox = byCode.get(checkboxCode);
    if (!checkbox || checkbox.type !== "checkbox") {
      throw validationError(`Условие элемента «${element.label}» должно ссылаться на существующий checkbox.`);
    }
    if (checkbox.code === element.code || checkbox.condition?.checkboxCode) {
      throw validationError(`Условие элемента «${element.label}» должно быть одноуровневым.`);
    }
  }
  return { name, defaultRoute, requiredPatientFields: patientFields, elements, version: positiveOptionalInt(input?.version) };
}
export function parsePartner(input) { return { id: positiveOptionalInt(input?.id), name: required(input?.name,"Укажите название клиники.",200),
  active: input?.active !== false, contactName: text(input?.contactName,200), phone: text(input?.phone,40), comment: text(input?.comment,1000) }; }
export function parsePartnerTariff(input) { const amountMinor=Number(input?.amountMinor);if(!Number.isInteger(amountMinor)||amountMinor<0||amountMinor>100_000_000)throw validationError("Некорректный тариф.");return{externalServiceId:required(input?.externalServiceId,"Выберите услугу.",120),amountMinor}; }
export function parsePartnerPayment(input) { const amountMinor=Number(input?.amountMinor);if(!Number.isInteger(amountMinor)||amountMinor<1||amountMinor>100_000_000)throw validationError("Некорректная сумма платежа.");const occurredAt=text(input?.occurredAt,30)||new Date().toISOString();if(Number.isNaN(Date.parse(occurredAt)))throw validationError("Некорректная дата платежа.");return{amountMinor,occurredAt:new Date(occurredAt).toISOString(),comment:text(input?.comment,1000)}; }
export function parsePartnerReversal(input) { return { reason: required(input?.reason,"Укажите причину сторно.",1000) }; }
export function parsePrintAction(input) { return { ...parseAction(input), printProfileId: positiveOptionalInt(input?.printProfileId) }; }
export function parsePrintProfileCreate(input) { return { sourceProfileId: positiveOptionalInt(input?.sourceProfileId),
  name: required(input?.name,"Укажите название печатного профиля.",200) }; }
export function parsePrintProfile(input) {
  if (!Array.isArray(input?.fields) || input.fields.length < 1 || input.fields.length > 100) {
    throw validationError("Печатный профиль должен содержать от 1 до 100 полей.");
  }
  const paperWidthMm = boundedNumber(input?.paperWidthMm,100,400,"Ширина бумаги");
  const paperHeightMm = boundedNumber(input?.paperHeightMm,100,400,"Высота бумаги");
  const orientation = text(input?.orientation || "portrait",20).toLowerCase();
  if (!["portrait","landscape"].includes(orientation)) throw validationError("Некорректная ориентация бумаги.");
  const pageWidthMm = orientation === "landscape" ? Math.max(paperWidthMm,paperHeightMm) : Math.min(paperWidthMm,paperHeightMm);
  const pageHeightMm = orientation === "landscape" ? Math.min(paperWidthMm,paperHeightMm) : Math.max(paperWidthMm,paperHeightMm);
  const codes = new Set();
  const fields = input.fields.map((field) => {
    const code = text(field?.code, 80).toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(code) || codes.has(code)) throw validationError("Коды печатных полей должны быть уникальными.");
    codes.add(code);
    const source = text(field?.source, 100);
    if (!/^(fio|birthDay|birthMonth|birthYear|subject|district|city|locality|street|house|building|corpus|apartment|room|addressText|categories|template\.[a-z][a-z0-9_-]{0,79})$/.test(source)) {
      throw validationError(`Некорректный источник печатного поля «${code}».`);
    }
    const alignment = text(field?.alignment || "left", 10);
    if (!["left", "center", "right"].includes(alignment)) throw validationError("Некорректное выравнивание печатного поля.");
    const fontFamily = text(field?.fontFamily || "arial", 30).toLowerCase();
    if (!["arial", "arial_narrow"].includes(fontFamily)) throw validationError("Некорректная гарнитура печатного поля.");
    const side = text(field?.side || "front", 10);
    if (!["front", "back"].includes(side)) throw validationError("Некорректная сторона печатного поля.");
    const renderMode = text(field?.renderMode || "text", 30);
    if (!["text", "category_grid"].includes(renderMode)) throw validationError("Некорректный способ печати поля.");
    return { code, label: required(field?.label,"Укажите название печатного поля.",120), source,
      prefix: text(field?.prefix,80), xMm: boundedNumber(field?.xMm,0,pageWidthMm,"Координата X"),
      topMm: boundedNumber(field?.topMm,0,pageHeightMm,"Координата Y"), widthMm: boundedNumber(field?.widthMm,1,400,"Ширина поля"),
      fontFamily, fontSize: boundedNumber(field?.fontSize,4,24,"Размер шрифта"), bold: Boolean(field?.bold),
      alignment, side, renderMode, active: field?.active !== false };
  });
  return { name: required(input?.name,"Укажите название печатного профиля.",200),
    paperWidthMm, paperHeightMm, orientation,
    formWidthMm: boundedNumber(input?.formWidthMm,100,400,"Ширина бланка"),
    formHeightMm: boundedNumber(input?.formHeightMm,100,400,"Высота бланка"),
    offsetXmm: boundedNumber(input?.offsetXmm,-30,30,"Общее смещение X"),
    offsetYmm: boundedNumber(input?.offsetYmm,-30,30,"Общее смещение Y"),
    printerName: text(input?.printerName || "HP LaserJet Pro M402dn",200),
    printerOffsetXmm: boundedNumber(input?.printerOffsetXmm ?? 0,-30,30,"Поправка принтера X"),
    printerOffsetYmm: boundedNumber(input?.printerOffsetYmm ?? 0,-30,30,"Поправка принтера Y"),
    layoutMode: "a5_duplex", calibrationRevision: 2, copyCount: boundedInt(input?.copyCount,1,2,2),
    backgroundPrinted: Boolean(input?.backgroundPrinted), fields, serviceIds: stringArray(input?.serviceIds || [],5000),
    version: positiveOptionalInt(input?.version) };
}
function cleanDate(value) { const v=text(value,10); if(v&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw validationError("Некорректная дата."); return v; }
function stringArray(value, maxItems) {
  if (!Array.isArray(value)) throw validationError("Ожидался список значений.");
  if (value.length > maxItems) throw validationError("В списке слишком много значений.");
  return [...new Set(value.map((item) => text(item, 120)).filter(Boolean))];
}
function mimeTypes(value) {
  const allowed = ["image/jpeg", "image/png", "image/webp", "image/heic", "application/pdf"];
  if (Array.isArray(value) && value.length === 0) throw validationError("Для документа выберите хотя бы один допустимый формат.");
  const items = Array.isArray(value) ? stringArray(value, allowed.length) : allowed;
  if (items.some((item) => !allowed.includes(item))) throw validationError("В шаблоне указан неподдерживаемый формат документа.");
  return items;
}
function boundedInt(value, min, max, fallback) { const number=Number(value??fallback);if(!Number.isInteger(number)||number<min||number>max)throw validationError("Некорректное числовое значение шаблона.");return number; }
function boundedNumber(value,min,max,label){const number=Number(value);if(!Number.isFinite(number)||number<min||number>max)throw validationError(`${label}: допустимо от ${min} до ${max}.`);return Math.round(number*100)/100;}
function positiveOptionalInt(value) { if(value===undefined||value===null||value==="")return null;const result=Number(value);if(!Number.isInteger(result)||result<1)throw validationError("Некорректная версия заявки.");return result; }
function valueMap(value) {
  if (value === undefined || value === null) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw validationError("Некорректные значения шаблона.");
  const entries = Object.entries(value);
  if (entries.length > 200) throw validationError("Слишком много значений шаблона.");
  const result = {};
  for (const [code, item] of entries) {
    if (!/^[a-z][a-z0-9_-]{0,79}$/.test(code)) throw validationError("Некорректный код поля шаблона.");
    if (Array.isArray(item)) {
      if (item.length > 100) throw validationError("Слишком много выбранных значений.");
      result[code] = item.map((entry) => text(entry, 500));
    } else if (typeof item === "boolean" || item === null) result[code] = item;
    else result[code] = text(item, 5000);
  }
  return result;
}
function required(value,message,max){const result=text(value,max);if(!result)throw validationError(message);return result;}
function text(value,max){const result=String(value??"").trim();if(result.length>max)throw validationError("Значение слишком длинное.");return result;}
