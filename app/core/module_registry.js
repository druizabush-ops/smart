const ID_PATTERN = /^[a-z][a-z0-9_-]*$/;
const PERMISSION_PATTERN = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_.-]*$/;

function assert(condition, message) {
  if (!condition) throw new Error(`Invalid module manifest: ${message}`);
}

export class ModuleRegistry {
  constructor(modules) {
    this.modules = modules;
    this.byId = new Map();
    this.validate();
  }

  validate() {
    const paths = new Set();
    const apiPrefixes = new Set();
    const permissions = new Set();
    for (const module of this.modules) {
      const manifest = module.manifest;
      assert(manifest && ID_PATTERN.test(manifest.id), "module.id");
      assert(!this.byId.has(manifest.id), `duplicate id ${manifest.id}`);
      assert(/^\d+\.\d+\.\d+$/.test(manifest.version), `${manifest.id}.version`);
      assert(Number.isInteger(manifest.schemaVersion) && manifest.schemaVersion >= 0, `${manifest.id}.schemaVersion`);
      const migrationVersions = (module.migrations || []).map((item) => item.version);
      assert(migrationVersions.length === manifest.schemaVersion, `${manifest.id} migration count does not match schemaVersion`);
      assert(migrationVersions.every((version, index) => version === index + 1), `${manifest.id} migrations must be sequential`);
      assert(manifest.nav?.path?.startsWith("/"), `${manifest.id}.nav.path`);
      assert(manifest.server?.apiPrefix?.startsWith("/api/modules/"), `${manifest.id}.server.apiPrefix`);
      assert(!paths.has(manifest.nav.path), `duplicate path ${manifest.nav.path}`);
      assert(!apiPrefixes.has(manifest.server.apiPrefix), `duplicate API prefix ${manifest.server.apiPrefix}`);
      paths.add(manifest.nav.path);
      apiPrefixes.add(manifest.server.apiPrefix);
      for (const permission of manifest.permissions || []) {
        assert(PERMISSION_PATTERN.test(permission.id), `permission ${permission.id}`);
        assert(permission.id.startsWith(`${manifest.id}.`), `permission ownership ${permission.id}`);
        assert(!permissions.has(permission.id), `duplicate permission ${permission.id}`);
        permissions.add(permission.id);
      }
      assert((manifest.permissions || []).some((item) => item.id === manifest.requiredPermission), `${manifest.id}.requiredPermission`);
      if (manifest.settings) {
        assert(typeof manifest.settings.label === "string" && manifest.settings.label.trim(), `${manifest.id}.settings.label`);
        assert(manifest.settings.path?.startsWith("/"), `${manifest.id}.settings.path`);
        assert((manifest.permissions || []).some((item) => item.id === manifest.settings.permission), `${manifest.id}.settings.permission`);
      }
      this.byId.set(manifest.id, module);
    }
    for (const module of this.modules) {
      for (const dependency of module.manifest.dependencies || []) assert(this.byId.has(dependency.id), `missing dependency ${dependency.id}`);
    }
  }

  manifests() {
    return this.modules.map(({ manifest }) => manifest);
  }

  navigationBadge(moduleId, user, context) {
    const module = this.byId.get(moduleId);
    return module?.navigationBadge ? Number(module.navigationBadge(user, context) || 0) : 0;
  }

  permissions() {
    return this.manifests().flatMap((manifest) => manifest.permissions);
  }

  registerRoutes(router, context) {
    for (const module of this.modules) module.registerRoutes(router, { ...context, moduleId: module.manifest.id });
  }

  registerSubscriptions(eventBus, context) {
    for (const module of this.modules) module.registerSubscriptions?.(eventBus, { ...context, moduleId: module.manifest.id });
  }

  async handleRequest(req, res, context) {
    for (const module of this.modules) {
      if (module.handleRequest && await module.handleRequest(req, res, { ...context, moduleId: module.manifest.id })) return true;
    }
    return false;
  }

  call(callerId, targetId, operation, input, context) {
    const caller = this.byId.get(callerId);
    const target = this.byId.get(targetId);
    if (!caller || !target) throw new Error("Unknown module");
    if (!(caller.manifest.dependencies || []).some((item) => item.id === targetId)) throw new Error(`${callerId} does not declare dependency on ${targetId}`);
    const fn = target.publicServices?.[operation];
    if (!fn) throw new Error(`Public operation not found: ${targetId}.${operation}`);
    return fn(input, context);
  }
}
