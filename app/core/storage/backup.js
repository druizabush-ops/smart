import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

function quoteSql(value) {
  return String(value).replaceAll("'", "''");
}

export function createBackup(storage, backupDir, label = "manual") {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(backupDir, `smart-${label}-${stamp}.sqlite`);
  storage.exec(`VACUUM INTO '${quoteSql(target)}'`);
  return target;
}

export function assertValidBackup(filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size < 100) throw new Error("Backup file is missing or empty");
}

export function createFullBackup(storage, config, label = "manual", { retain = 14 } = {}) {
  fs.mkdirSync(config.backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const cleanLabel = String(label || "manual").replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 40) || "manual";
  const name = `smart-full-${cleanLabel}-${stamp}`;
  const partial = path.join(config.backupDir, `.${name}.partial-${randomUUID()}`);
  const target = path.join(config.backupDir, name);

  try {
    fs.mkdirSync(partial, { recursive: true, mode: 0o700 });
    const databaseTarget = path.join(partial, "smart.sqlite");
    storage.exec(`VACUUM INTO '${quoteSql(databaseTarget)}'`);
    assertSqliteIntegrity(databaseTarget);

    copyTreeIfPresent(path.join(config.uploadDir, "spravki"), path.join(partial, "uploads", "spravki"));
    copyTreeIfPresent(path.join(config.generatedDir, "spravki"), path.join(partial, "generated", "spravki"));
    fs.mkdirSync(path.join(partial, "uploads", "spravki"), { recursive: true, mode: 0o700 });
    fs.mkdirSync(path.join(partial, "generated", "spravki"), { recursive: true, mode: 0o700 });

    const manifest = {
      formatVersion: 1,
      createdAt: new Date().toISOString(),
      timezone: config.timezone,
      systemVersion: readSystemVersion(config.projectRoot),
      databaseFile: "smart.sqlite",
      schemaVersions: storage.prepare(`SELECT module_id AS moduleId, MAX(version) AS version
        FROM platform_migrations GROUP BY module_id ORDER BY module_id`).all(),
      includes: ["smart.sqlite", "uploads/spravki", "generated/spravki"]
    };
    writeJson(path.join(partial, "manifest.json"), manifest);
    writeJson(path.join(partial, "checksums.json"), checksumsFor(partial));
    assertValidFullBackup(partial);
    fs.renameSync(partial, target);
    rotateFullBackups(config.backupDir, retain);
    return target;
  } catch (error) {
    fs.rmSync(partial, { recursive: true, force: true });
    throw error;
  }
}

export function assertValidFullBackup(directory) {
  const root = path.resolve(directory);
  const manifestPath = path.join(root, "manifest.json");
  const checksumsPath = path.join(root, "checksums.json");
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error("Full backup directory is missing");
  if (!fs.existsSync(manifestPath) || !fs.existsSync(checksumsPath)) throw new Error("Full backup manifest is missing");
  const manifest = readJson(manifestPath);
  const checksums = readJson(checksumsPath);
  if (manifest?.formatVersion !== 1 || manifest?.databaseFile !== "smart.sqlite") throw new Error("Unsupported full backup format");
  if (!manifest.createdAt || Number.isNaN(Date.parse(manifest.createdAt)) || !manifest.timezone
    || !manifest.systemVersion || !Array.isArray(manifest.schemaVersions) || !Array.isArray(manifest.includes)) {
    throw new Error("Full backup manifest metadata is incomplete");
  }
  const requiredIncludes = ["smart.sqlite", "uploads/spravki", "generated/spravki"];
  if (requiredIncludes.some((relative) => !manifest.includes.includes(relative))) {
    throw new Error("Full backup manifest omits a required component");
  }
  for (const relative of requiredIncludes.slice(1)) {
    if (!fs.statSync(path.join(root, relative), { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Backup directory is missing: ${relative}`);
    }
  }
  if (!checksums || typeof checksums !== "object" || Array.isArray(checksums)) throw new Error("Backup checksums are invalid");
  const actualFiles = listFiles(root).filter((relative) => relative !== "checksums.json").sort();
  const listedFiles = Object.keys(checksums).sort();
  if (actualFiles.length !== listedFiles.length || actualFiles.some((relative, index) => relative !== listedFiles[index])) {
    throw new Error("Backup checksums do not cover every file");
  }
  if (!listedFiles.includes("smart.sqlite") || !listedFiles.includes("manifest.json")) {
    throw new Error("Backup checksums omit a required file");
  }
  for (const [relative, expected] of Object.entries(checksums || {})) {
    if (!isSafeRelative(relative)) throw new Error("Unsafe path in backup checksum manifest");
    const file = path.resolve(root, relative);
    if (!file.startsWith(`${root}${path.sep}`) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Backup file is missing: ${relative}`);
    }
    if (sha256File(file) !== expected) throw new Error(`Backup checksum mismatch: ${relative}`);
  }
  assertSqliteIntegrity(path.join(root, "smart.sqlite"));
  return { manifest, files: Object.keys(checksums).length };
}

export function restoreFullBackup(directory, config) {
  const source = path.resolve(directory);
  const validation = assertValidFullBackup(source);
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(config.uploadDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(config.generatedDir, { recursive: true, mode: 0o700 });
  const operation = randomUUID();
  const staging = path.join(config.dataDir, `.restore-staging-${operation}`);
  const rollback = path.join(config.dataDir, `.restore-rollback-${operation}`);
  const movedTargets = new Set();
  const installedTargets = new Set();
  const targets = [
    { source: path.join(source, "smart.sqlite"), staged: path.join(staging, "smart.sqlite"), target: config.databasePath, type: "file" },
    { source: path.join(source, "uploads", "spravki"), staged: path.join(staging, "uploads", "spravki"), target: path.join(config.uploadDir, "spravki"), type: "directory" },
    { source: path.join(source, "generated", "spravki"), staged: path.join(staging, "generated", "spravki"), target: path.join(config.generatedDir, "spravki"), type: "directory" }
  ];
  try {
    fs.mkdirSync(staging, { recursive: true, mode: 0o700 });
    for (const item of targets) {
      if (fs.existsSync(item.source)) copyTreeIfPresent(item.source, item.staged);
      else fs.mkdirSync(item.staged, { recursive: true, mode: 0o700 });
    }
    assertSqliteIntegrity(path.join(staging, "smart.sqlite"));
    fs.mkdirSync(rollback, { recursive: true, mode: 0o700 });
    for (const [index, item] of targets.entries()) {
      if (fs.existsSync(item.target)) { fs.renameSync(item.target, path.join(rollback, String(index))); movedTargets.add(index); }
      fs.mkdirSync(path.dirname(item.target), { recursive: true, mode: 0o700 });
      fs.renameSync(item.staged, item.target);
      installedTargets.add(index);
    }
    assertSqliteIntegrity(config.databasePath);
    fs.rmSync(rollback, { recursive: true, force: true });
    fs.rmSync(staging, { recursive: true, force: true });
    return { restoredAt: new Date().toISOString(), backup: source, files: validation.files };
  } catch (error) {
    for (const [index, item] of [...targets].reverse().entries()) {
      const originalIndex = targets.length - 1 - index;
      if (installedTargets.has(originalIndex) && fs.existsSync(item.target)) fs.rmSync(item.target, { recursive: true, force: true });
      const previous = path.join(rollback, String(originalIndex));
      if (movedTargets.has(originalIndex) && fs.existsSync(previous)) {
        fs.mkdirSync(path.dirname(item.target), { recursive: true, mode: 0o700 });
        fs.renameSync(previous, item.target);
      }
    }
    fs.rmSync(rollback, { recursive: true, force: true });
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

export function startDailyBackups(storage, config, { onSuccess = () => {}, onError = () => {} } = {}) {
  let running = false;
  const check = async () => {
    if (running) return;
    const today = localDate(new Date(), config.timezone);
    if (latestSuccessfulBackupDate(config.backupDir, config.timezone) === today) return;
    running = true;
    try { onSuccess(createFullBackup(storage, config, "daily", { retain: 14 })); }
    catch (error) { onError(error); }
    finally { running = false; }
  };
  const timer = setInterval(check, 15 * 60 * 1000);
  timer.unref?.();
  setTimeout(check, 1000).unref?.();
  return () => clearInterval(timer);
}

function rotateFullBackups(backupDir, retain) {
  const limit = Math.max(1, Number(retain) || 14);
  const backups = fs.readdirSync(backupDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("smart-full-") && !entry.name.startsWith("."))
    .map((entry) => ({ name: entry.name, path: path.join(backupDir, entry.name), mtime: fs.statSync(path.join(backupDir, entry.name)).mtimeMs }))
    .filter((entry) => { try { assertValidFullBackup(entry.path); return true; } catch { return false; } })
    .sort((a, b) => b.mtime - a.mtime);
  for (const backup of backups.slice(limit)) fs.rmSync(backup.path, { recursive: true, force: true });
}

function latestSuccessfulBackupDate(backupDir, timeZone) {
  if (!fs.existsSync(backupDir)) return null;
  const dates = fs.readdirSync(backupDir, { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name.startsWith("smart-full-"))
    .map((entry) => {
      try {
        const directory = path.join(backupDir, entry.name);
        const { manifest } = assertValidFullBackup(directory);
        return localDate(new Date(manifest.createdAt), timeZone);
      }
      catch { return null; }
    }).filter(Boolean).sort().reverse();
  return dates[0] || null;
}

function localDate(value, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value);
  const map = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function assertSqliteIntegrity(filePath) {
  assertValidBackup(filePath);
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    const result = database.prepare("PRAGMA integrity_check").get();
    if (String(result?.integrity_check || "").toLowerCase() !== "ok") throw new Error("SQLite integrity check failed");
    database.prepare("SELECT COUNT(*) AS count FROM platform_migrations").get();
  } finally {
    database.close();
  }
}

function copyTreeIfPresent(source, destination) {
  if (!fs.existsSync(source)) return;
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) throw new Error(`Backup source cannot be a symbolic link: ${source}`);
  if (stat.isDirectory()) {
    fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
    for (const entry of fs.readdirSync(source)) copyTreeIfPresent(path.join(source, entry), path.join(destination, entry));
    return;
  }
  if (!stat.isFile()) throw new Error(`Unsupported backup source entry: ${source}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, destination);
  fs.chmodSync(destination, 0o600);
}

function checksumsFor(root) {
  return Object.fromEntries(listFiles(root)
    .filter((relative) => relative !== "checksums.json")
    .map((relative) => [relative, sha256File(path.join(root, relative))]));
}

function listFiles(root, current = root) {
  const result = [];
  for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = path.join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Backup contains a symbolic link: ${absolute}`);
    if (entry.isDirectory()) result.push(...listFiles(root, absolute));
    else if (entry.isFile()) result.push(path.relative(root, absolute).split(path.sep).join("/"));
  }
  return result;
}

function sha256File(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readSystemVersion(projectRoot) {
  try { return readJson(path.join(projectRoot, "package.json")).version || "unknown"; }
  catch { return "unknown"; }
}

function isSafeRelative(value) {
  return Boolean(value) && !path.isAbsolute(value) && !String(value).split(/[\\/]/).includes("..");
}
