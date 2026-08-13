export const migration011 = {
  version: 11,
  name: "spravki_partner_ledger_reversals",
  sql: `
    CREATE UNIQUE INDEX idx_spravki_partner_ledger_reversed_once
      ON spravki_partner_ledger(reverses_entry_id)
      WHERE reverses_entry_id IS NOT NULL;
  `
};
