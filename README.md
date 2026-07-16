# Смарт: модульная платформа медицинского центра

Чистое платформенное ядро для внутренней системы медицинского центра «Смарт». Проект повторяет удачный принцип исходного прототипа: один сервер, единый вход, общая оболочка и подключаемые модули. Бизнес-логика и данные ОКС не переносились.

## Что уже работает

- Node.js HTTP-сервер в режимах local/LAN;
- SQLite с foreign keys, WAL, транзакциями и версионными миграциями;
- первый администратор через отдельную CLI-команду;
- `scrypt`-хеши паролей, хеши токенов сессий, expiry, `HttpOnly` cookie и CSRF;
- пользователи, роли и серверная проверка permissions;
- shell с topbar, sidebar, History API и error boundary;
- единый manifest registry модулей;
- outbox и внутренняя шина событий;
- аудит изменений;
- backup/restore;
- эталонный CRUD-модуль с собственной таблицей, permission и событиями;
- contract/unit/integration tests.

## Требования

- Node.js 24 или новее;
- Windows, macOS или Linux;
- отдельный каталог runtime для каждой запущенной копии.

## Первый запуск

```powershell
$env:SMART_DATA_DIR="./runtime-dev"
$env:SMART_ADMIN_PASSWORD="Замените-на-надежный-пароль-2026"
npm run bootstrap-admin -- --username admin --name "Администратор Смарт"
Remove-Item Env:SMART_ADMIN_PASSWORD
Remove-Item Env:SMART_DATA_DIR
npm run dev
```

Открыть `http://127.0.0.1:4280`. Рабочий LAN-режим запускается командой `npm run lan` на `0.0.0.0:4281` и использует каталог `runtime`.

## Проверка

```powershell
npm run check
npm test
npm run backup
```

## Переменные окружения

См. `.env.example`. Код и рабочие данные физически разделены: SQLite, uploads и backups лежат в `SMART_DATA_DIR`, который исключен из Git.

## Добавление модуля

1. Создать каталог `app/modules/<module-id>`.
2. Описать единственный `manifest.js`.
3. Добавить миграции и таблицы только с префиксом модуля.
4. Реализовать `repository`, `service`, `routes`, клиентский `mount(ctx)` и cleanup.
5. Подключить дескриптор модуля одним импортом в `app/server.js`.
6. Добавить contract, service и HTTP-тесты.

## Нормативные документы

- [Правила разработки платформы и модулей](docs/PROJECT_RULES.md)
- [Правила хранения данных в SQLite](docs/SQLITE_DATA_RULES.md)
- [Краткая инструкция для автора модуля](app/modules/README.md)
- [Архитектурная карта](docs/ARCHITECTURE_MAP.md)
- [План развития медицинских модулей](docs/DEVELOPMENT_PLAN.md)
- [Отчет о выполненной работе](docs/WORK_REPORT.md)

Перед созданием нового модуля разработчик обязан прочитать `PROJECT_RULES.md` и `SQLITE_DATA_RULES.md`.
