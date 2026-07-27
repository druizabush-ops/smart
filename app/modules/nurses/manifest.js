export const manifest = Object.freeze({
  id: "nurses",
  version: "1.0.0",
  schemaVersion: 3,
  label: "Медсёстры",
  description: "График процедурного кабинета, манипуляции, ассистирование стоматологам и расчёт зарплаты.",
  owner: "medical_operations",
  nav: { path: "/nurses", icon: "calendar-days", group: "Работа", order: 110, hidden: false },
  settings: { label: "Медсёстры", path: "/nurses?view=settings", permission: "nurses.manage", order: 110 },
  client: { entry: "/modules/nurses/index.js" },
  server: { apiPrefix: "/api/modules/nurses" },
  permissions: [
    { id: "nurses.view", label: "Просмотр графика медсестёр" },
    { id: "nurses.manage", label: "Управление медсёстрами и графиком" },
    { id: "nurses.payroll", label: "Расчёт зарплаты медсестёр" }
  ],
  requiredPermission: "nurses.view",
  dependencies: [{ id: "visits" }],
  publishes: ["nurses.schedule.updated.v1", "nurses.payroll.updated.v1"],
  subscribes: []
});
