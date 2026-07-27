import type { AppConfig } from "../config.js";
import type { User, UserRole } from "../domain/types.js";
import type { AppDatabase } from "../storage/database.js";

type UserRow = {
  id: string;
  role: UserRole;
  name: string;
  max_user_id: string | null;
  clinic_id: string | null;
  active: number;
  created_at: string;
};

type InviteCodeRow = {
  id: string;
  code: string;
  role: UserRole;
  display_name: string;
  clinic_id: string | null;
  expires_at: string | null;
  used_at: string | null;
};

export class AuthService {
  constructor(
    private readonly database: AppDatabase,
    private readonly config: AppConfig,
  ) {}

  findByMaxUserId(maxUserId: string): User | null {
    const row = this.database.raw.prepare(`
      SELECT id, role, name, max_user_id, clinic_id, active, created_at
      FROM users
      WHERE max_user_id = ? AND active = 1
    `).get(maxUserId) as UserRow | undefined;

    return row ? mapUser(row) : null;
  }

  findById(userId: string): User | null {
    const row = this.database.raw.prepare(`
      SELECT id, role, name, max_user_id, clinic_id, active, created_at
      FROM users
      WHERE id = ? AND active = 1
    `).get(userId) as UserRow | undefined;

    return row ? mapUser(row) : null;
  }

  listUsers(): User[] {
    const rows = this.database.raw.prepare(`
      SELECT id, role, name, max_user_id, clinic_id, active, created_at
      FROM users
      WHERE active = 1
      ORDER BY role ASC, name ASC
    `).all() as UserRow[];

    return rows.map(mapUser);
  }

  logoutMaxUser(maxUserId: string): void {
    const user = this.findByMaxUserId(maxUserId);
    const now = new Date().toISOString();

    this.database.raw.transaction(() => {
      if (user) {
        this.database.raw.prepare(`
          UPDATE invite_codes
          SET used_at = NULL, used_by = NULL
          WHERE used_by = @userId
        `).run({ userId: user.id });
      }

      this.database.raw.prepare(`
        UPDATE users
        SET max_user_id = NULL, updated_at = @now
        WHERE max_user_id = @maxUserId
      `).run({
        maxUserId,
        now,
      });
    })();
  }

  listInviteCodes(): InviteCodeRow[] {
    return this.database.raw.prepare(`
      SELECT id, code, role, display_name, clinic_id, expires_at, used_at
      FROM invite_codes
      ORDER BY created_at DESC
    `).all() as InviteCodeRow[];
  }

  bindByInviteCode(maxUserId: string, code: string): User {
    const existing = this.findByMaxUserId(maxUserId);
    if (existing) {
      return existing;
    }

    if (code.trim() === this.config.adminInviteCode) {
      return this.createBoundUser({
        maxUserId,
        role: "admin",
        name: "Администратор",
      });
    }

    const invite = this.findInviteCode(code);
    if (!invite) {
      throw new Error("Код доступа не найден.");
    }
    if (invite.used_at) {
      throw new Error("Код доступа уже использован.");
    }
    if (invite.expires_at && new Date(invite.expires_at).getTime() < Date.now()) {
      throw new Error("Срок действия кода доступа истек.");
    }

    const user = this.createBoundUser({
      maxUserId,
      role: invite.role,
      name: invite.display_name,
      clinicId: invite.clinic_id ?? undefined,
    });

    const now = new Date().toISOString();
    this.database.raw.prepare(`
      UPDATE invite_codes
      SET used_at = @now, used_by = @userId
      WHERE id = @inviteId
    `).run({ now, userId: user.id, inviteId: invite.id });

    return user;
  }

  private findInviteCode(code: string): InviteCodeRow | null {
    const row = this.database.raw.prepare(`
      SELECT id, code, role, display_name, clinic_id, expires_at, used_at
      FROM invite_codes
      WHERE code = ?
    `).get(code.trim()) as InviteCodeRow | undefined;

    return row ?? null;
  }

  private createBoundUser(input: { maxUserId: string; role: UserRole; name: string; clinicId?: string }): User {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    this.database.raw.prepare(`
      INSERT INTO users (id, role, name, max_user_id, clinic_id, active, created_at, updated_at)
      VALUES (@id, @role, @name, @maxUserId, @clinicId, 1, @now, @now)
    `).run({
      id,
      role: input.role,
      name: input.name,
      maxUserId: input.maxUserId,
      clinicId: input.clinicId ?? null,
      now,
    });

    const user = this.findByMaxUserId(input.maxUserId);
    if (!user) {
      throw new Error("Не удалось создать пользователя.");
    }
    return user;
  }
}

function mapUser(row: UserRow): User {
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
