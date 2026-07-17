export const migration001 = {
  version: 1,
  name: "renovatio_integration",
  sql: `
    CREATE TABLE renovatio_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      base_url TEXT NOT NULL DEFAULT 'https://app.rnova.org/api/public',
      api_version TEXT NOT NULL DEFAULT '',
      api_key TEXT NOT NULL DEFAULT '',
      users_method TEXT NOT NULL DEFAULT 'getUsers',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER REFERENCES platform_users(id)
    );
    INSERT INTO renovatio_settings(id, updated_at) VALUES (1, CURRENT_TIMESTAMP);

    CREATE TABLE renovatio_users (
      external_user_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      birth_date TEXT,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      role_titles_json TEXT NOT NULL DEFAULT '[]',
      profession_titles_json TEXT NOT NULL DEFAULT '[]',
      clinic_titles_json TEXT NOT NULL DEFAULT '[]',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      raw_json TEXT NOT NULL,
      synced_at TEXT NOT NULL
    );
    CREATE INDEX idx_renovatio_users_name ON renovatio_users(is_deleted, name);

    CREATE TABLE renovatio_employee_links (
      employee_profile_id INTEGER PRIMARY KEY,
      external_user_id TEXT NOT NULL UNIQUE REFERENCES renovatio_users(external_user_id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL REFERENCES platform_users(id),
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL REFERENCES platform_users(id)
    );
  `
};
