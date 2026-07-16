export const migration001 = {
  version: 1,
  name: "example_items",
  sql: `
    CREATE TABLE example_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL REFERENCES platform_users(id),
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER NOT NULL REFERENCES platform_users(id),
      archived_at TEXT,
      archived_by_user_id INTEGER REFERENCES platform_users(id),
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX idx_example_items_active ON example_items(archived_at, updated_at DESC);
  `
};
