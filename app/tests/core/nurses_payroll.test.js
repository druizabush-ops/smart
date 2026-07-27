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

test("Renovatio date-time values expose visit clock time", () => {
  assert.equal(minutes("26.07.2026 08:30"), 510);
  assert.equal(minutes("2026-07-26T18:00:00"), 1080);
  assert.equal(minutes("Некорректное время"), null);
});

test("ideal comparison separates dental rooms and avoids procedure overlap when it increases pay", () => {
  const schedule = [{ workDate: "2026-07-04", staffId: 1, startTime: "07:00", endTime: "19:00" }];
  const assignments = [
    { workDate: "2026-07-04", doctorId: "d1", doctorName: "Врач 1", staffId: 1, manualHours: null },
    { workDate: "2026-07-04", doctorId: "d2", doctorName: "Врач 2", staffId: 1, manualHours: null }
  ];
  const visitFacts = { manipulations: [], doctorDays: [
    { date: "2026-07-04", doctorId: "d1", doctorName: "Врач 1", start: "08:00", end: "12:00", hours: 4 },
    { date: "2026-07-04", doctorId: "d2", doctorName: "Врач 2", start: "09:00", end: "13:00", hours: 4 }
  ] };
  const payroll = calculatePayroll({ staff, schedule, assignments, settings, visitFacts });
  const comparison = optimizeNurseSchedule({ staff, schedule, assignments, settings, visitFacts, payroll });
  assert.deepEqual(new Set(comparison.days[0].ideal.map((v) => v.staffId)), new Set([1, 2]));
  assert.equal(comparison.currentAssistantPay, 1260);
  assert.equal(comparison.idealAssistantPay, 2100);
  assert.equal(comparison.gain, 840);
});
