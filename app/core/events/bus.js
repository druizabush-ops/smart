import { randomUUID } from "node:crypto";
import { sqlNow } from "../storage/database.js";

export class EventBus {
  constructor(storage) {
    this.storage = storage;
    this.handlers = new Map();
  }

  subscribe(eventType, moduleId, handler) {
    const list = this.handlers.get(eventType) || [];
    list.push({ moduleId, handler });
    this.handlers.set(eventType, list);
  }

  enqueue(event, tx = this.storage) {
    const envelope = {
      eventId: event.eventId || randomUUID(),
      eventType: event.eventType,
      producer: event.producer,
      occurredAt: event.occurredAt || sqlNow(),
      actorUserId: event.actorUserId || null,
      organizationId: event.organizationId || null,
      entityId: event.entityId == null ? null : String(event.entityId),
      payload: event.payload || {}
    };
    tx.prepare(`INSERT INTO platform_outbox
      (event_id, event_type, producer, occurred_at, actor_user_id, organization_id, entity_id, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(envelope.eventId, envelope.eventType, envelope.producer, envelope.occurredAt, envelope.actorUserId, envelope.organizationId, envelope.entityId, JSON.stringify(envelope.payload));
    return envelope;
  }

  async dispatchPending(limit = 50) {
    const rows = this.storage.prepare("SELECT * FROM platform_outbox WHERE processed_at IS NULL ORDER BY occurred_at LIMIT ?").all(limit);
    for (const row of rows) {
      const envelope = {
        eventId: row.event_id,
        eventType: row.event_type,
        producer: row.producer,
        occurredAt: row.occurred_at,
        actorUserId: row.actor_user_id,
        organizationId: row.organization_id,
        entityId: row.entity_id,
        payload: JSON.parse(row.payload_json)
      };
      try {
        for (const subscription of this.handlers.get(row.event_type) || []) await subscription.handler(envelope);
        this.storage.prepare("UPDATE platform_outbox SET processed_at = ?, attempts = attempts + 1, last_error = NULL WHERE event_id = ?").run(sqlNow(), row.event_id);
      } catch (error) {
        this.storage.prepare("UPDATE platform_outbox SET attempts = attempts + 1, last_error = ? WHERE event_id = ?").run(String(error?.message || error), row.event_id);
      }
    }
  }
}
