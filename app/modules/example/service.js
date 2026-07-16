import { notFound } from "../../core/http/errors.js";
import { parseItem } from "./schema.js";

export class ExampleService {
  constructor({ storage, repository, audit, events }) {
    this.storage = storage;
    this.repository = repository;
    this.audit = audit;
    this.events = events;
  }

  list() { return this.repository.list(); }

  create(input, context) {
    const payload = parseItem(input);
    const id = this.storage.transaction((tx) => {
      const itemId = this.repository.create(payload, context.user.id, tx);
      this.events.enqueue({ eventType: "example.item.created.v1", producer: "example", actorUserId: context.user.id, organizationId: context.user.organization_id, entityId: itemId, payload: { title: payload.title } }, tx);
      return itemId;
    });
    this.audit.record({ actorUserId: context.user.id, action: "item.created", moduleId: "example", entityType: "item", entityId: id, requestId: context.requestId });
    return id;
  }

  archive(id, context) {
    const changed = this.storage.transaction((tx) => {
      const count = this.repository.archive(id, context.user.id, tx);
      if (!count) throw notFound("Запись не найдена.");
      this.events.enqueue({ eventType: "example.item.archived.v1", producer: "example", actorUserId: context.user.id, organizationId: context.user.organization_id, entityId: id, payload: {} }, tx);
      return count;
    });
    this.audit.record({ actorUserId: context.user.id, action: "item.archived", moduleId: "example", entityType: "item", entityId: id, requestId: context.requestId });
    return changed;
  }
}
