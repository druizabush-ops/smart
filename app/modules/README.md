# Разработка модулей

Каждый каталог в `app/modules` является автономным бизнес-модулем и владельцем собственных SQLite-таблиц.

Обязательный минимум:

```text
<module-id>/
  manifest.js
  module.js
  index.js
  routes.js
  service.js
  repository.js
  schema.js
  migrations/
  tests/
```

Чтобы модуль подключился корректно:

1. Выберите стабильный `module.id`.
2. Объявите nav, API prefix и permissions в manifest.
3. При необходимости объявите `settings`, чтобы модуль появился в `Настройки -> Модули`.
4. Создайте последовательные SQLite-миграции и обновите `schemaVersion`.
5. Соберите descriptor в `module.js`.
6. Зарегистрируйте descriptor в `ModuleRegistry` файла `app/server.js`.
7. Проверьте sidebar под разрешенной и запрещенной ролью.
8. Проверьте серверный `403`, audit, outbox и cleanup.
9. Запустите `npm run check` и `npm test`.

Нормативные документы:

- [Правила платформы и модулей](../../docs/PROJECT_RULES.md)
- [Правила хранения данных в SQLite](../../docs/SQLITE_DATA_RULES.md)
- [Эталонный модуль](example/)

Код эталонного `example` показывает минимальную рабочую реализацию manifest, migration, repository, service, routes, client mount и events.
