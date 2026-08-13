import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { RenovatioRepository } from "./repository.js";
import { RenovatioService } from "./service.js";
import { registerRoutes } from "./routes.js";

const PUBLIC_API_METHODS = new Set([
  "getAppointments", "getAppointmentServices", "getPayments", "getPaymentsSummary", "getInvoices", "getInvoiceServices",
  "getUsers", "getServices", "getPatient"
]);

export const renovatioModule = {
  manifest,
  migrations: [migration001],
  registerRoutes(router, context) {
    const repository = new RenovatioRepository(context.storage);
    const service = new RenovatioService({ storage: context.storage, repository, audit: context.audit, events: context.events, platform: context.platform });
    registerRoutes(router, { service });
  },
  publicServices: {
    linksForEmployees(input, context) {
      const repository = new RenovatioRepository(context.storage);
      return repository.linksForEmployees(input?.employeeProfileIds || []);
    },
    request(input, context) {
      const method = String(input?.method || "");
      if (!PUBLIC_API_METHODS.has(method)) throw new Error(`Public Renovatio method is not allowed: ${method}`);
      const repository = new RenovatioRepository(context.storage);
      const service = new RenovatioService({ storage: context.storage, repository, audit: context.audit, events: context.events, platform: context.platform });
      return service.request(method, input?.params || {}, { apiVersion: input?.apiVersion });
    }
  },
  registerSubscriptions() {}
};
