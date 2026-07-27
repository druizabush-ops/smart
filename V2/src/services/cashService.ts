import type { AppDatabase } from "../storage/database.js";

export type CashEntry = {
  id: string;
  type: "income" | "expense";
  date: string;
  amount: number;
  title: string;
  details?: string;
  requestId?: string;
};

export type CashDashboard = {
  balance: number;
  incomeTotal: number;
  expenseTotal: number;
  entries: CashEntry[];
};

type IncomeRow = {
  id: string;
  number: string;
  patient_name: string;
  client_paid_at: string;
  sale_price: number;
  service_name: string | null;
};

type ExpenseRow = {
  id: string;
  amount: number;
  occurred_at: string;
  comment: string | null;
};

export type CreateCashExpenseInput = {
  amount: number;
  occurredAt: string;
  comment?: string;
  createdBy?: string;
};

export class CashService {
  constructor(private readonly database: AppDatabase) {}

  dashboard(): CashDashboard {
    const incomes = this.incomeEntries();
    const expenses = this.expenseEntries();
    const entries = [...incomes, ...expenses].sort((left, right) => right.date.localeCompare(left.date));
    const incomeTotal = incomes.reduce((sum, entry) => sum + entry.amount, 0);
    const expenseTotal = expenses.reduce((sum, entry) => sum + entry.amount, 0);
    return {
      balance: incomeTotal - expenseTotal,
      incomeTotal,
      expenseTotal,
      entries,
    };
  }

  createCollectionExpense(input: CreateCashExpenseInput): CashDashboard {
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error("Сумма инкассации должна быть больше нуля");
    }
    const occurredAt = normalizeDate(input.occurredAt);
    const now = new Date().toISOString();
    this.database.raw.prepare(`
      INSERT INTO cash_expenses (id, kind, amount, occurred_at, comment, created_by, created_at)
      VALUES (@id, 'collection', @amount, @occurredAt, @comment, @createdBy, @now)
    `).run({
      id: crypto.randomUUID(),
      amount: Math.round(input.amount),
      occurredAt,
      comment: input.comment?.trim() || null,
      createdBy: this.resolveActorUserId(input.createdBy),
      now,
    });
    return this.dashboard();
  }

  private incomeEntries(): CashEntry[] {
    const rows = this.database.raw.prepare(`
      SELECT request_cards.id,
             request_cards.number,
             request_cards.patient_name,
             request_cards.client_paid_at,
             services.sale_price,
             services.name AS service_name
      FROM request_cards
      LEFT JOIN services ON services.id = request_cards.service_id
      WHERE request_cards.client_paid_at IS NOT NULL
      ORDER BY request_cards.client_paid_at DESC
    `).all() as IncomeRow[];

    return rows.map((row) => ({
      id: `income:${row.id}`,
      type: "income",
      date: row.client_paid_at,
      amount: row.sale_price ?? 0,
      title: `Оплата заявки ${row.number}`,
      details: [row.patient_name, row.service_name].filter(Boolean).join(" · "),
      requestId: row.id,
    }));
  }

  private expenseEntries(): CashEntry[] {
    const rows = this.database.raw.prepare(`
      SELECT id, amount, occurred_at, comment
      FROM cash_expenses
      WHERE kind = 'collection'
      ORDER BY occurred_at DESC
    `).all() as ExpenseRow[];

    return rows.map((row) => ({
      id: `expense:${row.id}`,
      type: "expense",
      date: row.occurred_at,
      amount: row.amount,
      title: "Отдано в инкассацию",
      details: row.comment ?? undefined,
    }));
  }

  private resolveActorUserId(candidate: string | undefined): string {
    const candidateId = candidate?.trim();
    if (candidateId) {
      const row = this.database.raw.prepare("SELECT id FROM users WHERE id = ?").get(candidateId);
      if (row) {
        return candidateId;
      }
    }

    const admin = this.database.raw.prepare(`
      SELECT id
      FROM users
      WHERE role = 'admin' AND active = 1
      ORDER BY max_user_id IS NULL ASC, created_at DESC
      LIMIT 1
    `).get() as { id: string } | undefined;
    if (admin) {
      return admin.id;
    }

    throw new Error("Не найден пользователь для кассовой операции");
  }
}

function normalizeDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Дата инкассации некорректна");
  }
  return date.toISOString();
}
