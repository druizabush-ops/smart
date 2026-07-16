# Правила хранения данных в SQLite

Статус документа: обязательный технический норматив проекта.

Платформа «Смарт» сразу использует SQLite как единственное рабочее хранилище структурированных данных. JSON-файлы не используются как база данных.

## 1. Физическое размещение

Путь к runtime задается через `SMART_DATA_DIR`.

```text
runtime/
  smart.sqlite
  uploads/
  backups/
```

Рекомендуемое разделение:

```text
runtime-dev/       # локальная разработка
runtime-test/      # временные тестовые данные
runtime/           # рабочая LAN-копия
```

Правила:

- runtime не хранится в Git;
- dev и stable не используют один файл;
- одна runtime-копия обслуживается одним серверным процессом;
- путь к БД не зашивается в бизнес-модулях;
- модуль получает `context.storage` от ядра.

## 2. Настройки соединения

Ядро открывает SQLite через `node:sqlite` и сразу применяет:

```sql
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
```

Назначение:

- `foreign_keys`: контроль ссылочной целостности;
- `WAL`: надежная работа чтения во время записи;
- `busy_timeout`: короткое ожидание блокировки вместо мгновенной ошибки.

Бизнес-модуль не открывает отдельное соединение и не меняет PRAGMA.

## 3. Владение таблицами

Ядро владеет таблицами `platform_*`.

Примеры:

```text
platform_users
platform_roles
platform_sessions
platform_settings
platform_migrations
platform_audit_log
platform_outbox
```

Модуль владеет таблицами со своим префиксом.

```text
patients_records
patients_contacts
patients_consents
appointments_entries
appointments_history
```

Правила:

1. Таблица имеет одного владельца.
2. Repository модуля обращается только к таблицам своего префикса.
3. Ядро доступно через core-сервисы, а не через прямой SQL модуля.
4. Чужой модуль доступен через public service или событие.
5. Проверка `npm run check` не должна находить прямой доступ к `platform_*` из repository/service/routes.

## 4. Имена

Используется `snake_case`.

```text
patients_records
created_at
organization_id
external_source_id
```

Имена:

- на английском;
- отражают смысл, а не подпись UI;
- не содержат сокращений без необходимости;
- не зависят от текущего названия организации;
- не переиспользуют одно поле для разных смыслов.

## 5. Типы SQLite

Рекомендуемое соответствие:

| Данные | SQLite | Правило |
|---|---|---|
| Идентификатор | `INTEGER PRIMARY KEY` | локальный числовой id |
| Внешний UUID | `TEXT` | каноническая строка UUID |
| Строка | `TEXT` | длина проверяется в schema/service |
| Целое число | `INTEGER` | диапазон проверяется сервером |
| Boolean | `INTEGER` | только `0` или `1`, желательно `CHECK` |
| Деньги | `INTEGER` | минимальные единицы, например копейки |
| Date | `TEXT` | `YYYY-MM-DD` |
| DateTime | `TEXT` | UTC ISO 8601 |
| Enum | `TEXT` | `CHECK` или таблица-справочник |
| JSON | `TEXT` | только обоснованные структурные данные |
| Файл | `TEXT` | относительный id/path, файл вне БД |

`REAL` запрещен для денег, процентов начислений и других величин, где ошибка округления недопустима.

## 6. Общие поля сущности

Для изменяемой сущности рекомендуется:

```sql
id INTEGER PRIMARY KEY AUTOINCREMENT,
organization_id INTEGER NOT NULL,
unit_id INTEGER,
created_at TEXT NOT NULL,
created_by_user_id INTEGER NOT NULL,
updated_at TEXT NOT NULL,
updated_by_user_id INTEGER NOT NULL,
archived_at TEXT,
archived_by_user_id INTEGER,
version INTEGER NOT NULL DEFAULT 1
```

Назначение:

- `organization_id`: владелец данных;
- `unit_id`: область видимости по подразделению;
- `created_*` и `updated_*`: технический аудит записи;
- `archived_*`: мягкое удаление;
- `version`: optimistic locking для конкурентного редактирования.

Не каждая техническая таблица обязана иметь весь набор. Отклонение должно быть осознанным.

## 7. Дата и время

Момент времени хранится в UTC:

```text
2026-07-16T12:30:00.000Z
```

Календарная дата хранится отдельно:

```text
2026-07-16
```

Правила:

- сервер записывает `new Date().toISOString()`;
- timezone пользователя применяется только при отображении;
- нельзя хранить локальный datetime без offset;
- дата рождения хранится как `YYYY-MM-DD`, а не как timestamp;
- время приема и timezone расписания моделируются явно.

## 8. Деньги и проценты

Денежная сумма хранится целым числом минимальных единиц.

```text
150000 = 1 500,00 рубля
```

Рекомендуемые поля:

```text
amount_minor INTEGER NOT NULL
currency_code TEXT NOT NULL DEFAULT 'RUB'
```

Проценты хранятся либо целым числом basis points, либо фиксированным масштабом, который явно указан в названии и документации.

```text
discount_basis_points = 1250  # 12,50%
```

Округление выполняется в service по одному документированному правилу.

## 9. Boolean, enum и статусы

Boolean:

```sql
is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1))
```

Небольшой стабильный enum:

```sql
status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'archived'))
```

Если список редактируется пользователем, используется отдельная таблица-справочник, а не `CHECK`.

Статус хранится как техническое значение. Русская подпись формируется в UI/metadata.

## 10. JSON в SQLite

JSON допустим для:

- небольших настроек с формальной схемой;
- snapshot публичного события;
- редких необязательных metadata;
- данных, которые читаются и меняются только целиком.

JSON запрещен для:

- основной сущности вместо колонок;
- полей, по которым выполняется поиск, фильтрация или join;
- денег, статусов и внешних ключей;
- данных без серверной валидации;
- секретов.

JSON записывается через `JSON.stringify`, читается через безопасный parse и проверяется схемой.

## 11. Foreign keys и удаление

Внутри таблиц одного владельца используются foreign keys.

```sql
contact.patient_id INTEGER NOT NULL
  REFERENCES patients_records(id)
  ON DELETE CASCADE
```

`CASCADE` допустим только для дочерних технических записей, которые не имеют самостоятельной юридической или аудиторской ценности.

Для пациентов, визитов, оплат, медицинских документов и других значимых сущностей предпочтительно архивирование. Физическое удаление должно быть отдельным контролируемым процессом.

Ссылка на сущность другого модуля хранится как внешний идентификатор без прямого foreign key, потому что владелец данных находится за публичным контрактом.

## 12. Индексы и ограничения

Каждая схема должна явно определить:

- уникальные ключи;
- индексы для частых фильтров;
- индексы foreign keys;
- ограничения `NOT NULL`;
- `CHECK` для простых инвариантов.

Пример:

```sql
CREATE UNIQUE INDEX idx_patients_external_id
  ON patients_records(source_type, external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX idx_patients_active_name
  ON patients_records(archived_at, normalized_name);
```

Индекс добавляется под реальный запрос. Избыточные индексы замедляют запись.

## 13. Пример таблицы

```sql
CREATE TABLE patients_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  organization_id INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  birth_date TEXT,
  phone_normalized TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL,
  created_by_user_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by_user_id INTEGER NOT NULL,
  archived_at TEXT,
  archived_by_user_id INTEGER,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_patients_lookup
  ON patients_records(organization_id, archived_at, full_name);
```

## 14. Параметризованный SQL

Значения никогда не вставляются конкатенацией строк.

Правильно:

```js
storage.prepare(
  "SELECT * FROM patients_records WHERE id = ? AND organization_id = ?"
).get(id, organizationId);
```

Неправильно:

```js
storage.prepare(`SELECT * FROM patients_records WHERE id = ${id}`).get();
```

Динамические имена колонок и сортировки выбираются только из серверного allowlist.

## 15. Repository

Repository:

- получает storage через constructor;
- содержит параметризованный SQL;
- принимает готовые нормализованные значения;
- возвращает внутренние записи или явные DTO;
- не проверяет HTTP request;
- не принимает решение о permission;
- не обращается к чужим таблицам.

Все запросы должны учитывать `organization_id` и data scope пользователя, если сущность не является глобальной.

## 16. Транзакции

Любая операция, изменяющая несколько записей или создающая событие, выполняется в `storage.transaction`.

```js
const id = storage.transaction((tx) => {
  const entityId = repository.create(input, user.id, tx);
  historyRepository.append(entityId, input, user.id, tx);
  events.enqueue(event, tx);
  return entityId;
});
```

Текущая реализация использует синхронный `DatabaseSync`, поэтому callback транзакции обязан быть синхронным. Внутри нельзя выполнять `await`, HTTP-запрос, отправку email или длительную файловую операцию.

Внешнее действие выполняется после commit через outbox.

## 17. Optimistic locking

Для редактируемых несколькими пользователями записей:

```sql
UPDATE patients_records
SET full_name = ?, version = version + 1, updated_at = ?
WHERE id = ? AND version = ?;
```

Если `changes === 0`, service возвращает `409 Conflict` и просит пользователя обновить данные.

## 18. Миграции

Каждый модуль хранит последовательные forward-only миграции:

```text
migrations/001_initial.js
migrations/002_add_phone_index.js
migrations/003_add_consent_table.js
```

Формат:

```js
export const migration002 = {
  version: 2,
  name: "add_phone_index",
  sql: `
    CREATE INDEX idx_patients_phone
      ON patients_records(phone_normalized);
  `
};
```

Правила:

- версии начинаются с 1 без пропусков;
- `manifest.schemaVersion` равен последней версии;
- примененная миграция записывается в `platform_migrations`;
- checksum защищает опубликованный SQL от изменения;
- опубликованный файл миграции не редактируется;
- исправление выполняется новой миграцией;
- миграция и запись версии выполняются в одной транзакции;
- опасная production-миграция требует backup;
- миграция тестируется на пустой БД и копии предыдущей схемы.

## 19. Медицинские и персональные данные

До разработки `medical_records` отдельно утверждаются правовые и организационные требования.

Минимальные правила уже сейчас:

- доступ выдается по принципу минимальных полномочий;
- сервер проверяет organization/unit scope;
- просмотр и изменение чувствительных сущностей журналируются;
- API не возвращает поля, которые не нужны экрану;
- медицинский текст не попадает в обычные логи и события;
- пароли, session tokens и секреты интеграций не хранятся в бизнес-таблицах;
- экспорт и backup считаются чувствительными файлами;
- тестовые данные синтетические и не копируются из рабочей БД.

## 20. Файлы и вложения

Большие файлы не хранятся BLOB-полями в основной SQLite-базе.

В БД хранится metadata:

```text
id
storage_key
original_name
mime_type
size_bytes
sha256
created_at
created_by_user_id
```

Файл находится в `SMART_DATA_DIR/uploads`. Выдача выполняется только через защищенный core file service с permission и проверкой владельца.

## 21. Backup и restore

Backup создается согласованным снимком SQLite через `VACUUM INTO`.

```powershell
npm run backup
```

Restore:

```powershell
npm run restore -- <backup.sqlite>
```

Правила:

- перед restore сервер останавливается;
- текущая БД копируется в safety-файл;
- backup проверяется на наличие `platform_migrations`;
- после restore применяются новые миграции;
- выполняется health check и smoke test;
- backups хранятся вне Git и защищаются как рабочие данные.

Копирование только файла `smart.sqlite` во время работы без SQLite backup-механизма запрещено, особенно в WAL-режиме.

## 22. Тестовые данные

Тест создает временный каталог через `os.tmpdir()` и отдельную SQLite-базу.

После теста:

- сервер закрывается;
- storage закрывается;
- временный каталог удаляется.

Тесты не используют `runtime` или `runtime-dev`.

## 23. Контрольный список схемы

Перед публикацией миграции проверить:

- таблица имеет правильного владельца и префикс;
- типы данных выбраны явно;
- деньги не используют `REAL`;
- timestamps записываются в UTC;
- обязательные поля имеют `NOT NULL`;
- добавлены уникальные ограничения;
- foreign keys и политика удаления обоснованы;
- частые запросы имеют индексы;
- SQL параметризован;
- сложная запись транзакционна;
- outbox пишется в той же транзакции;
- чувствительные данные не попадают в JSON, события и логи;
- миграция последовательна и не меняет старые файлы;
- backup/restore сценарий не нарушен;
- тесты работают на временной SQLite-базе.
