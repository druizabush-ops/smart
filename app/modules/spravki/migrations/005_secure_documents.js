export const migration005 = {
  version: 5,
  name: "spravki_secure_documents",
  sql: `
    ALTER TABLE spravki_documents ADD COLUMN sha256 TEXT NOT NULL DEFAULT '';
    ALTER TABLE spravki_documents ADD COLUMN rotation_degrees INTEGER NOT NULL DEFAULT 0
      CHECK (rotation_degrees IN (0,90,180,270));
    ALTER TABLE spravki_documents ADD COLUMN page_rotations_json TEXT NOT NULL DEFAULT '{}';
    ALTER TABLE spravki_documents ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE spravki_documents ADD COLUMN updated_at TEXT;
    ALTER TABLE spravki_documents ADD COLUMN updated_by_user_id INTEGER;
    ALTER TABLE spravki_documents ADD COLUMN deleted_at TEXT;
    ALTER TABLE spravki_documents ADD COLUMN deleted_by_user_id INTEGER;
    ALTER TABLE spravki_documents ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
    UPDATE spravki_documents SET updated_at=created_at,updated_by_user_id=created_by_user_id,
      sort_order=id*10 WHERE updated_at IS NULL;
    CREATE INDEX idx_spravki_documents_active_order
      ON spravki_documents(request_id, deleted_at, sort_order, created_at);
    CREATE INDEX idx_spravki_documents_checksum
      ON spravki_documents(request_id, sha256) WHERE deleted_at IS NULL AND sha256!='';
  `
};
