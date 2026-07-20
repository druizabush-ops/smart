import assert from "node:assert/strict";
import test from "node:test";
import { Storage } from "../../../core/storage/database.js";
import { migration001 } from "../migrations/001_initial.js";
import { SpravkiRepository } from "../repository.js";

test("spravki repository preserves the V2 request and finance flow", () => {
  const storage = new Storage(":memory:");
  storage.exec(migration001.sql);
  const repository = new SpravkiRepository(storage);
  const clinic = repository.saveClinic({ name: "Клиника А", active: true });
  const service = repository.saveService({ name: "Справка", clinicIds: [clinic.id], purchasePriceMinor: 10000, salePriceMinor: 15000, active: true });
  const id = repository.createRequest({ patientName: "Иванов Иван", patientPhone: "+998901234567", clinicId: clinic.id, serviceId: service.id, fields: {}, comment: "", clientPaid: true }, 1);
  assert.equal(repository.request(id).status, "created");
  repository.updateStatus(id, "ready");
  assert.equal(repository.finance()[0].debtTotalMinor, 10000);
  repository.payment({ clinicId: clinic.id, amountMinor: 10000, comment: "" }, 1);
  assert.equal(repository.finance()[0].debtTotalMinor, 0);
  assert.equal(repository.cash().balanceMinor, 15000);
  storage.close();
});
