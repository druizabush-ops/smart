import { sqlNow } from "../storage/database.js";

export class AuditService {
  constructor(storage) { this.storage = storage; }

  record({ actorUserId = null, action, moduleId, entityType, entityId = null, details = {}, requestId = null }) {
    this.storage.prepare(`INSERT INTO platform_audit_log
      (occurred_at, actor_user_id, action, module_id, entity_type, entity_id, details_json, request_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(sqlNow(), actorUserId, action, moduleId, entityType, entityId == null ? null : String(entityId), JSON.stringify(details), requestId);
  }
}
