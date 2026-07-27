import assert from "node:assert/strict";
import test from "node:test";
import { Storage } from "../../../core/storage/database.js";
import { migration001 } from "../migrations/001_initial.js";
import { migration002 } from "../migrations/002_crown_track.js";
import { migration003 } from "../migrations/003_all_impression_types.js";
import { DentalMonitorRepository } from "../repository.js";
import { DentalMonitorService } from "../service.js";

test("dental monitor advances patients through consultation, impression and prosthesis", () => {
  const storage = new Storage(":memory:");
  migrate(storage);
  const visits = [
    visit("p1", "2026-06-01", 2600230, "Консультация стоматолога - ортопеда"),
    visit("p1", "2026-06-10", 2625651, "Снятие отиска с использованием А-силикона"),
    visit("p2", "2026-06-05", 2600230, "Консультация стоматолога - ортопеда"),
    visit("p2", "2026-06-12", 2625651, "Снятие отиска с использованием А-силикона"),
    visit("p2", "2026-06-25", 2600284, "Протезирование зубов полными съемными пластиночными протезами"),
    visit("p3", "2026-06-03", 2600230, "Консультация стоматолога - ортопеда"),
    visit("p3", "2026-06-11", 2625651, "Снятие отиска с использованием А-силикона"),
    visit("p3", "2026-06-24", 2600278, "Восстановление зуба коронкой (Металлокерамическая коронка)")
  ];
  const service = new DentalMonitorService({
    storage,
    repository: new DentalMonitorRepository(storage),
    registry: { call: () => visits }
  });
  const overview = service.overview(new URLSearchParams({ dateTo: "2026-07-10", status: "all" }));
  assert.equal(overview.patients.find((item) => item.patientId === "p1").state, "overdue");
  assert.equal(overview.patients.find((item) => item.patientId === "p1").currentStage, "impression");
  assert.equal(overview.patients.find((item) => item.patientId === "p1").firstConsultationDate, "2026-06-01");
  assert.equal(overview.patients.find((item) => item.patientId === "p2").state, "completed");
  assert.equal(overview.patients.find((item) => item.patientId === "p2").completionType, "prosthesis");
  assert.equal(overview.patients.find((item) => item.patientId === "p3").completionType, "crown");
  assert.equal(overview.summary.crowns, 1);
  assert.equal(overview.summary.prostheses, 1);
  storage.close();
});

test("dental monitor filters by first consultation date", () => {
  const storage = new Storage(":memory:");
  migrate(storage);
  const visits = [
    visit("p1", "2026-05-20", 2600230, "Консультация стоматолога - ортопеда"),
    visit("p2", "2026-06-15", 2600230, "Консультация стоматолога - ортопеда")
  ];
  const service = new DentalMonitorService({
    storage,
    repository: new DentalMonitorRepository(storage),
    registry: { call: () => visits }
  });
  const overview = service.overview(new URLSearchParams({
    dateTo: "2026-07-10", status: "all",
    consultationDateFrom: "2026-06-01", consultationDateTo: "2026-06-30"
  }));
  assert.deepEqual(overview.patients.map((item) => item.patientId), ["p2"]);
  storage.close();
});

test("dental monitor ignores services that are not attached to an invoice", () => {
  const storage = new Storage(":memory:");
  migrate(storage);
  const uninvoiced = visit("p1", "2026-06-01", 2600230, "Консультация стоматолога - ортопеда");
  uninvoiced.services[0].invoice_number = "";
  const service = new DentalMonitorService({
    storage,
    repository: new DentalMonitorRepository(storage),
    registry: { call: () => [uninvoiced] }
  });
  assert.equal(service.overview(new URLSearchParams({ dateTo: "2026-07-10", status: "all" })).patients.length, 0);
  storage.close();
});

test("alternative impression types advance the patient but missing impression keeps the call candidate", () => {
  const storage = new Storage(":memory:");
  migrate(storage);
  const visits = [
    visit("p1", "2026-05-01", 2600230, "Консультация стоматолога - ортопеда"),
    visit("p1", "2026-05-05", 2625653, "Снятие отиска с использованием альгинатных материалов"),
    visit("p2", "2026-05-01", 2600230, "Консультация стоматолога - ортопеда")
  ];
  const service = new DentalMonitorService({
    storage,
    repository: new DentalMonitorRepository(storage),
    registry: { call: () => visits }
  });
  const overview = service.overview(new URLSearchParams({ dateTo: "2026-06-30", status: "all" }));
  const withImpression = overview.patients.find((item) => item.patientId === "p1");
  const withoutImpression = overview.patients.find((item) => item.patientId === "p2");
  assert.equal(withImpression.currentStage, "impression");
  assert.equal(withImpression.currentStageLabel, "Слепок снят");
  assert.equal(withoutImpression.currentStage, "consultation");
  assert.equal(withoutImpression.state, "overdue");
  assert.equal(withoutImpression.nextExpected, "Позвонить и пригласить на установку");
  storage.close();
});

test("dental monitor includes only patients whose route starts with a consultation", () => {
  const storage = new Storage(":memory:");
  migrate(storage);
  const visits = [
    visit("p1", "2026-05-05", 2625653, "Снятие отиска с использованием альгинатных материалов"),
    visit("p2", "2026-04-20", 2600278, "Восстановление зуба коронкой (Металлокерамическая коронка)"),
    visit("p2", "2026-05-01", 2600230, "Консультация стоматолога - ортопеда")
  ];
  const service = new DentalMonitorService({
    storage,
    repository: new DentalMonitorRepository(storage),
    registry: { call: () => visits }
  });
  const overview = service.overview(new URLSearchParams({ dateTo: "2026-06-30", status: "all" }));
  assert.deepEqual(overview.patients.map((item) => item.patientId), ["p2"]);
  assert.equal(overview.patients[0].currentStage, "consultation");
  storage.close();
});

function visit(patientId, visitDate, serviceId, title) {
  return {
    appointmentId: `${patientId}-${visitDate}`, visitDate, patientId,
    patientName: `Пациент ${patientId}`, patientPhone: "+998000000000", patientNumber: patientId,
    services: [{ id: serviceId, title, invoice_number: `СЧ-${patientId}-${visitDate}` }]
  };
}

function migrate(storage) {
  storage.exec(migration001.sql);
  storage.exec(migration002.sql);
  storage.exec(migration003.sql);
}
