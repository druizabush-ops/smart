const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:3080";

const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

const runId = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);

const image = (key, label, fileName) => ({
  key,
  label,
  fileName,
  mimeType: "image/png",
  dataBase64: `data:image/png;base64,${pngBase64}`,
});

const requests = [
  {
    targetStatus: "sent_to_clinic",
    payload: {
      localId: `test-${runId}-vu`,
      patientName: "Тест ВУ После Лишения",
      patientPhone: "+7 900 100-00-01",
      clinicId: "clinic-demo",
      serviceId: "service-vu",
      fields: { categories: "B, C", glasses: true, afterDeprivation: true },
      documents: [
        image("passport_main", "Паспорт 1-2 страница", "vu-passport-main.png"),
        image("passport_registration", "Паспорт прописка", "vu-registration.png"),
        image("snils", "СНИЛС", "vu-snils.png"),
        image("hti_certificate", "Справка ХТИ", "vu-hti.png"),
        image("certificate_22", "Справка 22", "vu-22.png"),
        image("narcology_certificate", "Справка из наркодиспансера", "vu-narcology.png"),
      ],
      comment: "Тестовая заявка: после лишения, проверить важную отметку.",
    },
  },
  {
    targetStatus: "in_progress",
    payload: {
      localId: `test-${runId}-medcommission`,
      patientName: "Тест Медкомиссия",
      patientPhone: "+7 900 100-00-02",
      clinicId: "clinic-demo",
      serviceId: "service-medcommission",
      fields: { medicalBook: true, position: "Повар", harm: "Пищевое производство" },
      documents: [
        image("passport_main", "Паспорт 1-2 страница", "med-passport-main.png"),
        image("passport_registration", "Паспорт прописка", "med-registration.png"),
        image("snils", "СНИЛС", "med-snils.png"),
        image("employer_referral", "Направление от работодателя", "med-referral.png"),
      ],
      comment: "Тестовая медкомиссия с медкнижкой.",
    },
  },
  {
    targetStatus: "ready",
    payload: {
      localId: `test-${runId}-ekg`,
      patientName: "Тест ЭКГ",
      patientPhone: "+7 900 100-00-03",
      clinicId: "clinic-demo",
      serviceId: "service-ekg",
      fields: {},
      documents: [
        image("study_file", "Файл исследования", "ekg-study.png"),
      ],
      comment: "Тестовая ЭКГ с файлом исследования.",
    },
  },
  {
    targetStatus: "sent_to_clinic",
    payload: {
      localId: `test-${runId}-ct`,
      patientName: "Тест КТ",
      patientPhone: "+7 900 100-00-04",
      clinicId: "clinic-demo",
      serviceId: "service-ct",
      fields: {},
      documents: [
        image("study_file", "Файл исследования", "ct-study.png"),
      ],
      comment: "Тестовая КТ с файлом исследования.",
    },
  },
  {
    targetStatus: "sent_to_clinic",
    payload: {
      localId: `test-${runId}-tractor`,
      patientName: "Тест ВУ Трактор",
      patientPhone: "+7 900 100-00-05",
      clinicId: "clinic-demo",
      serviceId: "service-vu-tractor",
      fields: { categories: "A I, B", glasses: false, afterDeprivation: false },
      documents: [
        image("passport_main", "Паспорт 1-2 страница", "tractor-passport-main.png"),
        image("passport_registration", "Паспорт прописка", "tractor-registration.png"),
        image("driver_license_front", "Права 1 сторона", "tractor-license-front.png"),
        image("driver_license_back", "Права оборот", "tractor-license-back.png"),
      ],
      comment: "Тестовая справка на ВУ трактор.",
    },
  },
];

const transitions = {
  created: ["sent_to_clinic"],
  sent_to_clinic: ["in_progress", "ready"],
  in_progress: ["ready"],
};

const transitionPath = {
  created: [],
  sent_to_clinic: ["sent_to_clinic"],
  in_progress: ["sent_to_clinic", "in_progress"],
  ready: ["sent_to_clinic", "in_progress", "ready"],
};

for (const item of requests) {
  const created = await post("/api/requests", item.payload);
  await moveStatus(created, item.targetStatus);
  console.log(`${created.number} ${item.payload.patientName} -> ${item.targetStatus}`);
}

async function moveStatus(request, targetStatus) {
  const path = transitionPath[targetStatus] ?? [];
  let current = request;
  for (const status of path) {
    if (current.status === status) {
      continue;
    }
    if (!transitions[current.status]?.includes(status)) {
      continue;
    }
    current = await patch(`/api/requests/${encodeURIComponent(current.id)}/status`, {
      status,
      actorRole: "admin",
    });
  }
}

async function post(path, payload) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`${path}: ${await response.text()}`);
  }
  return response.json();
}

async function patch(path, payload) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(`${path}: ${await response.text()}`);
  }
  return response.json();
}
