import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createApplication } from "../../server.js";
import { assertValidFullBackup, createFullBackup, restoreFullBackup, startDailyBackups } from "../../core/storage/backup.js";

test("full backup and restore keep the database, source document and generated PDF together", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-full-restore-"));
  let app = createApplication({ dataDir, environment: "test" });
  const config = app.context.config;
  const document = path.join(config.uploadDir, "spravki", "17", "passport.webp");
  const generated = path.join(config.generatedDir, "spravki", "17", "certificate.pdf");
  fs.mkdirSync(path.dirname(document), { recursive: true });
  fs.mkdirSync(path.dirname(generated), { recursive: true });
  fs.writeFileSync(document, Buffer.from("RIFFxxxxWEBPbackup-document"));
  fs.writeFileSync(generated, Buffer.from("%PDF-1.4\nbackup-pdf"));
  app.context.storage.prepare(`INSERT OR REPLACE INTO platform_settings(key,value_json,updated_at,updated_by_user_id)
    VALUES('restore-proof','"before"',CURRENT_TIMESTAMP,1)`).run();
  const backup = createFullBackup(app.context.storage, config, "restore-test", { retain: 14 });
  assertValidFullBackup(backup);
  assert.equal(fs.statSync(path.join(backup, "uploads", "spravki")).isDirectory(), true);
  assert.equal(fs.statSync(path.join(backup, "generated", "spravki")).isDirectory(), true);
  app.context.storage.prepare("UPDATE platform_settings SET value_json='\"after\"' WHERE key='restore-proof'").run();
  fs.writeFileSync(document, "changed");
  fs.writeFileSync(generated, "changed");
  app.close();

  restoreFullBackup(backup, config);
  app = createApplication({ dataDir, environment: "test" });
  assert.equal(app.context.storage.prepare("SELECT value_json AS value FROM platform_settings WHERE key='restore-proof'").get().value, '"before"');
  assert.equal(fs.readFileSync(document, "utf8"), "RIFFxxxxWEBPbackup-document");
  assert.equal(fs.readFileSync(generated, "utf8"), "%PDF-1.4\nbackup-pdf");
  app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("full backup rotation keeps only the latest 14 verified packages", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-full-rotation-"));
  const app = createApplication({ dataDir, environment: "test" });
  for (let index = 0; index < 14; index += 1) {
    const backup = createFullBackup(app.context.storage, app.context.config, `rotation-${index}`, { retain: 14 });
    assertValidFullBackup(backup);
  }
  const corrupt = path.join(app.context.config.backupDir, "smart-full-corrupt-newer");
  fs.mkdirSync(corrupt, { recursive: true });
  fs.writeFileSync(path.join(corrupt, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString() }));
  const latest = createFullBackup(app.context.storage, app.context.config, "rotation-14", { retain: 14 });
  assertValidFullBackup(latest);
  const backups = fs.readdirSync(app.context.config.backupDir)
    .filter((name) => name.startsWith("smart-full-") && !name.startsWith("."));
  const verified = backups.filter((name) => {
    try { assertValidFullBackup(path.join(app.context.config.backupDir, name)); return true; }
    catch { return false; }
  });
  assert.equal(verified.length, 14);
  assert.equal(verified.some((name) => name.includes("rotation-0-")), false);
  assert.equal(fs.existsSync(corrupt), true);
  app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("full backup validation rejects an incomplete checksum inventory", () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-full-inventory-"));
  const app = createApplication({ dataDir, environment: "test" });
  const backup = createFullBackup(app.context.storage, app.context.config, "inventory", { retain: 14 });
  const checksumsFile = path.join(backup, "checksums.json");
  const checksums = JSON.parse(fs.readFileSync(checksumsFile, "utf8"));
  delete checksums["smart.sqlite"];
  fs.writeFileSync(checksumsFile, `${JSON.stringify(checksums, null, 2)}\n`);
  assert.throws(() => assertValidFullBackup(backup), /checksums/);
  app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("daily backup scheduler creates no more than one package per clinic date", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "smart-daily-backup-"));
  const app = createApplication({ dataDir, environment: "test" });
  const corrupt = path.join(app.context.config.backupDir, "smart-full-daily-corrupt");
  fs.mkdirSync(corrupt, { recursive: true });
  fs.writeFileSync(path.join(corrupt, "manifest.json"), JSON.stringify({ createdAt: new Date().toISOString() }));
  let created = 0;
  const first = new Promise((resolve, reject) => {
    const stop = startDailyBackups(app.context.storage, app.context.config,
      { onSuccess(file) { created += 1; stop(); resolve(file); }, onError: reject });
  });
  await first;
  const stopSecond = startDailyBackups(app.context.storage, app.context.config,
    { onSuccess() { created += 1; }, onError(error) { throw error; } });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  stopSecond();
  assert.equal(created, 1);
  app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
