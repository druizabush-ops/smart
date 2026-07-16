import { createHash } from "node:crypto";
import { sqlNow } from "./database.js";

export const coreMigrations = [
  {
    version: 1,
    name: "platform_core",
    sql: `
      CREATE TABLE platform_organizations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        legal_name TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE TABLE platform_units (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES platform_organizations(id),
        name TEXT NOT NULL,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (organization_id, name)
      );
      CREATE TABLE platform_roles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_system INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE platform_role_permissions (
        role_id TEXT NOT NULL REFERENCES platform_roles(id) ON DELETE CASCADE,
        permission TEXT NOT NULL,
        PRIMARY KEY (role_id, permission)
      );
      CREATE TABLE platform_users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES platform_organizations(id),
        unit_id INTEGER REFERENCES platform_units(id),
        role_id TEXT NOT NULL REFERENCES platform_roles(id),
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        full_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_blocked INTEGER NOT NULL DEFAULT 0,
        is_archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE platform_sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        csrf_token TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES platform_users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );
      CREATE INDEX idx_platform_sessions_token ON platform_sessions(token_hash);
      CREATE INDEX idx_platform_sessions_expiry ON platform_sessions(expires_at);
      CREATE TABLE platform_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by_user_id INTEGER REFERENCES platform_users(id)
      );
      CREATE TABLE platform_module_settings (
        module_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        updated_by_user_id INTEGER REFERENCES platform_users(id),
        PRIMARY KEY (module_id, key)
      );
      CREATE TABLE platform_audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        occurred_at TEXT NOT NULL,
        actor_user_id INTEGER REFERENCES platform_users(id),
        action TEXT NOT NULL,
        module_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        details_json TEXT NOT NULL DEFAULT '{}',
        request_id TEXT
      );
      CREATE INDEX idx_platform_audit_time ON platform_audit_log(occurred_at DESC);
      CREATE TABLE platform_outbox (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        producer TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        actor_user_id INTEGER REFERENCES platform_users(id),
        organization_id INTEGER,
        entity_id TEXT,
        payload_json TEXT NOT NULL,
        processed_at TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );
    `
  },
  {
    version: 2,
    name: "employee_profiles",
    sql: `
      CREATE TABLE platform_employee_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        organization_id INTEGER NOT NULL REFERENCES platform_organizations(id),
        user_id INTEGER NOT NULL UNIQUE REFERENCES platform_users(id) ON DELETE CASCADE,
        full_name TEXT NOT NULL,
        birth_date TEXT,
        employment_start_date TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        created_by_user_id INTEGER NOT NULL REFERENCES platform_users(id),
        updated_at TEXT NOT NULL,
        updated_by_user_id INTEGER NOT NULL REFERENCES platform_users(id),
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX idx_platform_employee_profiles_name
        ON platform_employee_profiles(organization_id, full_name);
    `
  }
];

function checksum(migration) {
  return createHash("sha256").update(`${migration.name}\n${migration.sql}`).digest("hex");
}

export function ensureMigrationTable(storage) {
  storage.exec(`CREATE TABLE IF NOT EXISTS platform_migrations (
    module_id TEXT NOT NULL, version INTEGER NOT NULL, name TEXT NOT NULL,
    checksum TEXT NOT NULL, applied_at TEXT NOT NULL,
    PRIMARY KEY (module_id, version)
  )`);
}

export function runMigrations(storage, moduleId, migrations) {
  ensureMigrationTable(storage);
  const applied = storage.prepare("SELECT version, checksum FROM platform_migrations WHERE module_id = ? ORDER BY version").all(moduleId);
  const appliedByVersion = new Map(applied.map((row) => [Number(row.version), row.checksum]));
  for (const migration of migrations) {
    const hash = checksum(migration);
    if (appliedByVersion.has(migration.version)) {
      if (appliedByVersion.get(migration.version) !== hash) throw new Error(`Published migration changed: ${moduleId}/${migration.version}`);
      continue;
    }
    storage.transaction((tx) => {
      tx.exec(migration.sql);
      tx.prepare("INSERT INTO platform_migrations(module_id, version, name, checksum, applied_at) VALUES (?, ?, ?, ?, ?)")
        .run(moduleId, migration.version, migration.name, hash, sqlNow());
    });
  }
}

export function seedPlatform(storage) {
  const now = sqlNow();
  storage.transaction((tx) => {
    tx.prepare("INSERT OR IGNORE INTO platform_organizations(id, name, legal_name, updated_at) VALUES (1, ?, ?, ?)")
      .run("Медицинский центр «Смарт»", "ООО «Смарт»", now);
    tx.prepare("INSERT OR IGNORE INTO platform_roles(id, name, is_system, created_at, updated_at) VALUES ('admin', ?, 1, ?, ?)")
      .run("Администратор", now, now);
    tx.prepare("INSERT OR IGNORE INTO platform_units(organization_id, name, created_at, updated_at) VALUES (1, ?, ?, ?)")
      .run("Основное подразделение", now, now);
  });
}
