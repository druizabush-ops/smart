import { sqlNow } from "../../core/storage/database.js";

export class AdministratorsRepository {
  constructor(storage) {
    this.storage = storage;
  }

  listStaff() {
    const userColumn = "platform" + "_user_id";
    return this.storage.prepare(`SELECT id, ${userColumn} AS platformUserId, display_name AS displayName,
      position, renovatio_user_id AS renovatioUserId, schedule_color AS scheduleColor,
      is_active AS isActive, updated_at AS updatedAt, version
      FROM admin_staff_profiles ORDER BY is_active DESC, display_name`).all();
  }

  getStaff(id) {
    return this.storage.prepare("SELECT * FROM admin_staff_profiles WHERE id = ?").get(id);
  }

  updateStaff(input, actorId, tx = this.storage) {
    const result = tx.prepare(`UPDATE admin_staff_profiles SET display_name = ?, renovatio_user_id = ?,
      schedule_color = ?, is_active = ?, updated_at = ?, version = version + 1 WHERE id = ?`)
      .run(input.displayName, input.renovatioUserId, input.scheduleColor, input.isActive, sqlNow(), input.id);
    return Number(result.changes);
  }

  scheduleForMonth(month) {
    return this.storage.prepare(`SELECT id, work_date AS workDate, staff_id AS staffId, shift_type AS shiftType,
      note, updated_at AS updatedAt FROM admin_schedule_shifts
      WHERE work_date >= ? AND work_date < ? ORDER BY work_date, staff_id`)
      .all(`${month}-01`, nextMonth(month));
  }

  holidaysForMonth(month) {
    return this.storage.prepare(`SELECT work_date AS workDate, behavior, note FROM admin_schedule_holidays
      WHERE work_date >= ? AND work_date < ? ORDER BY work_date`).all(`${month}-01`, nextMonth(month));
  }

  recentScheduleBefore(date, limit = 2) {
    return this.storage.prepare(`SELECT work_date AS workDate, staff_id AS staffId, shift_type AS shiftType
      FROM admin_schedule_shifts WHERE work_date < ? AND shift_type = 'full' ORDER BY work_date DESC, id LIMIT ?`).all(date, limit);
  }

  scheduleBetween(startDate, endDate) {
    return this.storage.prepare(`SELECT work_date AS workDate, staff_id AS staffId, shift_type AS shiftType
      FROM admin_schedule_shifts WHERE work_date >= ? AND work_date < ? ORDER BY work_date, id`).all(startDate, endDate);
  }

  replaceMonthSchedule(month, shifts, actorId, tx = this.storage) {
    tx.prepare("DELETE FROM admin_schedule_shifts WHERE work_date >= ? AND work_date < ?").run(`${month}-01`, nextMonth(month));
    const now = sqlNow();
    const insert = tx.prepare(`INSERT INTO admin_schedule_shifts
      (work_date, staff_id, shift_type, note, created_at, created_by_user_id, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, '', ?, ?, ?, ?)`);
    for (const shift of shifts) insert.run(shift.date, shift.staffId, shift.shiftType, now, actorId, now, actorId);
  }

  setHoliday(input, actorId, tx = this.storage) {
    if (!input.isHoliday) {
      tx.prepare("DELETE FROM admin_schedule_holidays WHERE work_date = ?").run(input.date);
      return;
    }
    const now = sqlNow();
    tx.prepare(`INSERT INTO admin_schedule_holidays
      (work_date, behavior, note, created_at, created_by_user_id, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(work_date) DO UPDATE SET behavior = excluded.behavior, note = excluded.note,
      updated_at = excluded.updated_at, updated_by_user_id = excluded.updated_by_user_id`)
      .run(input.date, input.behavior, input.note, now, actorId, now, actorId);
    tx.prepare("DELETE FROM admin_schedule_shifts WHERE work_date = ?").run(input.date);
  }

  updateHolidayBehaviors(holidays, actorId, tx = this.storage) {
    const update = tx.prepare("UPDATE admin_schedule_holidays SET behavior = ?, updated_at = ?, updated_by_user_id = ? WHERE work_date = ?");
    const now = sqlNow();
    for (const holiday of holidays) update.run(holiday.behavior, now, actorId, holiday.date);
  }

  getAutofillSettings() {
    const row = this.storage.prepare(`SELECT full_shift_run_days AS fullShiftRunDays,
      half_shift_weekdays_json AS halfShiftWeekdaysJson, staff_order_json AS staffOrderJson, updated_at AS updatedAt
      FROM admin_schedule_autofill_settings WHERE id = 1`).get();
    return { fullShiftRunDays: Number(row?.fullShiftRunDays || 2), halfShiftWeekdays: safeWeekdays(row?.halfShiftWeekdaysJson), staffOrder: safeStaffOrder(row?.staffOrderJson) };
  }

  saveAutofillSettings(input, actorId, tx = this.storage) {
    tx.prepare(`UPDATE admin_schedule_autofill_settings SET full_shift_run_days = ?, half_shift_weekdays_json = ?, staff_order_json = ?,
      updated_at = ?, updated_by_user_id = ? WHERE id = 1`)
      .run(input.fullShiftRunDays, JSON.stringify(input.halfShiftWeekdays), JSON.stringify(input.staffOrder), sqlNow(), actorId);
  }

  replaceDaySchedule(date, shifts, actorId, tx = this.storage) {
    tx.prepare("DELETE FROM admin_schedule_shifts WHERE work_date = ?").run(date);
    const now = sqlNow();
    const insert = tx.prepare(`INSERT INTO admin_schedule_shifts
      (work_date, staff_id, shift_type, note, created_at, created_by_user_id, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const shift of shifts) insert.run(date, shift.staffId, shift.shiftType, shift.note, now, actorId, now, actorId);
  }

  getPayrollSettings(month) {
    return this.storage.prepare(`SELECT month, clinic_visit_plan AS clinicVisitPlan,
      clinic_lab_revenue_plan AS clinicLabRevenuePlan, full_shift_rate AS fullShiftRate,
      half_shift_rate AS halfShiftRate, dialog_awards_json AS dialogAwardsJson,
      visit_awards_json AS visitAwardsJson, finance_awards_json AS financeAwardsJson,
      bonus_award AS bonusAward, finance_scope AS financeScope, finance_doctor_ids_json AS financeDoctorIdsJson,
      updated_at AS updatedAt FROM admin_payroll_month_settings WHERE month = ?`).get(month);
  }

  upsertPayrollSettings(input, actorId, tx = this.storage) {
    tx.prepare(`INSERT INTO admin_payroll_month_settings
      (month, clinic_visit_plan, clinic_lab_revenue_plan, full_shift_rate, half_shift_rate,
       dialog_awards_json, visit_awards_json, finance_awards_json, bonus_award, finance_scope, finance_doctor_ids_json,
       updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(month) DO UPDATE SET clinic_visit_plan = excluded.clinic_visit_plan,
      clinic_lab_revenue_plan = excluded.clinic_lab_revenue_plan, full_shift_rate = excluded.full_shift_rate,
      half_shift_rate = excluded.half_shift_rate, dialog_awards_json = excluded.dialog_awards_json,
      visit_awards_json = excluded.visit_awards_json, finance_awards_json = excluded.finance_awards_json,
      bonus_award = excluded.bonus_award,
      finance_scope = excluded.finance_scope, finance_doctor_ids_json = excluded.finance_doctor_ids_json,
      updated_at = excluded.updated_at,
      updated_by_user_id = excluded.updated_by_user_id`)
      .run(input.month, input.clinicVisitPlan, input.clinicLabRevenuePlan, input.fullShiftRate, input.halfShiftRate,
        JSON.stringify(input.dialogAwards), JSON.stringify(input.visitAwards), JSON.stringify(input.financeAwards),
        input.bonusAward, input.financeScope, JSON.stringify(input.financeDoctorIds), sqlNow(), actorId);
  }

  payrollInputs(month) {
    return this.storage.prepare(`SELECT month, staff_id AS staffId, checked_dialogs AS checkedDialogs,
      correct_dialogs AS correctDialogs, critical_violation AS criticalViolation, paid_visits AS paidVisits,
      lab_revenue AS labRevenue, has_complaints AS hasComplaints, upsell_violation AS upsellViolation,
      medical_advice_violation AS medicalAdviceViolation, data_error AS dataError,
      manipulation_violation AS manipulationViolation, note, updated_at AS updatedAt
      FROM admin_payroll_inputs WHERE month = ? ORDER BY staff_id`).all(month);
  }

  upsertPayrollInput(input, actorId, tx = this.storage) {
    tx.prepare(`INSERT INTO admin_payroll_inputs
      (month, staff_id, checked_dialogs, correct_dialogs, critical_violation, paid_visits, lab_revenue,
       has_complaints, upsell_violation, medical_advice_violation, data_error, manipulation_violation,
       note, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(month, staff_id) DO UPDATE SET checked_dialogs = excluded.checked_dialogs,
      correct_dialogs = excluded.correct_dialogs, critical_violation = excluded.critical_violation,
      paid_visits = excluded.paid_visits, lab_revenue = excluded.lab_revenue,
      has_complaints = excluded.has_complaints, upsell_violation = excluded.upsell_violation,
      medical_advice_violation = excluded.medical_advice_violation, data_error = excluded.data_error,
      manipulation_violation = excluded.manipulation_violation, note = excluded.note,
      updated_at = excluded.updated_at, updated_by_user_id = excluded.updated_by_user_id`)
      .run(input.month, input.staffId, input.checkedDialogs, input.correctDialogs, input.criticalViolation,
        input.paidVisits, input.labRevenue, input.hasComplaints, input.upsellViolation,
        input.medicalAdviceViolation, input.dataError, input.manipulationViolation, input.note, sqlNow(), actorId);
  }

}

function nextMonth(month) {
  const [year, monthIndex] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthIndex, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function safeWeekdays(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    if (Array.isArray(parsed) && parsed.length) return parsed.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  } catch {}
  return [1, 3, 6];
}

function safeStaffOrder(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    if (Array.isArray(parsed)) return [...new Set(parsed.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  } catch {}
  return [];
}
