# Update workflow

Status: mandatory project rule.

This document defines how development moves between computers and how Codex must restore context before changing or pulling code.

## Golden rule

Before any pull, merge, release, or new feature work, Codex must read:

1. `docs/UPDATE_WORKFLOW.md`
2. `docs/CHANGELOG.md`
3. `docs/PROJECT_RULES.md`
4. `docs/SQLITE_DATA_RULES.md`

If the user asks to continue work on another computer, Codex must first summarize the latest entries from `docs/CHANGELOG.md`, then run `git status -sb`, then only after that pull or merge.

## Development loop

Use the same loop for home and work computers.

1. Start a task from the current `main`.
2. Read the update workflow and changelog.
3. Pull the latest code from Git.
4. Run `npm run check` and `npm test` before making risky changes.
5. Implement the change.
6. Update `docs/CHANGELOG.md` before commit.
7. Describe what changed, why it changed, database/migration impact, operational steps, and validation.
8. Run `npm run check` and `npm test`.
9. Commit the code and changelog together.
10. Push and merge to `main`.
11. On the other computer, pull `main`, read the latest changelog entry, run migrations by starting the app, then continue.

## Changelog requirement

Every meaningful change must add a dated entry to `docs/CHANGELOG.md`.

Each entry must include:

- date and short title;
- what changed;
- why it changed;
- database or migration impact;
- default users, credentials, settings, or ports affected;
- validation commands and result;
- manual steps needed after pulling.

Small typo-only changes may be grouped, but any change that affects behavior, data, permissions, startup, modules, or UI must be logged.

## Pulling on another computer

Use this sequence:

```powershell
git status -sb
git fetch --all --prune
git pull --ff-only
npm run check
npm test
$env:SMART_PORT='4280'
npm start
```

If `git pull --ff-only` fails, stop and inspect the local changes. Do not overwrite local work.

## Database rule

The SQLite runtime database is not stored in Git.

Code changes must be transferred through Git. Runtime data must be transferred only through explicit backup/restore or approved import/export flow.

When code adds migrations, the destination computer applies them by starting the application against its own existing `runtime/smart.sqlite`.

## Server rule

The default local development port is `4280`.

Before restarting after updates:

1. stop the existing project process on `4280`;
2. start the server with `SMART_PORT=4280`;
3. verify `http://127.0.0.1:4280/api/health`.

## Merge rule

Before merging to `main`, the PR or commit must mention:

- the changelog entry that describes the work;
- test results;
- migration impact;
- whether a server restart is required.

Do not merge feature code into `main` without updating `docs/CHANGELOG.md`.
