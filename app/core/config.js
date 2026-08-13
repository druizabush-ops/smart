import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function intEnv(name, fallback, min, max) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function boolEnv(name, fallback = false) {
  const value = process.env[name];
  return value === undefined ? fallback : value === "true";
}

export function loadConfig(overrides = {}) {
  const dataDir = path.resolve(overrides.dataDir || process.env.SMART_DATA_DIR || path.join(projectRoot, "runtime"));
  return Object.freeze({
    projectRoot,
    host: overrides.host || process.env.SMART_HOST || "127.0.0.1",
    port: overrides.port || intEnv("SMART_PORT", 4280, 1, 65535),
    dataDir,
    databasePath: overrides.databasePath || path.join(dataDir, "smart.sqlite"),
    backupDir: overrides.backupDir || path.join(dataDir, "backups"),
    uploadDir: overrides.uploadDir || path.join(dataDir, "uploads"),
    generatedDir: overrides.generatedDir || path.join(dataDir, "generated"),
    timezone: overrides.timezone || process.env.SMART_TIMEZONE || "Asia/Tashkent",
    sessionHours: overrides.sessionHours || intEnv("SMART_SESSION_HOURS", 12, 1, 720),
    cookieSecure: overrides.cookieSecure ?? boolEnv("SMART_COOKIE_SECURE"),
    trustProxy: overrides.trustProxy ?? boolEnv("SMART_TRUST_PROXY"),
    environment: overrides.environment || process.env.NODE_ENV || "development"
  });
}
