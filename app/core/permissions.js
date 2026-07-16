export class PermissionService {
  constructor(storage) {
    this.storage = storage;
  }

  forUser(user) {
    if (!user || user.is_blocked || user.is_archived) return [];
    return this.storage.prepare(`SELECT rp.permission FROM platform_role_permissions rp
      JOIN platform_roles r ON r.id = rp.role_id
      WHERE rp.role_id = ? AND r.is_archived = 0 ORDER BY rp.permission`).all(user.role_id).map((row) => row.permission);
  }

  has(user, permission) {
    if (!user || !permission) return false;
    return Boolean(this.storage.prepare(`SELECT 1 FROM platform_role_permissions rp
      JOIN platform_roles r ON r.id = rp.role_id
      WHERE rp.role_id = ? AND rp.permission = ? AND r.is_archived = 0`).get(user.role_id, permission));
  }

  grant(roleId, permissions) {
    this.storage.transaction((tx) => {
      const insert = tx.prepare("INSERT OR IGNORE INTO platform_role_permissions(role_id, permission) VALUES (?, ?)");
      for (const permission of permissions) insert.run(roleId, permission);
    });
  }
}
