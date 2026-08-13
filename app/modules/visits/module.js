import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { migration002 } from "./migrations/002_v2_enrichment.js";
import { VisitsRepository } from "./repository.js";
import { VisitsService } from "./service.js";
import { registerRoutes } from "./routes.js";

export const visitsModule = {
  manifest,
  migrations: [migration001, migration002],
  registerRoutes(router, context) {
    const repository = new VisitsRepository(context.storage);
    const service = new VisitsService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
    registerRoutes(router, { service });
  },
  publicServices: {
    syncAppointmentsForPeriod(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
      return service.syncAppointments(input || {}, context);
    },
    syncForPeriod(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
      return service.syncForPeriod(input || {}, context);
    },
    payrollStatsByAuthors(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
      return service.payrollStatsByAuthors(input || {}, context);
    },
    payrollDoctors(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, audit: context.audit, events: context.events, registry: context.registry, platform: context.platform });
      return service.payrollDoctors(input || {}, context);
    },
    timelineByDoctor(input, context) {
      const repository = new VisitsRepository(context.storage);
      return repository.timelineByDoctor(input || {});
    },
    appointmentsByDoctor(input, context) {
      const repository = new VisitsRepository(context.storage);
      return repository.appointmentsByDoctor(input || {});
    },
    appointmentsForTracking(input, context) {
      const repository = new VisitsRepository(context.storage);
      return repository.appointmentsForTracking(input || {});
    },
    refreshAppointment(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, audit: context.audit, events: context.events,
        registry: context.registry, platform: context.platform });
      return service.refreshAppointment(input || {}, context);
    },
    catalogDoctors(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, registry: context.registry, platform: context.platform });
      return service.catalogDoctors();
    },
    catalogServices(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, registry: context.registry, platform: context.platform });
      return service.catalogServices();
    },
    nursingMonthFacts(input, context) {
      const repository = new VisitsRepository(context.storage);
      return repository.nursingMonthFacts(input || {});
    },
    profitabilityFacts(input, context) {
      const repository = new VisitsRepository(context.storage);
      const service = new VisitsService({ storage: context.storage, repository, registry: context.registry });
      return service.profitabilityFacts(input || {});
    }
  },
  registerSubscriptions() {}
};
