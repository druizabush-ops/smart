import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { FinancesRepository } from "./repository.js";
import { FinancesService } from "./service.js";
import { registerRoutes } from "./routes.js";

export const financesModule = {
  manifest,
  migrations: [migration001],
  registerRoutes(router, context) {
    const repository = new FinancesRepository(context.storage);
    const service = new FinancesService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
    registerRoutes(router, { service });
  },
  publicServices: {
    appointmentSummaries(input, context) {
      const repository = new FinancesRepository(context.storage);
      return repository.appointmentSummaries(input?.appointmentIds || []);
    },
    sync(input, context) {
      const repository = new FinancesRepository(context.storage);
      const service = new FinancesService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
      return service.sync(input || {}, context);
    }
  },
  registerSubscriptions() {}
};
