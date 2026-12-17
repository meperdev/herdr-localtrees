# Changelog

## 1.1.0 — 2026-12-17

- **Remove project** action in the detail header with an inline confirmation
  banner: stops the project's running services, keeps a timestamped backup, and
  deletes `~/.config/localtrees/<project>.json` without touching source folders.
- Resizable console/logs panel: opens at 340 px (up from 226 px), drag the top
  divider to adjust between 140 and 900 px, and the chosen height is remembered.

## 1.0.0 — 2026-12-17

First public release.

- Native Herdr App dialog panel for LocalTrees: worktree navigator grouped by
  project with search, keyboard navigation, follow-active-space toggle,
  remembered selection/collapsed groups.
- Services with state, public URLs, copy/open, start-one, logs (process logs
  auto-refreshed; Docker Compose logs via `docker logs --tail 200`), and
  Start stack / Stop actions.
- Declared tasks as daemon jobs: live output, cancel, exit statuses, truncation
  notice, and persisted job/output that reconnects across panel closes.
- Persistent action-error banner with Retry/Dismiss; missing-directory detection
  with Locate folder (updates project config with backup), Create folder, Open
  repo and copy-path actions.
- Offline state with Start daemon/Retry.
- Status-row launcher copy with live status dot/tooltip, click to toggle.
- `Alt+Shift+S` global shortcut, Escape clears filter before closing, palette
  entry `LocalTrees`.
- One-command installer/uninstaller that copies the mod, merges keys without
  overwriting conflicts, adds the launcher block to personal layouts, backs up
  replaced files, and validates with `herdr-app check`.
