# Change log

This file is the shared memory of the project. Codex must read it before pulling, merging, or starting work on another computer.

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
