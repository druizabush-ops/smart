import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { migration002 } from "./migrations/002_schedule_holidays.js";
import { migration003 } from "./migrations/003_staff_colors.js";
import { migration004 } from "./migrations/004_autofill_settings.js";
import { migration005 } from "./migrations/005_payroll_award_settings.js";
import { AdministratorsRepository } from "./repository.js";
import { AdministratorsService } from "./service.js";
import { registerRoutes as bindRoutes } from "./routes.js";

export const administratorsModule = {
  manifest,
  migrations: [migration001, migration002, migration003, migration004, migration005],
  registerRoutes(router, context) {
    const repository = new AdministratorsRepository(context.storage);
    const service = new AdministratorsService({ storage: context.storage, repository, audit: context.audit, events: context.events, platform: context.platform, registry: context.registry });
    service.ensureSeedData();
    bindRoutes(router, { service });
  },
  publicServices: {
    activeStaff(input, context) {
      const repository = new AdministratorsRepository(context.storage);
      const service = new AdministratorsService({ storage: context.storage, repository, platform: context.platform, registry: context.registry });
      return service.activeStaff();
    }
  },
  registerSubscriptions() {}
};
