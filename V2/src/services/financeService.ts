import type { AppDatabase } from "../storage/database.js";

export type ClinicFinanceSummary = {
  clinicId: string;
  clinicName: string;
  purchaseTotal: number;
  saleTotal: number;
  marginTotal: number;
  paidTotal: number;
  debtTotal: number;
};

export type CreatePaymentInput = {
  clinicId: string;
  amount: number;
  comment?: string;
  createdBy: string;
};

export type PaymentHistoryItem = {
  id: string;
  clinicId: string;
  clinicName: string;
  amount: number;
  comment?: string;
  paidAt: string;
  createdBy: string;
  createdAt: string;
};

type FinanceRow = {
  clinic_id: string;
  clinic_name: string;
  purchase_total: number | null;
  sale_total: number | null;
  paid_total: number | null;
  unpaid_total: number | null;
};

type PaymentRow = {
  id: string;
  clinic_id: string;
  clinic_name: string;
  amount: number;
  comment: string | null;
  paid_at: string;
  created_by: string;
  created_at: string;
};

export class FinanceService {
  constructor(private readonly database: AppDatabase) {}

  clinicSummaries(): ClinicFinanceSummary[] {
    const rows = this.database.raw.prepare(`
      SELECT
        c.id AS clinic_id,
        c.name AS clinic_name,
        COALESCE(SUM(CASE WHEN r.status IN ('ready', 'delivered') THEN s.purchase_price ELSE 0 END), 0) AS purchase_total,
        COALESCE(SUM(CASE WHEN r.status IN ('ready', 'delivered') THEN s.sale_price ELSE 0 END), 0) AS sale_total,
        COALESCE(SUM(CASE WHEN r.status IN ('ready', 'delivered') AND r.clinic_paid_at IS NULL THEN s.purchase_price ELSE 0 END), 0) AS unpaid_total,
        COALESCE((
          SELECT SUM(p.amount)
          FROM payments p
          WHERE p.clinic_id = c.id
        ), 0) AS paid_total
      FROM clinics c
      LEFT JOIN request_cards r ON r.clinic_id = c.id
      LEFT JOIN services s ON s.id = r.service_id
      WHERE c.active = 1
      GROUP BY c.id, c.name
      ORDER BY c.name ASC
    `).all() as FinanceRow[];

    return rows.map((row) => {
      const purchaseTotal = row.purchase_total ?? 0;
      const saleTotal = row.sale_total ?? 0;
      const paidTotal = row.paid_total ?? 0;
      const unpaidTotal = row.unpaid_total ?? 0;
      return {
        clinicId: row.clinic_id,
        clinicName: row.clinic_name,
        purchaseTotal,
        saleTotal,
        marginTotal: saleTotal - purchaseTotal,
        paidTotal,
        debtTotal: unpaidTotal,
      };
    });
  }

  createPayment(input: CreatePaymentInput): void {
    if (!input.clinicId.trim()) {
      throw new Error("clinicId is required");
    }
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error("amount must be positive");
    }

    const now = new Date().toISOString();
    this.database.raw.prepare(`
      INSERT INTO payments (id, clinic_id, amount, comment, paid_at, created_by, created_at)
      VALUES (@id, @clinicId, @amount, @comment, @paidAt, @createdBy, @createdAt)
    `).run({
      id: crypto.randomUUID(),
      clinicId: input.clinicId,
      amount: Math.round(input.amount),
      comment: input.comment?.trim() || null,
      paidAt: now,
      createdBy: input.createdBy,
      createdAt: now,
    });
    this.markClinicRequestsPaid(input.clinicId, Math.round(input.amount), now);
  }

  private markClinicRequestsPaid(clinicId: string, amount: number, paidAt: string): void {
    let remaining = Math.round(amount);
    const rows = this.database.raw.prepare(`
      SELECT r.id, COALESCE(s.purchase_price, 0) AS purchase_price
      FROM request_cards r
      LEFT JOIN services s ON s.id = r.service_id
      WHERE r.clinic_id = ?
        AND r.status IN ('ready', 'delivered')
        AND r.clinic_paid_at IS NULL
      ORDER BY r.updated_at ASC, r.created_at ASC
    `).all(clinicId) as Array<{ id: string; purchase_price: number }>;

    for (const row of rows) {
      if (remaining < row.purchase_price) {
        break;
      }
      this.database.raw.prepare(`
        UPDATE request_cards
        SET clinic_paid_at = @paidAt, updated_at = @paidAt
        WHERE id = @id
      `).run({ id: row.id, paidAt });
      remaining -= row.purchase_price;
    }
  }

  paymentHistory(limit = 100): PaymentHistoryItem[] {
    const rows = this.database.raw.prepare(`
      SELECT
        p.id,
        p.clinic_id,
        c.name AS clinic_name,
        p.amount,
        p.comment,
        p.paid_at,
        p.created_by,
        p.created_at
      FROM payments p
      JOIN clinics c ON c.id = p.clinic_id
      ORDER BY p.paid_at DESC, p.created_at DESC
      LIMIT ?
    `).all(limit) as PaymentRow[];

    return rows.map((row) => ({
      id: row.id,
      clinicId: row.clinic_id,
      clinicName: row.clinic_name,
      amount: row.amount,
      comment: row.comment ?? undefined,
      paidAt: row.paid_at,
      createdBy: row.created_by,
      createdAt: row.created_at,
    }));
  }

  financeDashboard(): { summaries: ClinicFinanceSummary[]; payments: PaymentHistoryItem[] } {
    return {
      summaries: this.clinicSummaries(),
      payments: this.paymentHistory(),
    };
  }
}
