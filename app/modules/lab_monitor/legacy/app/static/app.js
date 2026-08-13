function readSet(key) {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
  } catch {
    return new Set();
  }
}

function writeSet(key, value) {
  localStorage.setItem(key, JSON.stringify([...value]));
}

const WEAPON_GIVEN_GROUP = "Отдали пациенту";
const WEAPON_COLLAPSED_GROUPS_KEY = "collapsedWeaponGroups";
const WEAPON_COLLAPSED_INIT_KEY = "collapsedWeaponGroupsInitialized";
const SENT_SORT_KEY = "sentSortMode";
const SENT_SORT_SENT_AT = "sent_at_desc";
const SENT_SORT_VISIT_DATE = "visit_date_desc";
const EMAIL_DEFAULT_SUBJECT = "Результаты лабораторных исследований СМАРТ";
const DEFAULT_DOCUMENT_TITLE = "Мониторинг анализов";
const DEFAULT_FAVICON_HREF = "/assets/smart-lab-icon.svg";
const LAB_GROUP_ORDER = [
  "Заберут сами",
  "Отправить в первую очередь",
  "Обрати внимание",
  "Готово, не отправлено",
  "Еще не готово",
  "Готово и отправлено",
];
const WEAPON_GROUP_ORDER = [
  "Просрочено",
  "Нужно отправить в лабораторию",
  "Отправили в лабораторию",
  WEAPON_GIVEN_GROUP,
];
const legacyView = localStorage.getItem("labView") || "all";
const savedSection = localStorage.getItem("labSection");
const state = {
  config: null,
  visits: [],
  labVisits: [],
  weaponVisits: [],
  status: null,
  update: null,
  visitsTotal: 0,
  section: ["lab", "weapon", "canceled"].includes(savedSection)
    ? savedSection
    : (["weapon", "canceled"].includes(legacyView) ? legacyView : "lab"),
  labMode: localStorage.getItem("labMode") || (legacyView === "status" ? "status" : "all"),
  sentSortMode: localStorage.getItem(SENT_SORT_KEY) || SENT_SORT_SENT_AT,
  density: localStorage.getItem("visitDensity") === "compact" ? "compact" : "comfortable",
  expanded: new Set(),
  collapsedGroups: readSet("collapsedLabGroups"),
  collapsedWeaponGroups: readSet(WEAPON_COLLAPSED_GROUPS_KEY),
  unseenLabUpdateKeys: new Set(),
  unseenReadyResultKeys: new Set(),
  lastShownMonitorErrorKey: "",
  lastShownUiErrorKey: "",
  weaponAlertSkipped: false,
  emailPreviewVisitId: "",
  tutorial: {
    active: false,
    step: 0,
    previous: null,
  },
};

if (localStorage.getItem(WEAPON_COLLAPSED_INIT_KEY) !== "true") {
  state.collapsedWeaponGroups.add(WEAPON_GIVEN_GROUP);
  writeSet(WEAPON_COLLAPSED_GROUPS_KEY, state.collapsedWeaponGroups);
  localStorage.setItem(WEAPON_COLLAPSED_INIT_KEY, "true");
}

const WEAPON_REMIND_KEY = "weaponUnsentReminderDate";
const WEAPON_UNSENT_ALERT_HOURS = 24;

const TUTORIAL_DEMO_VISITS = {
  lab: [
    {
      id: "DEMO-READY",
      patientName: "Иванова Мария Петровна",
      patientEmail: "maria.demo@example.com",
      patientPhone: "+7 (900) 111-22-33",
      timeStart: "2026-07-13T08:45:00",
      dateCreated: "2026-07-13T08:30:00",
      ready: true,
      resultDate: "Сегодня в 19:37",
      labRequestNumber: "156395572",
      labTitle: "Гемотест",
      invoiceNumbers: ["5435"],
      invoiceIds: ["23693238"],
      services: [
        { title: "Посев на возбудителей кишечной группы (Shigella spp., Salmonella spp.)" },
        { title: "Клинический анализ крови с лейкоцитарной формулой" },
      ],
      pdfFiles: ["demo-result.pdf"],
    },
    {
      id: "DEMO-ATTENTION",
      patientName: "Петров Алексей Сергеевич",
      patientEmail: "",
      patientPhone: "+7 (900) 444-55-66",
      timeStart: "2026-07-10T10:20:00",
      dateCreated: "2026-07-10T10:10:00",
      ready: false,
      labWaitingAttention: true,
      labRequestNumber: "156395580",
      labTitle: "Гемотест",
      invoiceNumbers: ["5436"],
      invoiceIds: ["23693239"],
      services: [{ title: "Биохимический анализ крови" }],
    },
    {
      id: "DEMO-SENT",
      patientName: "Смирнова Ольга Андреевна",
      patientEmail: "olga.demo@example.com",
      patientPhone: "+7 (900) 777-88-99",
      timeStart: "2026-07-12T09:10:00",
      dateCreated: "2026-07-12T09:00:00",
      ready: true,
      resultDate: "Вчера в 18:10",
      labRequestNumber: "156395601",
      labTitle: "Гемотест",
      invoiceNumbers: ["5437"],
      invoiceIds: ["23693240"],
      services: [{ title: "Общий анализ мочи" }],
      emailSentAt: "2026-07-12T18:25:00",
      firstSentAt: "2026-07-12T18:25:00",
      pdfFiles: ["demo-sent.pdf"],
    },
  ],
  weapon: [
    {
      id: "DEMO-WEAPON-NEW",
      patientName: "Кузнецов Дмитрий Игоревич",
      patientPhone: "+7 (900) 222-33-44",
      timeStart: "2026-07-11T11:00:00",
      dateCreated: "2026-07-11T10:50:00",
      isWeapon: true,
      weaponSendOverdue: true,
      services: [{ code: "ОР_ЛБ1", title: "Оружие - исследование биоматериала" }],
    },
    {
      id: "DEMO-WEAPON-DONE",
      patientName: "Морозова Анна Викторовна",
      patientPhone: "+7 (900) 555-66-77",
      timeStart: "2026-07-09T12:20:00",
      dateCreated: "2026-07-09T12:10:00",
      isWeapon: true,
      weaponSentToLabAt: "2026-07-09T14:00:00",
      weaponGivenToPatientAt: "2026-07-12T16:30:00",
      services: [{ code: "ОР_ЛБ2", title: "Оружие - повторное исследование" }],
    },
  ],
  canceled: [
    {
      id: "DEMO-CANCELED",
      patientName: "Николаев Сергей Павлович",
      patientEmail: "sergey.demo@example.com",
      patientPhone: "+7 (900) 888-99-00",
      timeStart: "2026-07-08T15:00:00",
      dateCreated: "2026-07-08T14:45:00",
      isCanceled: true,
      status: "canceled",
      services: [{ title: "Лабораторное исследование, визит отменен" }],
    },
  ],
};

const TUTORIAL_STEPS = [
  {
    title: "Что делает мониторинг",
    section: "lab",
    labMode: "all",
    target: ".brand",
    expanded: [],
    body: [
      "Мониторинг анализов помогает не держать лабораторные результаты в голове: загружает визиты, находит лабораторные услуги, проверяет готовность и показывает, что нужно отправить пациенту.",
      "В обучении используются выдуманные пациенты. Реальные визиты, телефоны и статусы сейчас не меняются.",
    ],
    points: ["Гемотест: готовность, PDF и отправка.", "Оружие: контроль отправки биоматериала и выдачи клиенту.", "Отмененные: отдельный список, чтобы не мешали работе."],
  },
  {
    title: "Разделы слева",
    section: "lab",
    labMode: "all",
    target: "#sidebarNav",
    expanded: [],
    body: [
      "Основная работа идет в разделе Гемотест. Раздел Оружие нужен для контроля биоматериала, а Отмененные вынесены отдельно, чтобы не смешиваться с рабочими визитами.",
      "Если появляются новые готовые результаты или просроченные задачи, нужный раздел подсвечивается сам.",
    ],
  },
  {
    title: "Поиск и вид списка",
    section: "lab",
    labMode: "all",
    target: ".search-stack",
    expanded: [],
    body: [
      "В широкой строке поиска можно искать пациента по ФИО, номеру заявки или счету. Отдельное поле рядом ищет по телефону.",
      "Тип отображения переключает список: Списком показывает все карточки подряд, По группам раскладывает визиты по рабочим статусам.",
    ],
  },
  {
    title: "Период визитов",
    section: "lab",
    labMode: "all",
    target: "#periodFilter",
    expanded: [],
    body: [
      "Умный период берет указанное количество дней назад до сегодняшнего дня включительно. Сегодня, Вчера, Неделя до сегодня и Текущий месяц пересчитываются автоматически каждый день.",
      "Ручной период открывает поля от и до. Весь загруженный период оставлен в конце списка для случаев, когда нужно посмотреть все сохраненные визиты.",
    ],
  },
  {
    title: "Подсказка периода",
    section: "lab",
    labMode: "all",
    target: ".filters",
    expanded: [],
    body: [
      "Под фильтрами программа показывает понятную расшифровку выбранного периода. Так администратор сразу видит, за какие даты сейчас отобраны визиты.",
      "Строгая фильтрация по датам теперь находится в настройках, чтобы не занимать место в ежедневной строке фильтров.",
    ],
  },
  {
    title: "Группы по статусам",
    section: "lab",
    labMode: "status",
    target: "#modeTabs",
    expanded: ["DEMO-READY"],
    body: [
      "В режиме По группам карточки собираются по состоянию: что готово к отправке, что требует внимания, что частично готово и что уже отправлено.",
      "Группы можно сворачивать, чтобы оставить на экране только нужный рабочий блок.",
    ],
  },
  {
    title: "Отправленные",
    section: "lab",
    labMode: "status",
    target: "#sentSortControl",
    expanded: [],
    body: [
      "Переключатель Отображение отправленных появляется только в режиме По группам. Последние сортирует отправленные по времени отправки, а По дате визита возвращает привычный порядок по дате визита.",
    ],
  },
  {
    title: "Что внутри карточки",
    section: "lab",
    labMode: "all",
    target: "[data-id='DEMO-READY'] .visit-details",
    expanded: ["DEMO-READY"],
    body: [
      "Раскройте карточку, чтобы увидеть дату и время визита, контакты пациента, номер заявки, лабораторию, счета, готовность и список исследований.",
      "Статус Частично готово означает, что результат найден, но PDF пока нужно забрать на почте. Телефон можно скопировать одной кнопкой рядом с номером.",
    ],
  },
  {
    title: "Отправка результата",
    section: "lab",
    labMode: "all",
    target: "[data-id='DEMO-READY'] .actions",
    expanded: ["DEMO-READY"],
    body: [
      "Когда результат готов и есть PDF, карточка открывает основные действия: Email, MAX, скачать PDF, печать и ручная отметка об отправке.",
      "После Email, ручной отметки или подтвержденной отправки через MAX программа помечает визит, чтобы он не висел как новый результат.",
    ],
  },
  {
    title: "MAX и панель расширения",
    section: "lab",
    labMode: "all",
    target: "[data-id='DEMO-READY'] .actions",
    expanded: ["DEMO-READY"],
    body: [
      "Кнопка MAX открывает web-версию мессенджера и передает туда выбранного пациента. На странице MAX появляется небольшая панель SMART: в ней можно скопировать телефон, текст сообщения и PDF.",
      "Визит помечается отправленным только после кнопки копирования PDF в панели MAX. Если пациента не нашли в MAX и PDF не копировали, карточка остается в работе.",
    ],
  },
  {
    title: "Уведомление на сайтах",
    section: "lab",
    labMode: "all",
    target: "[data-section='lab']",
    expanded: [],
    body: [
      "Расширение проверяет готовность через фоновый режим Chrome, поэтому не обязательно держать открытой страницу визитов МИС.",
      "Если новые готовые результаты появились, пока администратор работает на другом сайте или в другой вкладке, расширение показывает маленький значок Гемотеста с красной цифрой.",
    ],
  },
  {
    title: "Иконки сверху",
    section: "lab",
    labMode: "all",
    target: ".topbar-actions",
    expanded: [],
    body: [
      "Круговые стрелки обновляют информацию: сначала свежие визиты, потом номера лабораторных заявок, затем готовность результатов и PDF.",
      "Шестеренка открывает настройки. Если что-то пошло не так, ошибка показывается в отдельном окне, а не теряется в фоне.",
    ],
  },
  {
    title: "Настройки",
    section: "lab",
    labMode: "all",
    target: "#settingsBtn",
    expanded: [],
    body: [
      "В настройках находятся параметры периода, строгая фильтрация по датам, лимит поиска номера лабораторной заявки и настройки расширения/MAX.",
      "Лимит поиска заявки помогает не проверять один и тот же визит бесконечно: если номер заявки не найден несколько раз, программа может перестать искать его до ручной корректировки.",
    ],
  },
  {
    title: "Сценарий Оружие",
    section: "weapon",
    target: "[data-id='DEMO-WEAPON-NEW']",
    expanded: [],
    body: [
      "Во вкладке Оружие важно видеть дату взятия биоматериала, дату отправки в лабораторию и дату выдачи клиенту.",
      "Если биоматериал взят, но не отправлен в лабораторию больше 24 часов, программа показывает напоминание.",
    ],
  },
  {
    title: "Отмененные визиты",
    section: "canceled",
    target: "[data-section='canceled']",
    expanded: ["DEMO-CANCELED"],
    body: [
      "Отмененные визиты вынесены отдельно, чтобы они не мешали рабочим спискам. Их можно открыть и сверить, но они не участвуют в задачах отправки результатов.",
    ],
  },
];

const els = {
  syncState: document.querySelector("#syncState"),
  stats: document.querySelector("#stats"),
  visits: document.querySelector("#visits"),
  loadMoreVisitsBtn: document.querySelector("#loadMoreVisitsBtn"),
  refreshInfoBtn: document.querySelector("#refreshInfoBtn"),
  programUpdateBtn: document.querySelector("#programUpdateBtn"),
  settingsBtn: document.querySelector("#settingsBtn"),
  emailPreviewDialog: document.querySelector("#emailPreviewDialog"),
  emailPreviewForm: document.querySelector("#emailPreviewForm"),
  emailPreviewPatient: document.querySelector("#emailPreviewPatient"),
  emailPreviewTo: document.querySelector("#emailPreviewTo"),
  emailPreviewSubject: document.querySelector("#emailPreviewSubject"),
  emailPreviewBody: document.querySelector("#emailPreviewBody"),
  emailDeliveryStatus: document.querySelector("#emailDeliveryStatus"),
  sendEmailPreviewBtn: document.querySelector("#sendEmailPreviewBtn"),
  closeEmailPreview: document.querySelector("#closeEmailPreview"),
  cancelEmailPreview: document.querySelector("#cancelEmailPreview"),
  helpBtn: document.querySelector("#helpBtn"),
  sectionTitle: document.querySelector("#sectionTitle"),
  sectionSummary: document.querySelector("#sectionSummary"),
  densityTabs: document.querySelector("#densityTabs"),
  activeFilters: document.querySelector("#activeFilters"),
  settingsDialog: document.querySelector("#settingsDialog"),
  settingsForm: document.querySelector("#settingsForm"),
  closeSettings: document.querySelector("#closeSettings"),
  errorDialog: document.querySelector("#errorDialog"),
  closeErrorDialog: document.querySelector("#closeErrorDialog"),
  errorDialogTitle: document.querySelector("#errorDialogTitle"),
  errorDialogMessage: document.querySelector("#errorDialogMessage"),
  errorDialogHint: document.querySelector("#errorDialogHint"),
  errorDialogHintText: document.querySelector("#errorDialogHintText"),
  errorDialogDetails: document.querySelector("#errorDialogDetails"),
  weaponAlertDialog: document.querySelector("#weaponAlertDialog"),
  closeWeaponAlertDialog: document.querySelector("#closeWeaponAlertDialog"),
  weaponAlertMessage: document.querySelector("#weaponAlertMessage"),
  weaponAlertDetails: document.querySelector("#weaponAlertDetails"),
  skipWeaponAlertBtn: document.querySelector("#skipWeaponAlertBtn"),
  remindWeaponTomorrowBtn: document.querySelector("#remindWeaponTomorrowBtn"),
  installExtensionBtn: document.querySelector("#installExtensionBtn"),
  extensionInstallResult: document.querySelector("#extensionInstallResult"),
  refreshMisSessionBtn: document.querySelector("#refreshMisSessionBtn"),
  misSessionResult: document.querySelector("#misSessionResult"),
  openExtensionOptionsBtn: document.querySelector("#openExtensionOptionsBtn"),
  enableAutostartBtn: document.querySelector("#enableAutostartBtn"),
  disableAutostartBtn: document.querySelector("#disableAutostartBtn"),
  autostartResult: document.querySelector("#autostartResult"),
  refreshDiagnosticsBtn: document.querySelector("#refreshDiagnosticsBtn"),
  copyDiagnosticsBtn: document.querySelector("#copyDiagnosticsBtn"),
  diagnosticsResult: document.querySelector("#diagnosticsResult"),
  bulkSentAnchorInput: document.querySelector("#bulkSentAnchorInput"),
  bulkSentPreviewBtn: document.querySelector("#bulkSentPreviewBtn"),
  bulkSentApplyBtn: document.querySelector("#bulkSentApplyBtn"),
  bulkSentResult: document.querySelector("#bulkSentResult"),
  searchInput: document.querySelector("#searchInput"),
  phoneInput: document.querySelector("#phoneInput"),
  periodFilter: document.querySelector("#periodFilter"),
  smartDaysInput: document.querySelector("#smartDaysInput"),
  smartPeriodControl: document.querySelector("#smartPeriodControl"),
  periodHint: document.querySelector("#periodHint"),
  dateFromInput: document.querySelector("#dateFromInput"),
  dateToInput: document.querySelector("#dateToInput"),
  strictPeriodInput: document.querySelector("#strictPeriodInput"),
  sentSortControl: document.querySelector("#sentSortControl"),
  sentSortTabs: document.querySelector("#sentSortTabs"),
  sidebarNav: document.querySelector("#sidebarNav"),
  modeTabs: document.querySelector("#modeTabs"),
  tutorialBtn: document.querySelector("#tutorialBtn"),
  tutorialOverlay: document.querySelector("#tutorialOverlay"),
  tutorialSpotlight: document.querySelector("#tutorialSpotlight"),
  tutorialPanel: document.querySelector("#tutorialPanel"),
  tutorialCounter: document.querySelector("#tutorialCounter"),
  tutorialTitle: document.querySelector("#tutorialTitle"),
  tutorialBody: document.querySelector("#tutorialBody"),
  tutorialPrevBtn: document.querySelector("#tutorialPrevBtn"),
  tutorialNextBtn: document.querySelector("#tutorialNextBtn"),
  tutorialFinishBtn: document.querySelector("#tutorialFinishBtn"),
  closeTutorialBtn: document.querySelector("#closeTutorialBtn"),
};

const storedPeriodFilter = localStorage.getItem("periodFilter");
const savedPeriodFilter = storedPeriodFilter === null ? "smart_days" : storedPeriodFilter;
els.periodFilter.value = savedPeriodFilter === "since_prev_week" ? "current_week" : savedPeriodFilter;
if (!els.periodFilter.value && savedPeriodFilter) els.periodFilter.value = "smart_days";
els.smartDaysInput.value = localStorage.getItem("smartPeriodDays") || "7";
els.dateFromInput.value = localStorage.getItem("dateFrom") || "";
els.dateToInput.value = localStorage.getItem("dateTo") || "";
els.strictPeriodInput.checked = localStorage.getItem("strictPeriod") === "true";

async function api(path, options = {}, allowTokenPrompt = true) {
  if (path.startsWith("/api/")) path = `/lab-monitor-app${path}`;
  const accessToken = sessionStorage.getItem("smartAccessToken") || "";
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { "X-SMART-Token": accessToken } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && payload.code === "ACCESS_TOKEN_REQUIRED" && allowTokenPrompt) {
    const token = window.prompt("Введите токен доступа SMART");
    if (token) {
      sessionStorage.setItem("smartAccessToken", token.trim());
      return api(path, options, false);
    }
  }
  if (!response.ok) {
    const error = new Error(payload.error || `HTTP ${response.status}`);
    error.status = response.status;
    error.path = path;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function errorDetails(error) {
  const details = [];
  if (error?.path) details.push(`Запрос: ${error.path}`);
  if (error?.status) details.push(`HTTP: ${error.status}`);
  if (error?.payload && Object.keys(error.payload).length) {
    details.push(JSON.stringify(error.payload, null, 2));
  }
  return details.join("\n\n");
}

function userErrorHint(error, title = "") {
  const text = [
    title,
    error?.message,
    error?.path,
    error?.status,
    error?.payload?.error,
    error?.payload?.message,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (!text) return "";

  if (/нет cookie|cookie из chrome|phpsessid|сесси[яи] мис|session|unauthorized|login|авторизац|войдите|админ/.test(text)) {
    return "Откройте вкладку МИС в Chrome, обновите ее и войдите под администратором. После входа оставьте МИС открытой и снова нажмите «Обновить информацию».";
  }

  if (/вкладк[аи] мис|app\.rnova\.org|rnova|расширени|chrome|could not establish connection|receiving end|message channel|timeout|таймаут/.test(text)) {
    return "Откройте или обновите вкладку МИС в Chrome. Если SMART все равно не видит МИС, закройте и заново откройте Chrome, затем повторите обновление.";
  }

  if (/failed to fetch|networkerror|network|ecconnrefused|сервер|localhost|127\.0\.0\.1|502|503|504/.test(text)) {
    return "Обновите страницу SMART. Если ошибка повторится, закройте SMART и запустите его заново.";
  }

  if (/max|мессенджер/.test(text)) {
    return "Откройте MAX Web в Chrome и войдите в него. Потом вернитесь в SMART и повторите действие.";
  }

  return "";
}

function showErrorDialog(error, title = "Ошибка") {
  const message = error?.message || String(error || "Неизвестная ошибка");
  const key = `${title}|${message}|${error?.path || ""}|${error?.status || ""}`;
  if (key === state.lastShownUiErrorKey && els.errorDialog?.open) return;
  state.lastShownUiErrorKey = key;

  if (!els.errorDialog) {
    window.alert(message);
    return;
  }

  els.errorDialogTitle.textContent = title;
  els.errorDialogMessage.textContent = message;
  const hint = userErrorHint(error, title);
  if (els.errorDialogHint && els.errorDialogHintText) {
    els.errorDialogHintText.textContent = hint;
    els.errorDialogHint.hidden = !hint;
  }
  const details = errorDetails(error);
  els.errorDialogDetails.textContent = details;
  els.errorDialogDetails.hidden = !details;

  if (!els.errorDialog.open) {
    els.errorDialog.showModal();
  }
}

function renderInlineError(container, error) {
  container.innerHTML = `<div class="error">${escapeHtml(error?.message || error)}</div>`;
  showErrorDialog(error);
}

function showMonitorErrorIfNeeded() {
  const monitor = state.status?.monitor;
  if (!monitor?.lastError) return;
  const key = `${monitor.lastStartedAt || ""}|${monitor.lastFinishedAt || ""}|${monitor.lastError}`;
  if (key === state.lastShownMonitorErrorKey) return;
  state.lastShownMonitorErrorKey = key;
  showErrorDialog(new Error(monitor.lastError), "Ошибка фоновой проверки");
}

function showSummaryErrors(result, title) {
  if (!result || result.skipped) return;
  const messages = [];
  if (result.errors > 0) messages.push(`Ошибок: ${result.errors}`);
  if (result.enrichErrors > 0) messages.push(`Ошибок обновления заявок: ${result.enrichErrors}`);
  if (result.enrichAborted) messages.push("Обновление заявок остановлено. Откройте МИС и войдите заново.");
  if (result.aborted) messages.push("Операция остановлена после серии ошибок. Откройте МИС и войдите заново.");
  if (result.downloadErrors > 0) messages.push(`Ошибок скачивания PDF: ${result.downloadErrors}`);
  if (result.servicesError) messages.push(`Услуги визитов: ${result.servicesError}`);
  if (!messages.length) return;
  showErrorDialog(new Error(messages.join("\n")), title);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function actionIcon(name) {
  if (name === "gmail") {
    return `
      <svg viewBox="0 0 32 24" aria-hidden="true" focusable="false">
        <path fill="#4285f4" d="M2.6 23.2h5.2V10.6L.4 5.1v15.5c0 1.4 1 2.6 2.2 2.6Z" />
        <path fill="#34a853" d="M24.2 23.2h5.2c1.2 0 2.2-1.2 2.2-2.6V5.1l-7.4 5.5v12.6Z" />
        <path fill="#fbbc04" d="M24.2 5.1v5.5l7.4-5.5V3.8c0-3-3-4.7-5.3-3L24.2 2.4v2.7Z" />
        <path fill="#ea4335" d="M7.8 10.6V5.1L16 11.2l8.2-6.1v5.5L16 16.7 7.8 10.6Z" />
        <path fill="#c5221f" d="M.4 3.8v1.3l7.4 5.5V5.1L5.7.8C3.4-.9.4.8.4 3.8Z" />
      </svg>
    `;
  }
  if (name === "max") {
    return `<span class="action-icon-img" aria-hidden="true">MAX</span>`;
  }
  if (name === "pdf") {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M6 2.8h8l4 4v14.4H6V2.8Z" fill="#fff" stroke="currentColor" stroke-width="1.6" />
        <path d="M14 2.8v4h4" fill="none" stroke="currentColor" stroke-width="1.6" />
        <path d="M5 11h14v6H5z" fill="#dc2626" />
        <text x="12" y="15.4" text-anchor="middle" fill="#fff" font-size="4.8" font-family="Arial" font-weight="700">PDF</text>
      </svg>
    `;
  }
  if (name === "print") {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M7 8V3h10v5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M6 17H4.5A2.5 2.5 0 0 1 2 14.5v-3A2.5 2.5 0 0 1 4.5 9h15a2.5 2.5 0 0 1 2.5 2.5v3a2.5 2.5 0 0 1-2.5 2.5H18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M7 14h10v7H7z" fill="#fff" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M18 12.2h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
      </svg>
    `;
  }
  if (name === "copy") {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect x="8" y="7" width="10" height="12" rx="1.5" fill="#fff" stroke="currentColor" stroke-width="1.8" />
        <path d="M6 15H5.5A1.5 1.5 0 0 1 4 13.5v-8A1.5 1.5 0 0 1 5.5 4h8A1.5 1.5 0 0 1 15 5.5V6" fill="none" stroke="currentColor" stroke-width="1.8" />
      </svg>
    `;
  }
  return "";
}

function actionIconButton(action, id, label, icon, disabled = "") {
  return `
    <button class="action-icon-button" ${disabled} data-action="${escapeHtml(action)}" data-id="${escapeHtml(id)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">
      <span class="action-icon">${actionIcon(icon)}</span>
      <span class="action-label">${escapeHtml(label)}</span>
    </button>
  `;
}

function fmtDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
}

function relativeTime(value, fallback = "") {
  const date = parseVisitDate(value);
  if (!date) return fallback;
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  const days = Math.floor(hours / 24);
  return `${days} дн. назад`;
}

function fmtDateOnly(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function fmtTimeOnly(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function toDateTimeInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (item) => String(item).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseVisitDate(value) {
  if (!value) return null;
  const text = String(value).trim();
  const ru = text.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (ru) {
    const [, day, month, year, hour = "00", minute = "00"] = ru;
    return new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isOlderThanDays(value, days) {
  const date = parseVisitDate(value);
  if (!date) return false;
  return Date.now() - date.getTime() >= Number(days) * 24 * 60 * 60 * 1000;
}

function localDateKey(date = new Date()) {
  const pad = (item) => String(item).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function weaponBiomaterialValue(visit) {
  return visit.timeStart || visit.dateCreated || visit.createdAt || visit.updatedLocalAt || "";
}

function weaponUnsentAlertVisits() {
  const thresholdMs = WEAPON_UNSENT_ALERT_HOURS * 60 * 60 * 1000;
  return (state.weaponVisits || []).filter((visit) => {
    if (!visit.isWeapon || visit.isCanceled || visit.weaponSentToLabAt) return false;
    const date = parseVisitDate(weaponBiomaterialValue(visit));
    return date && Date.now() - date.getTime() >= thresholdMs;
  });
}

function closeWeaponAlert(skipForSession = true) {
  if (skipForSession) state.weaponAlertSkipped = true;
  if (els.weaponAlertDialog?.open) els.weaponAlertDialog.close();
}

function maybeShowWeaponAlert() {
  if (state.tutorial.active) return;
  if (!els.weaponAlertDialog || state.weaponAlertSkipped || els.weaponAlertDialog.open) return;
  if (els.errorDialog?.open || els.settingsDialog?.open) return;
  if (localStorage.getItem(WEAPON_REMIND_KEY) === localDateKey()) return;

  const visits = weaponUnsentAlertVisits();
  if (!visits.length) return;

  els.weaponAlertMessage.textContent = `Есть неотправленные анализы на оружие: ${visits.length}`;
  els.weaponAlertDetails.textContent = visits
    .slice(0, 10)
    .map((visit) => {
      const patient = visit.patientName || "Пациент без ФИО";
      const date = fmtDate(weaponBiomaterialValue(visit));
      return `${date} · ${patient} · визит #${visit.id}`;
    })
    .join("\n");
  els.weaponAlertDetails.hidden = false;
  els.weaponAlertDialog.showModal();
}

function currentView() {
  return state.section === "lab" ? state.labMode : state.section;
}

function isSent(visit) {
  return Boolean(
    visit.firstSentAt ||
      visit.emailSentAt ||
      visit.messengerPdfCopiedAt ||
      visit.messengerOpenedAt ||
      visit.manualSentAt ||
      visit.printedAt ||
      visit.noGemotestRequestSkippedAt ||
      visit.firstSentAtEffective,
  );
}

function isClinicPickupPending(visit) {
  return Boolean(visit.clinicPickupAt && !visit.receivedInClinicAt && !visit.manualSentAt && !visit.printedAt);
}

function visitSentAt(visit) {
  return (
    visit.firstSentAt ||
    visit.firstSentAtEffective ||
    visit.emailSentAt ||
    visit.messengerPdfCopiedAt ||
    visit.messengerOpenedAt ||
    visit.manualSentAt ||
    visit.printedAt ||
    visit.noGemotestRequestSkippedAt ||
    ""
  );
}

function dateTimeValue(value) {
  const date = parseVisitDate(value);
  return date ? date.getTime() : 0;
}

function visitDateTime(visit) {
  return dateTimeValue(visit.dateCreated || visit.timeStart || visit.resultReadyAt || visit.updatedLocalAt);
}

function sentDateTime(visit) {
  return dateTimeValue(visitSentAt(visit)) || visitDateTime(visit);
}

function isLocalPdfStored(visit) {
  return Boolean(visit.pdfFiles?.length);
}

function currentTutorialStep() {
  if (!state.tutorial.active) return null;
  return TUTORIAL_STEPS[state.tutorial.step] || TUTORIAL_STEPS[0];
}

function tutorialVisitsForStep(step = currentTutorialStep()) {
  if (!step) return [];
  if (step.section === "weapon") return TUTORIAL_DEMO_VISITS.weapon;
  if (step.section === "canceled") return TUTORIAL_DEMO_VISITS.canceled;
  return TUTORIAL_DEMO_VISITS.lab;
}

function tutorialStatsForStep(step = currentTutorialStep()) {
  const visits = tutorialVisitsForStep(step);
  const labVisits = TUTORIAL_DEMO_VISITS.lab;
  return {
    ready: labVisits.filter((visit) => visit.ready).length,
    pending: labVisits.filter((visit) => !visit.ready).length,
    readyUnsent: labVisits.filter((visit) => visit.ready && !isSent(visit)).length,
    labAttention: labVisits.filter((visit) => visit.labWaitingAttention).length,
    weapon: TUTORIAL_DEMO_VISITS.weapon.length,
    canceled: TUTORIAL_DEMO_VISITS.canceled.length,
    localPdfFiles: labVisits.filter((visit) => visit.pdfFiles?.length).length,
    total: visits.length,
  };
}

function isVisitExpanded(id) {
  const key = String(id);
  const step = currentTutorialStep();
  return state.expanded.has(key) || Boolean(step?.expanded?.includes(key));
}

function renderStatItems(stats) {
  const items = [
    ["Гемотест", stats.ready + stats.pending || 0],
    ["Готово к отправке", stats.readyUnsent || 0],
    ["Заберут сами", stats.clinicPickup || 0],
    ["Обрати внимание", stats.labAttention || 0],
    ["Оружие", stats.weapon || 0],
    ["Отмененные", stats.canceled || 0],
    ["PDF локально", stats.localPdfFiles || 0],
  ];
  els.stats.innerHTML = items
    .map(([label, value]) => `<div class="stat"><strong>${value}</strong><span>${label}</span></div>`)
    .join("");
}

function setSyncState() {
  if (!els.syncState) return;
  const monitor = state.status?.monitor || {};
  const stats = state.status?.stats || {};
  const task = monitor.currentTask || monitor.task || {};
  const lastSync = stats.lastSyncAt || stats.lastSuccessfulSyncAt;
  const hasError = Boolean(monitor.lastError);
  els.syncState.classList.toggle("running", Boolean(monitor.running));
  els.syncState.classList.toggle("failed", hasError && !monitor.running);
  if (monitor.running) {
    const progress = task.total ? `, ${Number(task.completed || 0)} из ${Number(task.total)}` : "";
    els.syncState.lastElementChild.textContent = `${task.label || task.name || "Обновляем данные"}${progress}`;
    return;
  }
  if (hasError) {
    els.syncState.lastElementChild.textContent = "Синхронизация не завершена";
    els.syncState.title = String(monitor.lastError);
    return;
  }
  els.syncState.lastElementChild.textContent = lastSync
    ? `Синхронизировано ${relativeTime(lastSync)}`
    : "Ожидается первая синхронизация";
  els.syncState.title = lastSync ? `Последняя синхронизация: ${fmtDate(lastSync)}` : "";
}

function renderStats() {
  if (state.tutorial.active) {
    els.stats.hidden = false;
    renderStatItems(tutorialStatsForStep());
    return;
  }
  if (state.config?.showStatsDashboard === false) {
    els.stats.hidden = true;
    els.stats.innerHTML = "";
    return;
  }
  els.stats.hidden = false;
  const stats = state.status?.stats || {};
  renderStatItems(stats);
}

function statusLabel(visit) {
  if (visit.isCanceled) return "Отменен";
  if (visit.isWeapon) {
    if (visit.weaponSendOverdue || visit.weaponGiveOverdue) return "Просрочено";
    if (visit.weaponGivenToPatientAt) return "Отдали пациенту";
    if (visit.weaponSentToLabAt) return "Отправили в лабораторию";
    return "Оружие";
  }
  if (visit.noGemotestRequestSkippedAt || visit.resultStatus === "skipped_no_gemotest_request") return "Без заявки в Гемотест";
  if (visit.labSendOverdue) return "Отправить в первую очередь";
  if (visit.receivedInClinicAt || visit.printedAt) return "Выдано в клинике";
  if (isClinicPickupPending(visit)) return "Готово, заберут в клинике";
  if (visit.manualSentAt) return "Отправлено вручную";
  if (visit.ready && isSent(visit)) return "Готово и отправлено";
  if (visit.ready) return "Готово, не отправлено";
  if (visit.labWaitingAttention) return "Обрати внимание";
  if (visit.resultStatus === "result_seen_no_pdf") return "Частично готово";
  if (visit.resultStatus === "needs_patient_key") return "Нужна заявка";
  if (visit.resultStatus === "error") return "Ошибка проверки";
  return "Ожидает";
}

function statusClass(visit) {
  if (visit.isCanceled) return "canceled";
  if (isClinicPickupPending(visit)) return "pickup";
  if (visit.noGemotestRequestSkippedAt || visit.resultStatus === "skipped_no_gemotest_request") return "sent";
  if (visit.weaponSendOverdue || visit.weaponGiveOverdue || visit.labSendOverdue) return "danger";
  if (visit.isWeapon) return "weapon";
  if (visit.labWaitingAttention) return "attention";
  if (visit.ready && isSent(visit)) return "sent";
  if (visit.ready) return "ready";
  return "wait";
}

function storageLabel(visit) {
  if (visit.noGemotestRequestSkippedAt || visit.resultStatus === "skipped_no_gemotest_request") return "Пропущено: без заявки в Гемотест";
  if (!visit.ready) return "";
  if (isLocalPdfStored(visit)) return "PDF хранится локально";
  if (visit.resultUrl) return "PDF будет скачан по ссылке";
  return "Нет ссылки на PDF";
}

function visitMeta(visit) {
  const email = visit.patientEmail || "";
  return `
    Визит #${escapeHtml(visit.id)} · ${escapeHtml(fmtDate(visit.timeStart))}<br>
    ${escapeHtml(email || "email не указан")} ${visit.patientPhone ? "· " + escapeHtml(visit.patientPhone) : ""}
  `;
}

function serviceNames(visit) {
  return (visit.services || [])
    .map((service) => service.title || service.name)
    .filter(Boolean);
}

function detailRow(label, value, options = {}) {
  if (!value) return "";
  const className = options.className ? ` ${options.className}` : "";
  return `
    <div class="detail-row${className}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </div>
  `;
}

function phoneDetailRow(phone) {
  if (!phone) return detailRow("Телефон", "не указан");
  const normalized = phoneForClipboard(phone);
  return `
    <div class="detail-row phone-detail">
      <span>Телефон</span>
      <strong>${escapeHtml(phone)}</strong>
      <button type="button" class="copy-phone-btn" data-action="copy-phone" data-phone="${escapeHtml(normalized)}" title="Скопировать телефон" aria-label="Скопировать телефон">
        ${actionIcon("copy")}
      </button>
    </div>
  `;
}

function visitTimelineHtml(visit) {
  const events = [
    [visit.dateCreated || visit.timeStart, "Визит создан"],
    [visit.rawInternalDetailLoadedAt, "Данные заявки получены"],
    [visit.resultReadyAt, "Результат готов и PDF получен"],
    [visit.emailSentAt, "Отправлен по Email"],
    [visit.messengerPdfCopiedAt || visit.messengerOpenedAt, "Подготовлен к отправке через MAX"],
    [visit.clinicPickupAt, "Назначен самовывоз из клиники"],
    [visit.receivedInClinicAt, "Выдан пациенту в клинике"],
    [visit.printedAt, "Распечатан / получен в клинике"],
    [visit.receivedInClinicAt ? null : visit.manualSentAt, "Отправка подтверждена вручную"],
    [visit.noGemotestRequestSkippedAt, "Закрыт без заявки в Гемотест"],
  ]
    .filter(([at]) => at)
    .sort((a, b) => dateTimeValue(a[0]) - dateTimeValue(b[0]));
  if (!events.length) return "";
  return `
    <section class="detail-card timeline-card">
      <h3>История визита</h3>
      <ol class="visit-timeline">
        ${events.map(([at, label]) => `<li><span>${escapeHtml(label)}</span><time>${escapeHtml(fmtDate(at))}</time></li>`).join("")}
      </ol>
    </section>
  `;
}

function regularVisitDetailsHtml(visit, meta) {
  const services = serviceNames(visit);
  const storage = storageLabel(visit);
  const visibleStorage = storage && storage !== "PDF хранится локально" ? storage : "";
  return `
    <div class="visit-details lab-details">
      <section class="detail-card">
        <h3>Визит и контакты</h3>
        ${detailRow("Визит", `#${visit.id}`)}
        ${detailRow("Дата", fmtDateOnly(visit.timeStart || visit.dateCreated), { className: "date-row" })}
        ${detailRow("Время", fmtTimeOnly(visit.timeStart || visit.dateCreated))}
        ${detailRow("Email", visit.patientEmail || "email не указан")}
        ${phoneDetailRow(visit.patientPhone)}
      </section>
      <section class="detail-card">
        <h3>Заявка и результат</h3>
        ${detailRow("Лаб. заявка", meta.labRequestNumber)}
        ${detailRow("Лаборатория", visit.labTitle)}
        ${detailRow("Номера счетов", meta.invoiceNumbers)}
        ${detailRow("ID счетов", meta.invoiceIds)}
        ${
          visit.resultDate
            ? `<div class="detail-row result-row"><span>Готовность</span><strong class="status-pill ${escapeHtml(meta.cls)}">${escapeHtml(visit.resultDate)}</strong></div>`
            : ""
        }
        ${meta.sent ? detailRow("Первая отправка", fmtDate(meta.firstSentAt)) : ""}
        ${visit.clinicPickupAt ? detailRow("Самовывоз из клиники", fmtDate(visit.clinicPickupAt)) : ""}
        ${visit.receivedInClinicAt || visit.printedAt ? detailRow("Выдано в клинике", fmtDate(visit.receivedInClinicAt || visit.printedAt)) : ""}
        ${visit.manualSentAt && !visit.receivedInClinicAt && !meta.skippedNoGemotest ? detailRow("Отправлено вручную", fmtDate(visit.manualSentAt)) : ""}
        ${meta.skippedNoGemotest ? detailRow("Пометка", visit.noGemotestRequestSkipNote || "Без заявки в Гемотест") : ""}
        ${visibleStorage ? detailRow("PDF", visibleStorage) : ""}
        ${visit.lastError ? `<div class="detail-note">Пояснение: ${escapeHtml(visit.lastError)}</div>` : ""}
      </section>
      ${
        services.length
          ? `<section class="detail-card services-card"><h3>Исследования</h3><ol class="service-list">${services.map((service) => `<li>${escapeHtml(service)}</li>`).join("")}</ol></section>`
          : ""
      }
      ${visitTimelineHtml(visit)}
    </div>
  `;
}

function statusReason(visit) {
  if (visit.isCanceled) {
    return `Отменён в МИС${visit.updatedLocalAt ? ` · обновлено ${relativeTime(visit.updatedLocalAt)}` : ""}`;
  }
  if (visit.isWeapon) {
    if (visit.weaponSendOverdue) {
      return `Материал не отправлен · срок ${state.config?.weaponSendDeadlineDays || 2} дн. превышен`;
    }
    if (visit.weaponGiveOverdue) {
      return `Результат не выдан · срок ${state.config?.weaponGiveDeadlineDays || 7} дн. превышен`;
    }
    if (visit.weaponGivenToPatientAt) return `Выдан пациенту ${relativeTime(visit.weaponGivenToPatientAt)}`;
    if (visit.weaponSentToLabAt) return `Материал отправлен ${relativeTime(visit.weaponSentToLabAt)}`;
    return "Ожидает отправки материала";
  }
  if (visit.noGemotestRequestSkippedAt || visit.resultStatus === "skipped_no_gemotest_request") {
    return "Завершён вручную без лабораторной заявки";
  }
  if (isClinicPickupPending(visit)) return `Пациент придёт за документом · отмечено ${relativeTime(visit.clinicPickupAt)}`;
  if (visit.ready && isSent(visit)) {
    const channel = deliveryChannelLabel(visit);
    return `${channel} · ${fmtDate(visitSentAt(visit))}`;
  }
  if (visit.ready) return `PDF получен ${relativeTime(visit.resultReadyAt || visit.lastCheckedAt || visit.updatedLocalAt)}`;
  if (visit.resultStatus === "needs_patient_key") {
    const attempts = Number(visit.labRequestLookupAttempts || 0);
    return `Не найден номер заявки${attempts ? ` после ${attempts} попыток` : ""}`;
  }
  if (visit.resultStatus === "error") return visit.lastError || "Последняя проверка завершилась ошибкой";
  if (visit.labWaitingAttention) {
    const days = Math.max(1, Number(state.config?.labAttentionDays || 3));
    return `Ожидается ${relativeTime(visit.dateCreated || visit.timeStart)} · обычный срок ${days} дн. превышен`;
  }
  const interval = Math.max(1, Number(state.config?.pollIntervalMinutes || 10));
  return `Результат ещё не готов · следующая проверка не позднее чем через ${interval} мин`;
}

function deliveryChannelLabel(visit) {
  if (visit.emailSentAt) return "Email";
  if (visit.messengerPdfCopiedAt || visit.messengerOpenedAt) return "MAX";
  if (visit.receivedInClinicAt || visit.printedAt) return "Клиника";
  if (visit.manualSentAt) return "Вручную";
  if (visit.noGemotestRequestSkippedAt || visit.resultStatus === "skipped_no_gemotest_request") return "Без заявки";
  return "Вручную";
}

function shortStatusLabel(visit) {
  if (visit.isCanceled) return "Отменён";
  if (isClinicPickupPending(visit)) return "Заберут сами";
  if (visit.labSendOverdue) return "Срочно отправить";
  if (visit.labWaitingAttention || visit.resultStatus === "error" || visit.resultStatus === "needs_patient_key") return "Нужна проверка";
  if (visit.ready && isSent(visit)) return `Отправлено: ${deliveryChannelLabel(visit)}`;
  if (visit.ready) return "Готов к отправке";
  return "Ожидается";
}

function regularActionsHtml(visit, options) {
  const { resultDisabled, sent, canSkipNoGemotest } = options;
  if (visit.isCanceled) {
    return `<button type="button" class="secondary-action" data-action="open-details" data-id="${escapeHtml(visit.id)}">Открыть детали</button>`;
  }
  if (!visit.ready || resultDisabled) {
    return `
      <button type="button" class="primary-action" data-action="open-details" data-id="${escapeHtml(visit.id)}">Проверить детали</button>
      ${canSkipNoGemotest ? `<button data-action="skip-no-gemotest" data-id="${escapeHtml(visit.id)}">Пропустить</button>` : ""}
    `;
  }
  if (state.density === "compact") {
    return expandedActionsHtml(visit, { sent, canSkipNoGemotest });
  }
  if (isClinicPickupPending(visit)) {
    return `
      <button class="primary-action" data-action="print" data-id="${escapeHtml(visit.id)}">Распечатать для выдачи</button>
      <details class="action-menu"><summary aria-label="Другие действия">Ещё</summary>
        <div class="action-popover">
          <button data-action="download" data-id="${escapeHtml(visit.id)}">Открыть PDF</button>
          <button data-action="manual-sent" data-id="${escapeHtml(visit.id)}">Отметить выданным</button>
        </div>
      </details>
    `;
  }
  if (sent) {
    return `
      <details class="action-menu send-menu"><summary class="primary-action">Отправить повторно</summary>
        <div class="action-popover">
          <button data-action="email" data-id="${escapeHtml(visit.id)}">Отправить по Email</button>
          <button data-action="max" data-id="${escapeHtml(visit.id)}">Отправить через MAX</button>
        </div>
      </details>
      <button type="button" class="primary-action secondary-action" data-action="open-details" data-id="${escapeHtml(visit.id)}">Открыть историю</button>
      <details class="action-menu"><summary aria-label="Документ">Документ</summary>
        <div class="action-popover">
          <button data-action="download" data-id="${escapeHtml(visit.id)}">Открыть PDF</button>
          <button data-action="print" data-id="${escapeHtml(visit.id)}">Печать</button>
        </div>
      </details>
    `;
  }
  return `
    <details class="action-menu send-menu"><summary class="primary-action">Отправить результат</summary>
      <div class="action-popover">
        <button data-action="email" data-id="${escapeHtml(visit.id)}">Отправить по Email</button>
        <button data-action="max" data-id="${escapeHtml(visit.id)}">Отправить через MAX</button>
      </div>
    </details>
    <details class="action-menu"><summary aria-label="Документ">Документ</summary>
      <div class="action-popover">
        <button data-action="download" data-id="${escapeHtml(visit.id)}">Открыть PDF</button>
        <button data-action="print" data-id="${escapeHtml(visit.id)}">Печать</button>
      </div>
    </details>
    <details class="action-menu"><summary aria-label="Другие действия">Ещё</summary>
      <div class="action-popover action-popover-right">
        <button data-action="manual-sent" data-id="${escapeHtml(visit.id)}">Отметить отправленным</button>
        <button data-action="clinic-pickup" data-id="${escapeHtml(visit.id)}">Пациент заберёт сам</button>
      </div>
    </details>
  `;
}

function expandedActionsHtml(visit, options) {
  const { sent, canSkipNoGemotest } = options;
  return `
    ${actionIconButton("email", visit.id, "Email", "gmail")}
    ${actionIconButton("max", visit.id, "MAX", "max")}
    ${actionIconButton("download", visit.id, "PDF", "pdf")}
    ${actionIconButton("print", visit.id, "Печать", "print")}
    ${
      sent
        ? `<button class="secondary-action" data-action="open-details" data-id="${escapeHtml(visit.id)}">История</button>`
        : isClinicPickupPending(visit)
          ? `<button data-action="manual-sent" data-id="${escapeHtml(visit.id)}">Выдано</button>`
          : `
            <button data-action="manual-sent" data-id="${escapeHtml(visit.id)}">Отправлено</button>
            <button data-action="clinic-pickup" data-id="${escapeHtml(visit.id)}">Заберёт сам</button>
          `
    }
    ${canSkipNoGemotest ? `<button data-action="skip-no-gemotest" data-id="${escapeHtml(visit.id)}">Пропустить</button>` : ""}
  `;
}

function analysisUpdateKey(visit) {
  if (visit.isWeapon || visit.isCanceled || isClinicPickupPending(visit)) return "";
  const important = visit.ready && !isSent(visit) || visit.labWaitingAttention || visit.labSendOverdue || visit.resultStatus === "error";
  if (!important) return "";
  return [
    visit.id,
    visit.ready ? "ready" : "wait",
    visit.resultStatus || "",
    visit.resultDate || "",
    visit.labWaitingAttention ? "attention" : "",
    visit.labSendOverdue ? "send-overdue" : "",
    isSent(visit) ? "sent" : "unsent",
    visit.lastError || "",
  ].join("|");
}

function readyResultNotificationKey(visit) {
  if (visit.isWeapon || visit.isCanceled || isClinicPickupPending(visit) || !visit.ready || isSent(visit)) return "";
  return [
    visit.id,
    "ready",
    visit.resultDate || visit.resultReadyAt || visit.lastCheckedAt || "",
  ].join("|");
}

function updateUnseenLabUpdates() {
  const seen = readSet("seenLabUpdateKeys");
  const seenReady = readSet("seenReadyResultKeys");
  state.unseenLabUpdateKeys = new Set(
    state.labVisits.map(analysisUpdateKey).filter((key) => key && !seen.has(key)),
  );
  state.unseenReadyResultKeys = new Set(
    state.labVisits.map(readyResultNotificationKey).filter((key) => key && !seenReady.has(key)),
  );
  updateTabNotificationIndicator();
}

function unreadFaviconDataUrl(count) {
  const label = count > 99 ? "99+" : String(count);
  const fontSize = label.length > 2 ? 15 : label.length > 1 ? 18 : 22;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <rect width="64" height="64" rx="14" fill="#f6f7f9"/>
      <circle cx="27" cy="35" r="23" fill="#0f8a5f"/>
      <path d="M19 20h17v5h-4v11l7 10H16l7-10V25h-4z" fill="#fff"/>
      <circle cx="47" cy="17" r="16" fill="#dc2626" stroke="#fff" stroke-width="4"/>
      <text x="47" y="23" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" font-size="${fontSize}" font-weight="800">${label}</text>
    </svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function updateTabNotificationIndicator() {
  const count = state.unseenReadyResultKeys.size;
  const favicon = document.querySelector("#appFavicon");
  if (favicon) favicon.href = count > 0 ? unreadFaviconDataUrl(count) : DEFAULT_FAVICON_HREF;
  document.title = count > 0
    ? `● (${count}) Новые результаты — SMART`
    : DEFAULT_DOCUMENT_TITLE;
}

function markVisibleLabUpdatesSeen() {
  if (state.section !== "lab" || document.visibilityState === "hidden") return;
  const seen = readSet("seenLabUpdateKeys");
  const seenReady = readSet("seenReadyResultKeys");
  let changed = false;
  let readyChanged = false;
  for (const visit of state.visits) {
    const key = analysisUpdateKey(visit);
    if (key && !seen.has(key)) {
      seen.add(key);
      changed = true;
    }
    const readyKey = readyResultNotificationKey(visit);
    if (readyKey && !seenReady.has(readyKey)) {
      seenReady.add(readyKey);
      readyChanged = true;
    }
  }
  if (changed) writeSet("seenLabUpdateKeys", seen);
  if (readyChanged) writeSet("seenReadyResultKeys", seenReady);
  updateUnseenLabUpdates();
}

function notifyReadyResultsExtension() {
  window.postMessage(
    {
      type: "RNOVA_READY_RESULTS_UPDATE",
      data: {
        source: "rnova-app",
        count: state.unseenReadyResultKeys.size,
        keys: [...state.unseenReadyResultKeys],
        monitorUrl: `${window.location.origin}/lab-monitor-app/`,
        updatedAt: new Date().toISOString(),
      },
    },
    window.location.origin,
  );
}

function regularVisitCard(visit) {
  const ready = Boolean(visit.ready);
  const sent = isSent(visit);
  const invoiceIds = (visit.invoiceIds || []).join(", ");
  const invoiceNumbers = (visit.invoiceNumbers || []).join(", ");
  const labRequestNumber = visit.labRequestNumber || visit.orderId || "";
  const cls = statusClass(visit);
  const expanded = isVisitExpanded(visit.id) ? "expanded" : "";
  const skippedNoGemotest = Boolean(visit.noGemotestRequestSkippedAt || visit.resultStatus === "skipped_no_gemotest_request");
  const canUseResultPdf = ready && !skippedNoGemotest && (isLocalPdfStored(visit) || visit.resultUrl);
  const resultDisabled = canUseResultPdf ? "" : "disabled";
  const noGemotestSkipDays = Math.max(1, Number(state.config?.labAttentionDays || 3));
  const oldEnoughForNoGemotestSkip = isOlderThanDays(visit.dateCreated || visit.timeStart || visit.updatedLocalAt, noGemotestSkipDays);
  const canSkipNoGemotest =
    !ready &&
    !visit.isCanceled &&
    !visit.isWeapon &&
    !labRequestNumber &&
    visit.resultStatus === "needs_patient_key" &&
    String(visit.lastError || "").includes("patient_key") &&
    oldEnoughForNoGemotestSkip;
  const firstSentAt =
    visit.firstSentAt ||
    visit.emailSentAt ||
    visit.messengerPdfCopiedAt ||
    visit.messengerOpenedAt ||
    visit.manualSentAt ||
    visit.printedAt ||
    visit.noGemotestRequestSkippedAt;

  return `
    <article class="visit ${cls} ${expanded}" data-id="${escapeHtml(visit.id)}">
      <div class="visit-main">
        <div class="patient">
          <strong>${escapeHtml(visit.patientName || "Пациент без ФИО")}</strong>
          <span class="status-reason">${escapeHtml(statusReason(visit))}</span>
        </div>
        <span class="created-at"><small>Визит</small>${escapeHtml(fmtDate(visit.dateCreated || visit.timeStart))}</span>
        <span class="badge ${cls}" title="${escapeHtml(statusLabel(visit))}">${escapeHtml(shortStatusLabel(visit))}</span>
        <div class="actions">
          ${regularActionsHtml(visit, { resultDisabled: !canUseResultPdf, sent, canSkipNoGemotest })}
        </div>
      </div>
      ${regularVisitDetailsHtml(visit, { labRequestNumber, invoiceNumbers, invoiceIds, sent, firstSentAt, skippedNoGemotest, cls })}
    </article>
  `;
}

function weaponVisitCard(visit) {
  const cls = statusClass(visit);
  const expanded = isVisitExpanded(visit.id) ? "expanded" : "";
  const biomaterialDate = weaponBiomaterialValue(visit);
  const services = (visit.services || [])
    .map((service) => `${service.code || ""} ${service.title || service.name || ""}`.trim())
    .filter(Boolean)
    .join(", ");

  return `
    <article class="visit weapon-card ${cls} ${expanded}" data-id="${escapeHtml(visit.id)}">
      <div class="visit-main">
        <div class="patient">
          <strong>${escapeHtml(visit.patientName || "Пациент без ФИО")}</strong>
          <span class="status-reason">${escapeHtml(statusReason(visit))}</span>
        </div>
        <span class="created-at"><small>Биоматериал</small>${escapeHtml(fmtDate(biomaterialDate))}</span>
        <span class="badge ${cls}">${escapeHtml(statusLabel(visit))}</span>
      </div>
      <div class="weapon-quick-fields">
        <label>Материал отправлен в лабораторию<input data-field="weaponSentToLabAt" type="datetime-local" value="${escapeHtml(toDateTimeInput(visit.weaponSentToLabAt))}" /></label>
        <label>Результат выдан пациенту<input data-field="weaponGivenToPatientAt" type="datetime-local" value="${escapeHtml(toDateTimeInput(visit.weaponGivenToPatientAt))}" /></label>
      </div>
      <div class="visit-details">
        <div class="meta">${visitMeta(visit)}</div>
        <div class="meta">
          ${visit.weaponSendOverdue ? "Просрочена отправка в лабораторию<br>" : ""}
          ${visit.weaponGiveOverdue ? "Просрочена выдача пациенту<br>" : ""}
          ${services ? escapeHtml(services) : ""}
        </div>
      </div>
    </article>
  `;
}

function visitCard(visit) {
  const activeSection = currentTutorialStep()?.section || state.section;
  return visit.isWeapon && activeSection === "weapon" ? weaponVisitCard(visit) : regularVisitCard(visit);
}

function groupTitle(visit) {
  if (visit.isCanceled) return "Отмененные";
  if (visit.labSendOverdue) return "Отправить в первую очередь";
  if (visit.labWaitingAttention) return "Обрати внимание";
  if (isClinicPickupPending(visit)) return "Заберут сами";
  if (visit.ready && !isSent(visit)) return "Готово, не отправлено";
  if (!visit.ready) return "Еще не готово";
  return "Готово и отправлено";
}

function weaponGroupTitle(visit) {
  if (visit.weaponSendOverdue || visit.weaponGiveOverdue) return "Просрочено";
  if (!visit.weaponSentToLabAt) return "Нужно отправить в лабораторию";
  if (!visit.weaponGivenToPatientAt) return "Отправили в лабораторию";
  return WEAPON_GIVEN_GROUP;
}

function groupedVisits(visits, titleForVisit, fixedOrder = []) {
  const groups = fixedOrder.map((title) => ({ title, visits: [] }));
  for (const visit of visits) {
    const title = titleForVisit(visit);
    let group = groups.find((item) => item.title === title);
    if (!group) {
      group = { title, visits: [] };
      groups.push(group);
    }
    group.visits.push(visit);
  }
  return groups;
}

function isReadySentGroup(group) {
  return group.visits.length > 0 && group.visits.every((visit) => visit.ready && isSent(visit) && !visit.isCanceled && !visit.isWeapon);
}

function sortReadySentVisits(visits) {
  const byVisitDate = (a, b) => visitDateTime(b) - visitDateTime(a) || String(b.id || "").localeCompare(String(a.id || ""));
  if (state.sentSortMode === SENT_SORT_VISIT_DATE) {
    return [...visits].sort(byVisitDate);
  }
  return [...visits].sort((a, b) => sentDateTime(b) - sentDateTime(a) || byVisitDate(a, b));
}

function sortStatusGroups(groups) {
  return groups.map((group) => (isReadySentGroup(group) ? { ...group, visits: sortReadySentVisits(group.visits) } : group));
}

function groupHtml(groups, collapsedSet, groupType = "lab") {
  return groups
    .map((group) => {
      const collapsed = collapsedSet.has(group.title);
      return `
        <div class="group-title ${collapsed ? "collapsed" : ""}" data-action="toggle-group" data-group-type="${escapeHtml(groupType)}" data-group="${escapeHtml(group.title)}">
          <span>${escapeHtml(group.title)}</span>
          <small>${group.visits.length}</small>
        </div>
        ${
          collapsed
            ? ""
            : group.visits.length
              ? group.visits.map(visitCard).join("")
              : `<div class="group-empty">В этой группе пока пусто</div>`
        }
      `;
    })
    .join("");
}

function renderStatusGroups(visits = state.visits) {
  els.visits.innerHTML = groupHtml(
    sortStatusGroups(groupedVisits(visits, groupTitle, LAB_GROUP_ORDER)),
    state.collapsedGroups,
    "lab",
  );
}

function renderWeaponGroups(visits = state.visits) {
  els.visits.innerHTML = groupHtml(
    groupedVisits(visits, weaponGroupTitle, WEAPON_GROUP_ORDER),
    state.collapsedWeaponGroups,
    "weapon",
  );
}

function renderPagination() {
  if (!els.loadMoreVisitsBtn) return;
  const remaining = Math.max(0, Number(state.visitsTotal || 0) - state.visits.length);
  els.loadMoreVisitsBtn.hidden = remaining === 0 || state.tutorial.active;
  els.loadMoreVisitsBtn.textContent = remaining > 0 ? `Показать ещё (${remaining})` : "Показать ещё";
}

function renderVisits() {
  renderPagination();
  if (state.tutorial.active) {
    const step = currentTutorialStep();
    const visits = tutorialVisitsForStep(step);
    if (step?.section === "lab" && step.labMode === "status") {
      renderStatusGroups(visits);
    } else if (step?.section === "weapon") {
      renderWeaponGroups(visits);
    } else {
      els.visits.innerHTML = visits.map(visitCard).join("");
    }
    return;
  }

  if (!state.visits.length) {
    els.visits.innerHTML = `<div class="empty">Нет визитов по текущему фильтру</div>`;
    return;
  }

  if (state.section === "lab" && state.labMode === "status") {
    renderStatusGroups();
    return;
  }

  if (state.section === "weapon") {
    renderWeaponGroups();
    return;
  }

  els.visits.innerHTML = state.visits.map(visitCard).join("");
}

function clearTutorialTargets() {
  document.querySelectorAll(".tutorial-target").forEach((element) => {
    element.classList.remove("tutorial-target");
  });
}

function renderTutorialPanel() {
  const step = currentTutorialStep();
  if (!step) return;
  els.tutorialCounter.textContent = `Шаг ${state.tutorial.step + 1} из ${TUTORIAL_STEPS.length}`;
  els.tutorialTitle.textContent = step.title;
  els.tutorialBody.innerHTML = `
    ${(step.body || []).map((text) => `<p>${escapeHtml(text)}</p>`).join("")}
    ${
      step.points?.length
        ? `<ul>${step.points.map((point) => `<li>${escapeHtml(point)}</li>`).join("")}</ul>`
        : ""
    }
  `;
  els.tutorialPrevBtn.disabled = state.tutorial.step === 0;
  els.tutorialNextBtn.hidden = state.tutorial.step === TUTORIAL_STEPS.length - 1;
  els.tutorialFinishBtn.textContent = state.tutorial.step === TUTORIAL_STEPS.length - 1 ? "Готово" : "Пропустить";
}

function positionTutorialHighlight() {
  if (!state.tutorial.active || !els.tutorialPanel || !els.tutorialSpotlight) return;
  const target = document.querySelector(".tutorial-target");
  if (!target) return;

  const rect = target.getBoundingClientRect();
  const pad = 8;
  els.tutorialSpotlight.hidden = false;
  els.tutorialSpotlight.style.left = `${Math.max(8, rect.left - pad)}px`;
  els.tutorialSpotlight.style.top = `${Math.max(8, rect.top - pad)}px`;
  els.tutorialSpotlight.style.width = `${Math.min(window.innerWidth - 16, rect.width + pad * 2)}px`;
  els.tutorialSpotlight.style.height = `${Math.min(window.innerHeight - 16, rect.height + pad * 2)}px`;

  const panelWidth = Math.min(420, window.innerWidth - 32);
  els.tutorialPanel.style.width = `${panelWidth}px`;
  const panelHeight = els.tutorialPanel.offsetHeight;
  let left = Math.min(Math.max(16, rect.left), window.innerWidth - panelWidth - 16);
  let top = rect.bottom + 18;
  if (top + panelHeight > window.innerHeight - 16) {
    top = rect.top - panelHeight - 18;
  }
  if (top < 16) {
    top = 16;
    left = rect.right + 18;
    if (left + panelWidth > window.innerWidth - 16) left = 16;
  }
  els.tutorialPanel.style.left = `${Math.max(16, left)}px`;
  els.tutorialPanel.style.top = `${Math.max(16, top)}px`;
}

function updateTutorialFrame(scrollToTarget = true) {
  if (!state.tutorial.active) {
    clearTutorialTargets();
    if (els.tutorialOverlay) els.tutorialOverlay.hidden = true;
    return;
  }

  const step = currentTutorialStep();
  document.body.classList.add("tutorial-active");
  els.tutorialOverlay.hidden = false;
  renderTutorialPanel();
  clearTutorialTargets();

  const target = document.querySelector(step.target) || els.visits || document.body;
  target.classList.add("tutorial-target");
  if (scrollToTarget) {
    target.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
  }
  window.setTimeout(positionTutorialHighlight, scrollToTarget ? 180 : 0);
}

function refreshTutorialScreen(scrollToTarget = true) {
  renderStats();
  renderVisits();
  updateNavigation();
  updateTutorialFrame(scrollToTarget);
}

function startTutorial() {
  state.tutorial.previous = {
    section: state.section,
    labMode: state.labMode,
    expanded: new Set(state.expanded),
  };
  state.tutorial.active = true;
  state.tutorial.step = 0;
  state.expanded = new Set();
  if (els.weaponAlertDialog?.open) els.weaponAlertDialog.close();
  refreshTutorialScreen(true);
}

function finishTutorial() {
  const previous = state.tutorial.previous;
  state.tutorial.active = false;
  state.tutorial.step = 0;
  state.tutorial.previous = null;
  clearTutorialTargets();
  document.body.classList.remove("tutorial-active");
  if (els.tutorialOverlay) els.tutorialOverlay.hidden = true;
  if (previous) {
    state.section = previous.section;
    state.labMode = previous.labMode;
    state.expanded = previous.expanded;
  }
  renderStats();
  renderVisits();
  updateNavigation();
  maybeShowWeaponAlert();
}

function goTutorialStep(delta) {
  const next = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, state.tutorial.step + delta));
  if (next === state.tutorial.step) return;
  state.tutorial.step = next;
  refreshTutorialScreen(true);
}

function queryString(view = currentView()) {
  const params = new URLSearchParams();
  params.set("view", view);
  if (view !== "canceled") params.set("hideCanceled", "true");
  const search = els.searchInput.value.trim();
  if (search) {
    const digits = search.replace(/\D/g, "");
    if (digits.length >= 6 && digits.length >= search.replace(/\s/g, "").length * 0.55) params.set("phone", search);
    else params.set("q", search);
  }
  if (els.phoneInput.value.trim()) params.set("phone", els.phoneInput.value.trim());
  const applyPeriod = view !== "weapon";
  if (applyPeriod && els.periodFilter.value) params.set("period", els.periodFilter.value);
  if (applyPeriod && els.periodFilter.value === "smart_days") {
    params.set("days", String(smartPeriodDays()));
  }
  if (applyPeriod && els.periodFilter.value === "custom") {
    if (els.dateFromInput.value) params.set("dateFrom", els.dateFromInput.value);
    if (els.dateToInput.value) params.set("dateTo", els.dateToInput.value);
  }
  if (applyPeriod && els.strictPeriodInput.checked) params.set("strictPeriod", "true");
  const text = params.toString();
  return text ? `?${text}` : "";
}

function statsQueryString() {
  const params = new URLSearchParams();
  const search = els.searchInput.value.trim();
  if (search) {
    const digits = search.replace(/\D/g, "");
    if (digits.length >= 6 && digits.length >= search.replace(/\s/g, "").length * 0.55) params.set("phone", search);
    else params.set("q", search);
  }
  if (els.phoneInput.value.trim()) params.set("phone", els.phoneInput.value.trim());
  if (els.periodFilter.value) params.set("period", els.periodFilter.value);
  if (els.periodFilter.value === "smart_days") {
    params.set("days", String(smartPeriodDays()));
  }
  if (els.periodFilter.value === "custom") {
    if (els.dateFromInput.value) params.set("dateFrom", els.dateFromInput.value);
    if (els.dateToInput.value) params.set("dateTo", els.dateToInput.value);
  }
  if (els.strictPeriodInput.checked) params.set("strictPeriod", "true");
  const text = params.toString();
  return text ? `?${text}` : "";
}

function labUpdatesQueryString() {
  const params = new URLSearchParams();
  params.set("view", "status");
  params.set("hideCanceled", "true");
  return `?${params.toString()}`;
}

function dateInputValue(date) {
  const pad = (item) => String(item).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfWeek(date) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = result.getDay() || 7;
  result.setDate(result.getDate() - day + 1);
  return result;
}

function smartPeriodDays() {
  return Math.max(1, Math.min(365, Number(els.smartDaysInput.value || 7)));
}

function addDays(date, days) {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() + Number(days || 0));
  return result;
}

function periodDescription() {
  const now = new Date();
  const period = els.periodFilter.value;
  if (period === "smart_days") {
    const days = smartPeriodDays();
    return `Период от ${days} дн. назад до сегодня включительно: ${dateInputValue(addDays(now, -days))} - ${dateInputValue(now)}`;
  }
  if (period === "today") return `Сегодня: ${dateInputValue(now)}`;
  if (period === "yesterday") return `Вчера: ${dateInputValue(addDays(now, -1))}`;
  if (period === "current_week") return `Неделя до сегодня: ${dateInputValue(addDays(now, -7))} - ${dateInputValue(now)}`;
  if (period === "current_month") return `Текущий месяц: ${dateInputValue(new Date(now.getFullYear(), now.getMonth(), 1))} - сегодня`;
  return "";
}

function updatePeriodInputs() {
  const period = els.periodFilter.value;
  const manual = period === "custom";
  els.dateFromInput.hidden = !manual;
  els.dateToInput.hidden = !manual;
  els.smartPeriodControl?.classList.toggle("visible", period === "smart_days");
  const description = periodDescription();
  if (els.periodHint) {
    els.periodHint.textContent = description;
    els.periodHint.classList.toggle("visible", Boolean(description));
  }
  renderActiveFilters();
}

function renderActiveFilters() {
  if (!els.activeFilters) return;
  const chips = [];
  const search = els.searchInput.value.trim();
  if (search) chips.push(`<button type="button" data-clear-filter="search">Поиск: ${escapeHtml(search)} <span>×</span></button>`);
  if (els.periodFilter.value) {
    const label = els.periodFilter.selectedOptions?.[0]?.textContent || "Период";
    const suffix = els.periodFilter.value === "smart_days" ? `: ${smartPeriodDays()} дн.` : "";
    chips.push(`<button type="button" data-clear-filter="period">${escapeHtml(label + suffix)} <span>×</span></button>`);
  }
  els.activeFilters.innerHTML = chips.length
    ? `${chips.join("")}<button type="button" class="clear-all-filters" data-clear-filter="all">Сбросить всё</button>`
    : "";
}

function savePeriodFilters() {
  localStorage.setItem("periodFilter", els.periodFilter.value);
  localStorage.setItem("smartPeriodDays", String(smartPeriodDays()));
  localStorage.setItem("dateFrom", els.dateFromInput.value);
  localStorage.setItem("dateTo", els.dateToInput.value);
  localStorage.setItem("strictPeriod", els.strictPeriodInput.checked ? "true" : "false");
}

function updateNavigation() {
  const step = currentTutorialStep();
  const activeSection = step?.section || state.section;
  const activeLabMode = step?.labMode || state.labMode;
  const stats = state.status?.stats || {};
  const hasLabDanger = !state.tutorial.active && Number(stats.labSendOverdue || 0) > 0;
  const hasLabAttention = !state.tutorial.active && Number(stats.labAttention || 0) > 0;
  const hasWeaponDanger = !state.tutorial.active && Number(stats.weaponOverdue || 0) > 0;

  for (const button of els.sidebarNav.querySelectorAll("[data-section]")) {
    const section = button.dataset.section;
    button.classList.toggle("active", section === activeSection);
    button.classList.toggle("danger", section === "weapon" && hasWeaponDanger);
    button.classList.toggle("attention", section === "lab" && hasLabAttention && !hasLabDanger);
    button.classList.toggle("danger", button.classList.contains("danger") || (section === "lab" && hasLabDanger));
    button.classList.toggle("has-unseen", !state.tutorial.active && section === "lab" && state.unseenLabUpdateKeys.size > 0);
  }

  const labCount = (state.labVisits || []).filter(
    (visit) => !visit.isCanceled && !visit.isWeapon && !isClinicPickupPending(visit) && !isSent(visit),
  ).length;
  const weaponCount = (state.weaponVisits || []).filter(
    (visit) => !visit.isCanceled && !visit.weaponGivenToPatientAt,
  ).length;
  for (const badge of els.sidebarNav.querySelectorAll("[data-nav-count]")) {
    const value = badge.dataset.navCount === "lab" ? labCount : weaponCount;
    badge.textContent = String(value);
    badge.hidden = value <= 0;
    badge.classList.toggle("danger", badge.dataset.navCount === "weapon" ? hasWeaponDanger : hasLabDanger);
    badge.title = badge.classList.contains("danger") ? "Есть просроченные задачи" : "Незавершённые задачи";
  }

  for (const button of els.modeTabs.querySelectorAll("[data-mode]")) {
    button.classList.toggle("active", button.dataset.mode === activeLabMode);
  }
  for (const button of els.sentSortTabs?.querySelectorAll("[data-sent-sort]") || []) {
    button.classList.toggle("active", button.dataset.sentSort === state.sentSortMode);
  }
  els.modeTabs.classList.remove("hidden");
  els.sentSortControl?.classList.toggle("hidden", !(activeSection === "lab" && activeLabMode === "status"));
  els.tutorialBtn?.classList.toggle("active", state.tutorial.active);
  document.body.classList.toggle("compact-density", state.density === "compact");
  for (const button of els.densityTabs?.querySelectorAll("[data-density]") || []) {
    button.classList.toggle("active", button.dataset.density === state.density);
  }
  const sectionCopy = {
    lab: ["Лабораторные результаты", "Приоритеты, готовность и доставка результатов"],
    weapon: ["Контроль оружейных анализов", "Отправка материала в лабораторию и выдача результата пациенту"],
    canceled: ["Архив отменённых визитов", "Отменённые записи сохранены для проверки истории"],
  };
  const [title, summary] = sectionCopy[activeSection] || sectionCopy.lab;
  if (els.sectionTitle) els.sectionTitle.textContent = title;
  if (els.sectionSummary) els.sectionSummary.textContent = summary;
}

async function load() {
  const current = currentView();
  const params = new URLSearchParams(statsQueryString().replace(/^\?/, ""));
  const currentParams = new URLSearchParams(queryString(current).replace(/^\?/, ""));
  for (const [key, value] of currentParams) params.set(key, value);
  params.set("currentView", current);
  params.set("limit", "100");
  params.set("offset", "0");
  const dashboard = await api(`/api/dashboard?${params.toString()}`);
  state.config = dashboard.config;
  state.status = { now: dashboard.now, monitor: dashboard.monitor, stats: dashboard.stats };
  state.update = dashboard.update || state.update;
  state.visits = dashboard.visits || [];
  state.visitsTotal = Number(dashboard.visitsTotal || state.visits.length);
  state.labVisits = dashboard.labVisits || state.visits;
  state.weaponVisits = dashboard.weaponVisits || [];
  showMonitorErrorIfNeeded();
  updateUnseenLabUpdates();
  setSyncState();
  renderProgramUpdateState();
  renderStats();
  renderVisits();
  markVisibleLabUpdatesSeen();
  updateNavigation();
  updatePeriodInputs();
  notifyReadyResultsExtension();
  if (state.tutorial.active) updateTutorialFrame(false);
  else maybeShowWeaponAlert();
}

function renderProgramUpdateState() {
  const button = els.programUpdateBtn;
  if (!button) return;
  const update = state.update || {};
  button.classList.toggle("available", Boolean(update.available));
  button.classList.toggle("check-failed", update.status === "error");
  button.textContent = update.available ? "Доступно обновление" : "Обновить программу";
  if (update.available) {
    button.title = `Доступно новых коммитов: ${Number(update.remoteAhead || 1)}. Нажмите для установки.`;
  } else if (update.checkedAt) {
    button.title = update.status === "error"
      ? `Не удалось проверить обновление: ${update.error || "неизвестная ошибка"}`
      : `Установлена актуальная версия. Проверено: ${fmtDate(update.checkedAt)}`;
  }
}

function waitForProgramRestart() {
  window.setTimeout(() => {
    const deadline = Date.now() + 120000;
    const timer = window.setInterval(async () => {
      if (Date.now() > deadline) {
        window.clearInterval(timer);
        window.location.reload();
        return;
      }
      try {
        const response = await fetch("/api/health/live", { cache: "no-store" });
        if (response.ok) {
          window.clearInterval(timer);
          window.location.reload();
        }
      } catch {}
    }, 2000);
  }, 4000);
}

async function checkAndInstallProgramUpdate() {
  const button = els.programUpdateBtn;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Проверяю…";
  try {
    const update = await api("/api/update/check", { method: "POST", body: "{}" });
    state.update = update;
    renderProgramUpdateState();
    if (!update.available) {
      if (update.status === "diverged") {
        window.alert("Автоматическое обновление остановлено: локальная версия разошлась с main. Нужна проверка разработчика.");
      } else if (update.status === "local_ahead") {
        window.alert("На этом компьютере установлена локальная версия новее main. Обновление не требуется.");
      } else {
        window.alert("Установлена актуальная версия программы.");
      }
      return;
    }

    const ok = window.confirm(
      `Доступно обновление программы (${update.remoteAhead} нов. комм.).\n\nПеред установкой будет создана резервная копия базы и настроек. Статусы карточек, история действий и PDF сохранятся. Установить обновление сейчас?`,
    );
    if (!ok) return;

    button.textContent = "Устанавливаю…";
    const result = await api("/api/update/install", { method: "POST", body: "{}" });
    if (!result.installed) {
      state.update = result.update;
      renderProgramUpdateState();
      window.alert("Актуальная версия уже установлена.");
      return;
    }
    button.textContent = result.restarting ? "Перезапуск…" : "Обновлено";
    const backup = result.backup?.path ? `\n\nРезервная копия: ${result.backup.path}` : "";
    window.alert(`Обновление установлено.${backup}${result.restarting ? "\n\nПрограмма сейчас автоматически перезапустится." : "\n\nПерезапустите программу."}`);
    if (result.restarting) waitForProgramRestart();
  } catch (error) {
    showErrorDialog(error, "Обновление программы");
  } finally {
    if (!state.update?.available) {
      button.disabled = false;
      renderProgramUpdateState();
    } else {
      button.disabled = false;
      button.textContent = original;
      renderProgramUpdateState();
    }
  }
}

async function loadMoreVisits() {
  if (state.visits.length >= state.visitsTotal) return;
  const current = currentView();
  const params = new URLSearchParams(queryString(current).replace(/^\?/, ""));
  params.set("limit", "100");
  params.set("offset", String(state.visits.length));
  els.loadMoreVisitsBtn.disabled = true;
  try {
    const next = await api(`/api/visits?${params.toString()}`);
    state.visits.push(...next);
    renderVisits();
    markVisibleLabUpdatesSeen();
  } finally {
    els.loadMoreVisitsBtn.disabled = false;
  }
}

async function runButton(button, busyText, action) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = busyText;
  try {
    await action();
    await load();
  } catch (error) {
    renderInlineError(els.visits, error);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function bridgeSummaryErrors(result) {
  const detail = result?.result?.detail?.summary || result?.detail?.summary;
  const lab = result?.result?.lab?.summary || result?.lab?.summary;
  const messages = [];
  if (detail?.errors > 0) messages.push(`Ошибок обновления заявок через МИС: ${detail.errors}`);
  if (lab?.errors > 0) messages.push(`Ошибок проверки результатов/PDF: ${lab.errors}`);
  if (result?.result?.detail?.sessionError || result?.detail?.sessionError) {
    messages.push("МИС вернула страницу входа. Проверьте, что вкладка МИС открыта и администратор залогинен.");
  }
  return messages;
}

function requestFullRefreshFromExtension() {
  return new Promise((resolve, reject) => {
    const requestId = `full-refresh-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("Расширение Chrome не ответило на запуск проверки через МИС."));
    }, 180000);

    function onMessage(event) {
      if (event.source !== window) return;
      const payload = event.data;
      if (!payload || payload.type !== "RNOVA_FULL_REFRESH_RESULT" || payload.requestId !== requestId) return;

      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      if (payload.ok) resolve(payload);
      else reject(new Error(payload.error || "Не удалось запустить проверку через вкладку МИС."));
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ type: "RNOVA_RUN_FULL_REFRESH", requestId }, window.location.origin);
  });
}

async function refreshInformation() {
  await runButton(els.refreshInfoBtn, "Обновляю...", async () => {
    const loadResult = await api("/api/load-visits", { method: "POST", body: "{}" });
    showSummaryErrors(loadResult, "Загрузка визитов завершилась с ошибками");

    try {
      const bridgeResult = await requestFullRefreshFromExtension();
      const errors = bridgeSummaryErrors(bridgeResult);
      if (errors.length) showErrorDialog(new Error(errors.join("\n")), "Обновление информации завершилось с ошибками");
      return;
    } catch (error) {
      const fallbackErrors = [error.message];
      try {
        const enrichResult = await api("/api/enrich-lab-requests", { method: "POST", body: "{}" });
        showSummaryErrors(enrichResult, "Обновление заявок завершилось с ошибками");
      } catch (enrichError) {
        fallbackErrors.push(`Заявки: ${enrichError.message}`);
      }
      try {
        const syncResult = await api("/api/sync", { method: "POST", body: "{}" });
        showSummaryErrors(syncResult, "Проверка статусов завершилась с ошибками");
      } catch (syncError) {
        fallbackErrors.push(`Статусы: ${syncError.message}`);
      }
      showErrorDialog(
        new Error(`${fallbackErrors.join("\n")}\n\nSMART попробовал резервную проверку: визиты -> заявки по сохраненной сессии -> статусы.`),
        "Проверка через расширение недоступна",
      );
    }
  });
}

async function installExtension() {
  const info = await api("/api/open-extension-folder", { method: "POST", body: "{}" });
  try {
    await navigator.clipboard.writeText(info.path);
  } catch {}
  els.extensionInstallResult.innerHTML = `
    <div class="bulk-card">
      <strong>Папка расширения открыта, путь скопирован</strong>
      <span><code>${escapeHtml(info.path)}</code></span>
      <span>Дальше откройте в Chrome: <code>chrome://extensions</code></span>
      <span>Включите режим разработчика, нажмите "Загрузить распакованное" и выберите эту папку.</span>
    </div>
  `;
  window.open("chrome://extensions", "_blank");
}

function requestMisSessionRefreshFromExtension() {
  return new Promise((resolve, reject) => {
    const requestId = `mis-session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("Расширение Chrome не ответило. Обновите расширение и вкладку приложения."));
    }, 12000);

    function onMessage(event) {
      if (event.source !== window) return;
      const payload = event.data;
      if (!payload || payload.type !== "RNOVA_MIS_SESSION_REFRESH_RESULT" || payload.requestId !== requestId) return;

      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      if (payload.ok) resolve(payload);
      else reject(new Error(payload.error || "Не удалось обновить сессию МИС из Chrome"));
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ type: "RNOVA_REFRESH_MIS_SESSION", requestId }, window.location.origin);
  });
}

function requestOpenExtensionOptionsFromExtension() {
  return new Promise((resolve, reject) => {
    const requestId = `extension-options-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(new Error("Расширение Chrome не ответило. Обновите расширение и вкладку приложения."));
    }, 8000);

    function onMessage(event) {
      if (event.source !== window) return;
      const payload = event.data;
      if (!payload || payload.type !== "RNOVA_EXTENSION_OPTIONS_RESULT" || payload.requestId !== requestId) return;

      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      if (payload.ok) resolve(payload);
      else reject(new Error(payload.error || "Не удалось открыть настройки расширения"));
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ type: "RNOVA_OPEN_EXTENSION_OPTIONS", requestId }, window.location.origin);
  });
}

async function openExtensionOptions() {
  els.extensionInstallResult.innerHTML = "";
  try {
    await requestOpenExtensionOptionsFromExtension();
    els.extensionInstallResult.innerHTML = `
      <div class="bulk-card applied">
        <strong>Настройки расширения открыты</strong>
        <span>Там можно включить тихую автопроверку и управление уведомлениями.</span>
      </div>
    `;
  } catch (error) {
    renderInlineError(els.extensionInstallResult, error);
  }
}

async function refreshMisSessionFromChrome() {
  const button = els.refreshMisSessionBtn;
  const original = button.textContent;
  button.disabled = true;
  button.textContent = "Проверка...";
  els.misSessionResult.innerHTML = "";
  try {
    const result = await requestMisSessionRefreshFromExtension();
    els.misSessionResult.innerHTML = `
      <div class="bulk-card applied">
        <strong>Сессия МИС обновлена из Chrome</strong>
        <span>Cookie: ${escapeHtml(result.cookieCount || 0)}</span>
        <span>Проверочный визит: ${escapeHtml(result.appointmentId || "-")}</span>
        <span>Сохранено: ${escapeHtml(fmtDate(result.savedAt))}</span>
      </div>
    `;
    await load();
  } catch (error) {
    renderInlineError(els.misSessionResult, error);
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

function renderAutostartStatus(info) {
  if (!els.autostartResult) return;
  const status = info.enabled ? "включен" : "выключен";
  const kind = info.kind || (info.supported ? "автозапуск системы" : "платформа не поддерживается");
  const entryPath = info.entryPath || info.shortcutPath || info.launchAgentPath || "";
  els.autostartResult.innerHTML = `
    <div class="bulk-card ${info.enabled ? "applied" : ""}">
      <strong>Автозапуск ${escapeHtml(status)}</strong>
      <span>${escapeHtml(info.supported ? kind : "Автозапуск доступен только на Windows и macOS")}</span>
      ${entryPath ? `<span><code>${escapeHtml(entryPath)}</code></span>` : ""}
    </div>
  `;
}

async function refreshAutostartStatus() {
  const info = await api("/api/autostart");
  renderAutostartStatus(info);
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} ГБ`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} МБ`;
  return `${Math.round(bytes / 1024)} КБ`;
}

async function refreshDiagnostics() {
  const info = await api("/api/diagnostics");
  const statusText = info.status === "ok" ? "Работает нормально" : info.status === "degraded" ? "Требует внимания" : "Ошибка";
  els.diagnosticsResult.innerHTML = `
    <div class="diagnostics-summary ${escapeHtml(info.status || "")}"><span class="health-dot"></span><strong>${escapeHtml(statusText)}</strong></div>
    <div class="health-row"><span>Сервер</span><strong>Работает</strong></div>
    <div class="health-row"><span>База данных</span><strong>${escapeHtml(info.storage?.engine || "-")} · ${Number(info.storage?.visits || 0)} визитов</strong></div>
    <div class="health-row"><span>Размер базы</span><strong>${escapeHtml(formatBytes(info.storage?.databaseBytes))}</strong></div>
    <div class="health-row"><span>Фоновый монитор</span><strong>${info.monitor?.active ? "Активен" : "Остановлен"}${info.monitor?.running ? " · обновление" : ""}</strong></div>
    <div class="health-row"><span>Последняя синхронизация</span><strong>${escapeHtml(fmtDate(info.lastSuccessfulSyncAt))}</strong></div>
    <div class="health-row"><span>Свободно на диске</span><strong>${escapeHtml(formatBytes(info.freeDiskBytes))}</strong></div>
    ${info.monitor?.lastError ? `<div class="error">${escapeHtml(info.monitor.lastError)}</div>` : ""}
  `;
  els.diagnosticsResult.dataset.report = [
    `SMART Лаборатория — диагностика ${fmtDate(new Date())}`,
    `Состояние: ${statusText}`,
    `Сервер: работает`,
    `База: ${info.storage?.engine || "-"}, ${Number(info.storage?.visits || 0)} визитов, ${formatBytes(info.storage?.databaseBytes)}`,
    `Монитор: ${info.monitor?.active ? "активен" : "остановлен"}${info.monitor?.running ? ", выполняется обновление" : ""}`,
    `Последняя синхронизация: ${fmtDate(info.lastSuccessfulSyncAt)}`,
    `Свободно на диске: ${formatBytes(info.freeDiskBytes)}`,
    info.monitor?.lastError ? `Ошибка: ${info.monitor.lastError}` : "",
  ].filter(Boolean).join("\n");
}

async function setAutostart(enabled) {
  const info = await api("/api/autostart", {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
  renderAutostartStatus(info);
}

function fillSettings() {
  const config = state.config || {};
  const form = els.settingsForm;
  for (const element of form.elements) {
    if (!element.name) continue;
    if (element.name === "strictPeriod") {
      element.checked = els.strictPeriodInput.checked;
      continue;
    }
    const value = element.name.split(".").reduce((obj, key) => obj?.[key], config);
    if (element.type === "checkbox") element.checked = value !== false;
    else if (Array.isArray(value)) element.value = value.join(", ");
    else if (value !== undefined) element.value = value;
  }
}

function readSettings() {
  const data = {};
  for (const element of els.settingsForm.elements) {
    if (!element.name) continue;
    if (element.name === "strictPeriod") {
      els.strictPeriodInput.checked = element.checked;
      savePeriodFilters();
      continue;
    }
    const path = element.name.split(".");
    let target = data;
    while (path.length > 1) {
      const key = path.shift();
      target[key] = target[key] || {};
      target = target[key];
    }
    const key = path[0];
    if (element.name === "labServiceKeywords") {
      target[key] = element.value.split(",").map((item) => item.trim()).filter(Boolean);
    } else if (element.type === "checkbox") {
      target[key] = element.checked;
    } else if (element.type === "number") {
      target[key] = Number(element.value);
    } else if (element.name === "smtp.secure") {
      target[key] = element.value === "true";
    } else {
      target[key] = element.value;
    }
  }
  return data;
}

function levenshtein(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, index) => [index]);
  for (let index = 1; index <= b.length; index += 1) rows[0][index] = index;
  for (let row = 1; row <= a.length; row += 1) {
    for (let col = 1; col <= b.length; col += 1) {
      const cost = a[row - 1] === b[col - 1] ? 0 : 1;
      rows[row][col] = Math.min(
        rows[row - 1][col] + 1,
        rows[row][col - 1] + 1,
        rows[row - 1][col - 1] + cost,
      );
    }
  }
  return rows[a.length][b.length];
}

function analyzeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  const issues = [];
  const commonDomains = [
    "gmail.com",
    "yandex.ru",
    "ya.ru",
    "mail.ru",
    "bk.ru",
    "inbox.ru",
    "list.ru",
    "rambler.ru",
    "icloud.com",
    "outlook.com",
    "hotmail.com",
    "yahoo.com",
  ];

  if (!email.includes("@")) issues.push("нет символа @");
  if (/\s/.test(email)) issues.push("есть пробелы");
  if (/[а-яё]/i.test(email)) issues.push("есть русские буквы");

  const parts = email.split("@");
  if (parts.length !== 2) issues.push("должен быть один символ @");
  const [name = "", domain = ""] = parts;
  if (!name) issues.push("пустая часть до @");
  if (!domain) issues.push("пустой домен после @");
  if (domain && !domain.includes(".")) issues.push("в домене нет точки");
  if (domain && /[а-яё]/i.test(domain)) issues.push("в домене есть русские буквы");
  if (domain && domain.includes("..")) issues.push("в домене две точки подряд");

  if (domain && !commonDomains.includes(domain)) {
    const nearest = commonDomains
      .map((item) => ({ item, distance: levenshtein(domain, item) }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (nearest && nearest.distance <= 2) {
      issues.push(`возможно, имелось в виду @${nearest.item}`);
    }
  }

  return { email, issues };
}

async function sendEmail(id) {
  const visit = state.visits.find((item) => String(item.id) === String(id));
  if (!visit) throw new Error("Визит не найден");
  state.emailPreviewVisitId = String(id);
  els.emailPreviewPatient.textContent = visit.patientName || "Пациент без ФИО";
  els.emailPreviewTo.value = visit.patientEmail || "";
  els.emailPreviewSubject.value = EMAIL_DEFAULT_SUBJECT;
  els.emailPreviewBody.value =
    state.config?.defaultEmailBody ||
    "Здравствуйте! Во вложении результаты лабораторных исследований.";
  els.emailDeliveryStatus.hidden = true;
  els.emailDeliveryStatus.className = "email-delivery-status";
  els.emailDeliveryStatus.textContent = "";
  els.sendEmailPreviewBtn.disabled = false;
  els.sendEmailPreviewBtn.textContent = "Отправить письмо";
  els.emailPreviewDialog.showModal();
  els.emailPreviewTo.focus();
}

async function submitEmailPreview() {
  const id = state.emailPreviewVisitId;
  if (!id) throw new Error("Не выбран визит для отправки");

  const check = analyzeEmail(els.emailPreviewTo.value);
  if (check.issues.length) {
    const ok = window.confirm(
      `Возможно, email написан с ошибкой:\n\n${check.email}\n\n${check.issues.join("\n")}\n\nОтправить всё равно?`,
    );
    if (!ok) return;
  }

  els.sendEmailPreviewBtn.disabled = true;
  els.sendEmailPreviewBtn.textContent = "Отправляем…";
  els.emailDeliveryStatus.hidden = false;
  els.emailDeliveryStatus.className = "email-delivery-status sending";
  els.emailDeliveryStatus.textContent = "Соединяемся с почтовым сервером и передаём письмо…";

  try {
    const result = await api(`/api/visits/${encodeURIComponent(id)}/email`, {
      method: "POST",
      body: JSON.stringify({
        to: check.email,
        subject: els.emailPreviewSubject.value.trim() || EMAIL_DEFAULT_SUBJECT,
        body: els.emailPreviewBody.value,
      }),
    });
    const accepted = result.emailDelivery?.accepted?.join(", ") || check.email;
    els.emailDeliveryStatus.className = "email-delivery-status success";
    els.emailDeliveryStatus.innerHTML = `
      <strong>✓ Письмо принято почтовым сервером</strong>
      <span>Получатель: ${escapeHtml(accepted)}</span>
      <small>Это подтверждает приём сервером. Окончательная доставка зависит от почты получателя.</small>
    `;
    els.sendEmailPreviewBtn.textContent = "Отправить повторно";
    await load();
  } catch (error) {
    els.emailDeliveryStatus.className = "email-delivery-status failed";
    els.emailDeliveryStatus.innerHTML = `
      <strong>Письмо не отправлено</strong>
      <span>${escapeHtml(error.message)}</span>
      <small>Проверьте адрес и повторите отправку. Новый визит останется в «Готово, не отправлено», а просроченный — в «Отправить в первую очередь».</small>
    `;
    els.sendEmailPreviewBtn.textContent = "Повторить отправку";
    await load();
  } finally {
    els.sendEmailPreviewBtn.disabled = false;
  }
}

function phoneForClipboard(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const hasPlus = text.startsWith("+");
  const digits = text.replace(/\D/g, "");
  return hasPlus ? `+${digits}` : digits;
}

async function copyPhone(value, button) {
  const phone = phoneForClipboard(value);
  if (!phone) return;
  try {
    await navigator.clipboard.writeText(phone);
  } catch {
    window.prompt("Телефон пациента", phone);
  }
  if (button) {
    button.classList.add("copied");
    window.setTimeout(() => button.classList.remove("copied"), 900);
  }
}

async function openMax(id) {
  const visit = state.visits.find((item) => String(item.id) === String(id));
  const result = await api(`/api/visits/${encodeURIComponent(id)}/messenger-opened`, {
    method: "POST",
    body: "{}",
  });

  const phone = phoneForClipboard(visit?.patientPhone);
  try {
    if (phone) await navigator.clipboard.writeText(phone);
  } catch {
    if (phone) window.prompt("Телефон пациента", phone);
  }
  if (!phone) showErrorDialog(new Error("У пациента не указан телефон."), "Не указан телефон");

  const maxLaunchId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const messengerUrl = new URL(result.messengerUrl);
  messengerUrl.searchParams.set("rnovaLaunch", maxLaunchId);

  window.postMessage(
    {
      type: "RNOVA_MAX_QUEUE",
      data: {
        source: "rnova-app",
        launchId: maxLaunchId,
        visitId: id,
        phone,
        message: result.message,
        localOrigin: `${window.location.origin}/lab-monitor-app`,
        pdfUrl: new URL(`/lab-monitor-app${result.downloadUrl}`, window.location.origin).href,
        patientName: visit?.patientName || "",
      },
    },
    window.location.origin,
  );
  window.open(messengerUrl.href, "_blank", "noopener");
  await load();
}

async function markManualSent(id) {
  const visit = state.visits.find((item) => String(item.id) === String(id));
  const pickup = isClinicPickupPending(visit || {});
  const ok = window.confirm(
    pickup
      ? `Подтвердить выдачу результата пациенту?\n\n${visit?.patientName || "Пациент"}\n\nПосле подтверждения визит перейдёт из «Заберут сами» в «Готово и отправлено».`
      : `Отметить результат как отправленный вручную?\n\n${visit?.patientName || "Пациент"}\n\nПосле подтверждения визит перейдёт в «Готово и отправлено». Используйте это только если документ уже действительно передан.`,
  );
  if (!ok) return;
  await api(`/api/visits/${encodeURIComponent(id)}/manual-sent`, {
    method: "POST",
    body: "{}",
  });
  await load();
}

async function markClinicPickup(id) {
  const visit = state.visits.find((item) => String(item.id) === String(id));
  const patient = visit?.patientName ? `\n\n${visit.patientName}` : "";
  const ok = window.confirm(
    `Назначить получение результата в клинике?${patient}\n\nВизит перейдёт в «Заберут сами», исчезнет из срочной отправки, но не будет считаться отправленным.`,
  );
  if (!ok) return;
  await api(`/api/visits/${encodeURIComponent(id)}/clinic-pickup`, {
    method: "POST",
    body: JSON.stringify({ note: "Заберёт сам в клинике" }),
  });
  await load();
}

async function skipNoGemotestRequest(id) {
  const visit = state.visits.find((item) => String(item.id) === String(id));
  const patient = visit?.patientName ? `\n\n${visit.patientName}` : "";
  const ok = window.confirm(
    `Пропустить визит и переместить его в отправленные с пометкой "Без заявки в Гемотест"?${patient}`,
  );
  if (!ok) return;
  await api(`/api/visits/${encodeURIComponent(id)}/skip-no-gemotest-request`, {
    method: "POST",
    body: JSON.stringify({ note: "Без заявки в Гемотест" }),
  });
  await load();
}

async function printPdf(id) {
  const result = await api(`/api/visits/${encodeURIComponent(id)}/printed`, {
    method: "POST",
    body: "{}",
  });
  const printWindow = window.open(result.downloadUrl, "_blank");
  if (printWindow) {
    printWindow.addEventListener("load", () => printWindow.print(), { once: true });
    setTimeout(() => {
      try {
        printWindow.print();
      } catch {}
    }, 1500);
  } else {
    window.location.href = result.downloadUrl;
  }
  await load();
}

async function saveWeapon(id, card) {
  const weaponSentToLabAt = card.querySelector('[data-field="weaponSentToLabAt"]').value;
  const weaponGivenToPatientAt = card.querySelector('[data-field="weaponGivenToPatientAt"]').value;
  card.classList.add("saving");
  try {
    await api(`/api/visits/${encodeURIComponent(id)}/weapon`, {
      method: "PATCH",
      body: JSON.stringify({ weaponSentToLabAt, weaponGivenToPatientAt }),
    });
    await load();
  } finally {
    card.classList.remove("saving");
  }
}

function renderBulkSentResult(result, applied = false) {
  if (!result?.anchor) {
    els.bulkSentResult.innerHTML = "";
    return;
  }
  els.bulkSentResult.innerHTML = `
    <div class="bulk-card ${applied ? "applied" : ""}">
      <strong>${applied ? "Готово" : "Предпросмотр"}: ${escapeHtml(result.count || 0)} визитов</strong>
      <span>Контрольная точка: ${escapeHtml(result.anchor.patientName)} · визит #${escapeHtml(result.anchor.id)} · ${escapeHtml(result.anchor.timeStart || result.anchor.dateCreated || "")}</span>
      <span>С PDF локально: ${escapeHtml(result.withLocalPdf || 0)} · со ссылкой на PDF: ${escapeHtml(result.withSourceUrl || 0)} · без источника PDF: ${escapeHtml(result.withoutPdfSource || 0)}</span>
      ${
        result.first && result.last
          ? `<span>Диапазон: ${escapeHtml(result.first.patientName)} → ${escapeHtml(result.last.patientName)}</span>`
          : ""
      }
      ${applied ? `<span>Помечено отправленными: ${escapeHtml(result.marked || 0)} · PDF скачано: ${escapeHtml(result.downloaded || 0)} · ошибок скачивания: ${escapeHtml(result.downloadErrors || 0)}</span>` : ""}
    </div>
  `;
}

async function previewBulkSent() {
  const anchor = els.bulkSentAnchorInput.value.trim();
  if (!anchor) {
    els.bulkSentResult.innerHTML = `<div class="error">Укажите контрольного пациента, ID визита или номер заявки.</div>`;
    return null;
  }
  const result = await api("/api/bulk-sent-preview", {
    method: "POST",
    body: JSON.stringify({ anchor }),
  });
  renderBulkSentResult(result);
  return result;
}

async function applyBulkSent() {
  const preview = await previewBulkSent();
  if (!preview) return;
  if (!preview.count) {
    els.bulkSentResult.innerHTML += `<div class="bulk-hint">Нет готовых неотправленных визитов до этой контрольной точки.</div>`;
    return;
  }
  const ok = window.confirm(`Пометить отправленными ${preview.count} готовых результатов до выбранного пациента?`);
  if (!ok) return;
  const result = await api("/api/bulk-mark-sent", {
    method: "POST",
    body: JSON.stringify({ anchor: els.bulkSentAnchorInput.value.trim() }),
  });
  showSummaryErrors(result, "Стартовая сверка завершилась с ошибками");
  renderBulkSentResult(result, true);
  await load();
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    if (event.target.closest("input, select, textarea, label, details, summary, .actions")) return;
    const group = event.target.closest("[data-action='toggle-group']");
    if (group) {
      const title = group.dataset.group;
      const isWeaponGroup = group.dataset.groupType === "weapon";
      const collapsedSet = isWeaponGroup ? state.collapsedWeaponGroups : state.collapsedGroups;
      const storageKey = isWeaponGroup ? WEAPON_COLLAPSED_GROUPS_KEY : "collapsedLabGroups";
      if (collapsedSet.has(title)) collapsedSet.delete(title);
      else collapsedSet.add(title);
      writeSet(storageKey, collapsedSet);
      renderVisits();
      if (state.tutorial.active) updateTutorialFrame(false);
      return;
    }
    const card = event.target.closest(".visit[data-id]");
    if (!card) return;
    const id = String(card.dataset.id);
    if (state.expanded.has(id)) state.expanded.delete(id);
    else state.expanded.add(id);
    renderVisits();
    if (state.tutorial.active) updateTutorialFrame(false);
    return;
  }

  const id = button.dataset.id;
  if (button.dataset.action === "set-density") {
    state.density = button.dataset.density === "compact" ? "compact" : "comfortable";
    localStorage.setItem("visitDensity", state.density);
    renderVisits();
    updateNavigation();
    return;
  }
  if (state.tutorial.active && String(id || "").startsWith("DEMO-")) return;
  try {
    if (button.dataset.action === "copy-phone") {
      await copyPhone(button.dataset.phone, button);
      return;
    }
    if (button.dataset.action === "open-details") {
      const key = String(id);
      if (state.expanded.has(key)) state.expanded.delete(key);
      else state.expanded.add(key);
      renderVisits();
      return;
    }
    if (button.dataset.action === "email") await sendEmail(id);
    if (button.dataset.action === "max") await openMax(id);
    if (button.dataset.action === "download") window.open(`/lab-monitor-app/api/visits/${encodeURIComponent(id)}/result.pdf`, "_blank");
    if (button.dataset.action === "print") await printPdf(id);
    if (button.dataset.action === "manual-sent") await markManualSent(id);
    if (button.dataset.action === "clinic-pickup") await markClinicPickup(id);
    if (button.dataset.action === "skip-no-gemotest") await skipNoGemotestRequest(id);
  } catch (error) {
    showErrorDialog(error);
  }

  if (window.Notification?.permission === "default") {
    window.Notification.requestPermission().catch(() => {});
  }
});

document.addEventListener("change", async (event) => {
  const input = event.target.closest(".weapon-quick-fields input[data-field]");
  if (!input) return;
  const card = input.closest(".visit[data-id]");
  const id = card?.dataset.id;
  if (!card || !id || (state.tutorial.active && String(id).startsWith("DEMO-"))) return;
  try {
    await saveWeapon(id, card);
  } catch (error) {
    showErrorDialog(error);
  }
});

els.refreshInfoBtn.addEventListener("click", refreshInformation);
els.programUpdateBtn?.addEventListener("click", checkAndInstallProgramUpdate);
els.helpBtn?.addEventListener("click", startTutorial);
els.activeFilters?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-clear-filter]");
  if (!button) return;
  const target = button.dataset.clearFilter;
  if (target === "search" || target === "all") els.searchInput.value = "";
  if (target === "period" || target === "all") {
    els.periodFilter.value = "";
    els.dateFromInput.value = "";
    els.dateToInput.value = "";
  }
  savePeriodFilters();
  updatePeriodInputs();
  load().catch(showErrorDialog);
});
els.loadMoreVisitsBtn?.addEventListener("click", () => loadMoreVisits().catch(showErrorDialog));
els.settingsBtn.addEventListener("click", () => {
  fillSettings();
  renderBulkSentResult(null);
  els.extensionInstallResult.innerHTML = "";
  els.misSessionResult.innerHTML = "";
  els.autostartResult.innerHTML = "";
  els.diagnosticsResult.innerHTML = "";
  refreshAutostartStatus().catch((error) => {
    renderInlineError(els.autostartResult, error);
  });
  refreshDiagnostics().catch((error) => renderInlineError(els.diagnosticsResult, error));
  els.settingsDialog.showModal();
});
els.emailPreviewForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  submitEmailPreview().catch((error) => showErrorDialog(error, "Не удалось отправить письмо"));
});
els.closeEmailPreview?.addEventListener("click", () => els.emailPreviewDialog.close());
els.cancelEmailPreview?.addEventListener("click", () => els.emailPreviewDialog.close());
els.closeSettings.addEventListener("click", () => els.settingsDialog.close());
els.closeErrorDialog.addEventListener("click", () => els.errorDialog.close());
els.closeWeaponAlertDialog?.addEventListener("click", () => closeWeaponAlert(true));
els.skipWeaponAlertBtn?.addEventListener("click", () => closeWeaponAlert(true));
els.remindWeaponTomorrowBtn?.addEventListener("click", () => {
  localStorage.setItem(WEAPON_REMIND_KEY, localDateKey());
  closeWeaponAlert(false);
});
els.installExtensionBtn.addEventListener("click", () => installExtension().catch((error) => {
  renderInlineError(els.extensionInstallResult, error);
}));
els.refreshMisSessionBtn.addEventListener("click", refreshMisSessionFromChrome);
els.openExtensionOptionsBtn?.addEventListener("click", openExtensionOptions);
els.enableAutostartBtn.addEventListener("click", () => setAutostart(true).catch((error) => {
  renderInlineError(els.autostartResult, error);
}));
els.disableAutostartBtn.addEventListener("click", () => setAutostart(false).catch((error) => {
  renderInlineError(els.autostartResult, error);
}));
els.refreshDiagnosticsBtn?.addEventListener("click", () => refreshDiagnostics().catch((error) => {
  renderInlineError(els.diagnosticsResult, error);
}));
els.copyDiagnosticsBtn?.addEventListener("click", async () => {
  if (!els.diagnosticsResult.dataset.report) await refreshDiagnostics();
  const report = els.diagnosticsResult.dataset.report || "Диагностический отчёт пока недоступен";
  try {
    await navigator.clipboard.writeText(report);
    els.copyDiagnosticsBtn.textContent = "Отчёт скопирован";
    window.setTimeout(() => { els.copyDiagnosticsBtn.textContent = "Скопировать отчёт"; }, 1600);
  } catch {
    window.prompt("Скопируйте диагностический отчёт", report);
  }
});
els.bulkSentPreviewBtn.addEventListener("click", () => previewBulkSent().catch((error) => {
  renderInlineError(els.bulkSentResult, error);
}));
els.bulkSentApplyBtn.addEventListener("click", () => applyBulkSent().catch((error) => {
  renderInlineError(els.bulkSentResult, error);
}));
els.tutorialBtn?.addEventListener("click", startTutorial);
els.closeTutorialBtn?.addEventListener("click", finishTutorial);
els.tutorialFinishBtn?.addEventListener("click", finishTutorial);
els.tutorialPrevBtn?.addEventListener("click", () => goTutorialStep(-1));
els.tutorialNextBtn?.addEventListener("click", () => goTutorialStep(1));
els.settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await api("/api/config", { method: "POST", body: JSON.stringify(readSettings()) });
    els.settingsDialog.close();
    await load();
  } catch (error) {
    showErrorDialog(error);
  }
});

els.sidebarNav.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-section]");
  if (!button) return;
  state.section = button.dataset.section;
  localStorage.setItem("labSection", state.section);
  await load().catch((error) => showErrorDialog(error));
});

els.modeTabs.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-mode]");
  if (!button) return;
  state.labMode = button.dataset.mode;
  state.section = "lab";
  localStorage.setItem("labMode", state.labMode);
  localStorage.setItem("labView", state.labMode);
  localStorage.setItem("labSection", state.section);
  await load().catch((error) => showErrorDialog(error));
});

for (const element of [els.searchInput, els.phoneInput]) {
  element.addEventListener("input", () => load().catch((error) => showErrorDialog(error)));
}

els.periodFilter.addEventListener("input", () => {
  if (els.periodFilter.value === "smart_days" && !localStorage.getItem("smartPeriodDays")) {
    const value = window.prompt("На сколько дней назад ориентироваться?", String(smartPeriodDays()));
    const days = Math.max(1, Math.min(365, Number(value || smartPeriodDays())));
    els.smartDaysInput.value = String(days);
  }
  updatePeriodInputs();
  savePeriodFilters();
  load().catch((error) => showErrorDialog(error));
});

els.smartDaysInput?.addEventListener("change", () => {
  els.smartDaysInput.value = String(smartPeriodDays());
  updatePeriodInputs();
  savePeriodFilters();
  load().catch((error) => showErrorDialog(error));
});

for (const element of [els.dateFromInput, els.dateToInput]) {
  element.addEventListener("input", () => {
    els.periodFilter.value = "custom";
    updatePeriodInputs();
    savePeriodFilters();
    load().catch((error) => showErrorDialog(error));
  });
}

els.strictPeriodInput.addEventListener("change", () => {
  savePeriodFilters();
  load().catch((error) => showErrorDialog(error));
});

els.sentSortTabs?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-sent-sort]");
  if (!button) return;
  state.sentSortMode = button.dataset.sentSort === SENT_SORT_VISIT_DATE ? SENT_SORT_VISIT_DATE : SENT_SORT_SENT_AT;
  localStorage.setItem(SENT_SORT_KEY, state.sentSortMode);
  renderVisits();
  updateNavigation();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    load().catch((error) => showErrorDialog(error));
    markVisibleLabUpdatesSeen();
    updateNavigation();
    notifyReadyResultsExtension();
    if (state.tutorial.active) updateTutorialFrame(false);
  }
});

window.addEventListener("focus", () => {
  load().catch((error) => showErrorDialog(error));
});

window.addEventListener("resize", () => {
  if (state.tutorial.active) positionTutorialHighlight();
});

document.addEventListener(
  "scroll",
  () => {
    if (state.tutorial.active) positionTutorialHighlight();
  },
  true,
);

updatePeriodInputs();
savePeriodFilters();
load().catch((error) => {
  renderInlineError(els.visits, error);
});
setInterval(() => load().catch((error) => showErrorDialog(error)), 60000);
