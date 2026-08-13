export const migration012 = {
  version: 12,
  name: "spravki_document_revisions",
  sql: `
    ALTER TABLE spravki_documents ADD COLUMN page_order_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE spravki_documents ADD COLUMN replaces_document_id INTEGER REFERENCES spravki_documents(id);
    ALTER TABLE spravki_documents ADD COLUMN replaced_by_document_id INTEGER REFERENCES spravki_documents(id);
    CREATE INDEX idx_spravki_documents_replaces ON spravki_documents(replaces_document_id);
  `
};
