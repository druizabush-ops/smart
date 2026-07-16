import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { AdministratorsRepository } from "./repository.js";
import { AdministratorsService } from "./service.js";
import { registerRoutes as bindRoutes } from "./routes.js";

export const administratorsModule = {
  manifest,
  migrations: [migration001],
  registerRoutes(router, context) {
    const repository = new AdministratorsRepository(context.storage);
    const service = new AdministratorsService({ storage: context.storage, repository, audit: context.audit, events: context.events, platform: context.platform });
    service.ensureSeedData();
    bindRoutes(router, { service });
  },
  publicServices: {},
  registerSubscriptions() {}
};
