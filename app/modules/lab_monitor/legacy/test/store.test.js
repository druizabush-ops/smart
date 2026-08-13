const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { atomicWriteJson, createStore, readJsonWithRecovery } = require("../app/services/store");

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-lab-store-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("atomicWriteJson keeps a valid backup of the previous value", (t) => {
  const file = path.join(tempDir(t), "state.json");
  atomicWriteJson(file, { version: 1 });
  atomicWriteJson(file, { version: 2 });

  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { version: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.backup`, "utf8")), { version: 1 });
});

test("readJsonWithRecovery restores a corrupt primary file", (t) => {
  const file = path.join(tempDir(t), "state.json");
  fs.writeFileSync(file, "{broken", "utf8");
  fs.writeFileSync(`${file}.backup`, JSON.stringify({ visits: { 1: { id: "1" } } }), "utf8");

  const result = readJsonWithRecovery(file, {});

  assert.equal(result.recovered, true);
  assert.equal(result.value.visits[1].id, "1");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), result.value);
});

test("createStore flushes pending visit changes synchronously", (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  store.upsertVisit({ id: "42", patientName: "Test Patient" });

  assert.equal(store.flush(), true);
  store.close();
  const reopened = createStore(dir);
  assert.equal(reopened.getVisit("42").patientName, "Test Patient");
  assert.equal(reopened.storage.engine, "sqlite");
  reopened.close();
});

test("createStore refuses to silently discard two corrupt state copies", (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, "state.json"), "broken", "utf8");
  fs.writeFileSync(path.join(dir, "state.json.backup"), "also broken", "utf8");

  assert.throws(() => createStore(dir), /Cannot read state\.json or its backup/);
});

test("createStore externalizes base64 PDFs and can remove them", (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  const pdf = Buffer.from("%PDF-1.4\nminimal test PDF\n%%EOF\n");

  const visit = store.upsertVisit({
    id: "pdf-visit",
    pdfFiles: [{ name: "result.pdf", base64: pdf.toString("base64") }],
  });
  store.flush();

  assert.equal(visit.pdfFiles[0].base64, undefined);
  assert.equal(visit.pdfFiles[0].size, pdf.length);
  const resultPath = store.resolveDataPath(visit.pdfFiles[0].path);
  assert.deepEqual(fs.readFileSync(resultPath), pdf);
  assert.equal(fs.existsSync(path.join(dir, "smart-lab.sqlite")), true);
  assert.equal(store.health().resultFiles, 1);

  store.addDeliveryEvent("pdf-visit", "email", "sent", {
    recipient: "patient@example.test",
    note: "test delivery",
  });
  assert.equal(store.getDeliveryEvents("pdf-visit")[0].channel, "email");
  assert.equal(store.getDeliveryEvents("pdf-visit")[0].recipient, "patient@example.test");

  store.deleteVisitPdfs("pdf-visit");
  store.flush();
  assert.equal(fs.existsSync(resultPath), false);
  assert.deepEqual(store.getVisit("pdf-visit").pdfFiles, []);
  assert.equal(store.health().resultFiles, 0);
  assert.equal(store.health().deliveryEvents, 1);
  store.close();
});

test("createStore migrates existing embedded PDFs on startup", (t) => {
  const dir = tempDir(t);
  const pdf = Buffer.from("%PDF-1.4\nlegacy\n%%EOF\n");
  fs.writeFileSync(
    path.join(dir, "state.json"),
    JSON.stringify({ visits: { legacy: { id: "legacy", pdfFiles: [{ base64: pdf.toString("base64") }] } }, logs: [] }),
  );

  const store = createStore(dir);
  const migrated = store.getVisit("legacy").pdfFiles[0];
  assert.equal(migrated.base64, undefined);
  assert.deepEqual(fs.readFileSync(store.resolveDataPath(migrated.path)), pdf);
  assert.equal(store.storage.migratedFromJson, true);
  store.close();

  const reopened = createStore(dir);
  assert.equal(reopened.getVisit("legacy").pdfFiles[0].base64, undefined);
  reopened.close();
});

test("SQLite visit indexes back category and readiness filters", (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  store.upsertVisit({ id: "ready", ready: true, hasLabRequest: true, patientName: "Ready" });
  store.upsertVisit({ id: "waiting", ready: false, hasLabRequest: true, patientName: "Waiting" });
  store.upsertVisit({ id: "weapon", ready: false, hasLabRequest: true, isWeapon: true, patientName: "Weapon" });

  assert.deepEqual(store.listVisits({ ready: "true", view: "all" }).map((visit) => visit.id), ["ready"]);
  assert.deepEqual(store.listVisits({ view: "weapon" }).map((visit) => visit.id), ["weapon"]);
  store.close();

  const db = new DatabaseSync(path.join(dir, "smart-lab.sqlite"), { readOnly: true });
  const indexes = new Set(db.prepare("PRAGMA index_list(visits)").all().map((index) => index.name));
  assert.equal(indexes.has("visits_ready_idx"), true);
  assert.equal(indexes.has("visits_category_idx"), true);
  assert.equal(indexes.has("visits_time_start_idx"), true);
  db.close();
});

test("pending clinic pickups stay separate and collected visits move to sent", (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  store.upsertVisit({ id: "pickup", ready: true, hasLabRequest: true, clinicPickupAt: "2026-07-23T10:00:00Z" });
  store.upsertVisit({
    id: "collected",
    ready: true,
    hasLabRequest: true,
    clinicPickupAt: "2026-07-22T10:00:00Z",
    manualSentAt: "2026-07-23T11:00:00Z",
  });
  store.upsertVisit({ id: "send", ready: true, hasLabRequest: true });

  assert.deepEqual(store.listVisits({ view: "status" }).map((visit) => visit.id), ["send", "pickup", "collected"]);
  assert.deepEqual(store.listVisits({ view: "clinic-pickup" }).map((visit) => visit.id), ["pickup"]);
  assert.equal(store.getStats().readyUnsent, 1);
  assert.equal(store.getStats().readySent, 1);
  assert.equal(store.getStats().clinicPickup, 1);
  store.close();
});
