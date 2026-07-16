# Архитектурная карта

## Нормативная основа

Главным источником требований служит `ТЕХНИЧЕСКОЕ_ОПИСАНИЕ_ПЛАТФОРМЫ.md` из родительской рабочей папки. Папка `для примера` использовалась только для изучения оболочки, маршрутизации и эволюции модульного подхода.

## Сохраняемые принципы

| Принцип прототипа | Реализация в «Смарт» |
|---|---|
| Один процесс и одно web-приложение | `app/server.js` |
| Единый shell | `app/core/ui/templates/base.html` и `app.js` |
| History API | клиентский router в `app.js` |
| Динамический import | `manifest.client.entry` |
| Двойная проверка прав | фильтрация меню плюс `Router` на сервере |
| Ошибка модуля не ломает shell | локальный `try/catch` при `mount` |
| Отдельные routes/service/index/styles | структура `app/modules/example` |
| Раздельные dev/LAN режимы | `scripts/start.js` |

## Переписано

| Недостаток прототипа | Новое решение |
|---|---|
| JSON-файл вместо БД | SQLite, foreign keys, WAL и транзакции |
| Открытые пароли | salted `scrypt` |
| Сессионный token в БД | только SHA-256 hash токена |
| Сессия без expiry | настраиваемый срок жизни |
| Несколько ручных реестров | один проверяемый module manifest |
| Бизнес-код в огромном `app.js` | ядро shell плюс динамические модули |
| Неформальные зависимости | manifest dependencies и public service call |
| Нет cleanup | возврат cleanup из `mount(ctx)` |
| Нестандартные ошибки | `{ error: { code, message, details, requestId } }` |
| Нет защиты mutations | Origin и CSRF token |
| Миграции через normalization | неизменяемые последовательные миграции с checksum |
| События без надежности | transactional outbox и event bus |
| Код и данные рядом | внешний runtime, исключенный из Git |

## Не перенесено

- касса, продажи, заказы, сверки, коммунальные услуги и аренда;
- интеграция 1С, кадровые и финансовые формулы;
- названия ролей и permissions ОКС;
- JSON/SQLite/Excel, backups, exports, логи и скриншоты прототипа;
- пароли, PIN-коды, токены и персональные данные.

## Границы

```mermaid
flowchart LR
  Browser["Браузер"] --> Shell["Core UI shell"]
  Shell --> Client["Клиент модуля"]
  Browser --> Router["Core HTTP router"]
  Router --> Auth["Auth + RBAC"]
  Router --> Routes["Routes модуля"]
  Routes --> Service["Service модуля"]
  Service --> Repository["Repository владельца"]
  Repository --> SQLite["SQLite"]
  Service --> Outbox["Transactional outbox"]
  Outbox --> Bus["Event bus"]
```

Ядро владеет таблицами `platform_*`. Эталонный модуль владеет `example_*`. Новый медицинский модуль получает собственный префикс и не читает чужие таблицы напрямую.
