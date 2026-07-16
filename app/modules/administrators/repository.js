import { sqlNow } from "../../core/storage/database.js";

export class AdministratorsRepository {
  constructor(storage) {
    this.storage = storage;
  }

  listStaff() {
    const userColumn = "platform" + "_user_id";
    return this.storage.prepare(`SELECT id, ${userColumn} AS platformUserId, display_name AS displayName,
      position, renovatio_user_id AS renovatioUserId, is_active AS isActive, updated_at AS updatedAt, version
      FROM admin_staff_profiles ORDER BY is_active DESC, display_name`).all();
  }

  getStaff(id) {
    return this.storage.prepare("SELECT * FROM admin_staff_profiles WHERE id = ?").get(id);
  }

  updateStaff(input, actorId, tx = this.storage) {
    const result = tx.prepare(`UPDATE admin_staff_profiles SET display_name = ?, renovatio_user_id = ?,
      is_active = ?, updated_at = ?, version = version + 1 WHERE id = ?`)
      .run(input.displayName, input.renovatioUserId, input.isActive, sqlNow(), input.id);
    return Number(result.changes);
  }

  scheduleForMonth(month) {
    return this.storage.prepare(`SELECT id, work_date AS workDate, staff_id AS staffId, shift_type AS shiftType,
      note, updated_at AS updatedAt FROM admin_schedule_shifts
      WHERE work_date >= ? AND work_date < ? ORDER BY work_date, staff_id`)
      .all(`${month}-01`, nextMonth(month));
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
      half_shift_rate AS halfShiftRate, updated_at AS updatedAt FROM admin_payroll_month_settings WHERE month = ?`).get(month);
  }

  upsertPayrollSettings(input, actorId, tx = this.storage) {
    tx.prepare(`INSERT INTO admin_payroll_month_settings
      (month, clinic_visit_plan, clinic_lab_revenue_plan, full_shift_rate, half_shift_rate, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(month) DO UPDATE SET clinic_visit_plan = excluded.clinic_visit_plan,
      clinic_lab_revenue_plan = excluded.clinic_lab_revenue_plan, full_shift_rate = excluded.full_shift_rate,
      half_shift_rate = excluded.half_shift_rate, updated_at = excluded.updated_at,
      updated_by_user_id = excluded.updated_by_user_id`)
      .run(input.month, input.clinicVisitPlan, input.clinicLabRevenuePlan, input.fullShiftRate, input.halfShiftRate, sqlNow(), actorId);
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

  getMisSettings() {
    return this.storage.prepare(`SELECT base_url AS baseUrl, api_version AS apiVersion, api_key AS apiKey,
      clinics_method AS clinicsMethod, users_method AS usersMethod, appointments_method AS appointmentsMethod,
      payments_method AS paymentsMethod, invoices_method AS invoicesMethod, services_method AS servicesMethod,
      service_categories_method AS serviceCategoriesMethod, updated_at AS updatedAt
      FROM admin_mis_settings WHERE id = 1`).get();
  }

  upsertMisSettings(input, actorId, tx = this.storage) {
    tx.prepare(`INSERT INTO admin_mis_settings
      (id, base_url, api_version, api_key, clinics_method, users_method, appointments_method,
       payments_method, invoices_method, services_method, service_categories_method, updated_at, updated_by_user_id)
      VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET base_url = excluded.base_url, api_version = excluded.api_version,
      api_key = excluded.api_key, clinics_method = excluded.clinics_method, users_method = excluded.users_method,
      appointments_method = excluded.appointments_method, payments_method = excluded.payments_method,
      invoices_method = excluded.invoices_method, services_method = excluded.services_method,
      service_categories_method = excluded.service_categories_method, updated_at = excluded.updated_at,
      updated_by_user_id = excluded.updated_by_user_id`)
      .run(input.baseUrl, input.apiVersion, input.apiKey, input.clinicsMethod, input.usersMethod,
        input.appointmentsMethod, input.paymentsMethod, input.invoicesMethod, input.servicesMethod,
        input.serviceCategoriesMethod, sqlNow(), actorId);
  }
}

function nextMonth(month) {
  const [year, monthIndex] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthIndex, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}
