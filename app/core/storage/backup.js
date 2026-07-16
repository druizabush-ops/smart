import fs from "node:fs";
import path from "node:path";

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
