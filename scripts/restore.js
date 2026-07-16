import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "../app/core/config.js";

const source = process.argv[2] ? path.resolve(process.argv[2]) : null;
if (!source || !fs.existsSync(source)) {
  console.error("Usage: npm run restore -- <backup.sqlite>");
  process.exit(1);
}

const probe = new DatabaseSync(source, { readOnly: true });
try {
  probe.prepare("SELECT COUNT(*) FROM platform_migrations").get();
} catch {
  console.error("The selected file is not a compatible platform backup.");
  process.exit(1);
} finally {
  probe.close();
}

const config = loadConfig();
fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
if (fs.existsSync(config.databasePath)) {
  const safetyCopy = `${config.databasePath}.before-restore-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  fs.copyFileSync(config.databasePath, safetyCopy);
  console.log(`Safety copy: ${safetyCopy}`);
}
fs.copyFileSync(source, config.databasePath);
console.log(`Restored: ${config.databasePath}`);
