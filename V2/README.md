# SPRAVKI V2

Чистый проект для новой системы заявок и MAX-бота.

## Цель

Сделать отдельную систему без лишних модулей из старых проектов:

- локальная работа ресепшена при отключенном интернете;
- серверное хранение и синхронизация после появления интернета;
- MAX-бот с ролями;
- заявки между ресепшеном и клиниками;
- финансовый учет для администратора.

## Роли

- `admin` - видит все заявки, клиники, пользователей и финансы.
- `reception` - создает и редактирует заявки.
- `clinic` - видит заявки своей клиники и меняет их статусы.

## Первый MVP

1. MAX-бот с авторизацией по invite-коду.
2. Ролевые меню.
3. Создание заявки ресепшеном.
4. Просмотр заявок клиникой.
5. Смена статуса заявки.
6. HTTP API `/health`.
7. Локальное хранилище для разработки.

## Локальный запуск

Одной кнопкой:

```text
start-v2.bat
```

Тихий запуск без окна:

```text
start-v2-hidden.vbs
```

Ручной запуск:

```powershell
cd D:\Projects\SPRAVKI\V2
npm install
copy .env.example .env
npm run dev
```

Локальный клиент ресепшена:

```text
http://localhost:3080/reception
```

Начальные API:

```text
GET /api/reception/bootstrap
GET /api/requests
POST /api/requests
PATCH /api/requests/:id/status
POST /api/sync/push
GET /api/finance/clinics
POST /api/finance/payments
```

## Проверка

```powershell
npm run build
npm run typecheck
```

## База Данных

Инициализация SQLite:

```powershell
npm run db:init
```

По умолчанию база создается здесь:

```text
data/spravki-v2.db
```

## Документы

- `docs/PRODUCT_PLAN.md` - продуктовая рамка.
- `docs/ARCHITECTURE.md` - архитектура.
- `docs/ROLES_AND_SCENARIOS.md` - роли, права и MVP-сценарии.
- `docs/DEPLOY.md` - деплой на сервер.
