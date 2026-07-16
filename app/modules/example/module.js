import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { ExampleRepository } from "./repository.js";
import { ExampleService } from "./service.js";
import { registerRoutes as bindRoutes } from "./routes.js";

export const exampleModule = {
  manifest,
  migrations: [migration001],
  registerRoutes(router, context) {
    const repository = new ExampleRepository(context.storage);
    const service = new ExampleService({ storage: context.storage, repository, audit: context.audit, events: context.events });
    bindRoutes(router, { service });
  },
  publicServices: {},
  registerSubscriptions() {}
};
