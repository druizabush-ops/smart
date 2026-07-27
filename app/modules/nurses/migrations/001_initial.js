export const migration001 = {
  version: 1,
  name: "initial",
  sql: `
    CREATE TABLE nurses_staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      display_name TEXT NOT NULL,
      employment_type TEXT NOT NULL DEFAULT 'staff' CHECK (employment_type IN ('staff', 'visiting')),
      schedule_color TEXT NOT NULL DEFAULT '#2f80ed',
      rotation_order INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER
    );
    CREATE TABLE nurses_procedure_shifts (
      work_date TEXT NOT NULL,
      staff_id INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER,
      PRIMARY KEY (work_date, staff_id),
      FOREIGN KEY (staff_id) REFERENCES nurses_staff(id)
    );
    CREATE INDEX idx_nurses_procedure_month ON nurses_procedure_shifts(work_date);
    CREATE TABLE nurses_assistant_assignments (
      work_date TEXT NOT NULL,
      doctor_id TEXT NOT NULL,
      doctor_name TEXT NOT NULL DEFAULT '',
      staff_id INTEGER NOT NULL,
      cabinet_order INTEGER NOT NULL DEFAULT 1 CHECK (cabinet_order IN (1, 2)),
      manual_hours REAL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER,
      PRIMARY KEY (work_date, doctor_id),
      FOREIGN KEY (staff_id) REFERENCES nurses_staff(id)
    );
    CREATE INDEX idx_nurses_assistant_month ON nurses_assistant_assignments(work_date);
    CREATE TABLE nurses_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      procedure_shift_rate REAL NOT NULL DEFAULT 4000,
      assistant_staff_rate REAL NOT NULL DEFAULT 400,
      assistant_visiting_rate REAL NOT NULL DEFAULT 300,
      assistant_procedure_rate REAL NOT NULL DEFAULT 200,
      instrument_hours REAL NOT NULL DEFAULT 0.2,
      manipulation_rates_json TEXT NOT NULL DEFAULT '{"im":50,"iv":50,"drip":50,"sc":50}',
      dentist_names_json TEXT NOT NULL DEFAULT '["Арейьева","Зиновьева","Таниев","Лепаев"]',
      updated_at TEXT NOT NULL,
      updated_by_user_id INTEGER
    );
  `
};
