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
