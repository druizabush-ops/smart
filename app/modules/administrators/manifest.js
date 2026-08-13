export const manifest = Object.freeze({
  id: "administrators",
  version: "1.4.0",
  schemaVersion: 5,
  label: "Администраторы",
  description: "График работы, настройки KPI и расчет зарплаты администраторов.",
  owner: "operations",
  nav: { path: "/administrators", icon: "calendar-days", group: "Работа", order: 100, hidden: false },
  settings: { label: "Администраторы", path: "/administrators", permission: "administrators.manage", order: 100 },
  client: { entry: "/modules/administrators/index.js" },
  server: { apiPrefix: "/api/modules/administrators" },
  permissions: [
    { id: "administrators.view", label: "Просмотр администраторов" },
    { id: "administrators.manage", label: "Управление администраторами и графиком" },
    { id: "administrators.payroll", label: "Расчет зарплаты администраторов" }
  ],
  requiredPermission: "administrators.view",
  dependencies: [{ id: "renovatio" }, { id: "visits" }],
  publishes: ["administrators.schedule.updated.v1", "administrators.schedule.autofilled.v1", "administrators.payroll.updated.v1"],
  subscribes: []
});
