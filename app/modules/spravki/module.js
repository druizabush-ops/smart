import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { migration002 } from "./migrations/002_mis_workflow.js";
import { SpravkiRepository } from "./repository.js";
import { SpravkiService } from "./service.js";
import { registerRoutes } from "./routes.js";

let timer = null;

function buildService(context) {
  return new SpravkiService({ ...context, repository: new SpravkiRepository(context.storage) });
}

function ensureAccounts(context) {
  context.platform.ensureRole({ id: "spravki_chief_doctor", name: "Главный врач — справки",
    permissions: ["spravki.view", "spravki.doctor"] });
  context.platform.ensureRole({ id: "spravki_administrator", name: "Администратор — справки",
    permissions: ["spravki.view", "spravki.reception", "spravki.administrator", "spravki.sync"] });
  context.platform.ensureUserAccount({ username: "главный врач", fullName: "Главный врач", roleId: "spravki_chief_doctor",
    password: "главный врач", allowWeakPassword: true });
  for (const suffix of [1, 2, 3]) context.platform.ensureUserAccount({ username: `админ${suffix}`,
    fullName: `Администратор ${suffix}`, roleId: "spravki_administrator", password: `админ${suffix}`, allowWeakPassword: true });
}

export const spravkiModule = {
  manifest,
  migrations: [migration001, migration002],
  registerRoutes(router, context) {
    ensureAccounts(context);
    const service = buildService(context);
    registerRoutes(router, { service });
    if (!timer && context.config.environment !== "test") {
      timer = setInterval(() => service.syncFromMis({}, { user: { id: 1, organization_id: 1 }, requestId: "spravki-auto-sync" })
        .catch(() => {}), 10 * 60 * 1000);
      timer.unref?.();
    }
  },
  publicServices: {},
  registerSubscriptions() {},
  close() { if (timer) clearInterval(timer); timer = null; }
};
