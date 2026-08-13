# Change log

This file is the shared memory of the project. Codex must read it before pulling, merging, or starting work on another computer.

## 2026-08-13 - Завершение документов, финансов и печати модуля «Справки»

### Что изменилось

- Общие сканы нескольких заявок одного визита теперь используют один неизменяемый blob, но сохраняют независимые название, порядок, поворот и мягкое удаление в каждой заявке.
- Для PDF добавлены число страниц, отдельный поворот каждой страницы и изменяемый порядок страниц. Для всех форматов появились защищённые миниатюры, полноэкранный preview и неизменяемая замена файла новой версией.
- Мобильная multipart-загрузка показывает фактический прогресс каждого файла и позволяет повторить загрузку после обрыва без повторной отправки уже принятых файлов.
- Конструктор услуги получил одноуровневые условия «показывать/требовать, если checkbox включён», диагностику и одновременный предпросмотр desktop, mobile и данных для печати до публикации.
- Экспорт контрагенту создаёт версионную неизменяемую папку и безопасный ZIP с человекочитаемыми именами файлов; экспорт учитывает сохранённые повороты и порядок страниц.
- Финансовый журнал контрагента поддерживает оплаты, частичные оплаты, аванс и неизменяемое сторно начисления или оплаты с обязательной причиной.
- Печатный макет 003-В/у исправлен под реальный бланк A5 148 × 210 мм: отдельные лицевая и оборотная страницы, два экземпляра, адрес по полям и официальная таблица категорий с V/Z.
- В настройках можно создать несколько печатных профилей, назначить их выбранным услугам, загрузить отдельные сканы лица/оборота только для калибровки и получить тестовый PDF. Главный врач выбирает разрешённый профиль перед формированием неизменяемого PDF.
- Действия ресепшена, главного врача, выдачи и поворота документов защищены точными серверными permissions, а не общим правом просмотра; проверки этапа и исполнителя выполняются дополнительно в бизнес-логике.
- Область видимости главного врача ограничена только внутренними заявками на врачебном этапе; те же ограничения применяются к карточке, preview, миниатюре, скачиванию, печати и прямым action-методам. Клиентский API больше не раскрывает пути файлового хранилища.
- Синхронизация дозапрашивает карточку пациента через публичный сервис `visits`/Renovatio `getPatient`, нормализует паспорт, СНИЛС, адрес регистрации и фактический адрес. После начала оформления обычный sync больше не меняет рабочие данные; явное обновление конкретного пациента остаётся доступно назначенному администратору.
- Услугу МИС теперь нельзя включить в отслеживание без опубликованного шаблона; первый новый шаблон создаётся черновиком, а публикация архивирует предыдущую опубликованную версию.
- Персональный badge навигации и вкладки mobile считают уникальные заявки, требующие действия текущего пользователя, без двойного счёта одной заявки.
- Обработка HEIC дополнена системным macOS-конвертером для реальных снимков iPhone, которые `sharp` отклоняет из-за защитных лимитов HEIF; результат нормализуется и проверяется перед публикацией.
- Фоновая синхронизация хранит ошибку и время следующей попытки; в интерфейсе показывается диагностический баннер. Ежедневный полный backup и ротация ровно 14 проверенных пакетов закреплены отдельными тестами.
- Прежние записи `spravki_payments` и `spravki_cash_expenses` сохранены и показаны отдельным архивом V2 для сверки; они намеренно не смешиваются с новым неизменяемым журналом контрагентов.
- Период синхронизации МИС и все даты модуля теперь рассчитываются и отображаются в системном часовом поясе клиники; обновление около полуночи больше не использует предыдущую UTC-дату.
- Повторное обновление каталогов МИС сохраняет явный выбор услуг: отключённая администратором услуга больше не включается автоматически снова. Начальное автосопоставление четырёх legacy-услуг выполняется только при первой успешной загрузке каталога.
- Внешние заявки получили отдельные подписи, фильтры и статистику четырёх этапов и больше не попадают в визуальную очередь «У главного врача».
- Видимость шаблона применяется сервером: главный врач не получает скрытые поля и документы даже через прямые URL preview/download/rotation, а скрытые для копируемого текста элементы не попадают в сообщение контрагенту.
- Для каждого типа документа в шаблоне настраиваются допустимые JPG/PNG/WebP/HEIC/PDF; mobile/desktop file picker сразу применяет форматы и ограничение количества выбранного документа, сервер повторно проверяет те же правила.
- Проверка полного backup теперь требует полной инвентаризации checksum: `smart.sqlite`, manifest и каждый документ/PDF обязаны присутствовать в списке и совпадать по SHA-256. Повреждённые пакеты не засчитываются в суточную копию и ротацию.
- Добавлены отдельные authenticated HTTP E2E обоих маршрутов: внутренний сценарий проходит до четырёхстраничного A5 PDF и выдачи, внешний — через текст/ZIP, четыре статуса, единичное начисление, частичную оплату и сторно.
- Печатный профиль теперь явно хранит редактируемые физические размеры бумаги и бланка, книжную/альбомную ориентацию, гарнитуру Arial/Arial Narrow, размер, префикс и выравнивание каждого поля, а также раздельные общую и принтер-специфичную поправки X/Y. Генератор больше не подменяет сохранённый размер жёстким A5; точный MediaBox обеих ориентаций проверяется автоматически.
- Сервер запрещает загрузку документа, не предусмотренного выбранным внутренним/внешним маршрутом, и отфильтровывает такие исторические вложения из текста и ZIP контрагента независимо от клиентского интерфейса.
- HTTP-тест с двумя независимыми устройствами подтверждает разные session cookie, общую границу ближайших 00:00 и ответ 401 только для истёкшей сессии.
- Полный backup теперь физически содержит обязательные каталоги `uploads/spravki/` и `generated/spravki/`, даже когда они пусты; validator проверяет их наличие вместе с полной checksum-инвентаризацией.

### Влияние на базу

- Миграция 8 добавляет версионные пакеты внешнего экспорта.
- Миграция 9 добавляет общий неизменяемый blob документов.
- Миграция 10 добавляет число страниц и повороты страниц PDF.
- Миграция 11 добавляет сторно финансового журнала.
- Миграция 12 добавляет порядок страниц и цепочку версий заменённого документа.
- Миграция 13 добавляет множественную привязку печатных профилей к услугам МИС.
- Миграция 14 сохраняет подтверждение ручного решения по исчезнувшему визиту/услуге, чтобы фоновая синхронизация не поднимала ту же тревогу повторно до изменения данных МИС.

Все миграции добавочные. Перед применением к рабочим данным создан и проверен полный пакет `runtime-dev/backups/smart-full-pre-spravki-schema-8-11-2026-08-12T19-52-36-734Z`.

### Проверка

- Целевые service- и HTTP-permission-тесты проверяют условия шаблонов, разделение услуг, readiness, optimistic conflict, защищённые документы, PDF-порядок, неизменяемую замену, выбор печатного профиля, финансы и ролевое разделение.
- Полный regression: 128/128 тестов успешно, `npm run check` успешно, `git diff --check` успешно, `npm audit --omit=dev` — 0 уязвимостей. Подробная матрица доказательств находится в `docs/SPRAVKI_ACCEPTANCE.md`.
- Тестовый PDF проверен через `pdfinfo`: 4 страницы, каждая 419.528 × 595.276 pt, то есть A5 148 × 210 мм.
- Лицевая и оборотная стороны визуально наложены на предоставленные изображения реального бланка; окончательная поправка принтера X/Y определяется одной физической контрольной печатью.
- Полная процедура запуска, калибровки, backup/restore и ручной приёмки описана в `docs/SPRAVKI_OPERATIONS.md`.

## 2026-08-11 - Сквозная переработка модуля «Справки»

### Что изменилось

- Настройки справок загружают полные каталоги врачей и услуг МИС, хранят устойчивые внешние ID и позволяют выбрать общие списки отслеживания.
- Синхронизация создаёт отдельную идемпотентную заявку на каждую выбранную услугу визита, сохраняет врача и автора, автоматически назначает связанного администратора и обрабатывает отмену/изменение МИС.
- Добавлены структурированный снимок пациента, точная диагностика недостающих данных МИС, readiness-чек-лист, optimistic locking и неизменяемый snapshot при передаче.
- Появился версионный конструктор шаблонов с документами, checkbox, текстом, датой и выбором вариантов; опубликованные версии неизменяемы, старые заявки сохраняют свою версию.
- Сканы переведены на потоковую multipart-загрузку с проверкой сигнатуры, SHA-256, лимитом 10 МБ, мягким удалением, встроенным viewer и сохраняемым поворотом.
- Добавлены отдельный маршрут `/spravki/mobile`, карточки очередей, поиск, polling, автосохранение примерно через секунду и сохранение при закрытии страницы.
- Главный врач формирует неизменяемый PDF-snapshot 003-В/у на странице A5 для HP LaserJet Pro M402dn, отдельно открывает печать и подтверждает физическую проверку; повторное формирование требует причины.
- Добавлен базовый маршрут клиник-контрагентов, тарифы, четыре внешних этапа, идемпотентное начисление долга и общий баланс с частичными оплатами.
- Сессии платформы теперь заканчиваются в ближайшие 00:00 по системному часовому поясу; cookie имеет ту же границу, а UI предупреждает за 10 минут.
- Полный backup включает SQLite, `uploads/spravki`, `generated/spravki`, manifest и checksums; добавлены ежедневный запуск, ротация 14 копий и согласованный полный restore со страховочной копией.
- Слабые аккаунты `админ1`, `админ2`, `админ3` больше не создаются модулем автоматически; единым источником исполнителей служит модуль `administrators`.

### Влияние на базу

Миграции `spravki` 3-7 добавляют каталоги и настройки отслеживания, версии шаблонов и значения заявок, безопасные метаданные документов, PDF-снимки печати, контрагентов, тарифы и финансовый журнал. Миграции только добавочные; существующие заявки, документы и история не удаляются. Продолжение схемы 8-14 описано в записи от 2026-08-13.

### Проверка

- Созданы и проверены полные backup-пакеты рабочих `runtime` и `runtime-dev`.
- Добавлены тесты каталогов, импорта, назначения, readiness, версий шаблона, multipart-файла, поворота, A5 PDF, полуночной сессии, идемпотентного долга и полного backup/restore.
- Выполнена визуальная проверка desktop/mobile и рендер A5 PDF поверх изображения бланка.

## 2026-08-08 - WebP-сканы в заявках на справки

- В загрузку документов модуля `spravki` добавлен формат WebP (`image/webp`).
- WebP-файлы проходят общую проверку размера до 10 МБ и сохраняются с расширением `.webp`.

## 2026-08-08 - Отдельная страница заполнения заявки на справку

### Что изменилось

- Карточка справки больше не открывается модальным блоком вне рабочей области.
- Для заявки добавлен отдельный экран `/spravki?request=<id>` с возвратом к общему списку.
- Данные пациента, категории водительских прав и сканы документов собраны в две адаптивные колонки.
- Действия текущего этапа вынесены в отдельную закрепленную панель с пояснением следующего шага.
- Поддержана навигация кнопками браузера вперед/назад.

### Проверка

- Экран проверен во встроенном браузере на реальной заявке `СП-000001`.
- Переход к заявке и возврат в список работают без перезагрузки приложения.
- Ошибок в консоли браузера нет.

## 2026-08-07 - Обновление модуля «Лаборатория» из рабочего Lab Monitor

### Что изменилось

- Встроенный модуль синхронизирован с актуальной рабочей версией `Smart - lab monitor`, включая свежие эксплуатационные исправления от 7 августа.
- Добавлены сценарий самовывоза и подтверждение выдачи результата в клинике, улучшенная отправка email с проверкой принятия адреса почтовым сервером, расширенная индикация новых результатов и обновлённый интерфейс карточек.
- Загрузка визитов за большой период разбита на допустимые интервалы, а расчёт начального диапазона теперь использует переданное контрольное время.
- Обновлены встроенное расширение Chrome, сетевой обмен, уведомления, иконки приложения и автоматические тесты Lab Monitor.
- Автообновление отдельного Lab Monitor намеренно не перенесено: встроенной версией управляет общий процесс обновления SMART PO.

### Зачем это изменено

Отдельный Lab Monitor уже используется в клинике как актуальная версия, поэтому модуль SMART PO должен повторять его рабочее поведение, сохраняя единый сервер, адрес и авторизацию платформы.

### Влияние на базу данных

Отдельной миграции платформы нет. Модуль продолжает использовать собственную SQLite-базу в `runtime*/lab-monitor`; новые поля состояния добавляются совместимым кодом хранилища. Рабочие SQLite-файлы, PDF и локальные настройки из отдельной программы не копировались.

### Эксплуатационные действия

После обновления перезапустить SMART PO на порту `4280` и перезагрузить распакованное расширение Chrome из `app/modules/lab_monitor/legacy/extension/max-helper`.

### Проверка

Успешно выполнены `npm run check`, полный набор из 100 тестов и `git diff --check`.

## 2026-08-07 - Расширенный расчёт зарплаты медсестёр

### Что изменилось

- Добавлена фиксированная оплата каждой медсестре за стоматологический день; одна фикса начисляется один раз независимо от числа стоматологов.
- Добавлена настройка, определяющая, применять ли отдельную ставку при одновременной работе в процедурном кабинете и стоматологии.
- Приходящие медсёстры теперь могут участвовать в автоматическом цикле процедурного кабинета 2/2.
- Расширено сравнение фактического расписания с идеальными сценариями: штатный состав, расширенный процедурный график, сбалансированное распределение и расчёт без сохранённых фиксированных дней.
- Обновлены интерфейс ставок, назначения ассистентов, расчёт зарплаты и автоматические тесты.

### Зачем это изменено

Клинике нужны альтернативные способы оплаты стоматологического ассистирования и наглядное сравнение нескольких вариантов распределения медсестёр без изменения сохранённого фактического графика.

### Влияние на базу данных

- Миграция модуля `nurses` версии 4 добавляет настройки фиксированной оплаты и сохраняет режим/сумму оплаты в назначении ассистента.
- Миграция версии 5 добавляет переключатель отдельной ставки за совмещение процедурного кабинета и стоматологии.
- Существующие назначения остаются почасовыми; фиксированная оплата по умолчанию выключена.

### Эксплуатационные действия

После обновления перезапустить сервер на порту `4280`, чтобы применились миграции 4 и 5. Затем проверить новые параметры во вкладке `Медсёстры → Ставки`.

### Проверка

Успешно выполнены `npm run check`, полный набор из 79 тестов и `git diff --check`.

### Действия после обновления

1. Перезапустить приложение.
2. Проверить ставку фиксированного стоматологического дня и настройку оплаты совмещения.
3. При необходимости включить новые правила; до этого сохраняется прежнее почасовое поведение.

## 2026-07-26 - Prototype dental patient monitor

### What changed

- Added the separate `dental_monitor` module and navigation entry `Стоматологический монитор`.
- Added a prototype route for doctor `Лепаев Андрей Николаевич` (Renovatio user ID `48946`).
- Patient progress is reconstructed by stable Renovatio `patient_id` from completed visits and invoiced services:
  - consultation: service `2600230`;
  - A-silicone impression: service `2625651`;
  - full/partial removable prosthesis: services `2600282`, `2600283`, `2600284`, `2625661`, `2625662`, `2625663`.
- Added overdue control after consultation and impression, patient search/status filters, timeline details, contact date, notes, and archive control.
- Added an inclusive date-range filter based on each patient's first invoice-linked consultation and displayed that date on patient cards.
- Split removable prostheses from crowns. Crown patients now follow `consultation -> A-silicone impression -> crown installed`, while removable prosthesis patients retain their own final stage.
- Crown completion uses only the actual installation services: `2600277` (solid cast), `2600278` (metal-ceramic), and `2600279` (zirconia). Core build-ups, old-crown removal, and pontics are excluded.
- Added separate crown/prosthesis summary counters and filters, and patient cards now say exactly `Коронка установлена` or `Протез установлен`.
- Changed the follow-up rule so a recorded impression is optional: every consultation without a later crown/prosthesis installation remains in the monitor and becomes a `Позвонить и пригласить` case after the configured wait.
- Impression recognition now includes A-silicone (`2625651`), alginate (`2625653`), and C-silicone (`2625654`). A recorded impression refines the visible stage but is not required for follow-up.
- Added a protected MIS synchronization action that reuses the existing `visits` module instead of reading Renovatio or another module's tables directly.
- The monitor requests only appointment synchronization; it does not re-download the complete finance cache because invoice numbers required for stage recognition are already present in appointment service rows.
- Dental synchronization passes the configured `doctor_id` to Renovatio for every chunk, preventing the general all-doctor result limit from dropping the prototype doctor's appointments.
- The configured historical range is automatically split into 30-day chunks because Renovatio limits appointment requests to a maximum 31-day interval.
- The Renovatio adapter retries once after 1.1 seconds when the API returns its documented per-method rate-limit response.
- Added editable doctor and wait-period settings.

### Why it changed

Patients who completed consultation or impression taking must remain visible until the next prosthetic stage, so the clinic can contact them before they are lost.

### Database impact

Migration `dental_monitor` version 1 creates `dental_monitor_settings` and `dental_monitor_followups`. It seeds the prototype doctor, service IDs, 14-day consultation wait, 21-day impression wait, and a 365-day analysis period. Migration 2 adds the crown-service ID set. Migration 3 expands recognized impressions to A-silicone, C-silicone, and alginate.

### API basis

The prototype uses fields documented by Renovatio: `getUsers` for the doctor ID, `getAppointments v2` for appointment/patient/doctor/status data, and invoice-linked service data (`invoice_number`; with `getAppointmentServices v2` and `getInvoices v2` available for deeper reconciliation).

### Operational impact

Restart the server after pulling. Grant the required `dental_monitor.*` permissions or use the system administrator. Open `Стоматологический монитор` and click `Обновить из МИС`.

### Validation

Passed `npm run check`, all 38 automated tests, JavaScript syntax checks, and `git diff --check`.
The rule set was also checked against live Renovatio data for the prototype doctor: 845 appointments were loaded for 2026. The current monitor classifies 34 patients as crown-complete and 40 as removable-prosthesis-complete.

## 2026-07-19 - Smart Lab Monitor integrated as the Laboratory module

### What changed

- Added the `Лаборатория` module to the common SMART PO navigation and server process.
- Migrated the Smart Lab Monitor dashboard, Gemotest and weapon workflows, PDF handling, email delivery, MAX hand-off, background monitoring, diagnostics, and settings UI.
- Renamed the bundled Chrome extension to `SMART PO Лаборатория` and changed its local connection from port `4187` to the module path on SMART PO port `4280`.
- Added the required mail and PDF runtime dependencies to the root application.
- Imported the existing local settings, SQLite state, test visits, and result PDFs into the ignored `runtime-dev/lab-monitor` directory on the development Mac.

### Why it changed

Laboratory monitoring should be part of the shared system instead of a separately launched local application, while preserving the ready-made test data and workstation settings.

### Database impact

No platform migration. The laboratory module keeps its existing module-owned SQLite database under the platform runtime data directory.

### Operational impact

Run only SMART PO on port `4280`. Open `Лаборатория` from the main navigation. Reload the unpacked Chrome extension from `app/modules/lab_monitor/legacy/extension/max-helper` so it uses the new name and address.

### Validation

Ran `npm run check`, the complete `npm test` suite (30 tests), direct HTTP checks for the module dashboard, and a browser visual check with imported test visits. No browser console errors were reported.

## 2026-07-17 - Configurable administrator payroll formula

### What changed

- Added editable payroll award settings for administrators:
  - full shift and half shift rates;
  - dialog award scale;
  - visit plan and visit award scale;
  - finance plan and finance award scale;
  - bonus amount for meeting dialog, visit, and finance conditions together;
  - finance scope: all clinic visits or only selected MIS doctors.
- Added a new administrator migration with JSON payroll award scales, bonus amount, and finance doctor selection.
- The payroll calculation now uses saved award scales instead of hard-coded thresholds.
- The payroll settings form now shows the formulas used to fill the payroll table.
- The payroll table now shows the calculated award next to the fact/plan values for dialogs, visits, and finance.
- Visits exposes MIS doctors for payroll settings, and payroll finance facts can be filtered by selected doctor ids.

### Why it changed

The previous payroll formula was partly hidden in code. Operators need to see and edit the exact thresholds and award amounts used to calculate salary.

### Current Default Formula

- Dialogs: from 0% -> 0 RUB, from 70% -> 2,000 RUB, from 90% -> 5,000 RUB.
- Visits: from 0% -> 0 RUB, from 70% -> 2,000 RUB, from 90% -> 3,000 RUB, from 105% -> 5,000 RUB.
- Finance: from 0% -> 0 RUB, from 70% -> 2,000 RUB, from 90% -> 3,000 RUB, from 105% -> 5,000 RUB.

### Database impact

Administrator migration 5 adds payroll award scale JSON columns, bonus amount, and finance doctor selection columns to `admin_payroll_month_settings`.

### Operational impact

Restart the server after pulling. Open `Администраторы -> Расчет ЗП`; the left panel is now the editable calculation settings form. Sync visits first if the doctor checklist is empty.

### Validation

Ran `npm run check`, `npm test`, and syntax checks for the changed administrator and visits files. All passed.

## 2026-07-17 - Finance sync duplicate invoice services and visible sync status

### What changed

- Finance invoice service rows now upsert on duplicate `service_key` instead of failing the whole finance sync.
- The visits screen now shows a persistent synchronization status block under the summary: running, success with counts, or error with message.
- Visit sync errors are shown both in the status block and in the toast notification.

### Why it changed

Previous-month visit sync could load appointments successfully and then fail during finance saving with `UNIQUE constraint failed: finances_invoice_services.service_key`. This left visits cached but no invoices for that period, and the UI did not clearly explain what happened.

### Database impact

No schema migration.

### Operational impact

Restart the server after pulling. Re-run `Визиты -> Синхронизировать визиты и финансы` for the affected month.

### Validation

Ran `npm run check`, `npm test`, and `node --check app/modules/visits/index.js`. All passed. Re-ran June 2026 sync locally and confirmed `986` visits, `693` invoices, `690` payments, `1085` invoice services, and `40` summaries were saved.

## 2026-07-17 - Visits settings modal styling fix

### What changed

- Added modal backdrop and panel styles directly to the visits module stylesheet.

### Why it changed

The visits settings buttons created the modal markup, but the modal CSS existed only in the administrators module. Opening visits directly could make the settings forms appear unstyled or effectively invisible.

### Database impact

No schema migration.

### Operational impact

Restart the server and refresh the browser page. The `Настройка фильтров` and `Настройка карточки визита` buttons should now open centered popup forms.

### Validation

Ran `npm run check`, `npm test`, and `node --check app/modules/visits/index.js`. All passed.

## 2026-07-17 - Visits become the unified visit and finance workspace

### What changed

- The `visits` module now owns the user-facing visit + finance workflow: syncing visits also syncs finance data for the same period.
- Visit cards now show financial facts inside the visit: billed amount, paid amount, debt, invoice numbers, and invoice/payment details.
- Added a payment-state filter in visits: paid, partial payment, debt, invoice without payment, and no invoice.
- Added `Настройка фильтров` in the visits screen. Users can choose which filters are visible; the choice is saved in browser local storage.
- Added `Настройка карточки визита`. Users can choose which fields appear in the collapsed card and which fields appear in the expanded card; the choice is saved in browser local storage.
- The administrators module no longer depends directly on `finances`; payroll sync now calls `visits`, and `visits` internally syncs/reads finance facts.

### Why it changed

For operators, the visit is the main working object. Since every invoice belongs to a visit in the intended workflow, finance data should be shown inside the visit instead of forcing users to compare separate visit and finance screens.

### Database impact

No schema migration. Existing `visits` and `finances` caches are reused.

### Operational impact

Restart the server after pulling. Open `Визиты`, sync the needed month, and configure visible filters/card fields using the two settings buttons.

### Validation

Ran `npm run check`, `npm test`, and `node --check app/modules/visits/index.js`. All passed.

## 2026-07-17 - MIS payroll facts now drive administrator salary calculation

### What changed

- Administrator payroll calculation now accepts MIS visit/payment facts and uses them for the visit KPI and paid amount KPI when facts are available for a linked administrator.
- Manual KPI inputs remain the fallback when an administrator has no usable MIS facts.
- Added a regression test proving that MIS facts affect visit awards, paid amount awards, bonus eligibility, and the final salary total.

### Why it changed

The payroll table already displayed MIS facts, but the salary formula could still use only the older manual KPI fields. This made synced MIS data visible without actually changing начисление зарплаты.

### Database impact

No schema migration.

### Operational impact

Restart the server after pulling. Open `Администраторы -> Расчет ЗП` and use `Обновить из МИС`; synced facts should now change the calculated awards and totals.

### Validation

Ran `npm run check` and `npm test`. Both passed. Added and passed `administrator payroll uses MIS facts when they are available`.

## 2026-07-17 - Administrator payroll sync from MIS facts

### What changed

- Added a `Обновить из МИС` button to `Администраторы -> Расчет ЗП`.
- Added public module contracts so administrators can request period synchronization and payroll facts without direct SQL access to visits or finances tables.
- The payroll sync loads visits and finances for the selected month, maps administrator staff to Renovatio user ids, attributes visits by `original_author_id` with fallback to `author_id`, and writes calculated facts into payroll inputs.
- The payroll input update fills `paidVisits` from paid appointment count and `labRevenue` from total paid amount for the administrator's attributed visits.
- The payroll table now shows MIS facts next to KPI values: total visits, completed visits, paid visits, and paid amount.

### Why it changed

Administrator salary calculation should use MIS facts instead of manual visit/payment entry. The existing reliable attribution path is staff employee link -> Renovatio user id -> visit author id -> appointment id -> invoice/payment totals.

### Database impact

No schema migration. Existing payroll input rows are updated when the sync button is used.

### Operational impact

Restart the server after pulling. Before payroll sync, ensure employees are linked to Renovatio users in `Настройки -> Сотрудники`. Open `Администраторы -> Расчет ЗП`, choose the month, then click `Обновить из МИС`.

### Validation

Ran `npm run check` and `npm test`. Both passed. Verified on local cached July 2026 data that staff linked to Renovatio ids receive visit/payment fact rows.

## 2026-07-17 - Visit payment status from finance cache

### What changed

- Added a public `finances.appointmentSummaries` contract that returns invoice and payment totals by Renovatio `appointment_id`.
- The visits module now depends on finances and enriches each listed visit with billed amount, paid amount, debt, payment count, invoice numbers, and a deep link to the finance screen.
- The visits table now shows a payment marker: visit amount, billed amount, paid amount, debt/paid status, and a link to matching finance records.
- The application shell now preserves query parameters during in-app navigation, so module links such as `/finances?source=invoices&appointmentId=...` work.
- The finance module initializes filters from URL query parameters.

### Why it changed

Operators need to see whether a visit has invoices and payments without manually comparing MIS screens. The reliable local chain is `visit.appointment_id -> finances_invoices.appointment_id -> finances_payments.invoice_number`.

### Database impact

No schema migration. This uses the existing visits and finances caches.

### Operational impact

Restart the server after pulling. To see payment markers, synchronize the relevant period in both `Визиты` and `Финансы`.

### Validation

Ran `npm run check` and `npm test`. Both passed. Verified locally that visit `40009053` links to invoice `5272`, billed 6,430 RUB, paid 6,430 RUB, debt 0.

## 2026-07-17 - Finances module and v2 visit enrichment

### What changed

- Added a standalone `finances` module with navigation, permissions, API routes, SQLite migration, service/repository layers, client screen, and styles.
- Added local caches for Renovatio payments, invoices, invoice services, payment summaries, and finance sync runs.
- Finance synchronization loads `getPayments`, `getInvoices`, `getPaymentsSummary`, and `/v2/getInvoiceServices`.
- Finance records store structured fields for filters plus complete raw Renovatio JSON.
- Added finance filters for month, date range, source type, clinic, patient, invoice number, appointment id, author, invoice status, operation type, income type, free text, and row limit.
- Added v2 enrichment to the visits module. Appointment sync now calls the current `getAppointments` for patient/doctor/clinic names and services, then calls `/v2/getAppointments` for additional technical fields.
- Visits now store `date_completed`, `wait_user_id`, `cancellation_reason_id`, `schedule_category_id`, visit `number`, `is_queue`, `utm_*`, and full `raw_v2_json`.

### Why it changed

Payroll and analytics need reliable local financial facts, not repeated API calls. Renovatio's current and v2 appointment methods expose different parts of the visit, so keeping both gives the richest local record.

### Database impact

Finances migration 1 creates `finances_payments`, `finances_invoices`, `finances_invoice_services`, `finances_payment_summaries`, and `finances_sync_runs`.

Visits migration 2 adds v2 enrichment columns and indexes to `visits_appointments`.

### Operational impact

Restart the server after pulling so both migrations apply. Open `Финансы`, choose a period, and click `Синхронизировать`. Open `Визиты` and resync a period to populate v2 enrichment fields for existing cached visits.

### Validation

Ran `npm run check` and `npm test`. Both passed. Test sync for July 1, 2026 saved 30 payments, 30 invoices, 59 invoice service rows, and 2 payment summaries.

### API findings

Current `getAppointments` returns patient/doctor/clinic display fields and appointment services. `/v2/getAppointments` returns extra operational fields such as completion date, wait user, cancellation reason, schedule category, visit number, queue flag, and UTM fields, but does not return the same rich display/service payload in the tested response. Finance invoice services are available through `/v2/getInvoiceServices`; the non-v2 path returned `Method not found`.

## 2026-07-17 - Visits module and Renovatio appointment cache

### What changed

- Added a standalone `visits` module with its own navigation item, permissions, API routes, SQLite migration, repository, service, client screen, and styles.
- Added persistent caching for Renovatio `getAppointments` data in `visits_appointments`.
- The appointment cache stores structured filter fields plus the full raw Renovatio JSON response, including patient data, services, status fields, author ids, movement/cancellation fields, and appointment flags.
- Added a dense visits screen with filters for month, date range, status, status id, clinic, doctor, author, original author, cancellation user, patient, phone, room, channel, source, visit type, first visit, outside visit, telemedicine, prof visit, amount range, invoice number, service text, free text, and row limit.
- Added per-visit detail expansion that shows key structured fields and the complete raw Renovatio appointment payload.
- Added a finance probe action for `getPayments` and `getInvoices` that returns redacted field/type samples without storing financial records yet.
- Extended the Renovatio module with a protected public API request operation for selected read-only methods used by dependent modules.

### Why it changed

Appointments are a reusable operational data source and need their own module before administrator payroll can rely on MIS facts. Keeping visits in a dedicated cache prevents repeated calls to Renovatio and gives future payroll, analytics, and finance modules a stable local source.

### Database impact

Visits migration 1 creates `visits_appointments` and `visits_sync_runs`. Runtime databases apply this migration automatically on server restart. The cache is populated by manual synchronization from the `Визиты` screen.

### Operational impact

Restart the server after pulling. Open `Визиты`, choose a month or date range, and click `Синхронизировать`. A valid Renovatio API key must already be saved in `Интеграция с МИС`.

### Validation

Ran `npm run check` and `npm test`. Both passed. Also loaded July 2026 visits from Renovatio into the local runtime cache: 733 appointments were saved.

### Finance findings

For July 1, 2026, `getPayments` returned 30 payment rows with `invoice_number`, `value`, payment type, patient id, clinic id, and author id. `getInvoices` returned 28 invoice rows and includes a direct `appointment_id`, making it the best first bridge between visit and invoice/payment data. `getInvoiceServices` and `getAppointmentServices` also expose `appointment_id` for later detailed reconciliation.

## 2026-07-17 - Renovatio links in administrator profiles

### What changed

- The administrators module now declares a dependency on the standalone `renovatio` module.
- Added a public Renovatio service for reading employee-to-Renovatio links by employee profile id.
- The `Администраторы -> Администраторы` card now displays `ID МИС` from the shared employee link instead of relying on a manually edited copy.
- Probed the live Renovatio `getAppointments` method for July 2026 without storing patient data; the response included appointment ids, dates, statuses, clinic/doctor/patient fields, `author_id`, `original_author_id`, `sum_value`, and service arrays.

### Why it changed

MIS user mapping should be defined once in `Настройки -> Сотрудники` and then reused by payroll, scheduling, and future analytics. Appointment analytics needs to be based on Renovatio visit data rather than manual KPI entry.

### Database impact

No schema migration. Existing `renovatio_users` and `renovatio_employee_links` tables remain the source of truth for MIS users and employee mapping.

### Operational impact

Restart the server after pulling. Existing employee-to-Renovatio links will automatically appear in administrator profiles.

### Validation

Run `npm run check` and `npm test`.

## 2026-07-17 - Separate Renovatio integration module

### What changed

- Removed Renovatio settings and UI from the administrators module.
- Added a standalone `renovatio` module with its own permissions, settings screen, API client, local user cache, audit records, and synchronization event.
- Implemented `POST` requests to the documented Renovatio `getUsers` endpoint using `application/x-www-form-urlencoded` and the required `api_key` field.
- Added manual employee-to-Renovatio-user linking through dropdowns in `Настройки -> Сотрудники`.
- API keys remain server-side and are returned to the browser only as a masked status.

### Why it changed

MIS integration is a platform-level capability and should not belong to administrator payroll or scheduling. Employee links also need to be reusable by future medical and financial modules.

### Database impact

Renovatio migration 1 creates `renovatio_settings`, `renovatio_users`, and `renovatio_employee_links`. The legacy `admin_mis_settings` table is retained for migration compatibility but is no longer used by the application.

### Operational impact

Restart the server, open `Интеграция с МИС`, save the API key, and run user synchronization. A real API call requires a valid Renovatio key.

### Validation

Run `npm run check` and `npm test`.

### Manual steps after pulling

1. Restart the server to apply the Renovatio migration.
2. Save connection settings and synchronize users.
3. Open `Настройки -> Сотрудники` and select a Renovatio user for each employee.

## 2026-07-17 - Employee profiles and administrator schedule automation

### What changed

- Added the core concept of an employee profile linked one-to-one to a platform user account.
- Added employee full name, birth date, employment start date, phone, and email fields.
- Added the `Сотрудники` tab to platform settings with create and edit flows.
- Added server validation, audit records, and an integration test for employee linkage.
- Added employee linkage status to the users table and highlighted accounts without an employee profile.
- Added a clear protected-password indicator; existing passwords remain non-recoverable because only secure hashes are stored.
- Updated the administrators module to display the linked employee full name instead of the platform user/profile label, with a fallback for accounts that are not linked yet.
- Added automatic administrator schedule generation using a continuous two-days-per-administrator rotation ordered by administrator number.
- Added month-boundary continuity based on the last assignments from the previous month.
- Added holiday/non-working day markers with per-day decisions to either pause and shift the rotation or consume the day without moving later assignments.
- Added persistent individual schedule colors for administrators, automatic distinct defaults, a color picker, and full calendar-day coloring.
- Changed holiday cells to a bright red treatment with a prominent `ПРАЗДНИК` label.
- Removing a holiday now automatically regenerates the month schedule and restores the continuous 2/2 rotation while respecting all remaining holidays.
- Automatic filling now adds short shifts specifically on Monday, Wednesday, and Saturday in addition to the full 2/2 rotation.
- Short shifts are placed on separate non-holiday days, never overlap the same employee's full shift, and are balanced by each administrator's current short-shift count.
- Partial weeks at month boundaries account for short shifts already stored in the neighboring month.
- Added persistent autofill settings for the number of consecutive full shifts, short-shift weekdays, and administrator rotation order.
- Added a settings dialog with live plain-language preview of the resulting schedule rule; the saved description is also shown above the calendar.
- Updated calendar proportions: a short-shift badge is visually shorter, and its color occupies one quarter of the day while a full shift receives the remaining three quarters.
- Short-shift badges are now always rendered at the bottom of a day card, and the proportional 3/4-to-1/4 background split uses the original diagonal direction.
- Aligned administrator display-name validation with the 200-character employee name limit so linked long names do not block color, status, or Renovatio updates.

### Why it changed

Authentication users and employee personnel records have different responsibilities, but administrators need to connect them in one settings workflow. The administrator schedule also needed repeatable month-to-month generation, holiday handling, short-shift rules, and a visually readable calendar.

### Database impact

Core migration 2 creates `platform_employee_profiles`. Each user account can be linked to no more than one employee profile.

Administrator migrations 2-4 create holiday and autofill settings storage and add persistent staff colors.

### Operational impact

Restart the local server once after pulling so the new core migration is applied.

### Validation

Run:

```powershell
npm run check
npm test
```

### Manual steps after pulling

1. Restart the server to apply all migrations.
2. Open `Настройки -> Сотрудники` and link existing user accounts to employee profiles.
3. Open `Администраторы -> График -> Настройки автозаполнения` and verify the desired rotation order.

## 2026-07-16 - Administrator management and payroll module

### What changed

- Added the `administrators` module.
- Added administrator staff profiles, monthly schedule calendar, payroll settings, KPI input, salary calculation, and Renovatio MIS settings.
- Added month calendar UI where each day can be assigned to one or more administrators with full or short shifts.
- Added payroll calculation based on the attached administrator salary policy:
  - full shift: 1000 RUB;
  - short shift: 500 RUB;
  - correspondence KPI: 0 / 2000 / 4000 RUB;
  - paid visits KPI: 0 / 2000 / 4000 RUB;
  - lab revenue KPI: 0 / 1500 / 3000 RUB;
  - perfect-work bonus: 5000 RUB.
- Added Renovatio MIS integration settings for API key, base URL, API version, and relevant method names.
- Added default clinic administrator users:
  - `1` / `1`
  - `2` / `1`
  - `3` / `1`
- Added a protected default super admin:
  - `админ` / `админ`
- Kept the previously created user:
  - `admin` / `SmartCenter2026`

### Why it changed

The platform needed a full operational module for managing the administrator role: scheduling work, entering KPI facts, calculating salary, and preparing for future MIS data synchronization.

### Database impact

New module migration creates:

- `admin_staff_profiles`
- `admin_schedule_shifts`
- `admin_payroll_month_settings`
- `admin_payroll_inputs`
- `admin_mis_settings`

The platform also now guarantees a default super admin on startup. If the `админ` account exists, startup resets it to active `admin` role and password `админ`.

### Operational impact

- Local server should run on `http://127.0.0.1:4280`.
- After pulling this change on another computer, start the server once so migrations and default users are applied to the existing local SQLite database.
- Runtime database files remain outside Git.

### Validation

Passed:

```powershell
npm run check
npm test
```

Current test count after this change: 9 passing tests.

### Manual steps after pulling

1. Run `git pull --ff-only`.
2. Run `npm run check`.
3. Run `npm test`.
4. Start server on port `4280`.
5. Login as `админ` / `админ`.
6. Open `Администраторы` and verify the module appears in navigation.

## 2026-07-16 - Continuous update workflow rule

### What changed

- Added `docs/UPDATE_WORKFLOW.md`.
- Established `docs/CHANGELOG.md` as the required project update journal.
- Added `CODEX_START_HERE.md` as the root-level context entry point for Codex on another computer.
- Added the rule that every meaningful change must update the changelog before merge.
- Added the rule that Codex must read the workflow and changelog before pulling, merging, or continuing work on another computer.

### Why it changed

Development will move between home and work computers. The project needs a repeatable process so code, database migrations, startup steps, credentials, and context are not lost between machines.

### Database impact

No database changes.

### Validation

To be validated together with this commit:

```powershell
npm run check
npm test
```

### Manual steps after pulling

Read `docs/UPDATE_WORKFLOW.md` and the newest entries in this file before continuing development.
## 2026-07-19 - Модуль «Справки» на основе SPRAVKI V2

### Что изменилось

- Логика отдельного приложения `V2` перенесена в автономный модуль платформы `spravki`.
- Добавлены клиники, услуги, заявки, серверные переходы статусов, расчеты с клиниками и касса/инкассация.
- Отдельная авторизация V2 заменена общей сессией и permissions платформы.
- Добавлены permissions `spravki.view`, `spravki.manage`, `spravki.finance`, `spravki.admin` и ссылка в настройках модулей.
- Добавлен встроенный интерфейс с экранами заявок, финансов, кассы и настроек.

### Влияние на базу

Миграция `spravki` версии 1 создает таблицы `spravki_clinics`, `spravki_services`, `spravki_clinic_services`, `spravki_requests`, `spravki_payments` и `spravki_cash_expenses`.

### Границы переноса

MAX-бот, invite-коды, отдельные login-страницы и файловые вложения V2 пока не включены: для них нужен следующий адаптер транспорта и безопасное файловое хранилище платформы. Offline-idempotency сохранена через `local_id`.

### Проверка

```powershell
npm run check
npm test
```
# 2026-07-26

- Добавлен модуль «Медсёстры»: независимый справочник сотрудников, электронный график процедурного кабинета 2/2 и ручное усиление приходящими медсёстрами.
- Реализован расчёт зарплаты из смен по 4 000 ₽, четырёх видов манипуляций по 50 ₽ и почасового ассистирования стоматологам.
- Учтены штатная и приходящая ставки, совмещение с процедурным кабинетом, половинная ставка второго кабинета и 0,2 часа обработки инструментов.
- Добавлена интеграция с визитами МИС для определения манипуляций и фактического рабочего интервала стоматолога.
- Вкладка «Стоматологи» переведена из списка в месячный календарь с кликабельными карточками приёмов и назначений ассистентов.
- В справочнике медсестёр порядок цикла 2/2 переименован в понятные позиции «первая/вторая»; добавлено пояснение и автоматическая перестановка без изменения уже сохранённого графика.
- Назначение ассистентов на вкладке «Стоматологи» перенесено в окно выбранного дня: все врачи дня и списки медсестёр редактируются вместе.
- Исправлена изоляция стилей окна назначений: форма теперь всегда открывается поверх календаря, а повторный клик не добавляет формы внизу страницы.
- Справочник медсестёр получил единое сохранение, интерактивную перестановку цикла 2/2 и явные подсказки о недоступности ротации для приходящих или неактивных сотрудников.
- В назначении стоматологического ассистента доступны только активные сотрудники справочника.
- График медсестёр продолжает цикл 2/2 с предыдущего месяца и не создаёт четыре смены подряд на границе месяцев.
- В дне процедурного кабинета разрешена одна медсестра либо передача смены между двумя с указанием времени; оплата 4 000 ₽ делится пропорционально часам.
- Передачу смены теперь можно явно добавить и убрать: при одной выбранной медсестре время скрыто и автоматически применяется полная смена 07:00–19:00.
- В график медсестёр добавлены выходные дни с выбором: смещать цикл 2/2 или сохранить прежние позиции смен; после выбора месяц пересчитывается автоматически.
- Исправлен разбор времени визитов Renovatio в формате `ДД.ММ.ГГГГ ЧЧ:ММ`; календарь стоматологов снова показывает интервал и вычисленные часы.
- Полная или половинная ставка стоматологического кабинета определяется автоматически: для одной медсестры первый врач оплачивается полностью, последующие — наполовину; совмещение с процедурным даёт 200/100 ₽ в час.
- Добавлена вкладка «Сравнение с идеалом»: текущее месячное расписание сопоставляется с оптимальным распределением активных медсестёр, максимизирующим общий фонд зарплаты без изменения визитов и процедурного графика.

# 2026-08-07 — Рентабельность врачей

- Добавлен модуль «Рентабельность врачей» с календарями по месяцам для выбранного периода.
- В настройках модуля можно включать врачей в отчёт и задавать каждому индивидуальный процент от оплаченной суммы услуг.
- Карточка дня показывает приёмы выбранных врачей, оплаченный чек, время визита и финансовый результат клиники.
- В расчёт включены фактические затраты на медсестёр из существующего модуля: процедурные смены, манипуляции и стоматологическое ассистирование.
- Для периода длиннее месяца календари располагаются последовательно от старого месяца к новому; даты вне периода отображаются серыми и недоступны.
- Миграция `doctor_profitability` версии 1 создаёт собственный справочник настроек врачей и процентов.
- Выбор отображаемых врачей перенесён из настроек непосредственно на вкладку календаря.
- На календаре добавлены независимые флажки учёта затрат процедурного кабинета (включая манипуляции) и медсестёр-ассистентов; итоги пересчитываются сразу.
- Во вкладке настроек оставлены только процентные ставки врачей.

Проверка: `npm run check` пройдена; интеграционные проверки платформы пройдены после обновления ожидаемого числа миграций.
## 2026-08-07 - Заявки на справки из МИС и ролевой маршрут

### Что изменилось

- Модуль `spravki` получает визиты только врача МИС `01 Лаборатория` (`doctor_id=45317`) через публичный сервис модуля `visits`.
- В заявки импортируются услуги с артикулами `ВУ_1`, `ВУ_2`, `МКС_1`, `МКС_2`; повторная синхронизация защищена уникальной связкой визит + услуга МИС.
- Добавлена ручная кнопка `Обновить из МИС` и фоновая проверка раз в 10 минут.
- Добавлен маршрут статусов: ресепшен -> главный врач -> справка готова -> выдана пациенту, а также возврат на доработку и отмена.
- В карточке заявки доступны категории водительских прав и защищенная загрузка сканов паспорта, регистрации, СНИЛС, старых прав, анализов при лишении и других документов.
- Добавлены счетчики очередей и выделенный счетчик готовых справок.
- Добавлены permissions `spravki.reception`, `spravki.doctor`, `spravki.administrator`, `spravki.sync`.
- Созданы ограниченные роли `spravki_chief_doctor` и `spravki_administrator`, а также пользователи `главный врач`, `админ1`, `админ2`, `админ3`.

### Влияние на базу

Миграция `spravki` версии 2 добавляет внешние идентификаторы МИС, данные пациента, рабочий статус, категории, контроль версий, документы, историю действий и состояние синхронизации.

### Проверка

- `npm run check`.
- Полный набор `npm test`.
- Проверка входа под всеми четырьмя новыми учетными записями и состава их permissions.

### Резервная копия

Перед миграцией рабочей локальной базы создана копия `runtime/backups/smart-cli-2026-08-07T12-13-49-889Z.sqlite`.
