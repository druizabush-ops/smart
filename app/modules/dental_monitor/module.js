import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { migration002 } from "./migrations/002_crown_track.js";
import { migration003 } from "./migrations/003_all_impression_types.js";
import { DentalMonitorRepository } from "./repository.js";
import { DentalMonitorService } from "./service.js";
import { registerRoutes } from "./routes.js";

export const dentalMonitorModule = {
  manifest,
  migrations: [migration001, migration002, migration003],
  registerRoutes(router, context) {
    const repository = new DentalMonitorRepository(context.storage);
    const service = new DentalMonitorService({
      storage: context.storage, repository, audit: context.audit, events: context.events,
      registry: context.registry, platform: context.platform
    });
    registerRoutes(router, { service });
  },
  publicServices: {},
  registerSubscriptions() {}
};
