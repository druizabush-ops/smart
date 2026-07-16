export const manifest = Object.freeze({
  id: "example",
  version: "1.0.0",
  schemaVersion: 1,
  label: "Пример модуля",
  description: "Технический CRUD-модуль для проверки контрактов платформы.",
  owner: "platform",
  nav: { path: "/example", icon: "box", group: "Система", order: 900, hidden: false },
  settings: { label: "Настройки примера", path: "/example", permission: "example.edit", order: 900 },
  client: { entry: "/modules/example/index.js" },
  server: { apiPrefix: "/api/modules/example" },
  permissions: [
    { id: "example.view", label: "Просмотр примера" },
    { id: "example.edit", label: "Изменение примера" }
  ],
  requiredPermission: "example.view",
  dependencies: [],
  publishes: ["example.item.created.v1", "example.item.archived.v1"],
  subscribes: []
});
