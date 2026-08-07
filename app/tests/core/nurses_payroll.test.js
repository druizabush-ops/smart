import assert from "node:assert/strict";
import test from "node:test";
import { calculatePayroll, optimizeNurseSchedule } from "../../modules/nurses/service.js";
import { minutes } from "../../modules/visits/repository.js";

const settings = {
  procedureShiftRate: 4000,
  assistantStaffRate: 400,
  assistantVisitingRate: 300,
  assistantProcedureRate: 200,
  instrumentHours: 0.2,
  manipulationRates: { im: 50, iv: 50, drip: 50, sc: 50 }
};
const staff = [
  { id: 1, displayName: "Штатная", employmentType: "staff", isActive: 1 },
  { id: 2, displayName: "Приходящая", employmentType: "visiting", isActive: 1 }
];

test("nurse payroll combines shift, manipulations and reduced assistant rate", () => {
  const payroll = calculatePayroll({
    staff,
    settings,
    schedule: [{ workDate: "2026-07-01", staffId: 1 }],
    assignments: [{ workDate: "2026-07-01", doctorId: "d1", doctorName: "Арейьева", staffId: 1, cabinetOrder: 1, manualHours: null }],
    visitFacts: { manipulations: [{ date: "2026-07-01", im: 1, iv: 2, drip: 1, sc: 0 }],
      doctorDays: [{ date: "2026-07-01", doctorId: "d1", doctorName: "Арейьева", hours: 5 }] }
  });
  assert.equal(payroll.rows[0].procedurePay, 4000);
  assert.equal(payroll.rows[0].manipulationPay, 200);
  assert.equal(payroll.rows[0].assistantPay, 1040);
  assert.equal(payroll.rows[0].total, 5240);
});

test("second dental cabinet for the same nurse is detected and paid automatically at half rate", () => {
  const payroll = calculatePayroll({
    staff, settings, schedule: [],
    assignments: [
      { workDate: "2026-07-02", doctorId: "d1", doctorName: "Зиновьева", staffId: 2, cabinetOrder: 2, manualHours: 4 },
      { workDate: "2026-07-02", doctorId: "d2", doctorName: "Лепаев", staffId: 2, cabinetOrder: 1, manualHours: 4 }
    ],
    visitFacts: { manipulations: [], doctorDays: [
      { date: "2026-07-02", doctorId: "d1", doctorName: "Зиновьева", start: "08:00", hours: 4 },
      { date: "2026-07-02", doctorId: "d2", doctorName: "Лепаев", start: "12:00", hours: 4 }
    ] }
  });
  assert.equal(payroll.assistantDetails[0].cabinetOrder, 1);
  assert.equal(payroll.assistantDetails[1].cabinetOrder, 2);
  assert.equal(payroll.rows[1].assistantPay, 1800);
});

test("fixed dental day is paid once to each assigned nurse", () => {
  const visitFacts = { manipulations: [], doctorDays: [
    { date: "2026-07-05", doctorId: "d1", doctorName: "Врач 1", hours: 4 },
    { date: "2026-07-05", doctorId: "d2", doctorName: "Врач 2", hours: 5 }
  ] };
  const oneNurse = calculatePayroll({ staff, settings, schedule: [], visitFacts, assignments: [
    { workDate: "2026-07-05", doctorId: "d1", staffId: 1, payMode: "fixed", fixedPayAmount: 1500 },
    { workDate: "2026-07-05", doctorId: "d2", staffId: 1, payMode: "fixed", fixedPayAmount: 1500 }
  ] });
  assert.equal(oneNurse.rows[0].assistantPay, 1500);
  assert.equal(oneNurse.rows[0].assistantFixedDays, 1);
  assert.deepEqual(oneNurse.assistantDetails.map((item) => item.pay), [1500, 0]);

  const twoNurses = calculatePayroll({ staff, settings, schedule: [], visitFacts, assignments: [
    { workDate: "2026-07-05", doctorId: "d1", staffId: 1, payMode: "fixed", fixedPayAmount: 1500 },
    { workDate: "2026-07-05", doctorId: "d2", staffId: 2, payMode: "fixed", fixedPayAmount: 1500 }
  ] });
  assert.equal(twoNurses.rows[0].assistantPay, 1500);
  assert.equal(twoNurses.rows[1].assistantPay, 1500);
  assert.equal(twoNurses.total, 3000);
});

test("ideal can recalculate a saved fixed dental day as hourly without changing fact", () => {
  const visitFacts = { manipulations: [], doctorDays: [
    { date: "2026-07-05", doctorId: "d1", doctorName: "Врач 1", hours: 4 }
  ] };
  const assignments = [
    { workDate: "2026-07-05", doctorId: "d1", doctorName: "Врач 1", staffId: 1, payMode: "fixed", fixedPayAmount: 1500 }
  ];
  const payroll = calculatePayroll({ staff, settings, schedule: [], visitFacts, assignments });
  const comparison = optimizeNurseSchedule({ month: "2026-07", staff, settings, schedule: [], visitFacts, assignments, payroll });

  assert.equal(comparison.currentRows[0].assistantPay, 1500);
  assert.equal(comparison.idealRows[0].assistantPay, 1500);
  assert.equal(comparison.idealNoFixedRows[0].assistantPay, 1680);
  assert.equal(comparison.currentRows[0].assistantFixedDays, 1);
  assert.equal(comparison.idealNoFixedRows[0].assistantFixedDays, 0);
});

test("procedure shift pay is split proportionally at handover time", () => {
  const payroll = calculatePayroll({
    staff, settings,
    schedule: [
      { workDate: "2026-07-03", staffId: 1, startTime: "07:00", endTime: "13:00" },
      { workDate: "2026-07-03", staffId: 2, startTime: "13:00", endTime: "19:00" }
    ],
    assignments: [],
    visitFacts: { manipulations: [], doctorDays: [] }
  });
  assert.equal(payroll.rows[0].procedureHours, 6);
  assert.equal(payroll.rows[0].procedurePay, 2000);
  assert.equal(payroll.rows[1].procedureHours, 6);
  assert.equal(payroll.rows[1].procedurePay, 2000);
});

test("disabled procedure overlap rate falls back to employment rates while ideal still avoids overlap", () => {
  const overlapSettings = { ...settings, assistantProcedureOverlapEnabled: false };
  const schedule = [
    { workDate: "2026-07-06", staffId: 1 },
    { workDate: "2026-07-07", staffId: 2 }
  ];
  const assignments = [
    { workDate: "2026-07-06", doctorId: "d1", doctorName: "Врач 1", staffId: 1 },
    { workDate: "2026-07-07", doctorId: "d2", doctorName: "Врач 2", staffId: 2 }
  ];
  const visitFacts = { manipulations: [], doctorDays: [
    { date: "2026-07-06", doctorId: "d1", doctorName: "Врач 1", hours: 4 },
    { date: "2026-07-07", doctorId: "d2", doctorName: "Врач 2", hours: 4 }
  ] };
  const payroll = calculatePayroll({ staff, settings: overlapSettings, schedule, assignments, visitFacts });
  const comparison = optimizeNurseSchedule({ month: "2026-07", staff, settings: overlapSettings, schedule, assignments, visitFacts, payroll });

  assert.equal(payroll.rows[0].assistantPay, 1680);
  assert.equal(payroll.rows[1].assistantPay, 1260);
  const idealDay = comparison.days.find((day) => day.date === "2026-07-06").ideal[0];
  assert.equal(idealDay.staffId, 2);
  assert.equal(idealDay.rate, 300);
});

test("Renovatio date-time values expose visit clock time", () => {
  assert.equal(minutes("26.07.2026 08:30"), 510);
  assert.equal(minutes("2026-07-26T18:00:00"), 1080);
  assert.equal(minutes("Некорректное время"), null);
});

test("ideal comparison avoids procedure overlap before maximizing dental pay", () => {
  const comparisonStaff = staff.map((person, index) => ({ ...person, rotationOrder: index === 0 ? 1 : null }));
  const schedule = [{ workDate: "2026-07-04", staffId: 1, startTime: "07:00", endTime: "19:00" }];
  const assignments = [
    { workDate: "2026-07-04", doctorId: "d1", doctorName: "Врач 1", staffId: 1, manualHours: null },
    { workDate: "2026-07-04", doctorId: "d2", doctorName: "Врач 2", staffId: 1, manualHours: null }
  ];
  const visitFacts = { manipulations: [], doctorDays: [
    { date: "2026-07-04", doctorId: "d1", doctorName: "Врач 1", start: "08:00", end: "12:00", hours: 4 },
    { date: "2026-07-04", doctorId: "d2", doctorName: "Врач 2", start: "09:00", end: "13:00", hours: 4 }
  ] };
  const payroll = calculatePayroll({ staff: comparisonStaff, schedule, assignments, settings, visitFacts });
  const comparison = optimizeNurseSchedule({ month: "2026-07", staff: comparisonStaff, schedule, assignments, settings, visitFacts, payroll });
  const comparedDay = comparison.days.find((day) => day.date === "2026-07-04");
  assert.deepEqual(new Set(comparedDay.ideal.map((v) => v.staffId)), new Set([2]));
  assert.deepEqual(comparedDay.permanentProcedure.map((v) => v.staffId), [1]);
  assert.equal(comparison.currentAssistantPay, 1260);
  assert.equal(comparison.idealAssistantPay, 1890);
  assert.equal(comparison.gain, 630);
  assert.equal(comparison.currentRows.length, 2);
  assert.equal(comparison.idealRows.length, 2);
  assert.equal(comparison.permanentRows.length, 2);
  assert.equal(comparison.allProcedureRows.length, 2);
  assert.equal(comparison.superIdealRows.length, 2);
  assert.equal(comparison.balancedIdealRows.length, 2);
  assert.ok(comparison.permanentTotal > comparison.idealTotal);
});

test("balanced ideal makes everyone permanent and distributes assistant pay evenly", () => {
  const scenarioStaff = Array.from({ length: 3 }, (_, index) => ({
    id: index + 1,
    displayName: `Медсестра ${index + 1}`,
    employmentType: index ? "visiting" : "staff",
    isActive: 1,
    rotationOrder: index < 2 ? index + 1 : null
  }));
  const doctorDays = Array.from({ length: 6 }, (_, index) => ({
    date: `2026-07-${String(index + 1).padStart(2, "0")}`,
    doctorId: `d${index + 1}`,
    doctorName: `Врач ${index + 1}`,
    start: "08:00",
    end: "12:00",
    hours: 4
  }));
  const holidays = Array.from({ length: 25 }, (_, index) => ({
    workDate: `2026-07-${String(index + 7).padStart(2, "0")}`,
    behavior: "consume"
  }));
  const balancedSettings = { ...settings, assistantProcedureOverlapEnabled: false };
  const comparison = optimizeNurseSchedule({
    month: "2026-07",
    staff: scenarioStaff,
    schedule: [],
    holidays,
    assignments: [],
    settings: balancedSettings,
    visitFacts: { manipulations: [], doctorDays }
  });
  const balancedTotals = comparison.balancedIdealRows.map((row) => row.total);
  const regularTotals = comparison.superIdealRows.map((row) => row.total);

  assert.deepEqual(comparison.days.slice(0, 6).map((day) => day.superProcedure[0]?.staffId), [1, 1, 2, 2, 3, 3]);
  assert.ok(comparison.balancedIdealRows.every((row) => row.assistantHours > 0));
  assert.equal(Math.max(...balancedTotals) - Math.min(...balancedTotals), 0);
  assert.ok(Math.max(...balancedTotals) - Math.min(...balancedTotals) < Math.max(...regularTotals) - Math.min(...regularTotals));
});

test("super ideal procedure schedule gives every permanent nurse two consecutive days", () => {
  for (const nurseCount of [3, 4]) {
    const scenarioStaff = Array.from({ length: nurseCount }, (_, index) => ({
      id: index + 1, displayName: `Медсестра ${index + 1}`, employmentType: index ? "visiting" : "staff", isActive: 1,
      rotationOrder: index < 2 ? index + 1 : null
    }));
    const cycleLength = nurseCount * 2;
    const schedule = Array.from({ length: cycleLength }, (_, index) => ({ workDate: `2026-07-${String(index + 1).padStart(2, "0")}`, staffId: 1 }));
    const visitFacts = { manipulations: [], doctorDays: [] };
    const comparison = optimizeNurseSchedule({ month: "2026-07", staff: scenarioStaff, schedule, assignments: [], settings, visitFacts });
    assert.deepEqual(comparison.days.slice(0, cycleLength).map((day) => day.superProcedure[0]?.staffId),
      Array.from({ length: cycleLength }, (_, index) => Math.floor(index / 2) + 1));
  }
});
