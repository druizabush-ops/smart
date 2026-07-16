import { conflict, notFound, validationError } from "../../core/http/errors.js";
import { sqlNow } from "../../core/storage/database.js";
import { parseDaySchedule, parseMisSettings, parseMonth, parsePayrollInput, parsePayrollSettings, parseStaff } from "./schema.js";

const ADMIN_SEED = [
  { username: "1", fullName: "Администратор 1" },
  { username: "2", fullName: "Администратор 2" },
  { username: "3", fullName: "Администратор 3" }
];

const DEFAULT_PAYROLL_SETTINGS = Object.freeze({
  clinicVisitPlan: 900,
  clinicLabRevenuePlan: 830000,
  fullShiftRate: 1000,
  halfShiftRate: 500
});

export class AdministratorsService {
  constructor({ storage, repository, audit, events, platform }) {
    this.storage = storage;
    this.repository = repository;
    this.audit = audit;
    this.events = events;
    this.platform = platform;
  }

  ensureSeedData() {
    const now = sqlNow();
    this.platform.ensureRole({ id: "clinic_administrator", name: "Администратор клиники", permissions: ["administrators.view"] });
    this.storage.transaction((tx) => {
      if (!this.platform.hasUsers()) {
        tx.prepare(`INSERT OR IGNORE INTO admin_mis_settings(id, updated_at) VALUES (1, ?)`).run(now);
        return;
      }
      const userColumn = "platform" + "_user_id";
      for (const item of ADMIN_SEED) {
        const user = this.platform.ensureUserAccount({ ...item, roleId: "clinic_administrator", password: "1", allowWeakPassword: true });
        tx.prepare(`INSERT OR IGNORE INTO admin_staff_profiles
          (${userColumn}, display_name, position, created_at, updated_at)
          VALUES (?, ?, 'Администратор', ?, ?)`).run(user.id, item.fullName, now, now);
      }
      tx.prepare(`INSERT OR IGNORE INTO admin_mis_settings(id, updated_at) VALUES (1, ?)`).run(now);
    });
  }

  overview(month) {
    this.ensureSeedData();
    const cleanMonth = parseMonth(month || currentMonth());
    const staff = this.staffWithUsers();
    const settings = this.settingsForMonth(cleanMonth);
    const schedule = this.repository.scheduleForMonth(cleanMonth);
    const inputs = this.repository.payrollInputs(cleanMonth);
    const mis = this.publicMisSettings();
    return {
      month: cleanMonth,
      staff,
      schedule,
      settings,
      inputs,
      payroll: calculatePayroll({ staff, schedule, inputs, settings }),
      mis
    };
  }

  updateStaff(id, input, context) {
    const payload = { ...parseStaff(input), id: Number(id) };
    if (!Number.isInteger(payload.id) || payload.id <= 0) throw validationError("Некорректный ID администратора.");
    const changed = this.repository.updateStaff(payload, context.user.id);
    if (!changed) throw notFound("Администратор не найден.");
    this.audit.record({ actorUserId: context.user.id, action: "staff.updated", moduleId: "administrators", entityType: "staff", entityId: payload.id, requestId: context.requestId });
  }

  replaceDaySchedule(input, context) {
    const payload = parseDaySchedule(input);
    const staffIds = new Set(this.repository.listStaff().map((staff) => staff.id));
    if (payload.shifts.some((shift) => !staffIds.has(shift.staffId))) throw notFound("Один из администраторов не найден.");
    this.storage.transaction((tx) => {
      this.repository.replaceDaySchedule(payload.date, payload.shifts, context.user.id, tx);
      this.events.enqueue({ eventType: "administrators.schedule.updated.v1", producer: "administrators", actorUserId: context.user.id, organizationId: context.user.organization_id, entityId: payload.date, payload: { shifts: payload.shifts.length } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "schedule.updated", moduleId: "administrators", entityType: "schedule_day", entityId: payload.date, requestId: context.requestId });
  }

  savePayrollSettings(input, context) {
    const payload = parsePayrollSettings(input);
    this.storage.transaction((tx) => this.repository.upsertPayrollSettings(payload, context.user.id, tx));
    this.audit.record({ actorUserId: context.user.id, action: "payroll_settings.updated", moduleId: "administrators", entityType: "payroll_month", entityId: payload.month, requestId: context.requestId });
  }

  savePayrollInput(input, context) {
    const payload = parsePayrollInput(input);
    if (!this.repository.getStaff(payload.staffId)) throw notFound("Администратор не найден.");
    this.storage.transaction((tx) => {
      this.repository.upsertPayrollInput(payload, context.user.id, tx);
      this.events.enqueue({ eventType: "administrators.payroll.updated.v1", producer: "administrators", actorUserId: context.user.id, organizationId: context.user.organization_id, entityId: `${payload.month}:${payload.staffId}`, payload: {} }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "payroll_input.updated", moduleId: "administrators", entityType: "payroll_input", entityId: `${payload.month}:${payload.staffId}`, requestId: context.requestId });
  }

  saveMisSettings(input, context) {
    const current = this.repository.getMisSettings();
    const merged = { ...current, ...input };
    if (!input.apiKey || input.apiKey === "••••••••") merged.apiKey = current?.apiKey || "";
    const payload = parseMisSettings(merged);
    this.storage.transaction((tx) => this.repository.upsertMisSettings(payload, context.user.id, tx));
    this.audit.record({ actorUserId: context.user.id, action: "mis_settings.updated", moduleId: "administrators", entityType: "mis_settings", entityId: "renovatio", requestId: context.requestId });
  }

  misConnectionInfo() {
    const settings = this.repository.getMisSettings();
    if (!settings?.apiKey) throw conflict("Сначала сохраните API-ключ Renovatio.");
    return {
      method: "POST",
      contentType: "application/x-www-form-urlencoded",
      url: buildRenovatioUrl(settings, settings.clinicsMethod),
      requiredField: "api_key",
      responseShape: "{ error: 0|1, data: ... }"
    };
  }

  settingsForMonth(month) {
    const existing = this.repository.getPayrollSettings(month);
    return existing || { month, ...DEFAULT_PAYROLL_SETTINGS };
  }

  publicMisSettings() {
    const settings = this.repository.getMisSettings();
    if (!settings) return null;
    return { ...settings, apiKey: settings.apiKey ? "••••••••" : "", hasApiKey: Boolean(settings.apiKey) };
  }

  staffWithUsers() {
    const staff = this.repository.listStaff();
    const users = new Map(this.platform.usersByIds(staff.map((item) => item.platformUserId)).map((user) => [user.id, user]));
    return staff.map((item) => ({ ...item, username: users.get(item.platformUserId)?.username || "" }));
  }
}

export function calculatePayroll({ staff, schedule, inputs, settings }) {
  const inputByStaff = new Map(inputs.map((input) => [Number(input.staffId), input]));
  const totalsByStaff = new Map(staff.map((item) => [item.id, { fullShifts: 0, halfShifts: 0, conditionalShifts: 0 }]));
  for (const shift of schedule) {
    const totals = totalsByStaff.get(Number(shift.staffId));
    if (!totals) continue;
    if (shift.shiftType === "full") totals.fullShifts += 1;
    if (shift.shiftType === "half") totals.halfShifts += 1;
    totals.conditionalShifts += shift.shiftType === "full" ? 1 : 0.5;
  }
  const totalConditionalShifts = [...totalsByStaff.values()].reduce((sum, item) => sum + item.conditionalShifts, 0);
  const visitPlanPerShift = totalConditionalShifts ? settings.clinicVisitPlan / totalConditionalShifts : 0;
  const labPlanPerShift = totalConditionalShifts ? settings.clinicLabRevenuePlan / totalConditionalShifts : 0;
  const rows = staff.map((person) => {
    const shifts = totalsByStaff.get(person.id) || { fullShifts: 0, halfShifts: 0, conditionalShifts: 0 };
    const input = inputByStaff.get(person.id) || emptyInput(person.id);
    const shiftPay = shifts.fullShifts * settings.fullShiftRate + shifts.halfShifts * settings.halfShiftRate;
    const dialogPercent = input.checkedDialogs ? (input.correctDialogs / input.checkedDialogs) * 100 : 0;
    const dialogAward = input.criticalViolation ? 0 : awardByPercent(dialogPercent, 80, 90, 2000, 4000);
    const personalVisitPlan = roundPlan(visitPlanPerShift * shifts.conditionalShifts, 2);
    const visitPercent = percent(input.paidVisits, personalVisitPlan);
    const visitAward = awardByPercent(visitPercent, 90, 100, 2000, 4000);
    const personalLabPlan = roundPlan(labPlanPerShift * shifts.conditionalShifts, 2);
    const labPercent = percent(input.labRevenue, personalLabPlan);
    const labAward = awardByPercent(labPercent, 80, 100, 1500, 3000);
    const bonusAward = bonusAllowed({ input, dialogPercent, visitPercent, labPercent }) ? 5000 : 0;
    const total = shiftPay + dialogAward + visitAward + labAward + bonusAward;
    return {
      staffId: person.id,
      displayName: person.displayName,
      fullShifts: shifts.fullShifts,
      halfShifts: shifts.halfShifts,
      conditionalShifts: shifts.conditionalShifts,
      shiftPay,
      checkedDialogs: input.checkedDialogs,
      correctDialogs: input.correctDialogs,
      dialogPercent,
      dialogAward,
      personalVisitPlan,
      paidVisits: input.paidVisits,
      visitPercent,
      visitAward,
      personalLabPlan,
      labRevenue: input.labRevenue,
      labPercent,
      labAward,
      bonusAward,
      total,
      flags: {
        criticalViolation: Boolean(input.criticalViolation),
        hasComplaints: Boolean(input.hasComplaints),
        upsellViolation: Boolean(input.upsellViolation),
        medicalAdviceViolation: Boolean(input.medicalAdviceViolation),
        dataError: Boolean(input.dataError),
        manipulationViolation: Boolean(input.manipulationViolation)
      }
    };
  });
  return {
    totals: {
      conditionalShifts: totalConditionalShifts,
      visitPlanPerShift,
      labPlanPerShift,
      payroll: rows.reduce((sum, item) => sum + item.total, 0)
    },
    rows
  };
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function emptyInput(staffId) {
  return {
    staffId,
    checkedDialogs: 10,
    correctDialogs: 0,
    criticalViolation: 0,
    paidVisits: 0,
    labRevenue: 0,
    hasComplaints: 0,
    upsellViolation: 0,
    medicalAdviceViolation: 0,
    dataError: 0,
    manipulationViolation: 0,
    note: ""
  };
}

function percent(actual, plan) {
  if (!plan) return 0;
  return (Number(actual || 0) / plan) * 100;
}

function awardByPercent(value, middleThreshold, highThreshold, middleAward, highAward) {
  if (value >= highThreshold) return highAward;
  if (value >= middleThreshold) return middleAward;
  return 0;
}

function bonusAllowed({ input, dialogPercent, visitPercent, labPercent }) {
  return !input.hasComplaints && !input.criticalViolation && !input.upsellViolation && !input.medicalAdviceViolation
    && !input.dataError && !input.manipulationViolation && dialogPercent >= 90 && visitPercent >= 100 && labPercent >= 105;
}

function roundPlan(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function buildRenovatioUrl(settings, method) {
  return [settings.baseUrl, settings.apiVersion, method].filter(Boolean).join("/");
}
