---
name: release-changelog
description: >-
  Use when preparing a release, updating changelog.json, bumping the app version in package.json,
  or deciding whether changes require a PATCH, MINOR, or MAJOR version bump for IsThisOurJukebox V2
  so connected office browsers automatically reload with the new build.
---

# Release Changelog & Version Bump

Determine the right Semantic Versioning (`MAJOR.MINOR.PATCH`) bump from the actual scope of changes, prepend a release entry to `changelog.json`, bump `package.json`, and rebuild the embedded manifest so connected office clients auto-reload without mismatches.

## 1. Inspect Scope & Recommend Version

Before editing any version file, inspect the current state:
1. Read `version` in `package.json` and the top entry in `changelog.json`.
2. Inspect pending or recent changes (`git status`, `git diff`, or `git log -n 10 --oneline`) to classify scope:

| Scope | SemVer Bump | Criteria |
|---|---|---|
| **Small** | **PATCH** (`x.y.Z`) | Bug fixes, UI polish, copy/typo fixes, CSS adjustments, test updates, or minor internal refactors with no new user-facing feature or breaking contract. |
| **Medium / Large** | **MINOR** (`x.Y.0`) | New user-facing features, new tabs/panels/minigames/endpoints, backward-compatible SQLite table additions, or substantial workflow upgrades (e.g., `2.0.0` -> `2.1.0`). |
| **Breaking / Overhaul** | **MAJOR** (`X.0.0`) | Breaking WebSocket or REST API changes, incompatible SQLite schema migrations, or full architectural/UI overhauls. |

State the recommended version number and a concise 1-sentence reason tied to the observed changes. If the change sits on the boundary (for example, several large features that might warrant `MAJOR` vs `MINOR`), ask the user to confirm before writing.

## 2. Prepend Entry to `changelog.json`

Add a new object at index `0` (newest-first) of `changelog.json` matching the project schema:

```json
{
  "version": "<MAJOR.MINOR.PATCH>",
  "date": "<YYYY-MM-DD>",
  "title": "<Concise release headline>",
  "summary": "<1-2 sentence coworker-friendly summary>",
  "highlights": [
    { "category": "feature" | "improvement" | "fix", "text": "<Clear user-facing note>" }
  ]
}
```

Guidelines:
- Keep highlights concise, accurate to actual changes, and written in natural conversational English for coworkers and the Host.
- Use `"feature"` for new capabilities, `"improvement"` for enhancements/polish, and `"fix"` for bug fixes.

## 3. Bump `package.json` & Rebuild Embedded Assets

1. Update `"version"` in root `package.json` to match `changelog.json[0].version` exactly.
2. Regenerate the frontend bundle (`dist/version.json`), embedded manifest (`backend/src/embedded.ts`), and verify alignment (PowerShell syntax):

```powershell
bun run build:frontend; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; bun manifest; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; bun run typecheck
```

3. Run the version & manifest alignment test from `backend/`:

```powershell
Push-Location backend; bun test src/versionUpdater.test.ts; Pop-Location
```

4. Confirm `backend/src/embedded.ts` exports the matching `APP_VERSION`, `BUILD_ID`, and `CHANGELOG_ENTRIES`, and remind the user to restart the server (or run `bun run package` if distributing a compiled binary) so connected office browsers detect the new build and reload automatically.
