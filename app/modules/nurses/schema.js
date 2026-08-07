import { validationError } from "../../core/http/errors.js";

const MONTH = /^\d{4}-\d{2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function month(value) { const v = String(value || "").trim(); if (!MONTH.test(v)) throw validationError("Укажите месяц в формате ГГГГ-ММ."); return v; }
export function date(value) { const v = String(value || "").trim(); if (!DATE.test(v)) throw validationError("Укажите дату в формате ГГГГ-ММ-ДД."); return v; }
const number = (value, label, max = 100000) => { const v = Number(value); if (!Number.isFinite(v) || v < 0 || v > max) throw validationError(`${label}: укажите число от 0 до ${max}.`); return v; };
const id = (value, label = "Медсестра") => { const v = Number(value); if (!Number.isInteger(v) || v <= 0) throw validationError(`${label}: выберите сотрудника.`); return v; };

export function staff(input) {
  const displayName = String(input.displayName || "").trim();
  if (displayName.length < 2 || displayName.length > 200) throw validationError("ФИО должно содержать от 2 до 200 символов.");
  const employmentType = String(input.employmentType || "staff");
  if (!["staff", "visiting"].includes(employmentType)) throw validationError("Некорректный тип занятости.");
  const scheduleColor = String(input.scheduleColor || "").toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(scheduleColor)) throw validationError("Выберите корректный цвет.");
  const rotationOrder = input.rotationOrder === "" || input.rotationOrder == null ? null : Number(input.rotationOrder);
  if (rotationOrder !== null && (!Number.isInteger(rotationOrder) || rotationOrder < 1 || rotationOrder > 2)) throw validationError("В цикле 2/2 можно выбрать только первую или вторую медсестру.");
  return { displayName, employmentType, scheduleColor, rotationOrder, isActive: input.isActive === false ? 0 : 1 };
}
export function staffBatch(input) {
  const items = Array.isArray(input.staff) ? input.staff : [];
  if (!items.length) throw validationError("Нет данных медсестёр для сохранения.");
  const ids = new Set(), rotations = new Set();
  return items.map((item) => {
    const staffId = id(item.id);
    if (ids.has(staffId)) throw validationError("Медсестра указана повторно.");
    ids.add(staffId);
    const value = staff(item);
    if (value.rotationOrder && rotations.has(value.rotationOrder)) throw validationError("Первая и вторая позиции цикла 2/2 должны принадлежать разным медсёстрам.");
    if (value.rotationOrder) rotations.add(value.rotationOrder);
    return { id: staffId, ...value };
  });
}
export function daySchedule(input) {
  const seen = new Set();
  const shifts = Array.isArray(input.shifts) ? input.shifts : (Array.isArray(input.staffIds) ? input.staffIds.map((staffId) => ({ staffId, startTime: "07:00", endTime: "19:00" })) : []);
  if (shifts.length > 2) throw validationError("В процедурном кабинете одновременно можно указать не более двух медсестёр.");
  const parsed = shifts.map((item) => {
    const staffId = id(item.staffId); if (seen.has(staffId)) throw validationError("Медсестра указана повторно."); seen.add(staffId);
    const startTime = time(item.startTime || "07:00"), endTime = time(item.endTime || "19:00");
    if (toMinutes(startTime) < 420 || toMinutes(endTime) > 1140 || toMinutes(startTime) >= toMinutes(endTime)) throw validationError("Время смены должно находиться внутри рабочего дня 07:00–19:00.");
    return { staffId, startTime, endTime };
  }).sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
  if (parsed.length === 2 && (parsed[0].startTime !== "07:00" || parsed[1].endTime !== "19:00" || parsed[0].endTime !== parsed[1].startTime)) {
    throw validationError("При передаче смены первая медсестра работает с 07:00 до времени передачи, вторая — до 19:00.");
  }
  return { date: date(input.date), shifts: parsed, note: String(input.note || "").trim().slice(0, 500) };
}
export function holiday(input) {
  const behavior = String(input.behavior || "pause");
  if (!["pause", "consume"].includes(behavior)) throw validationError("Выберите, нужно ли смещать график.");
  return { date: date(input.date), isHoliday: input.isHoliday !== false, behavior, note: String(input.note || "").trim().slice(0, 300) };
}
export function assignment(input) {
  const doctorId = String(input.doctorId || "").trim();
  if (!doctorId || doctorId.length > 120) throw validationError("Выберите стоматолога.");
  const manualHours = input.manualHours === "" || input.manualHours == null ? null : number(input.manualHours, "Часы", 24);
  const payMode = String(input.payMode || "hourly");
  if (!["hourly", "fixed"].includes(payMode)) throw validationError("Выберите корректный способ оплаты стоматологического дня.");
  return { date: date(input.date), doctorId, doctorName: String(input.doctorName || "").trim().slice(0, 200), staffId: id(input.staffId),
    cabinetOrder: Number(input.cabinetOrder) === 2 ? 2 : 1, manualHours, payMode, note: String(input.note || "").trim().slice(0, 500) };
}
export function settings(input) {
  const names = (Array.isArray(input.dentistNames) ? input.dentistNames : String(input.dentistNames || "").split("\n")).map(String).map((v) => v.trim()).filter(Boolean);
  if (!names.length) throw validationError("Укажите хотя бы одного стоматолога.");
  return {
    procedureShiftRate: number(input.procedureShiftRate, "Смена процедурного кабинета"),
    assistantStaffRate: number(input.assistantStaffRate, "Ставка штатной медсестры"),
    assistantVisitingRate: number(input.assistantVisitingRate, "Ставка приходящей медсестры"),
    assistantProcedureRate: number(input.assistantProcedureRate, "Ставка при совмещении"),
    assistantProcedureOverlapEnabled: input.assistantProcedureOverlapEnabled === undefined || input.assistantProcedureOverlapEnabled === true || input.assistantProcedureOverlapEnabled === "on" || input.assistantProcedureOverlapEnabled === 1 || input.assistantProcedureOverlapEnabled === "1" ? 1 : 0,
    instrumentHours: number(input.instrumentHours, "Обработка инструментов", 4),
    assistantFixedDayEnabled: input.assistantFixedDayEnabled === true || input.assistantFixedDayEnabled === "on" || input.assistantFixedDayEnabled === 1 || input.assistantFixedDayEnabled === "1" ? 1 : 0,
    assistantFixedDayRate: number(input.assistantFixedDayRate, "Фикса за стоматологический день"),
    manipulationRates: { im: number(input.manipulationRates?.im, "В/м инъекция"), iv: number(input.manipulationRates?.iv, "В/в инъекция"),
      drip: number(input.manipulationRates?.drip, "В/в капельница"), sc: number(input.manipulationRates?.sc, "Подкожная инъекция") },
    dentistNames: names
  };
}
function time(value) { const v=String(value||"").trim(); if(!/^\d{2}:\d{2}$/.test(v)||toMinutes(v)===null) throw validationError("Укажите корректное время."); return v; }
function toMinutes(value) { const [h,m]=String(value).split(":").map(Number); return Number.isInteger(h)&&Number.isInteger(m)&&h>=0&&h<=23&&m>=0&&m<=59?h*60+m:null; }
