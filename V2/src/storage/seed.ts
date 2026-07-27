import type Database from "better-sqlite3";

type ServiceSeed = {
  id: string;
  name: string;
  purchasePrice: number;
  salePrice: number;
  fields: unknown[];
  documents: unknown[];
};

export function seedInitialData(raw: Database.Database): void {
  const now = new Date().toISOString();

  raw.prepare(`
    INSERT OR IGNORE INTO clinics (id, name, active, created_at, updated_at)
    VALUES (@id, @name, 1, @now, @now)
  `).run({
    id: "clinic-demo",
    name: "Демо клиника",
    now,
  });

  for (const service of serviceSeeds()) {
    raw.prepare(`
      INSERT INTO services (id, clinic_id, name, fields_json, documents_json, purchase_price, sale_price, active, created_at, updated_at)
      VALUES (@id, @clinicId, @name, @fieldsJson, @documentsJson, @purchasePrice, @salePrice, 1, @now, @now)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        fields_json = excluded.fields_json,
        documents_json = excluded.documents_json,
        purchase_price = excluded.purchase_price,
        sale_price = excluded.sale_price,
        active = 1,
        updated_at = excluded.updated_at
    `).run({
      id: service.id,
      clinicId: "clinic-demo",
      name: service.name,
      fieldsJson: JSON.stringify(service.fields),
      documentsJson: JSON.stringify(service.documents),
      purchasePrice: service.purchasePrice,
      salePrice: service.salePrice,
      now,
    });

    raw.prepare(`
      INSERT OR IGNORE INTO clinic_services (clinic_id, service_id, active, created_at)
      VALUES (@clinicId, @serviceId, 1, @now)
    `).run({
      clinicId: "clinic-demo",
      serviceId: service.id,
      now,
    });
  }

  raw.prepare(`
    UPDATE services
    SET active = 0, updated_at = @now
    WHERE id = 'service-demo'
  `).run({ now });

  raw.prepare(`
    INSERT OR IGNORE INTO invite_codes (id, code, role, display_name, clinic_id, created_at)
    VALUES (@id, @code, @role, @displayName, @clinicId, @now)
  `).run({
    id: "invite-clinic-demo",
    code: "clinic-demo-dev",
    role: "clinic",
    displayName: "Демо клиника",
    clinicId: "clinic-demo",
    now,
  });

  raw.prepare(`
    INSERT OR IGNORE INTO invite_codes (id, code, role, display_name, clinic_id, created_at)
    VALUES (@id, @code, @role, @displayName, NULL, @now)
  `).run({
    id: "invite-reception-dev",
    code: "reception-dev",
    role: "reception",
    displayName: "Ресепшен",
    now,
  });
}

function serviceSeeds(): ServiceSeed[] {
  const driverCategories = ["M", "A", "B", "C", "D", "A1", "B1", "C1", "D1", "BE", "CE", "DE", "C1E", "D1E", "Tm", "Tb"];
  const driverFields = [
    { key: "categories", label: "Категории", type: "checkboxGroup", options: driverCategories, required: true },
    { key: "glasses", label: "Очки", type: "checkbox" },
    { key: "afterDeprivation", label: "После лишения", type: "checkbox", important: true },
  ];
  const driverDocuments = [
    { key: "passport_main", label: "Паспорт 1-2 страница", required: true },
    { key: "passport_registration", label: "Паспорт прописка", required: true },
    { key: "snils", label: "СНИЛС" },
    { key: "driver_license_front", label: "Права 1 сторона" },
    { key: "driver_license_back", label: "Права оборот" },
    { key: "hti_certificate", label: "Справка ХТИ", requiredWhen: { field: "afterDeprivation", equals: true } },
    { key: "certificate_22", label: "Справка 22", requiredWhen: { field: "afterDeprivation", equals: true } },
    { key: "narcology_certificate", label: "Справка из наркодиспансера" },
  ];
  const medCommissionFields = [
    { key: "medicalBook", label: "Добавить медкнижку", type: "checkbox" },
    { key: "position", label: "Должность", type: "text", visibleWhen: { field: "medicalBook", equals: true }, requiredWhen: { field: "medicalBook", equals: true } },
    { key: "harm", label: "Вредность", type: "text", visibleWhen: { field: "medicalBook", equals: true }, requiredWhen: { field: "medicalBook", equals: true } },
  ];
  const medCommissionDocuments = [
    { key: "passport_main", label: "Паспорт 1-2 страница", required: true },
    { key: "passport_registration", label: "Паспорт прописка", required: true },
    { key: "snils", label: "СНИЛС" },
    { key: "employer_referral", label: "Направление от работодателя" },
  ];
  const studyDocuments = [
    { key: "study_file", label: "Файл исследования", required: true },
  ];

  return [
    {
      id: "service-vu",
      name: "Справка на ВУ",
      purchasePrice: 1000,
      salePrice: 1500,
      fields: driverFields,
      documents: driverDocuments,
    },
    {
      id: "service-vu-tractor",
      name: "Справка на ВУ трактор",
      purchasePrice: 1000,
      salePrice: 1500,
      fields: driverFields,
      documents: driverDocuments,
    },
    {
      id: "service-medcommission",
      name: "Медкомиссия",
      purchasePrice: 1200,
      salePrice: 1800,
      fields: medCommissionFields,
      documents: medCommissionDocuments,
    },
    {
      id: "service-holter-ekg",
      name: "Монитор ЭКГ",
      purchasePrice: 900,
      salePrice: 1400,
      fields: [],
      documents: studyDocuments,
    },
    {
      id: "service-holter-bp",
      name: "Монитор АД",
      purchasePrice: 900,
      salePrice: 1400,
      fields: [],
      documents: studyDocuments,
    },
    {
      id: "service-ekg",
      name: "ЭКГ",
      purchasePrice: 500,
      salePrice: 900,
      fields: [],
      documents: studyDocuments,
    },
    {
      id: "service-ct",
      name: "КТ",
      purchasePrice: 1500,
      salePrice: 2300,
      fields: [],
      documents: studyDocuments,
    },
  ];
}
