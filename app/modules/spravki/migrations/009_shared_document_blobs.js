export const migration009 = {
  version: 9,
  name: "spravki_shared_document_blobs",
  sql: `
    CREATE TABLE spravki_document_blobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      storage_path TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
      created_at TEXT NOT NULL,
      created_by_user_id INTEGER NOT NULL
    );
    CREATE INDEX idx_spravki_document_blobs_checksum
      ON spravki_document_blobs(sha256, size_bytes, mime_type);

    INSERT INTO spravki_document_blobs(storage_path,sha256,mime_type,size_bytes,created_at,created_by_user_id)
      SELECT storage_path,MAX(sha256),MAX(mime_type),MAX(size_bytes),MIN(created_at),MIN(created_by_user_id)
      FROM spravki_documents GROUP BY storage_path;

    ALTER TABLE spravki_documents ADD COLUMN blob_id INTEGER REFERENCES spravki_document_blobs(id);
    ALTER TABLE spravki_documents ADD COLUMN shared_from_document_id INTEGER REFERENCES spravki_documents(id);
    UPDATE spravki_documents SET blob_id=(SELECT b.id FROM spravki_document_blobs b
      WHERE b.storage_path=spravki_documents.storage_path);
    CREATE INDEX idx_spravki_documents_blob ON spravki_documents(blob_id);
  `
};
