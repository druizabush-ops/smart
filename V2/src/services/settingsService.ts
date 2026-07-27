import type { Clinic, Service, ServiceDocumentDefinition, ServiceFieldDefinition, User, UserRole } from "../domain/types.js";
import type { AppDatabase } from "../storage/database.js";

type ClinicRow = {
  id: string;
  name: string;
  active: number;
  created_at: string;
};

type ServiceRow = {
  id: string;
  clinic_id: string;
  name: string;
  fields_json: string;
  documents_json: string;
  purchase_price: number;
  sale_price: number;
  active: number;
  created_at: string;
};

export type InviteCodeView = {
  id: string;
  code: string;
  role: UserRole;
  displayName: string;
  clinicId?: string;
  expiresAt?: string;
  usedAt?: string;
  usedBy?: string;
  createdAt: string;
};

type InviteCodeRow = {
  id: string;
  code: string;
  role: UserRole;
  display_name: string;
  clinic_id: string | null;
  expires_at: string | null;
  used_at: string | null;
  used_by: string | null;
  created_at: string;
};

type UserRow = {
  id: string;
  role: UserRole;
  name: string;
  max_user_id: string | null;
  clinic_id: string | null;
  active: number;
  created_at: string;
};

export type SaveClinicInput = {
  id?: string;
  name: string;
  active?: boolean;
};

export type SaveServiceInput = {
  id?: string;
  name: string;
  purchasePrice?: number;
  salePrice?: number;
  active?: boolean;
  clinicIds?: string[];
  fields?: ServiceFieldDefinition[];
  documents?: ServiceDocumentDefinition[];
};

export type CreateInviteCodeInput = {
  id?: string;
  code: string;
  role: UserRole;
  displayName: string;
  clinicId?: string;
  expiresAt?: string;
};

export type SaveUserInput = {
  id: string;
  role: UserRole;
  name: string;
  clinicId?: string;
  active?: boolean;
};

export class SettingsService {
  constructor(private readonly database: AppDatabase) {}

  bootstrap(): { clinics: Clinic[]; services: Service[]; users: User[]; inviteCodes: InviteCodeView[] } {
    return {
      clinics: this.listClinics({ includeInactive: true }),
      services: this.listServices({ includeInactive: true }),
      users: this.listUsers({ includeInactive: true }),
      inviteCodes: this.listInviteCodes(),
    };
  }

  listUsers(options: { includeInactive?: boolean } = {}): User[] {
    const rows = this.database.raw.prepare(`
      SELECT id, role, name, max_user_id, clinic_id, active, created_at
      FROM users
      ${options.includeInactive ? "" : "WHERE active = 1"}
      ORDER BY active DESC, role ASC, name ASC
    `).all() as UserRow[];
    return rows.map(mapUserRow);
  }

  saveUser(input: SaveUserInput): User {
    const name = input.name.trim();
    if (!name) {
      throw new Error("Имя пользователя обязательно");
    }
    if (!["admin", "reception", "clinic"].includes(input.role)) {
      throw new Error("Роль некорректна");
    }
    if (input.role === "clinic" && !input.clinicId) {
      throw new Error("Для оператора клиники нужно выбрать клинику");
    }

    const now = new Date().toISOString();
    this.database.raw.prepare(`
      UPDATE users
      SET role = @role,
          name = @name,
          clinic_id = @clinicId,
          active = @active,
          updated_at = @now
      WHERE id = @id
    `).run({
      id: input.id,
      role: input.role,
      name,
      clinicId: input.role === "clinic" ? input.clinicId : null,
      active: input.active === false ? 0 : 1,
      now,
    });

    const row = this.database.raw.prepare(`
      SELECT id, role, name, max_user_id, clinic_id, active, created_at
      FROM users
      WHERE id = ?
    `).get(input.id) as UserRow | undefined;
    if (!row) {
      throw new Error("Пользователь не найден");
    }
    return mapUserRow(row);
  }

  listClinics(options: { includeInactive?: boolean } = {}): Clinic[] {
    const rows = this.database.raw.prepare(`
      SELECT id, name, active, created_at
      FROM clinics
      ${options.includeInactive ? "" : "WHERE active = 1"}
      ORDER BY active DESC, name ASC
    `).all() as ClinicRow[];
    return rows.map(mapClinicRow);
  }

  saveClinic(input: SaveClinicInput): Clinic {
    const name = input.name.trim();
    if (!name) {
      throw new Error("Название клиники обязательно");
    }

    const now = new Date().toISOString();
    const id = input.id?.trim() || crypto.randomUUID();
    this.database.raw.prepare(`
      INSERT INTO clinics (id, name, active, created_at, updated_at)
      VALUES (@id, @name, @active, @now, @now)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        active = excluded.active,
        updated_at = excluded.updated_at
    `).run({
      id,
      name,
      active: input.active === false ? 0 : 1,
      now,
    });
    return this.getClinic(id);
  }

  listServices(options: { includeInactive?: boolean } = {}): Service[] {
    const rows = this.database.raw.prepare(`
      SELECT id, clinic_id, name, fields_json, documents_json, purchase_price, sale_price, active, created_at
      FROM services
      ${options.includeInactive ? "" : "WHERE active = 1"}
      ORDER BY active DESC, name ASC
    `).all() as ServiceRow[];
    const clinicIdsByService = this.clinicIdsByService();
    return rows.map((row) => mapServiceRow(row, clinicIdsByService.get(row.id) ?? [row.clinic_id]));
  }

  saveService(input: SaveServiceInput): Service {
    const name = input.name.trim();
    if (!name) {
      throw new Error("Название услуги обязательно");
    }

    const clinicIds = [...new Set((input.clinicIds ?? []).map((id) => id.trim()).filter(Boolean))];
    if (clinicIds.length === 0) {
      throw new Error("Выберите хотя бы одну клинику для услуги");
    }

    const now = new Date().toISOString();
    const id = input.id?.trim() || crypto.randomUUID();
    this.database.raw.transaction(() => {
      this.database.raw.prepare(`
        INSERT INTO services (
          id, clinic_id, name, fields_json, documents_json, purchase_price, sale_price, active, created_at, updated_at
        )
        VALUES (
          @id, @clinicId, @name, @fieldsJson, @documentsJson, @purchasePrice, @salePrice, @active, @now, @now
        )
        ON CONFLICT(id) DO UPDATE SET
          clinic_id = excluded.clinic_id,
          name = excluded.name,
          fields_json = excluded.fields_json,
          documents_json = excluded.documents_json,
          purchase_price = excluded.purchase_price,
          sale_price = excluded.sale_price,
          active = excluded.active,
          updated_at = excluded.updated_at
      `).run({
        id,
        clinicId: clinicIds[0],
        name,
        fieldsJson: JSON.stringify(input.fields ?? []),
        documentsJson: JSON.stringify(input.documents ?? []),
        purchasePrice: Number(input.purchasePrice ?? 0),
        salePrice: Number(input.salePrice ?? 0),
        active: input.active === false ? 0 : 1,
        now,
      });

      this.database.raw.prepare("UPDATE clinic_services SET active = 0 WHERE service_id = ?").run(id);
      for (const clinicId of clinicIds) {
        this.database.raw.prepare(`
          INSERT INTO clinic_services (clinic_id, service_id, active, created_at)
          VALUES (@clinicId, @serviceId, 1, @now)
          ON CONFLICT(clinic_id, service_id) DO UPDATE SET active = 1
        `).run({ clinicId, serviceId: id, now });
      }
    })();

    return this.getService(id);
  }

  saveInviteCode(input: CreateInviteCodeInput): InviteCodeView {
    const code = input.code.trim();
    const displayName = input.displayName.trim();
    if (!code || !displayName) {
      throw new Error("Код и имя обязательны");
    }
    if (!["admin", "reception", "clinic"].includes(input.role)) {
      throw new Error("Роль некорректна");
    }
    if (input.role === "clinic" && !input.clinicId) {
      throw new Error("Для роли клиники нужно выбрать клинику");
    }

    const now = new Date().toISOString();
    const id = input.id?.trim() || crypto.randomUUID();
    const duplicate = this.database.raw.prepare(`
      SELECT id
      FROM invite_codes
      WHERE code = ? AND id <> ?
    `).get(code, id);
    if (duplicate) {
      throw new Error("Такой код доступа уже существует");
    }

    this.database.raw.prepare(`
      INSERT INTO invite_codes (id, code, role, display_name, clinic_id, expires_at, created_at)
      VALUES (@id, @code, @role, @displayName, @clinicId, @expiresAt, @now)
      ON CONFLICT(id) DO UPDATE SET
        code = excluded.code,
        role = excluded.role,
        display_name = excluded.display_name,
        clinic_id = excluded.clinic_id,
        expires_at = excluded.expires_at
    `).run({
      id,
      code,
      role: input.role,
      displayName,
      clinicId: input.clinicId ?? null,
      expiresAt: input.expiresAt ?? null,
      now,
    });

    return this.getInviteCode(id);
  }

  createInviteCode(input: CreateInviteCodeInput): InviteCodeView {
    return this.saveInviteCode(input);
  }

  deleteInviteCode(id: string): void {
    this.database.raw.prepare("DELETE FROM invite_codes WHERE id = ? AND used_at IS NULL").run(id);
  }

  private listInviteCodes(): InviteCodeView[] {
    const rows = this.database.raw.prepare(`
      SELECT id, code, role, display_name, clinic_id, expires_at, used_at, used_by, created_at
      FROM invite_codes
      ORDER BY created_at DESC
    `).all() as InviteCodeRow[];
    return rows.map(mapInviteCodeRow);
  }

  private getClinic(id: string): Clinic {
    const row = this.database.raw.prepare(`
      SELECT id, name, active, created_at
      FROM clinics
      WHERE id = ?
    `).get(id) as ClinicRow | undefined;
    if (!row) {
      throw new Error("Клиника не найдена");
    }
    return mapClinicRow(row);
  }

  private getService(id: string): Service {
    const row = this.database.raw.prepare(`
      SELECT id, clinic_id, name, fields_json, documents_json, purchase_price, sale_price, active, created_at
      FROM services
      WHERE id = ?
    `).get(id) as ServiceRow | undefined;
    if (!row) {
      throw new Error("Услуга не найдена");
    }
    return mapServiceRow(row, this.clinicIdsByService().get(row.id) ?? [row.clinic_id]);
  }

  private getInviteCode(id: string): InviteCodeView {
    const row = this.database.raw.prepare(`
      SELECT id, code, role, display_name, clinic_id, expires_at, used_at, used_by, created_at
      FROM invite_codes
      WHERE id = ?
    `).get(id) as InviteCodeRow | undefined;
    if (!row) {
      throw new Error("Код доступа не найден");
    }
    return mapInviteCodeRow(row);
  }

  private clinicIdsByService(): Map<string, string[]> {
    const rows = this.database.raw.prepare(`
      SELECT clinic_id, service_id
      FROM clinic_services
      WHERE active = 1
    `).all() as Array<{ clinic_id: string; service_id: string }>;
    const result = new Map<string, string[]>();
    for (const row of rows) {
      result.set(row.service_id, [...(result.get(row.service_id) ?? []), row.clinic_id]);
    }
    return result;
  }
}

function mapClinicRow(row: ClinicRow): Clinic {
  return {
    id: row.id,
    name: row.name,
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function mapServiceRow(row: ServiceRow, clinicIds: string[]): Service {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    clinicIds,
    name: row.name,
    purchasePrice: row.purchase_price,
    salePrice: row.sale_price,
    fields: parseJsonArray<ServiceFieldDefinition>(row.fields_json),
    documents: parseJsonArray<ServiceDocumentDefinition>(row.documents_json),
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function mapInviteCodeRow(row: InviteCodeRow): InviteCodeView {
  return {
    id: row.id,
    code: row.code,
    role: row.role,
    displayName: row.display_name,
    clinicId: row.clinic_id ?? undefined,
    expiresAt: row.expires_at ?? undefined,
    usedAt: row.used_at ?? undefined,
    usedBy: row.used_by ?? undefined,
    createdAt: row.created_at,
  };
}

function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    role: row.role,
    name: row.name,
    maxUserId: row.max_user_id ?? undefined,
    clinicId: row.clinic_id ?? undefined,
    active: row.active === 1,
    createdAt: row.created_at,
  };
}

function parseJsonArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
}
