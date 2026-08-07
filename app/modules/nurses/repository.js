import { sqlNow } from "../../core/storage/database.js";

export class NursesRepository {
  constructor(storage) { this.storage = storage; }
  seed() {
    this.storage.prepare(`INSERT OR IGNORE INTO nurses_settings(id, updated_at) VALUES (1, ?)`).run(sqlNow());
  }
  listStaff() { return this.storage.prepare(`SELECT id, display_name AS displayName, employment_type AS employmentType,
    schedule_color AS scheduleColor, rotation_order AS rotationOrder, is_active AS isActive FROM nurses_staff ORDER BY employment_type, COALESCE(rotation_order, 99), display_name`).all(); }
  getStaff(id) { return this.storage.prepare("SELECT id, employment_type AS employmentType, rotation_order AS rotationOrder FROM nurses_staff WHERE id = ?").get(id); }
  addStaff(value, actor) { const now = sqlNow(); return this.storage.prepare(`INSERT INTO nurses_staff(display_name, employment_type, schedule_color, rotation_order, is_active, created_at, updated_at, updated_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(value.displayName, value.employmentType, value.scheduleColor, value.rotationOrder, value.isActive, now, now, actor).lastInsertRowid; }
  updateStaff(id, value, actor, tx = this.storage) { return tx.prepare(`UPDATE nurses_staff SET display_name=?, employment_type=?, schedule_color=?, rotation_order=?, is_active=?, updated_at=?, updated_by_user_id=? WHERE id=?`)
    .run(value.displayName, value.employmentType, value.scheduleColor, value.rotationOrder, value.isActive, sqlNow(), actor, id).changes; }
  staffAtRotation(rotationOrder, excludedId, tx = this.storage) {
    return tx.prepare("SELECT id FROM nurses_staff WHERE rotation_order = ? AND id <> ? LIMIT 1").get(rotationOrder, excludedId);
  }
  setRotation(id, rotationOrder, actor, tx = this.storage) {
    tx.prepare("UPDATE nurses_staff SET rotation_order = ?, updated_at = ?, updated_by_user_id = ? WHERE id = ?")
      .run(rotationOrder, sqlNow(), actor, id);
  }
  shifts(month) { return this.storage.prepare(`SELECT work_date AS workDate, staff_id AS staffId, start_time AS startTime, end_time AS endTime, note FROM nurses_procedure_shifts WHERE work_date >= ? AND work_date < ? ORDER BY work_date, start_time, staff_id`).all(`${month}-01`, nextMonth(month)); }
  holidays(month) { return this.storage.prepare(`SELECT work_date AS workDate, behavior, note FROM nurses_schedule_holidays
    WHERE work_date >= ? AND work_date < ? ORDER BY work_date`).all(`${month}-01`, nextMonth(month)); }
  setHoliday(value, actor, tx = this.storage) {
    if (!value.isHoliday) { tx.prepare("DELETE FROM nurses_schedule_holidays WHERE work_date = ?").run(value.date); return; }
    const now=sqlNow(); tx.prepare(`INSERT INTO nurses_schedule_holidays(work_date,behavior,note,created_at,updated_at,updated_by_user_id)
      VALUES(?,?,?,?,?,?) ON CONFLICT(work_date) DO UPDATE SET behavior=excluded.behavior,note=excluded.note,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id`)
      .run(value.date,value.behavior,value.note,now,now,actor);
  }
  replaceDay(date, shifts, note, actor, tx = this.storage) {
    tx.prepare("DELETE FROM nurses_procedure_shifts WHERE work_date=?").run(date); const now = sqlNow();
    const insert = tx.prepare("INSERT INTO nurses_procedure_shifts(work_date,staff_id,note,created_at,updated_at,updated_by_user_id,start_time,end_time) VALUES(?,?,?,?,?,?,?,?)");
    shifts.forEach((shift) => insert.run(date, shift.staffId, note, now, now, actor, shift.startTime, shift.endTime));
  }
  replaceMonth(month, rows, actor, tx = this.storage) {
    tx.prepare("DELETE FROM nurses_procedure_shifts WHERE work_date >= ? AND work_date < ?").run(`${month}-01`, nextMonth(month)); const now = sqlNow();
    const insert = tx.prepare("INSERT INTO nurses_procedure_shifts(work_date,staff_id,note,created_at,updated_at,updated_by_user_id,start_time,end_time) VALUES(?,?,?,?,?,?,?,?)");
    rows.forEach((row) => insert.run(row.date, row.staffId, "", now, now, actor, "07:00", "19:00"));
  }
  recentPrimaryShifts(beforeDate) {
    return this.storage.prepare(`SELECT p.work_date AS workDate, p.staff_id AS staffId FROM nurses_procedure_shifts p
      WHERE p.work_date < ? AND p.start_time = '07:00'
      ORDER BY p.work_date DESC LIMIT 4`).all(beforeDate);
  }
  consumedHolidaysAfter(date, beforeDate) {
    return Number(this.storage.prepare(`SELECT COUNT(*) AS count FROM nurses_schedule_holidays
      WHERE work_date > ? AND work_date < ? AND behavior = 'consume'`).get(date, beforeDate)?.count || 0);
  }
  assignments(month) { return this.storage.prepare(`SELECT work_date AS workDate, doctor_id AS doctorId, doctor_name AS doctorName, staff_id AS staffId,
    cabinet_order AS cabinetOrder, manual_hours AS manualHours, pay_mode AS payMode, fixed_pay_amount AS fixedPayAmount,
    note FROM nurses_assistant_assignments WHERE work_date >= ? AND work_date < ? ORDER BY work_date, doctor_name`).all(`${month}-01`, nextMonth(month)); }
  fixedPayForDate(date) { const row=this.storage.prepare(`SELECT fixed_pay_amount AS amount FROM nurses_assistant_assignments
    WHERE work_date=? AND pay_mode='fixed' AND fixed_pay_amount IS NOT NULL ORDER BY doctor_id LIMIT 1`).get(date); return row ? Number(row.amount) : null; }
  upsertAssignment(v, actor) { const now = sqlNow(); this.storage.prepare(`INSERT INTO nurses_assistant_assignments(work_date,doctor_id,doctor_name,staff_id,cabinet_order,manual_hours,pay_mode,fixed_pay_amount,note,created_at,updated_at,updated_by_user_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(work_date,doctor_id) DO UPDATE SET doctor_name=excluded.doctor_name,staff_id=excluded.staff_id,cabinet_order=excluded.cabinet_order,manual_hours=excluded.manual_hours,pay_mode=excluded.pay_mode,fixed_pay_amount=excluded.fixed_pay_amount,note=excluded.note,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id`)
    .run(v.date,v.doctorId,v.doctorName,v.staffId,v.cabinetOrder,v.manualHours,v.payMode,v.fixedPayAmount,v.note,now,now,actor); }
  deleteAssignment(date, doctorId) { this.storage.prepare("DELETE FROM nurses_assistant_assignments WHERE work_date=? AND doctor_id=?").run(date, doctorId); }
  settings() { const row = this.storage.prepare(`SELECT procedure_shift_rate AS procedureShiftRate,assistant_staff_rate AS assistantStaffRate,
    assistant_visiting_rate AS assistantVisitingRate,assistant_procedure_rate AS assistantProcedureRate,instrument_hours AS instrumentHours,
    assistant_procedure_overlap_enabled AS assistantProcedureOverlapEnabled,
    assistant_fixed_day_enabled AS assistantFixedDayEnabled,assistant_fixed_day_rate AS assistantFixedDayRate,
    manipulation_rates_json AS manipulationRatesJson,dentist_names_json AS dentistNamesJson FROM nurses_settings WHERE id=1`).get();
    return { ...row, manipulationRates: json(row.manipulationRatesJson, {}), dentistNames: json(row.dentistNamesJson, []) }; }
  saveSettings(v, actor) { this.storage.prepare(`UPDATE nurses_settings SET procedure_shift_rate=?,assistant_staff_rate=?,assistant_visiting_rate=?,
    assistant_procedure_rate=?,assistant_procedure_overlap_enabled=?,instrument_hours=?,assistant_fixed_day_enabled=?,assistant_fixed_day_rate=?,manipulation_rates_json=?,dentist_names_json=?,updated_at=?,updated_by_user_id=? WHERE id=1`)
    .run(v.procedureShiftRate,v.assistantStaffRate,v.assistantVisitingRate,v.assistantProcedureRate,v.assistantProcedureOverlapEnabled,v.instrumentHours,v.assistantFixedDayEnabled,v.assistantFixedDayRate,JSON.stringify(v.manipulationRates),JSON.stringify(v.dentistNames),sqlNow(),actor); }
}
const json = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
function nextMonth(month) { const [y,m]=month.split("-").map(Number); const d=new Date(Date.UTC(y,m,1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,"0")}-01`; }
