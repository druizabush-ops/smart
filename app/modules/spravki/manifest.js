export const manifest = Object.freeze({
  id: "spravki",
  version: "3.1.0",
  schemaVersion: 14,
  label: "Справки",
  description: "Заявки на справки, клиники, услуги, расчеты и касса.",
  owner: "medical_operations",
  nav: { path: "/spravki", icon: "file-text", group: "Работа", order: 140, hidden: false },
  settings: { label: "Настройки справок", path: "/spravki?view=settings", permission: "spravki.admin", order: 140 },
  client: { entry: "/modules/spravki/index.js" },
  server: { apiPrefix: "/api/modules/spravki" },
  permissions: [
    { id: "spravki.view", label: "Просмотр заявок на справки" },
    { id: "spravki.manage", label: "Создание и обработка заявок на справки" },
    { id: "spravki.reception", label: "Оформление заявок на ресепшене" },
    { id: "spravki.doctor", label: "Работа главного врача со справками" },
    { id: "spravki.administrator", label: "Выдача готовых справок пациентам" },
    { id: "spravki.sync", label: "Обновление заявок из МИС" },
    { id: "spravki.finance", label: "Финансы и касса справок" },
    { id: "spravki.admin", label: "Настройки справок" }
  ],
  requiredPermission: "spravki.view",
  dependencies: [{ id: "visits" }, { id: "administrators" }],
  publishes: ["spravki.request.created.v1", "spravki.request.status_changed.v1"],
  subscribes: []
});
