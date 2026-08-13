import fs from "node:fs";
import path from "node:path";
import { createApplication } from "../app/server.js";
import { assertValidFullBackup, createFullBackup, restoreFullBackup } from "../app/core/storage/backup.js";

const source = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!source || !fs.existsSync(source)) {
  console.error("Usage: npm run restore -- <full-backup-directory>");
  process.exit(1);
}
try {
  assertValidFullBackup(source);
} catch (error) {
  console.error(`The selected directory is not a valid full backup: ${error.message}`);
  process.exit(1);
}

const app = createApplication();
const config = app.context.config;
let safety;
try {
  safety = createFullBackup(app.context.storage, config, "before-restore", { retain: 14 });
} finally {
  app.close();
}
console.log(`Safety backup: ${safety}`);
const result = restoreFullBackup(source, config);
console.log(`Restored full package: ${result.backup}`);
