import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { RenovatioRepository } from "./repository.js";
import { RenovatioService } from "./service.js";
import { registerRoutes } from "./routes.js";

export const renovatioModule = {
  manifest,
  migrations: [migration001],
  registerRoutes(router, context) {
    const repository = new RenovatioRepository(context.storage);
    const service = new RenovatioService({ storage: context.storage, repository, audit: context.audit, events: context.events, platform: context.platform });
    registerRoutes(router, { service });
  },
  publicServices: {},
  registerSubscriptions() {}
};
