import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { AppConfig } from "../config.js";
import { seedInitialData } from "./seed.js";
import { schemaSql } from "./schema.js";

export type AppDatabase = {
  path: string;
  raw: Database.Database;
  health(): { mode: "sqlite"; ok: boolean; path: string };
  close(): void;
};

export function openDatabase(config: AppConfig): AppDatabase {
  const dataDir = resolve(config.dataDir);
  mkdirSync(dataDir, { recursive: true });

  const databasePath = resolve(dataDir, config.databaseFile);
  const raw = new Database(databasePath);
  raw.pragma("foreign_keys = ON");
  raw.pragma("journal_mode = WAL");
  raw.exec(schemaSql);
  ensureRequestCardLocalId(raw);
  ensureServiceTemplateColumns(raw);
  ensureRequestFieldsColumn(raw);
  ensureRequestPaymentColumns(raw);
  ensureRequestEditedColumn(raw);
  ensureCashExpenseTable(raw);
  seedInitialData(raw);

  return {
    path: databasePath,
    raw,
    health: () => {
      const result = raw.prepare("SELECT 1 AS ok").get() as { ok: number };
      return { mode: "sqlite", ok: result.ok === 1, path: databasePath };
    },
    close: () => raw.close(),
  };
}

function ensureRequestCardLocalId(raw: Database.Database): void {
  const columns = raw.prepare("PRAGMA table_info(request_cards)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "local_id")) {
    raw.exec("ALTER TABLE request_cards ADD COLUMN local_id TEXT");
  }
  raw.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_request_cards_local_id ON request_cards(local_id)");
}

function ensureServiceTemplateColumns(raw: Database.Database): void {
  const columns = raw.prepare("PRAGMA table_info(services)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "fields_json")) {
    raw.exec("ALTER TABLE services ADD COLUMN fields_json TEXT NOT NULL DEFAULT '[]'");
  }
  if (!columns.some((column) => column.name === "documents_json")) {
    raw.exec("ALTER TABLE services ADD COLUMN documents_json TEXT NOT NULL DEFAULT '[]'");
  }
}

function ensureRequestFieldsColumn(raw: Database.Database): void {
  const columns = raw.prepare("PRAGMA table_info(request_cards)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "fields_json")) {
    raw.exec("ALTER TABLE request_cards ADD COLUMN fields_json TEXT NOT NULL DEFAULT '{}'");
  }
}

function ensureRequestPaymentColumns(raw: Database.Database): void {
  const columns = raw.prepare("PRAGMA table_info(request_cards)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "client_paid_at")) {
    raw.exec("ALTER TABLE request_cards ADD COLUMN client_paid_at TEXT");
  }
  if (!columns.some((column) => column.name === "clinic_paid_at")) {
    raw.exec("ALTER TABLE request_cards ADD COLUMN clinic_paid_at TEXT");
  }
}

function ensureRequestEditedColumn(raw: Database.Database): void {
  const columns = raw.prepare("PRAGMA table_info(request_cards)").all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === "edited_at")) {
    raw.exec("ALTER TABLE request_cards ADD COLUMN edited_at TEXT");
  }
}

function ensureCashExpenseTable(raw: Database.Database): void {
  raw.exec(`
    CREATE TABLE IF NOT EXISTS cash_expenses (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('collection')),
      amount INTEGER NOT NULL,
      occurred_at TEXT NOT NULL,
      comment TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id)
    );
    CREATE INDEX IF NOT EXISTS idx_cash_expenses_occurred_at ON cash_expenses(occurred_at);
  `);
}
