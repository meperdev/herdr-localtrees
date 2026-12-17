# LocalTrees for Herdr

A native Herdr App mod for [LocalTrees](https://github.com/meperdev/localtrees): local dev stacks and parallel git worktrees, controlled from a polished panel inside Herdr instead of another terminal.

![LocalTrees panel in Herdr](localtrees/preview.png)

LocalTrees gives every worktree a stable `*.localhost` hostname. This mod shows the declared projects and worktrees, each service's state and URL, and each project's tasks. It can start and stop stacks, run and cancel tasks with live output, read process and Docker logs, and repair project paths whose directory is missing — all from one dialog.

## What it does

- **Panel** (`Alt+Shift+S`, command palette → **LocalTrees**, or the status-row tree icon when the layout has one):
  - Worktree navigator grouped by project, with instant filter, `↑`/`↓` navigation, `Enter`, and a follow-active-space toggle.
  - Worktree detail: branch, path, primary URL with copy/open, **Start stack** / **Stop**, **Remove project**, and problem / action-error banners with Retry.
  - Services: live state (`Running`, `Starting`, `Stopped`, `Exited`, `External`, `Declared`), public URL, start-one, logs and open-in-browser actions.
  - Tasks: run declared tasks as daemon jobs with live output, **Cancel**, exit status, truncation notice, and `Run again`. The last task's job, state and output are remembered across panel closes and app restarts; a re-opened panel reconnects to a still-running task.
  - Console: process logs (auto-refreshed) or Docker Compose logs (`docker logs --tail 200`, manual refresh), plus task output; copy and close. It opens at 340 px and the divider above it can be dragged to resize it between 140 and 900 px; the height is remembered.
  - Missing directories: **Locate folder…** (native folder picker; updates the project's `dir` in `~/.config/localtrees/<project>.json` with a backup), **Create folder**, **Open repo**, and **Copy path**.
  - Remove project: asks for confirmation in a banner, stops the project's running services, keeps a `.bak-<timestamp>` copy, and deletes `~/.config/localtrees/<project>.json`. Source folders are never touched.
  - Offline state with **Start daemon** and **Retry**; route/config problem banner; loading and empty states.
- **Launcher**: a 26 px tree mark for a status row. A semantic dot shows running (done), starting (working), partial failure/config problems (blocked), or idle/offline (dim). Its tooltip summarizes running/starting/exited/config problems/worktrees. Clicking toggles the panel (`mod.open`); it highlights while the panel is open.

The panel is keyboard-friendly: `↑`/`↓` move through visible worktrees and scroll them into view, typing filters, `Enter` selects the first match when the current selection is filtered out, and `Esc` clears the filter first and closes the panel on the second press. The selected worktree, collapsed groups and follow preference are persisted in `localStorage`.

## Requirements

- **Herdr App** 0.1.15 or newer.
- **LocalTrees** installed and working: CLI `localtrees` on `PATH` or at `~/.local/bin/localtrees` (the mod falls back to that path), and its daemon. See [meperdev/localtrees](https://github.com/meperdev/localtrees). The mod uses the daemon HTTP API at `http://localtrees.localhost:<port>` (port from `~/.local/state/localtrees/settings.json`, default 7080) and runs `localtrees` for start/stop/daemon actions.
- **python3** for the installer only.
- Linux, macOS or WSL2 (whatever LocalTrees itself supports). Docker is optional and only used for Compose service logs.

## Install

From GitHub:

```sh
curl -fsSL https://raw.githubusercontent.com/meperdev/herdr-localtrees/main/install.sh | sh
```

From a checkout:

```sh
sh install.sh
```

What the installer does:

1. Copies `localtrees/mods/localtrees/` into `~/.config/herdr-app/mods/localtrees/` (backing up any existing copy).
2. Runs `herdr-app check` on the installed mod.
3. Merges `localtrees/keys.json` into `~/.config/herdr-app/keys.json`, adding missing keys and never replacing a key that already has a different binding.
4. Adds the launcher block to the active personal layout when it can:
   - a `status-row`/`status-bar` row: appends the launcher block;
   - a bottom single `status` block (`gentle-status` or `workspace-status`): wraps it in a 28 px row with the launcher on the right;
   - an old `localtrees-launcher` block is migrated to the `localtrees` mod with `props.role = "launcher"`.
   Shipped layouts (`main`, `terminals`, `win98`) are never edited. If no status row exists, the shortcut and palette still work; the installer prints the block to add to a personal layout. When the edited layout is the one shown in a running Herdr window, the installer also reloads it with `layout.set`, so a later layout command from another mod cannot save a stale tree over the new launcher.
5. Backs up every replaced file under `~/.config/herdr-app/.localtrees-install/backups/<timestamp>/`.

Options and environment variables:

```sh
sh install.sh --layout my-layout      # edit this personal layout instead of the active one
HERDR_APP_HOME=/path sh install.sh    # alternate Herdr folder
HERDR_APP_BIN=/path/herdr-app sh install.sh
LOCALTREES_HERDR_REPO=owner/repo LOCALTREES_HERDR_REF=main sh install.sh
```

## Use

- Open / close the panel with `Alt+Shift+S`, the command palette's **LocalTrees** entry, the tree icon in a status row, or `Esc` / the top-bar X.
- The panel opens on the worktree of the active Herdr space when there is one; otherwise it remembers the last selected worktree. The crosshair button in the sidebar footer toggles **follow active space**.
- `Start stack` runs `localtrees up --path <dir> --wait 1`; `Stop` runs `localtrees down --path <dir>`. Starting one service runs `localtrees up --path <dir> --wait 1 --service <id>`.
- Tasks run as daemon jobs (`POST /api/task` then `GET /api/task/status`), show output while running, and can be canceled with `POST /api/task/cancel`. Output keeps the daemon's last 64 KB. Closing the console or the panel does not cancel a task; the next open reconnects and selects its worktree.
- **Remove project** opens a confirmation banner. Confirming runs `localtrees down --path <dir>` for every existing worktree of the project, writes a timestamped `.bak` copy of the project config, then deletes `~/.config/localtrees/<project>.json`. The source folders and git worktrees stay untouched; `Esc` cancels the confirmation first.
- Copying a URL, config path, missing path or console output shows a toast and a check icon.
- Hover any icon button for its tooltip.

### Keys installed

| Section | Key | Action |
| --- | --- | --- |
| `global` | `alt-shift-s` | `mod.open:localtrees` (open/close the panel) |
| `mod:localtrees` | `escape` | `localtrees.escape` (clear filter, then close) |
| `mod:localtrees > Input` | `escape` | `localtrees.escape` |

The installer only adds these when the key or section is free; conflicting bindings are left alone and reported. The `Esc` behavior needs these bindings, because Herdr's dialog layer would otherwise close the overlay before the mod can clear the filter.

## Troubleshooting

- **“LocalTrees daemon is offline”**: the daemon at `http://localtrees.localhost:<port>` did not answer. Use **Start daemon** (runs `localtrees routes --json`) or **Retry**.
- **Docker logs**: only available once the Compose container exists; use the console's refresh button after starting the stack. Process services auto-refresh their logs.
- **Missing project directory**: use **Locate folder…** to point the project at the right folder; the config JSON is backed up first. **Create folder** creates the configured path empty. If only a worktree/subfolder is missing while the repo exists, **Open repo** opens the repo and the banner suggests recreating the worktree from git.
- **Remove a project**: use **Remove project** in the detail header and confirm. It removes the LocalTrees declaration, stops its services and keeps a `.bak-<timestamp>` next to the deleted config; delete that backup manually if you no longer need it.
- **No tree icon**: the active layout may be shipped or have no status row. Use `Alt+Shift+S` or the palette, or add the block from the installer's message to a personal layout's status row.

## Uninstall

```sh
sh install.sh uninstall
# or from GitHub:
curl -fsSL https://raw.githubusercontent.com/meperdev/herdr-localtrees/main/install.sh | sh -s -- uninstall
```

Uninstall moves the mod folder to the backup directory, removes LocalTrees launcher blocks from layouts, restores wrapped status blocks to a single block where they are left alone, and removes only the keys whose values match the ones installed. Backups stay under `~/.config/herdr-app/.localtrees-install/backups/`.

## Development

There is no build step; the mod is plain JavaScript using Herdr's `gpui-kit`/`gpui-base` and the `herdr` host module.

```sh
herdr-app check localtrees/mods/localtrees
```

To try a local change, copy the folder into `~/.config/herdr-app/mods/localtrees/` (Herdr reloads mods live) and open it with `Alt+Shift+S` or `herdr-app do mod.open --name localtrees`.

See [`localtrees/RECIPE.md`](localtrees/RECIPE.md) for the complete build brief and behavior contract, and [`PUBLISHING.md`](PUBLISHING.md) for release steps.

## License

MIT — see [LICENSE](LICENSE).
