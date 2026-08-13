import { conflict, notFound, validationError } from "../../core/http/errors.js";
import { sqlNow } from "../../core/storage/database.js";
import { parseAutofill, parseAutofillSettings, parseDaySchedule, parseHoliday, parseMonth, parsePayrollInput, parsePayrollSettings, parseStaff } from "./schema.js";

const ADMIN_SEED = [
  { username: "1", fullName: "Администратор 1" },
  { username: "2", fullName: "Администратор 2" },
  { username: "3", fullName: "Администратор 3" }
];

const DEFAULT_PAYROLL_SETTINGS = Object.freeze({
  clinicVisitPlan: 900,
  clinicLabRevenuePlan: 830000,
  fullShiftRate: 1000,
  halfShiftRate: 500,
  dialogAwards: [{ threshold: 0, award: 0 }, { threshold: 70, award: 2000 }, { threshold: 90, award: 5000 }],
  visitAwards: [{ threshold: 0, award: 0 }, { threshold: 70, award: 2000 }, { threshold: 90, award: 3000 }, { threshold: 105, award: 5000 }],
  financeAwards: [{ threshold: 0, award: 0 }, { threshold: 70, award: 2000 }, { threshold: 90, award: 3000 }, { threshold: 105, award: 5000 }],
  bonusAward: 5000,
  financeScope: "all",
  financeDoctorIds: []
});

export class AdministratorsService {
  constructor({ storage, repository, audit, events, platform, registry }) {
    this.storage = storage;
    this.repository = repository;
    this.audit = audit;
    this.events = events;
    this.platform = platform;
    this.registry = registry;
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
      const profiles = tx.prepare("SELECT id, schedule_color AS scheduleColor FROM admin_staff_profiles ORDER BY id").all();
      const setColor = tx.prepare("UPDATE admin_staff_profiles SET schedule_color = ? WHERE id = ?");
      profiles.forEach((profile, index) => {
        if (!profile.scheduleColor) setColor.run(STAFF_COLORS[index % STAFF_COLORS.length], profile.id);
      });
    });
  }

  overview(month) {
    this.ensureSeedData();
    const cleanMonth = parseMonth(month || currentMonth());
    const staff = this.staffWithUsers();
    const settings = this.settingsForMonth(cleanMonth);
    const schedule = this.repository.scheduleForMonth(cleanMonth);
    const holidays = this.repository.holidaysForMonth(cleanMonth);
    const inputs = this.repository.payrollInputs(cleanMonth);
    const payrollFacts = this.payrollFacts(cleanMonth, staff);
    const autofillSettings = this.repository.getAutofillSettings();
    return {
      month: cleanMonth,
      staff,
      schedule,
      holidays,
      settings,
      inputs,
      payroll: calculatePayroll({ staff, schedule, inputs, settings, facts: payrollFacts }),
      payrollFacts,
      payrollDoctors: this.payrollDoctors(cleanMonth),
      autofillSettings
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

  setHoliday(input, context) {
    const payload = parseHoliday(input);
    this.storage.transaction((tx) => {
      this.repository.setHoliday(payload, context.user.id, tx);
      this.events.enqueue({ eventType: "administrators.schedule.updated.v1", producer: "administrators", actorUserId: context.user.id,
        organizationId: context.user.organization_id, entityId: payload.date, payload: { holiday: payload.isHoliday, behavior: payload.behavior } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: payload.isHoliday ? "schedule.holiday_set" : "schedule.holiday_removed",
      moduleId: "administrators", entityType: "schedule_day", entityId: payload.date, requestId: context.requestId });
    if (!payload.isHoliday) {
      const month = payload.date.slice(0, 7);
      const holidays = this.repository.holidaysForMonth(month).map((item) => ({ date: item.workDate, behavior: item.behavior }));
      this.autofillSchedule({ month, holidays }, context);
    }
  }

  autofillSchedule(input, context) {
    const payload = parseAutofill(input);
    const autofillSettings = this.repository.getAutofillSettings();
    const staff = orderStaff(this.repository.listStaff().filter((item) => item.isActive), autofillSettings.staffOrder);
    if (!staff.length) throw conflict("Нет активных администраторов для заполнения графика.");
    const storedHolidays = this.repository.holidaysForMonth(payload.month);
    const decisions = new Map(payload.holidays.map((item) => [item.date, item.behavior]));
    if (storedHolidays.some((item) => !decisions.has(item.workDate))) {
      throw validationError("Выберите правило для каждого выходного дня перед заполнением.");
    }
    const holidays = new Map(storedHolidays.map((item) => [item.workDate, decisions.get(item.workDate)]));
    const state = initialRotationState(staff, this.repository.recentScheduleBefore(`${payload.month}-01`, autofillSettings.fullShiftRunDays), autofillSettings.fullShiftRunDays);
    const shifts = [];
    for (const date of datesInMonth(payload.month)) {
      const holidayBehavior = holidays.get(date);
      if (!holidayBehavior) shifts.push({ date, staffId: staff[state.staffIndex].id, shiftType: "full" });
      if (!holidayBehavior || holidayBehavior === "consume") advanceRotation(state, staff.length, autofillSettings.fullShiftRunDays);
    }
    addWeeklyHalfShifts({ month: payload.month, staff, shifts, holidays, repository: this.repository, weekdays: autofillSettings.halfShiftWeekdays });
    this.storage.transaction((tx) => {
      this.repository.updateHolidayBehaviors(payload.holidays, context.user.id, tx);
      this.repository.replaceMonthSchedule(payload.month, shifts, context.user.id, tx);
      this.events.enqueue({ eventType: "administrators.schedule.autofilled.v1", producer: "administrators", actorUserId: context.user.id,
        organizationId: context.user.organization_id, entityId: payload.month, payload: { shifts: shifts.length, holidays: storedHolidays.length } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "schedule.autofilled", moduleId: "administrators",
      entityType: "schedule_month", entityId: payload.month, requestId: context.requestId });
    return { shifts: shifts.length, holidays: storedHolidays.length };
  }

  saveAutofillSettings(input, context) {
    const payload = parseAutofillSettings(input);
    const knownStaff = new Set(this.repository.listStaff().map((item) => item.id));
    if (payload.staffOrder.some((id) => !knownStaff.has(id))) throw validationError("В последовательности указан неизвестный администратор.");
    this.repository.saveAutofillSettings(payload, context.user.id);
    this.audit.record({ actorUserId: context.user.id, action: "schedule.autofill_settings_updated", moduleId: "administrators",
      entityType: "schedule_setting", entityId: "autofill", requestId: context.requestId });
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

  async syncPayrollFromMis(input, context) {
    const month = parseMonth(input?.month || currentMonth());
    const staff = this.staffWithUsers();
    const settings = this.settingsForMonth(month);
    const authorIds = staff.map((item) => item.renovatioUserId).filter(Boolean);
    const doctorIds = settings.financeScope === "doctors" ? settings.financeDoctorIds : [];
    const visitsSync = await this.registry.call("administrators", "visits", "syncForPeriod", { month },
      { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, platform: this.platform, user: context.user, requestId: context.requestId });
    const financesSync = visitsSync.financesSync || {};
    const stats = this.registry.call("administrators", "visits", "payrollStatsByAuthors", { month, authorIds, doctorIds },
      { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, platform: this.platform });
    const statsByAuthor = new Map(stats.map((item) => [String(item.authorId), item]));
    const existingByStaff = new Map(this.repository.payrollInputs(month).map((item) => [Number(item.staffId), item]));
    const updated = [];
    this.storage.transaction((tx) => {
      for (const person of staff) {
        if (!person.renovatioUserId) continue;
        const stat = statsByAuthor.get(String(person.renovatioUserId)) || emptyMisStat(person.renovatioUserId);
        const existing = existingByStaff.get(Number(person.id)) || emptyInput(person.id);
        const payload = {
          ...existing,
          month,
          staffId: person.id,
          paidVisits: stat.paidVisits,
          labRevenue: stat.paidMinor / 100,
          note: buildMisNote(stat)
        };
        this.repository.upsertPayrollInput(payload, context.user.id, tx);
        updated.push({ staffId: person.id, displayName: person.displayName, ...stat });
      }
      this.events.enqueue({ eventType: "administrators.payroll.updated.v1", producer: "administrators", actorUserId: context.user.id,
        organizationId: context.user.organization_id, entityId: `${month}:mis`, payload: { updated: updated.length } }, tx);
    });
    this.audit.record({ actorUserId: context.user.id, action: "payroll.mis_synced", moduleId: "administrators",
      entityType: "payroll_month", entityId: month, details: { updated: updated.length, visits: visitsSync.count, payments: financesSync.payments, invoices: financesSync.invoices }, requestId: context.requestId });
    return { month, updated, visitsSync, financesSync };
  }

  settingsForMonth(month) {
    const existing = this.repository.getPayrollSettings(month);
    if (!existing) return { month, ...DEFAULT_PAYROLL_SETTINGS };
    return {
      ...existing,
      dialogAwards: safeAwards(existing.dialogAwardsJson, DEFAULT_PAYROLL_SETTINGS.dialogAwards),
      visitAwards: safeAwards(existing.visitAwardsJson, DEFAULT_PAYROLL_SETTINGS.visitAwards),
      financeAwards: safeAwards(existing.financeAwardsJson, DEFAULT_PAYROLL_SETTINGS.financeAwards),
      financeScope: existing.financeScope || DEFAULT_PAYROLL_SETTINGS.financeScope,
      financeDoctorIds: safeJsonArray(existing.financeDoctorIdsJson)
    };
  }

  staffWithUsers() {
    const staff = this.repository.listStaff();
    const userIds = staff.map((item) => item.platformUserId);
    const users = new Map(this.platform.usersByIds(userIds).map((user) => [user.id, user]));
    const employees = new Map(this.platform.employeeProfilesByUserIds(userIds).map((employee) => [employee.userId, employee]));
    const employeeIds = [...employees.values()].map((employee) => employee.id);
    const renovatioLinks = new Map(this.registry.call("administrators", "renovatio", "linksForEmployees", { employeeProfileIds: employeeIds }, { storage: this.storage })
      .map((link) => [Number(link.employeeProfileId), link]));
    return staff.map((item) => {
      const employee = employees.get(item.platformUserId);
      const renovatioLink = employee ? renovatioLinks.get(Number(employee.id)) : null;
      return {
        ...item,
        displayName: employee?.fullName || item.displayName,
        renovatioUserId: renovatioLink?.externalUserId || item.renovatioUserId,
        renovatioName: renovatioLink?.renovatioName || "",
        renovatioLinked: Boolean(renovatioLink),
        employeeLinked: Boolean(employee),
        employeeId: employee?.id || null,
        username: users.get(item.platformUserId)?.username || ""
      };
    });
  }

  activeStaff() {
    return this.staffWithUsers().filter((item) => item.isActive).map((item) => ({
      id: item.id,
      platformUserId: item.platformUserId,
      displayName: item.displayName,
      renovatioUserId: item.renovatioUserId || "",
      employeeId: item.employeeId,
      employeeLinked: item.employeeLinked,
      renovatioLinked: item.renovatioLinked
    }));
  }

  payrollFacts(month, staff) {
    const authorIds = staff.map((item) => item.renovatioUserId).filter(Boolean);
    if (!authorIds.length) return [];
    const settings = this.settingsForMonth(month);
    const doctorIds = settings.financeScope === "doctors" ? settings.financeDoctorIds : [];
    const stats = this.registry.call("administrators", "visits", "payrollStatsByAuthors", { month, authorIds, doctorIds },
      { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, platform: this.platform });
    const statsByAuthor = new Map(stats.map((item) => [String(item.authorId), item]));
    return staff.map((person) => ({ staffId: person.id, authorId: person.renovatioUserId || "", ...(statsByAuthor.get(String(person.renovatioUserId)) || emptyMisStat(person.renovatioUserId || "")) }));
  }

  payrollDoctors(month) {
    return this.registry.call("administrators", "visits", "payrollDoctors", { month },
      { storage: this.storage, audit: this.audit, events: this.events, registry: this.registry, platform: this.platform });
  }
}

const STAFF_COLORS = ["#2f80ed", "#9b51e0", "#f2994a", "#27ae60", "#eb5757", "#00a3a3", "#d14d91", "#6b7280"];

export function calculatePayroll({ staff, schedule, inputs, settings, facts = [] }) {
  settings = {
    ...DEFAULT_PAYROLL_SETTINGS,
    ...settings,
    dialogAwards: settings.dialogAwards || DEFAULT_PAYROLL_SETTINGS.dialogAwards,
    visitAwards: settings.visitAwards || DEFAULT_PAYROLL_SETTINGS.visitAwards,
    financeAwards: settings.financeAwards || DEFAULT_PAYROLL_SETTINGS.financeAwards
  };
  const inputByStaff = new Map(inputs.map((input) => [Number(input.staffId), input]));
  const factsByStaff = new Map(facts.map((fact) => [Number(fact.staffId), fact]));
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
    const fact = factsByStaff.get(Number(person.id));
    const hasMisFact = usableMisFact(fact);
    const paidVisits = hasMisFact ? Number(fact.paidVisits || 0) : input.paidVisits;
    const labRevenue = hasMisFact ? Number(fact.paidMinor || 0) / 100 : input.labRevenue;
    const shiftPay = shifts.fullShifts * settings.fullShiftRate + shifts.halfShifts * settings.halfShiftRate;
    const dialogPercent = input.checkedDialogs ? (input.correctDialogs / input.checkedDialogs) * 100 : 0;
    const dialogAward = input.criticalViolation ? 0 : awardByScale(dialogPercent, settings.dialogAwards);
    const personalVisitPlan = roundPlan(visitPlanPerShift * shifts.conditionalShifts, 2);
    const visitPercent = percent(paidVisits, personalVisitPlan);
    const visitAward = awardByScale(visitPercent, settings.visitAwards);
    const personalLabPlan = roundPlan(labPlanPerShift * shifts.conditionalShifts, 2);
    const labPercent = percent(labRevenue, personalLabPlan);
    const labAward = awardByScale(labPercent, settings.financeAwards);
    const bonusAward = bonusAllowed({ input, dialogPercent, visitPercent, labPercent }) ? Number(settings.bonusAward || 0) : 0;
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
      paidVisits,
      visitPercent,
      visitAward,
      personalLabPlan,
      labRevenue,
      labPercent,
      labAward,
      bonusAward,
      total,
      kpiSource: hasMisFact ? "mis" : "manual",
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

function usableMisFact(fact) {
  if (!fact || !fact.authorId) return false;
  return Number(fact.totalVisits || 0) > 0
    || Number(fact.completedVisits || 0) > 0
    || Number(fact.paidVisits || 0) > 0
    || Number(fact.billedMinor || 0) > 0
    || Number(fact.paidMinor || 0) > 0
    || Number(fact.debtMinor || 0) > 0
    || (Array.isArray(fact.invoiceNumbers) && fact.invoiceNumbers.length > 0);
}

function emptyMisStat(authorId) {
  return { authorId: String(authorId || ""), totalVisits: 0, completedVisits: 0, refusedVisits: 0, paidVisits: 0, visitSumMinor: 0, billedMinor: 0, paidMinor: 0, debtMinor: 0, invoiceNumbers: [] };
}

function buildMisNote(stat) {
  return `МИС: всего визитов ${stat.totalVisits}, завершено ${stat.completedVisits}, оплачено ${stat.paidVisits}, начислено ${Math.round(stat.billedMinor / 100)} руб., оплачено ${Math.round(stat.paidMinor / 100)} руб.`;
}

function percent(actual, plan) {
  if (!plan) return 0;
  return (Number(actual || 0) / plan) * 100;
}

function awardByScale(value, scale = []) {
  let award = 0;
  for (const row of scale) {
    if (Number(value || 0) >= Number(row.threshold || 0)) award = Number(row.award || 0);
  }
  return award;
}

function bonusAllowed({ input, dialogPercent, visitPercent, labPercent }) {
  return !input.hasComplaints && !input.criticalViolation && !input.upsellViolation && !input.medicalAdviceViolation
    && !input.dataError && !input.manipulationViolation && dialogPercent >= 90 && visitPercent >= 100 && labPercent >= 105;
}

function roundPlan(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function initialRotationState(staff, recent, runLength) {
  if (!recent.length) return { staffIndex: 0, dayInRun: 0 };
  const latestStaffId = Number(recent[0].staffId);
  const staffIndex = Math.max(0, staff.findIndex((item) => item.id === latestStaffId));
  const completed = recent.findIndex((item) => Number(item.staffId) !== latestStaffId);
  const daysWorked = completed === -1 ? recent.length : completed;
  if (daysWorked >= runLength) return { staffIndex: (staffIndex + 1) % staff.length, dayInRun: 0 };
  return { staffIndex, dayInRun: daysWorked };
}

function advanceRotation(state, staffCount, runLength) {
  state.dayInRun += 1;
  if (state.dayInRun >= runLength) {
    state.staffIndex = (state.staffIndex + 1) % staffCount;
    state.dayInRun = 0;
  }
}

function datesInMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const total = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: total }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

function addWeeklyHalfShifts({ month, staff, shifts, holidays, repository, weekdays }) {
  const monthDates = datesInMonth(month);
  const monthStart = monthDates[0];
  const monthEnd = addDays(monthDates.at(-1), 1);
  const rangeStart = startOfWeek(monthStart);
  const rangeEnd = addDays(startOfWeek(monthDates.at(-1)), 7);
  const outside = repository.scheduleBetween(rangeStart, rangeEnd)
    .filter((shift) => shift.shiftType === "half" && (shift.workDate < monthStart || shift.workDate >= monthEnd));
  const halfCounts = new Map(staff.map((item) => [item.id, outside.filter((shift) => Number(shift.staffId) === item.id).length]));
  const fullByDate = new Map(shifts.filter((shift) => shift.shiftType === "full").map((shift) => [shift.date, shift.staffId]));

  for (let weekStart = rangeStart; weekStart < rangeEnd; weekStart = addDays(weekStart, 7)) {
    const weekEnd = addDays(weekStart, 7);
    const existing = outside.filter((shift) => shift.workDate >= weekStart && shift.workDate < weekEnd);
    const usedDates = new Set(existing.map((shift) => shift.workDate));
    const needed = Math.max(0, weekdays.length - existing.length);
    const candidates = preferredWeekDates(weekStart, weekdays).filter((date) => date >= monthStart && date < monthEnd && !holidays.has(date) && !usedDates.has(date));
    for (let index = 0; index < needed; index += 1) {
      const availableStaff = [...staff].sort((a, b) => (halfCounts.get(a.id) - halfCounts.get(b.id)) || a.id - b.id);
      let selected = null;
      for (const person of availableStaff) {
        const date = candidates.find((candidate) => !usedDates.has(candidate) && fullByDate.get(candidate) !== person.id);
        if (date) { selected = { date, person }; break; }
      }
      if (!selected) break;
      shifts.push({ date: selected.date, staffId: selected.person.id, shiftType: "half" });
      usedDates.add(selected.date);
      halfCounts.set(selected.person.id, halfCounts.get(selected.person.id) + 1);
    }
  }
}

function preferredWeekDates(weekStart, weekdays) {
  return weekdays.map((day) => addDays(weekStart, (day + 6) % 7));
}

function startOfWeek(date) {
  const value = new Date(`${date}T00:00:00.000Z`);
  const offset = (value.getUTCDay() + 6) % 7;
  value.setUTCDate(value.getUTCDate() - offset);
  return value.toISOString().slice(0, 10);
}

function addDays(date, amount) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function orderStaff(staff, configuredOrder) {
  const positions = new Map(configuredOrder.map((id, index) => [Number(id), index]));
  return [...staff].sort((a, b) => {
    const aPosition = positions.has(a.id) ? positions.get(a.id) : Number.MAX_SAFE_INTEGER;
    const bPosition = positions.has(b.id) ? positions.get(b.id) : Number.MAX_SAFE_INTEGER;
    return aPosition - bPosition || a.id - b.id;
  });
}

function safeAwards(value, fallback) {
  const rows = safeJsonArray(value);
  if (!rows.length) return fallback;
  return rows.map((row) => ({ threshold: Number(row.threshold || 0), award: Number(row.award || 0) }))
    .filter((row) => Number.isFinite(row.threshold) && Number.isFinite(row.award))
    .sort((a, b) => a.threshold - b.threshold);
}

function safeJsonArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
