import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";

const MM = 72 / 25.4;
const PAGE_WIDTH_MM = 148;
const PAGE_HEIGHT_MM = 210;
const months = ["января","февраля","марта","апреля","мая","июня","июля","августа","сентября","октября","ноября","декабря"];
const officialCategories = ["A","B","C","D","BE","CE","DE","Tm","Tb","M","A1","B1","C1","D1","C1E","D1E"];
const defaultFields = Object.freeze([
  { code: "fio", label: "ФИО", source: "fio", side: "front", xMm: 65, topMm: 69.3, fontSize: 6.5, bold: true, widthMm: 74, alignment: "left", active: true },
  { code: "birth_day", label: "День рождения", source: "birthDay", side: "front", xMm: 41, topMm: 77.5, fontSize: 6.8, bold: true, widthMm: 14, alignment: "left", active: true },
  { code: "birth_month", label: "Месяц рождения", source: "birthMonth", side: "front", xMm: 67, topMm: 77.5, fontSize: 6.8, bold: true, widthMm: 28, alignment: "left", active: true },
  { code: "birth_year", label: "Год рождения", source: "birthYear", side: "front", xMm: 110, topMm: 77.5, fontSize: 6.8, bold: true, widthMm: 25, alignment: "left", active: true },
  { code: "subject", label: "Субъект РФ", source: "subject", side: "front", xMm: 54, topMm: 85.5, fontSize: 6.3, bold: true, widthMm: 40, alignment: "left", active: true },
  { code: "district", label: "Район", source: "district", side: "front", xMm: 105, topMm: 85.5, fontSize: 6.3, bold: true, widthMm: 35, alignment: "left", active: true },
  { code: "city", label: "Город", source: "city", side: "front", xMm: 20, topMm: 90, fontSize: 6.3, bold: true, widthMm: 45, alignment: "left", active: true },
  { code: "locality", label: "Населённый пункт", source: "locality", side: "front", xMm: 95, topMm: 90, fontSize: 6.3, bold: true, widthMm: 45, alignment: "left", active: true },
  { code: "street", label: "Улица", source: "street", side: "front", xMm: 20, topMm: 94.5, fontSize: 6.3, bold: true, widthMm: 73, alignment: "left", active: true },
  { code: "house", label: "Дом", source: "house", side: "front", xMm: 100, topMm: 94.5, fontSize: 6.3, bold: true, widthMm: 13, alignment: "left", active: true },
  { code: "building", label: "Строение", source: "building", side: "front", xMm: 128, topMm: 94.5, fontSize: 6.3, bold: true, widthMm: 13, alignment: "left", active: true },
  { code: "corpus", label: "Корпус", source: "corpus", side: "front", xMm: 20, topMm: 99, fontSize: 6.3, bold: true, widthMm: 27, alignment: "left", active: true },
  { code: "apartment", label: "Квартира", source: "apartment", side: "front", xMm: 60, topMm: 99, fontSize: 6.3, bold: true, widthMm: 35, alignment: "left", active: true },
  { code: "room", label: "Комната", source: "room", side: "front", xMm: 116, topMm: 99, fontSize: 6.3, bold: true, widthMm: 24, alignment: "left", active: true },
  { code: "address_text", label: "Адрес одной строкой", source: "addressText", side: "front", xMm: 20, topMm: 90, fontSize: 5.8, bold: true, widthMm: 120, alignment: "left", active: true },
  { code: "categories", label: "Категории (V/Z)", source: "categories", side: "back", renderMode: "category_grid",
    prefix: "", xMm: 10.8, topMm: 56.8, fontSize: 7, bold: true, widthMm: 126, alignment: "center", active: true }
]);

export function generateDriverCertificatePdf(filePath, snapshot, profile = {}, options = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  return new Promise((resolve, reject) => {
    const { widthMm: pageWidthMm, heightMm: pageHeightMm } = pageDimensionsMm(profile);
    const document = new PDFDocument({ autoFirstPage: true, size: [pageWidthMm * MM, pageHeightMm * MM],
      margin: 0, compress: true, info: { Title: `Справка ${snapshot.requestNumber || ""}`,
        Author: "SMART PO", Subject: "Медицинское заключение 003-В/у" } });
    const output = fs.createWriteStream(filePath, { flags: "wx", mode: 0o600 });
    output.on("error", reject);
    output.on("finish", () => resolve(filePath));
    document.on("error", reject);
    document.pipe(output);
    const fonts = fontPaths();
    document.registerFont("SmartArial", fonts.regular);
    document.registerFont("SmartArialBold", fonts.bold);
    document.registerFont("SmartArialNarrow", fonts.narrowRegular);
    document.registerFont("SmartArialNarrowBold", fonts.narrowBold);
    const patient = snapshot.patient || {};
    const birth = parseBirthDate(patient.birthDate);
    const address = patient.registrationAddress || {};
    const values = snapshot.values || {};
    const data = {
      fio: patient.fullName || "",
      birthDay: birth.day,
      birthMonth: birth.month,
      birthYear: birth.year,
      subject: first(address.region, address.subject, address.state),
      district: first(address.district, address.area),
      city: first(address.city),
      locality: first(address.locality, address.settlement, address.village),
      street: first(address.street),
      house: first(address.house),
      building: first(address.building),
      corpus: first(address.corpus),
      apartment: first(address.flat, address.apartment),
      room: first(address.room),
      addressText: Object.values(address).some(Boolean) ? "" : patient.registrationAddressText || "",
      categories: Array.isArray(values.driver_categories) ? values.driver_categories.join(", ") : "",
      templateValues: values
    };
    const hasBack = (profile.fields || defaultFields).some((field) => field.active !== false && field.side === "back");
    const copyCount = Number(profile.copyCount || 2) === 1 ? 1 : 2;
    for (let copy = 0; copy < copyCount; copy += 1) {
      if (copy > 0) document.addPage({ size: [pageWidthMm * MM, pageHeightMm * MM], margin: 0 });
      drawCalibrationBackground(document, profile, "front", options);
      drawSide(document, data, profile, "front");
      if (hasBack) {
        document.addPage({ size: [pageWidthMm * MM, pageHeightMm * MM], margin: 0 });
        drawCalibrationBackground(document, profile, "back", options);
        drawSide(document, data, profile, "back");
      }
    }
    document.end();
  });
}

function drawCalibrationBackground(document, profile, side, options) {
  if (!options.includeCalibrationBackground) return;
  const file = side === "back" ? profile.backgroundBackFile : profile.backgroundFrontFile;
  if (!file || !fs.existsSync(file)) return;
  const page = pageDimensionsMm(profile);
  document.image(file, 0, 0, { width: page.widthMm * MM, height: page.heightMm * MM });
}

export function driverPrintProfile(overrides = {}) {
  const defaults = new Map(defaultFields.map((field) => [field.code, field]));
  const migrateLegacyLayout = overrides.layoutMode !== "a5_duplex" || Number(overrides.calibrationRevision || 0) < 2;
  const orientation = ["portrait", "landscape"].includes(String(overrides.orientation)) ? String(overrides.orientation) : "portrait";
  const paperWidthMm = finiteDimension(overrides.paperWidthMm, PAGE_WIDTH_MM);
  const paperHeightMm = finiteDimension(overrides.paperHeightMm, PAGE_HEIGHT_MM);
  const formWidthMm = migrateLegacyLayout ? PAGE_WIDTH_MM : finiteDimension(overrides.formWidthMm, PAGE_WIDTH_MM);
  const formHeightMm = migrateLegacyLayout ? PAGE_HEIGHT_MM : finiteDimension(overrides.formHeightMm, PAGE_HEIGHT_MM);
  const fields = Array.isArray(overrides.fields) && overrides.fields.length
    ? overrides.fields.map((field) => ({ ...(defaults.get(field.code) || {}), ...field,
      ...(migrateLegacyLayout && defaults.has(field.code) ? defaults.get(field.code) : {}),
      side: field.side || defaults.get(field.code)?.side || "front",
      fontFamily: field.fontFamily || defaults.get(field.code)?.fontFamily || "arial",
      renderMode: field.renderMode || defaults.get(field.code)?.renderMode || "text" }))
    : defaultFields.map((item) => ({ ...item }));
  return { ...overrides, id: overrides.id || "form003_hp_m402dn_a5_v1",
    name: overrides.name || "003-В/у · HP LaserJet Pro M402dn · A5 (лицо/оборот)",
    paperWidthMm, paperHeightMm, formWidthMm, formHeightMm, orientation,
    layoutMode: "a5_duplex", calibrationRevision: 2,
    copyCount: Number(overrides.copyCount || 2) === 1 ? 1 : 2,
    offsetXmm: Number(overrides.offsetXmm || 0), offsetYmm: Number(overrides.offsetYmm || 0),
    printerName: String(overrides.printerName || "HP LaserJet Pro M402dn"),
    printerOffsetXmm: Number(overrides.printerOffsetXmm || 0), printerOffsetYmm: Number(overrides.printerOffsetYmm || 0),
    backgroundPrinted: false, fields, version: Number(overrides.version || 1) };
}

function drawSide(document, data, profile, side) {
  for (const field of profile.fields || defaultFields) {
    if (field.active === false || (field.side || "front") !== side) continue;
    const raw = String(field.source || "").startsWith("template.")
      ? data.templateValues?.[String(field.source).slice("template.".length)] : data[field.source || field.code];
    const normalized = Array.isArray(raw) ? raw.join(", ") : raw;
    const value = normalized ? `${field.prefix || ""}${normalized}` : "";
    if (field.renderMode === "category_grid" || field.source === "categories" && side === "back") {
      drawCategoryGrid(document, Array.isArray(raw) ? raw : data.categories ? String(data.categories).split(",") : [], field, profile);
    } else drawText(document, value, field, profile);
  }
}

function drawText(document, value, field, profile) {
  if (!String(value || "").trim()) return;
  const x = (Number(field.xMm) + combinedOffset(profile, "X")) * MM;
  const y = (Number(field.topMm) + combinedOffset(profile, "Y")) * MM;
  document.font(fontName(field)).fontSize(Number(field.fontSize || 6.5)).fillColor("#111111");
  document.text(String(value), x, y, { lineBreak: false, width: Number(field.widthMm || 92) * MM,
    height: 8 * MM, align: field.alignment || "left" });
}

function drawCategoryGrid(document, selectedValues, field, profile) {
  const selected = new Set((selectedValues || []).map((value) => String(value).trim().toLocaleUpperCase("ru-RU")));
  const startX = Number(field.xMm) + combinedOffset(profile, "X");
  const y = (Number(field.topMm) + combinedOffset(profile, "Y")) * MM;
  const step = Number(field.widthMm || 126) / (officialCategories.length - 1);
  document.font(fontName(field)).fontSize(Number(field.fontSize || 7)).fillColor("#111111");
  officialCategories.forEach((category, index) => {
    const marker = selected.has(category.toLocaleUpperCase("ru-RU")) ? "V" : "Z";
    document.text(marker, (startX + index * step - 2.6) * MM, y, { lineBreak: false, width: 5.2 * MM, align: "center" });
  });
}

function parseBirthDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ""));
  return match ? { day: match[3], month: months[Number(match[2]) - 1], year: match[1] } : { day: "", month: "", year: "" };
}

function fontPaths() {
  const candidates = [
    ["/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"],
    ["/Library/Fonts/Arial.ttf", "/Library/Fonts/Arial Bold.ttf"],
    ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]
  ];
  const match = candidates.find(([regular, bold]) => fs.existsSync(regular) && fs.existsSync(bold));
  if (!match) throw new Error("Не найден шрифт с поддержкой кириллицы для печати справки.");
  const narrowCandidates = [
    ["/System/Library/Fonts/Supplemental/Arial Narrow.ttf", "/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf"],
    ["/Library/Fonts/Arial Narrow.ttf", "/Library/Fonts/Arial Narrow Bold.ttf"]
  ];
  const narrow = narrowCandidates.find(([regular, bold]) => fs.existsSync(regular) && fs.existsSync(bold)) || match;
  return { regular: match[0], bold: match[1], narrowRegular: narrow[0], narrowBold: narrow[1] };
}

function combinedOffset(profile, axis) {
  return Number(profile[`offset${axis}mm`] || 0) + Number(profile[`printerOffset${axis}mm`] || 0);
}

function fontName(field) {
  const narrow = field.fontFamily === "arial_narrow";
  return narrow ? field.bold ? "SmartArialNarrowBold" : "SmartArialNarrow"
    : field.bold ? "SmartArialBold" : "SmartArial";
}

function pageDimensionsMm(profile) {
  const width = finiteDimension(profile.paperWidthMm, PAGE_WIDTH_MM);
  const height = finiteDimension(profile.paperHeightMm, PAGE_HEIGHT_MM);
  return profile.orientation === "landscape"
    ? { widthMm: Math.max(width, height), heightMm: Math.min(width, height) }
    : { widthMm: Math.min(width, height), heightMm: Math.max(width, height) };
}

function finiteDimension(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function first(...values) { return values.map((value) => String(value || "").trim()).find(Boolean) || ""; }
