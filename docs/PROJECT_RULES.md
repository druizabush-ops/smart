# Правила разработки платформы и модулей

Статус документа: обязательный технический норматив проекта.

Этот документ определяет, как развивать ядро платформы «Смарт» и как создавать модули, которые корректно подключаются к серверу, появляются в навигации, регистрируют разрешения для ролей, отображаются в настройках и безопасно обмениваются данными.

## 1. Базовая архитектура

Платформа является модульным монолитом:

- один процесс Node.js;
- один HTTP-сервер;
- одно web-приложение;
- одна SQLite-база для одной runtime-копии;
- единая авторизация, сессия и модель ролей;
- единый shell с topbar, sidebar и основной областью;
- независимые бизнес-модули с явными контрактами.

Ядро отвечает только за инфраструктуру: запуск, конфигурацию, пользователей, роли, permissions, организацию, shell, SQLite, миграции, аудит, события, backup и регистрацию модулей.

Медицинские сущности, статусы, формы, расчеты и процессы размещаются только в соответствующих бизнес-модулях.

## 2. Границы ответственности

Ядро владеет:

- таблицами `platform_*`;
- авторизацией и сессиями;
- ролями и разрешениями;
- организацией и подразделениями;
- общими настройками;
- registry модулей;
- event bus и outbox;
- аудитом и backup/restore;
- общим UI-shell.

Каждый модуль владеет:

- своими таблицами с префиксом `module_id`;
- своими HTTP-маршрутами;
- своей валидацией;
- собственной бизнес-логикой;
- своим клиентским экраном и стилями;
- своими настройками и миграциями;
- своими публичными операциями и событиями.

Модуль не читает и не изменяет таблицы ядра или другого модуля напрямую.

## 3. Структура каталога модуля

```text
app/modules/patients/
  manifest.js
  module.js
  index.js
  styles.css
  routes.js
  service.js
  repository.js
  schema.js
  public.js                 # только если есть API для других модулей
  events.js                 # обработчики входящих событий
  migrations/
    001_initial.js
    002_add_patient_status.js
  tests/
    contract.test.js
    service.test.js
    http.test.js
```

Допускается не создавать необязательные файлы, если модулю не нужны публичные операции, события или отдельные стили. Ответственность слоев при этом не смешивается.

## 4. Технические идентификаторы

`module.id` выбирается до первой публикации и больше не меняется.

Правила:

- только латинские буквы в нижнем регистре, цифры, `_` и `-`;
- первый символ является буквой;
- URL модуля уникален;
- API prefix уникален;
- permissions начинаются с `<module.id>.`;
- таблицы начинаются с `<module_id>_`;
- события начинаются с `<module.id>.`;
- подписи на русском не используются как технические ключи.

Пример:

```text
module.id: patients
URL: /patients
API: /api/modules/patients
permissions: patients.view, patients.edit, patients.admin
tables: patients_records, patients_contacts
events: patients.patient.created.v1
```

## 5. Manifest модуля

`manifest.js` является единственным источником метаданных модуля.

```js
export const manifest = Object.freeze({
  id: "patients",
  version: "1.0.0",
  schemaVersion: 1,
  label: "Пациенты",
  description: "Карточки пациентов, контакты и согласия.",
  owner: "medical_operations",
  nav: {
    path: "/patients",
    icon: "users",
    group: "Медицина",
    order: 100,
    hidden: false
  },
  settings: {
    label: "Настройки пациентов",
    path: "/patients?view=settings",
    permission: "patients.admin",
    order: 100
  },
  client: {
    entry: "/modules/patients/index.js"
  },
  server: {
    apiPrefix: "/api/modules/patients"
  },
  permissions: [
    { id: "patients.view", label: "Просмотр пациентов" },
    { id: "patients.edit", label: "Изменение пациентов" },
    { id: "patients.admin", label: "Администрирование пациентов" }
  ],
  requiredPermission: "patients.view",
  dependencies: [],
  publishes: ["patients.patient.created.v1"],
  subscribes: []
});
```

Обязательные свойства:

- `id`: стабильный технический идентификатор;
- `version`: SemVer-версия кода;
- `schemaVersion`: количество последовательных миграций;
- `label` и `description`: пользовательское название и назначение;
- `owner`: команда или функциональный владелец;
- `nav`: регистрация в sidebar;
- `client.entry`: браузерная точка входа;
- `server.apiPrefix`: префикс HTTP API;
- `permissions`: полный каталог разрешений модуля;
- `requiredPermission`: минимальное разрешение для открытия раздела;
- `dependencies`, `publishes`, `subscribes`: явные интеграционные контракты.

`settings` является необязательным. Если свойство присутствует и у пользователя есть `settings.permission`, платформа автоматически показывает ссылку в `Настройки -> Модули`.

Registry при запуске проверяет уникальность id, URL, API prefix и permissions, а также соответствие `schemaVersion` последовательности миграций.

## 6. Подключение модуля

`module.js` собирает модуль в один дескриптор:

```js
import { manifest } from "./manifest.js";
import { migration001 } from "./migrations/001_initial.js";
import { PatientsRepository } from "./repository.js";
import { PatientsService } from "./service.js";
import { registerRoutes } from "./routes.js";

export const patientsModule = {
  manifest,
  migrations: [migration001],
  registerRoutes(router, context) {
    const repository = new PatientsRepository(context.storage);
    const service = new PatientsService({
      storage: context.storage,
      repository,
      audit: context.audit,
      events: context.events
    });
    registerRoutes(router, { service });
  },
  publicServices: {},
  registerSubscriptions() {}
};
```

Затем дескриптор импортируется в `app/server.js` и один раз добавляется в массив `ModuleRegistry`.

После регистрации платформа автоматически:

1. проверяет manifest;
2. применяет отсутствующие миграции;
3. добавляет permissions в общий каталог;
4. выдает permissions системной роли администратора;
5. регистрирует серверные маршруты;
6. регистрирует подписки на события;
7. показывает пункт sidebar пользователям с `requiredPermission`;
8. показывает ссылку в настройках при наличии `manifest.settings`;
9. отдает клиентскую точку входа для динамического `import()`.

## 7. Permissions и роли

Разрешение описывает одно действие, а не должность.

Правильные примеры:

```text
patients.view
patients.edit
patients.archive
patients.admin
appointments.view
appointments.manage
```

Неправильные примеры:

```text
doctor
manager
full_access
can_do_everything
```

Правила:

- каждое permission объявляется в manifest;
- клиент использует `ctx.can("patients.edit")` только для управления интерфейсом;
- серверный route повторно указывает permission и является настоящей защитой;
- `requiredPermission` отвечает за видимость и открытие модуля;
- `settings.permission` отвечает за видимость модуля в настройках;
- системный администратор получает новые permissions автоматически;
- для остальных ролей permissions назначаются явно;
- удалять опубликованное permission без миграционного плана нельзя.

Все зарегистрированные permissions отображаются в `Настройки -> Роли`. Текущий экран является обзорным; изменение состава permissions ролей должно выполняться отдельным защищенным API ядра, а не кодом бизнес-модуля.

Пример route:

```js
router.post("/api/modules/patients", async ({ req, session, requestId }) => {
  const input = await readJson(req);
  return service.create(input, { user: session.user, requestId });
}, { permission: "patients.edit" });
```

## 8. Настройки модуля

Настройки бывают двух видов.

Платформенные настройки:

- организация;
- пользователи и роли;
- sidebar;
- backup;
- runtime и безопасность.

Они принадлежат ядру и хранятся в `platform_settings`.

Настройки бизнес-модуля:

- длительность приема;
- правила статусов;
- параметры уведомлений;
- настройки конкретного справочника.

Они принадлежат модулю. Рекомендуемый вариант хранения: собственная таблица `<module_id>_settings`. Прямой доступ модуля к `platform_settings` и `platform_module_settings` запрещен.

Для появления ссылки в общем экране настроек модуль объявляет:

```js
settings: {
  label: "Настройки пациентов",
  path: "/patients?view=settings",
  permission: "patients.admin",
  order: 100
}
```

Экран по `settings.path` остается частью модуля. Ядро лишь показывает разрешенную ссылку и не знает смысла настроек.

## 9. Серверные слои

`routes.js`:

- преобразует HTTP в вызов use case;
- читает JSON и параметры;
- объявляет permission;
- не содержит SQL и бизнес-правил.

`schema.js`:

- нормализует и проверяет вход;
- возвращает безопасный DTO;
- ограничивает длину строк, набор enum и числовые диапазоны.

`service.js`:

- содержит use cases и бизнес-правила;
- управляет транзакцией;
- вызывает repository, audit и events;
- не формирует HTML и HTTP response.

`repository.js`:

- содержит только параметризованный SQL;
- обращается только к таблицам своего модуля;
- не решает бизнес-правила;
- не возвращает секретные внутренние поля наружу.

`public.js`:

- содержит единственные операции, разрешенные другим модулям;
- принимает явный пользовательский контекст;
- возвращает стабильный DTO;
- не раскрывает repository.

## 10. Клиентский lifecycle

Клиентский `index.js` экспортирует `mount(ctx)`:

```js
export async function mount(ctx) {
  const data = await ctx.api("/api/modules/patients");
  ctx.app.innerHTML = renderPage(data);

  const controller = new AbortController();
  bindActions({ ctx, signal: controller.signal });

  return () => {
    controller.abort();
  };
}
```

Доступный контекст:

- `ctx.app`: контейнер текущего экрана;
- `ctx.api`: общий HTTP-клиент с сессией и CSRF;
- `ctx.navigate`: переход внутри shell;
- `ctx.notify`: глобальное уведомление;
- `ctx.session`: безопасный DTO сессии;
- `ctx.can(permission)`: проверка для отображения элементов UI.

Правила:

- модуль меняет DOM только внутри `ctx.app`;
- модуль не редактирует sidebar и topbar;
- переход выполняется через `ctx.navigate`;
- запросы выполняются через `ctx.api`;
- глобальные listeners, timers и subscriptions удаляются в cleanup;
- ошибка `mount` не должна ломать shell;
- стили модуля не должны менять глобальные элементы без необходимости.

## 11. API и ошибки

Все API модуля находятся под `manifest.server.apiPrefix`.

Ответ ошибки имеет вид:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Проверьте заполнение полей.",
    "details": {},
    "requestId": "uuid"
  }
}
```

Рекомендуемые статусы:

- `400`: некорректный JSON или формат запроса;
- `401`: нет действующей сессии;
- `403`: нет permission;
- `404`: сущность не найдена;
- `409`: конфликт версии или уникальности;
- `422`: данные не прошли предметную валидацию;
- `500`: внутренняя ошибка без раскрытия технических деталей клиенту.

## 12. Обмен между модулями

Допустимы два способа.

Синхронная публичная операция:

```js
await modules.call("appointments", "patients", "getPatientSummary", input, context);
```

Вызывающий модуль обязан объявить dependency. Вызывается только операция из `publicServices`/`public.js`.

Асинхронное событие:

```text
patients.patient.created.v1
appointments.appointment.cancelled.v1
```

Критичное событие записывается в `platform_outbox` в одной транзакции с изменением бизнес-данных. Payload содержит только публичные поля и не содержит секретов или избыточных медицинских данных.

Запрещены:

- импорт чужого `repository.js` или `service.js`;
- прямой SQL к чужой таблице;
- обмен через `window`, DOM или `localStorage`;
- копирование чужого расчета;
- скрытая команда под видом события.

## 13. Аудит

Каждая значимая операция записывает:

- время;
- пользователя;
- действие;
- module id;
- тип и id сущности;
- безопасные детали;
- request id.

В аудит нельзя писать пароль, session token, полный документ пациента, медицинский текст или другие данные, не нужные для расследования события.

## 14. Обязательные тесты модуля

Минимальный набор:

- manifest/contract test;
- migration test на пустой временной БД;
- service tests для основных use cases;
- permission tests: разрешенный запрос и `403`;
- HTTP validation tests;
- transaction rollback test;
- event/outbox test;
- client mount и cleanup test;
- прямой URL с permission и без него;
- проверка настроек, если объявлен `manifest.settings`.

Тесты используют только временный каталог и никогда не открывают рабочую БД.

## 15. Definition of Done

Модуль считается готовым к подключению, если:

- id, URL, API prefix, permissions и таблицы уникальны;
- manifest проходит registry validation;
- `schemaVersion` равен числу последовательных миграций;
- миграции выполняются на пустой БД;
- таблицы имеют префикс модуля;
- repository не читает чужие таблицы;
- все inputs валидируются на сервере;
- каждый изменяющий route защищен permission и CSRF ядра;
- модуль виден только разрешенным ролям;
- settings link виден только при `settings.permission`;
- значимые изменения имеют аудит;
- события записываются транзакционно;
- `mount` возвращает cleanup;
- ошибка модуля изолирована;
- `npm run check` и `npm test` проходят;
- отключение регистрации не ломает ядро.

## 16. Запрещенные решения

- бизнес-логика в `app/core`;
- SQL в `routes.js` или браузерном коде;
- открытые пароли и токены;
- бизнес-данные в `platform_settings`;
- изменение опубликованной миграции;
- удаление записей, когда требуется история и архив;
- floating point для денежных сумм;
- проверка permission только в браузере;
- глобальный JS state для обмена модулей;
- запуск dev и stable на одной SQLite-базе;
- рабочая БД, uploads или backups внутри Git.

Правила хранения данных подробно определены в [SQLITE_DATA_RULES.md](SQLITE_DATA_RULES.md).
