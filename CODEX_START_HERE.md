# Codex start here

Before pulling, merging, or continuing work on another computer, read these files in order:

1. `docs/UPDATE_WORKFLOW.md`
2. `docs/CHANGELOG.md`
3. `docs/PROJECT_RULES.md`
4. `docs/SQLITE_DATA_RULES.md`

Then run:

```powershell
git status -sb
npm run check
npm test
```

The default local server port is `4280`.

Every meaningful change must update `docs/CHANGELOG.md` before commit or merge to `main`.
