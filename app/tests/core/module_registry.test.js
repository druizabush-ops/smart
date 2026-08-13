import assert from "node:assert/strict";
import test from "node:test";
import { ModuleRegistry } from "../../core/module_registry.js";
import { exampleModule } from "../../modules/example/module.js";

test("registry rejects duplicate module identifiers", () => {
  assert.throws(() => new ModuleRegistry([exampleModule, exampleModule]), /duplicate id/);
});

test("registry exposes the manifest as the navigation source", () => {
  const registry = new ModuleRegistry([exampleModule]);
  assert.equal(registry.manifests()[0].nav.path, "/example");
  assert.equal(registry.manifests()[0].settings.permission, "example.edit");
  assert.equal(registry.permissions().length, 2);
});

test("registry rejects a settings permission missing from the manifest catalog", () => {
  const invalidModule = {
    ...exampleModule,
    manifest: {
      ...exampleModule.manifest,
      settings: { ...exampleModule.manifest.settings, permission: "example.admin" }
    }
  };
  assert.throws(() => new ModuleRegistry([invalidModule]), /settings.permission/);
});

test("registry exposes an optional per-user navigation badge", () => {
  const registry = new ModuleRegistry([{ ...exampleModule,
    navigationBadge(user, context) { return user.id + context.pending; } }]);
  assert.equal(registry.navigationBadge("example", { id: 2 }, { pending: 3 }), 5);
  assert.equal(registry.navigationBadge("missing", { id: 2 }, { pending: 3 }), 0);
});
