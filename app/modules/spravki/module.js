import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { migration002 } from "./migrations/002_mis_workflow.js";
import { migration003 } from "./migrations/003_configurable_tracking.js";
import { migration004 } from "./migrations/004_request_state_and_values.js";
import { migration005 } from "./migrations/005_secure_documents.js";
import { migration006 } from "./migrations/006_print_snapshots.js";
import { migration007 } from "./migrations/007_partners_finance.js";
import { migration008 } from "./migrations/008_partner_exports.js";
import { migration009 } from "./migrations/009_shared_document_blobs.js";
import { migration010 } from "./migrations/010_document_pages.js";
import { migration011 } from "./migrations/011_partner_ledger_reversals.js";
import { migration012 } from "./migrations/012_document_revisions.js";
import { migration013 } from "./migrations/013_service_print_profiles.js";
import { migration014 } from "./migrations/014_attention_acknowledgement.js";
import { SpravkiRepository } from "./repository.js";
import { SpravkiService } from "./service.js";
import { registerRoutes } from "./routes.js";

let timer = null;

function buildService(context) {
  return new SpravkiService({ ...context, repository: new SpravkiRepository(context.storage) });
}

function ensureRoles(context) {
  context.platform.ensureRole({ id: "spravki_chief_doctor", name: "Главный врач — справки",
    permissions: ["spravki.view", "spravki.doctor"] });
  context.platform.ensureRole({ id: "spravki_administrator", name: "Администратор — справки",
    permissions: ["spravki.view", "spravki.reception", "spravki.administrator", "spravki.sync", "spravki.finance"] });
  context.platform.ensureRole({ id: "clinic_administrator", name: "Администратор клиники",
    permissions: ["spravki.view", "spravki.reception", "spravki.administrator", "spravki.sync", "spravki.finance"] });
  context.platform.ensureUserAccount({ username: "главный врач", fullName: "Главный врач", roleId: "spravki_chief_doctor",
    password: "главный врач", allowWeakPassword: true });
}

export const spravkiModule = {
  manifest,
  migrations: [migration001, migration002, migration003, migration004, migration005, migration006, migration007, migration008, migration009, migration010, migration011, migration012, migration013, migration014],
  registerRoutes(router, context) {
    ensureRoles(context);
    const service = buildService(context);
    registerRoutes(router, { service });
    if (!timer && context.config.environment !== "test") {
      timer = setInterval(() => service.syncFromMis({}, { user: { id: 1, organization_id: 1 }, requestId: "spravki-auto-sync" })
        .catch((error) => service.recordAutoSyncFailure(error, 1)), 10 * 60 * 1000);
      timer.unref?.();
    }
  },
  publicServices: {},
  navigationBadge(user, context) { return buildService(context).bootstrap(user).actionableCount; },
  registerSubscriptions() {},
  close() { if (timer) clearInterval(timer); timer = null; }
};
