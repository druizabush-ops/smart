export const migration014 = {
  version: 14,
  name: "spravki_attention_acknowledgement",
  sql: `
    ALTER TABLE spravki_requests ADD COLUMN attention_acknowledged_reason TEXT;
  `
};
