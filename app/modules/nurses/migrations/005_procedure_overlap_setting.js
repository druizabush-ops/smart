export const migration005 = {
  version: 5,
  name: "procedure_overlap_setting",
  sql: `
    ALTER TABLE nurses_settings ADD COLUMN assistant_procedure_overlap_enabled INTEGER NOT NULL DEFAULT 1 CHECK (assistant_procedure_overlap_enabled IN (0, 1));
  `
};
