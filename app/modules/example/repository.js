import { sqlNow } from "../../core/storage/database.js";

export class ExampleRepository {
  constructor(storage) { this.storage = storage; }

  list() {
    return this.storage.prepare(`SELECT id, title, note, created_at AS createdAt, updated_at AS updatedAt, version
      FROM example_items WHERE archived_at IS NULL ORDER BY updated_at DESC`).all();
  }

  create(input, userId, tx = this.storage) {
    const now = sqlNow();
    const result = tx.prepare(`INSERT INTO example_items
      (title, note, created_at, created_by_user_id, updated_at, updated_by_user_id)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(input.title, input.note, now, userId, now, userId);
    return Number(result.lastInsertRowid);
  }

  archive(id, userId, tx = this.storage) {
    const result = tx.prepare(`UPDATE example_items SET archived_at = ?, archived_by_user_id = ?, updated_at = ?,
      updated_by_user_id = ?, version = version + 1 WHERE id = ? AND archived_at IS NULL`)
      .run(sqlNow(), userId, sqlNow(), userId, id);
    return Number(result.changes);
  }
}
