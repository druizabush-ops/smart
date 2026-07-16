# Change log

This file is the shared memory of the project. Codex must read it before pulling, merging, or starting work on another computer.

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
