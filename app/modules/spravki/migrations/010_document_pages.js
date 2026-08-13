export const migration010 = {
  version: 10,
  name: "spravki_document_pages",
  sql: `
    ALTER TABLE spravki_documents ADD COLUMN page_count INTEGER NOT NULL DEFAULT 1 CHECK (page_count > 0 AND page_count <= 100);
  `
};
