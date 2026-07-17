import assert from "node:assert/strict";
import test from "node:test";
import { calculatePayroll } from "../../modules/administrators/service.js";

test("administrator payroll uses MIS facts when they are available", () => {
  const staff = [{ id: 1, displayName: "Administrator" }];
  const schedule = [
    ...Array.from({ length: 10 }, (_, index) => ({ staffId: 1, workDate: `2026-07-${String(index + 1).padStart(2, "0")}`, shiftType: "full" })),
    ...Array.from({ length: 4 }, (_, index) => ({ staffId: 1, workDate: `2026-07-${String(index + 11).padStart(2, "0")}`, shiftType: "half" }))
  ];
  const inputs = [{
    staffId: 1,
    checkedDialogs: 10,
    correctDialogs: 9,
    criticalViolation: 0,
    paidVisits: 0,
    labRevenue: 0,
    hasComplaints: 0,
    upsellViolation: 0,
    medicalAdviceViolation: 0,
    dataError: 0,
    manipulationViolation: 0
  }];
  const settings = { clinicVisitPlan: 300, clinicLabRevenuePlan: 276000, fullShiftRate: 1000, halfShiftRate: 500 };
  const facts = [{ staffId: 1, authorId: "rn-1", totalVisits: 320, completedVisits: 310, paidVisits: 307, paidMinor: 29400000 }];

  const payroll = calculatePayroll({ staff, schedule, inputs, settings, facts });
  const row = payroll.rows[0];

  assert.equal(row.kpiSource, "mis");
  assert.equal(row.paidVisits, 307);
  assert.equal(row.labRevenue, 294000);
  assert.equal(row.visitAward, 3000);
  assert.equal(row.labAward, 5000);
  assert.equal(row.bonusAward, 5000);
  assert.equal(row.total, 30000);
});
