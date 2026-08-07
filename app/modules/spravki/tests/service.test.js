import assert from "node:assert/strict";
import test from "node:test";
import { Storage } from "../../../core/storage/database.js";
import { migration001 } from "../migrations/001_initial.js";
import { migration002 } from "../migrations/002_mis_workflow.js";
import { SpravkiRepository } from "../repository.js";

test("spravki imports a MIS service once and advances the workflow", () => {
  const storage = new Storage(":memory:");
  storage.exec(migration001.sql);
  storage.exec(migration002.sql);
  const repository = new SpravkiRepository(storage);
  const catalog = repository.ensureMisCatalog();
  const serviceId = catalog.ensureService("ву_1", "Справка на ВУ");
  const visit = { appointmentId: "visit-1", patientId: "patient-1", patientName: "Иванов Иван",
    patientPhone: "+998901234567", patientNumber: "42", patientBirthDate: "1990-01-01", visitDate: "2026-08-07" };
  const service = { id: "service-1", code: "ВУ_1" };
  const first = repository.importRequest(visit, service, serviceId, catalog.clinicId, 1);
  const duplicate = repository.importRequest(visit, service, serviceId, catalog.clinicId, 1);
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(repository.request(first.id).workflowStatus, "reception");
  repository.updateWorkflow(first.id, "reception", "doctor", "", 1);
  repository.updateWorkflow(first.id, "doctor", "ready", "", 2);
  assert.equal(repository.request(first.id).workflowStatus, "ready");
  assert.equal(repository.counts().ready, 1);
  storage.close();
});
