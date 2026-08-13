import assert from "node:assert/strict";
import test from "node:test";
import { VisitsService, mergePatientData } from "./service.js";

test("visits enriches missing passport, SNILS and addresses through Renovatio getPatient", async () => {
  const calls = [];
  let storedAppointments = [];
  const registry = { call(caller, target, operation, input) {
    assert.equal(target, "renovatio");
    assert.equal(operation, "request");
    calls.push(input);
    if (input.method === "getAppointments" && input.apiVersion === "v2") return Promise.resolve([]);
    if (input.method === "getAppointments") return Promise.resolve([{
      id: "visit-1", time_start: "13.08.2026 09:00", patient_id: "patient-1", patient_name: "Иванов Иван",
      patient_birth_date: "01.02.1990", doctor_id: "45317", services: [], patient_data: {}
    }]);
    if (input.method === "getPatient") return Promise.resolve({ patient_id: "patient-1", number: "77",
      last_name: "Иванов", first_name: "Иван", birth_date: "01.02.1990", mobile: "+79990000000", date_updated: "13.08.2026",
      documents: { passport: { series: "1234", number: "567890", date: "01.01.2020",
        place: "ОВД Тест", code: "770-001" }, insurance: { number: "111-222-333 44" } },
      address_legal: [{ region: "Регион", city: "Город", street: "Мира", house: "1" }],
      address: [{ city: "Город", street: "Ленина", house: "2" }] });
    throw new Error(`Unexpected call: ${input.method}`);
  } };
  const service = new VisitsService({ storage: { transaction(callback) { return callback({}); } },
    repository: { upsertAppointments(appointments) { storedAppointments = appointments; } },
    registry, audit: { record() {} }, events: { enqueue() {} }, platform: {} });
  const result = await service.syncAppointments({ dateFrom: "2026-08-13", dateTo: "2026-08-13" },
    { user: { id: 1, organization_id: 1 }, requestId: "patient-enrichment" });
  assert.equal(result.count, 1);
  assert.equal(calls.filter((call) => call.method === "getPatient").length, 1);
  assert.deepEqual(calls.find((call) => call.method === "getPatient").params,
    { id: "patient-1", with_documents: "1" });
  assert.equal(storedAppointments[0].patientData.snils, "111-222-333 44");
  assert.equal(storedAppointments[0].patientData.passport.number, "567890");
  assert.equal(storedAppointments[0].patientData.legal_address.street, "Мира");
  assert.equal(storedAppointments[0].patientData.home_address.street, "Ленина");
  assert.equal(storedAppointments[0].patientBirthDate, "1990-02-01");
  assert.equal(storedAppointments[0].patientNumber, "77");
});

test("patient enrichment preserves complete appointment data and normalizes document aliases", () => {
  const merged = mergePatientData({ snils: "existing", passport: { series: "AA", number: "1" },
    legal_address: { city: "Свой город" } }, { documents: { passport: { series: "BB", number: "2" },
      insurance: "remote" }, address_legal: [{ city: "Чужой город" }] });
  assert.equal(merged.snils, "existing");
  assert.equal(merged.passport.series, "AA");
  assert.equal(merged.legal_address.city, "Свой город");
});
