# LocalTrees for Herdr

A native control panel for [LocalTrees](https://github.com/meperdev/localtrees) inside Herdr App: declared projects and parallel git worktrees on the left, the selected worktree's services, public URLs, tasks and live console on the right, plus a status-row launcher icon that toggles the panel.

![LocalTrees](preview.png)

## What you see

The mod is one dialog overlay plus an optional status-row launcher. All colors are theme tokens; the only fixed colors are inside the LocalTrees brand mark (`logo.svg`: `#0f1a15` rounded square, `#8ce0b0` tree strokes, `#e8fff2` dots). Body text is 12.5 px.

### Top bar (54 px, bottom border)

Left: the 28 px LocalTrees logo (`logo.svg`, rounded 8), **LocalTrees** (13.5 px semibold) and **Local dev stacks** (11 px, `dim`).
Right: a 26 px endpoint chip (`localtrees.localhost:7080`, mono 11 px, 6 px status dot: `done` online / `ansi1` offline / `dim` loading, rounded 7, `surface` background, hairline border), a refresh icon button (spinning spinner while polling), a dashboard button (opens the web dashboard; disabled offline), and an X close button when the mod is an overlay.

### States without a project

- **Loading**: spinner (22 px, `muted`) and `Connecting to LocalTrees…`.
- **Daemon offline**: centered 46 px logo (rounded 12), **LocalTrees daemon is offline** (16 px semibold), one line of guidance, the fetch error in mono 11 px `dim` (max 440 px), and buttons **Start daemon** (primary, play icon) and **Retry** (secondary).
- **No declared projects**: centered logo, **No declared projects**, guidance for `~/.config/localtrees`, and up to three config problems if present.

### Sidebar (268 px, `chrome` background, right border)

- Search field: 30 px high, 8 px corners, `surface` background, hairline border, search icon, `Filter worktrees` input, clear X (22 px) when non-empty.
- Scroll list:
  - Project headers: 30 px rows; chevron 12 px, project name 11.5 px medium `muted`, right count 11 px `dim` (matching worktrees while filtering, else the project's worktree count).
  - A project with exactly one worktree is a leaf row (32 px, text 12.5 px) with the project name and a `up/total` service count; it selects on click and has no chevron.
  - Multi-worktree projects show 32 px worktree rows (pl 22, pr 14): a 6 px slot holding a 5 px accent dot for the active Herdr space, the worktree tag (`main` when untagged; 12.5 px, medium when selected or current), and `up/total` (11 px) colored by the worktree's state (blocked if any `exited`, working if `starting`, done if `up`/`external`, else dim).
  - Selected rows use `selected`; rows hover `hover`; missing-directory rows show an 11 px `blocked` alert triangle before the count.
- Footer (36 px, top border): `N worktrees · M projects` (11 px `dim`) and the follow button (24 px square, crosshair icon 13 px; highlighted when following the active Herdr space).

### Detail header and banners

- Header px 20 / pt 16 / pb 12: project name (19 px semibold, truncated), optional worktree tag chip (h 20, px 7, rounded 5, mono 10.5) and **Current space** chip (accent dot + 10.5 px accent text). Second line: branch icon + branch (11.5 px `muted`), a 3 px separator dot, and the path (mono 11 px `dim`, truncated, tooltip full path).
- Right actions: **Start stack** (primary, play icon, sparkle-free 30 px button; disabled dim with explanation when the project directory is missing) when no service is `up`/`starting`, or **Stop** (secondary, stop square icon) when one is.
- Banners span the content width with 20 px side margins, rounded 8, 10×8 padding, 14 px alert icon, 12 px medium title and 11.5 px body line-height 1.4, then actions on the right:
  - **Missing directory** (`blocked` tint and border): when the configured repo is missing, title `Project directory is missing` and buttons **Locate folder…**, **Create folder** (only when the configured root is the missing path) and a copy-config-path icon; when the repo exists but a worktree/subfolder is missing, `Worktree folder is missing` or `Project folder is missing`, **Open repo**, and copy-missing-path.
  - **Config/route problems** (`blocked` tint): `N config problem(s)` plus the first lines joined with `·`.
  - **Action error** (`ansi1` tint): title by action (`Could not start the stack`, `Could not stop the stack`, `Could not start <service>`, `Could not run the task`), 260-character message (tooltip full), **Retry** and dismiss X.

### Scrollable detail

- **URL bar**: 40 px, rounded 9, `surface`, hairline border; link icon 14 px; primary URL in mono 12 px (click copies; tooltip says so); when there is no URL the dim text `No public URL — start the stack to publish it`. When live: copy icon (26 px; check icon `done` for 1.3 s and toast) and a primary **Open** button (30 px, external-link icon).
- **Services**: section header 20 px (title 12 px medium, right meta 11 px `dim`: `N of M running` plus `· starting`). Card rounded 10, `surface`, hairline border, hairline dividers. Rows min-height 52 px, px 12, py 8, gap 10:
  - 14 px indicator slot: 7 px status dot, or a 13 px spinning spinner for `starting`.
  - Label 13 px medium and service id mono 10.5 px `dim`; second line is the public URL mono 11.5 px `muted` (click copies, tooltip `Click to copy URL`) when present.
  - Right: state word 11.5 px in its color (`Running` = done, `Starting` = working, `Stopped` = dim, `Exited` = blocked, `External` = accent, `Declared` = dim), then up to three 26 px icon buttons: start-only play (only `managed` services in `down`/`exited`; disabled while the stack is busy, missing or already starting), terminal (view/hide logs for managed services; highlighted when open), external-link (open in browser when a URL exists).
- **Tasks** (only when declared): header with `N declared`. Card like services; rows min-height 50 px: label 13 px medium (`working` while running), optional result badge 10.5 px (`Done` done, `Failed · exit N` or `Canceled`/`Timed out`/`Failed` in the outcome color), and a mono 11 px meta line `id · cmd · needs …` (truncated, tooltip full). Right: terminal icon 26 px when this task is the tracked one (view progress/output; highlighted while its console is open) and a secondary 28 px **Run** / **Running** / **Run again** button (spinner while running; disabled for other tasks while one is running or the directory is missing).
- **Console** (226 px, pinned bottom, top border): header 34 px `chrome`: terminal icon 13 px, title `Logs · <label>` or `Task · <label>` (12 px medium), state text 10.5 px (running/canceling, `Exit 0` done, `Exit N` ansi1, `Canceled` blocked, `Timed out`/`Failed` ansi1) or `Unavailable` for logs errors; then: log refresh button (26 px, spinner while loading), **Cancel** button (h 26, stop icon, `Canceling` with spinner while canceling) for a running task, copy button (26 px; check icon `done` for 1.3 s), close X (26 px). Body scroll px 20 / py 10, `background`, lines in the terminal mono font at 11.5 px, line-height 1.5, `muted`, 1200-line display cap with an earlier-lines note. Empty/loading text: `Reading logs…`, `Running task…`, `Canceling task…`, `(no output)`, `No log output yet.` When the daemon truncated task output to its last 64 KB, a 10.5 px `dim` line says `Showing the last 64 KB of output.`

### Launcher (separate copy with props `{ "role": "launcher" }`, optional `"bar": true`)

A 26 px square centered in its block: 15 px monochrome tree icon (`mods/localtrees/launcher.svg`, tinted `muted`, `accent` and `selected` background while the panel is open, `foreground` on hover), and a 7 px semantic dot pinned top-right with a 1 px `chrome` ring. The dot is `done` when any service is running, `working` when any is starting, `blocked` when config/route problems exist or one worktree mixes running and exited services, and `dim` when idle or offline; no dot is drawn before the first poll. With `"bar": true` the root paints `chrome` with a top hairline border so it matches a wrapped status bar.

## How it behaves

- **Data**: `GET /api/instances` (full instance model: project, name, worktree, branch, dir, repo, services with id/label/managed/port/state/url/open, tasks with id/label/cmd/needs) and `GET /api/problems`. The panel polls every 3 s idle / 0.9 s while a stack action, starting service or running task is active; the launcher every 4 s (6 s offline) while the window is visible and active. Both read the port from `~/.local/state/localtrees/settings.json` (default 7080, port 80 omits `:80`). Base URL: `http://localtrees.localhost:<port>`.
- **Selection**: on first load with follow on, the worktree whose `dir` is the longest prefix of the active local space's folder is selected; otherwise the remembered worktree, then the first sorted worktree. `Current space` marks the active space's worktree. Follow toggling on selects the current space immediately. Selecting or clearing a filter expands the selected project.
- **Keyboard**: `↑`/`↓` move selection through visible worktrees with wraparound and scroll the row into view; typing filters; `Enter` (input submit) selects the first visible worktree only when the current selection is filtered out; `Esc` clears a non-empty filter first (keeping the overlay open and focusing the input) and closes the overlay on the next press. A 500 ms timer focuses the filter input when the window becomes active; init also focuses it immediately and at 250/700 ms. The dialog is auto-focused on open.
- **Start/Stop**: `localtrees up --path <dir> --wait 1 [--service <id>]` and `localtrees down --path <dir>`, spawned asynchronously with 180 s / 60 s timeouts. Buttons show spinners; errors become toasts and the persistent action-error banner for that worktree with **Retry**; starting a fresh action clears the banner. Missing-directory guard prevents the command and raises the banner instead. The CLI is `localtrees` from `PATH`, falling back to `~/.local/bin/localtrees`.
- **Tasks**: `POST /api/task` with `{path, id, wait_ms: 0}`, then `GET /api/task/status?job=<id>&wait_ms=1000` in a loop; partial output is rendered while running. Cancel sends `POST /api/task/cancel` `{job}`. All POSTs add `content-type: application/json`, `Origin: <base URL>` and `X-LocalTrees-CSRF: 1`. Outcome mapping: `running`, `done` + exit 0 → Done/Exit 0, `done` + exit N → Failed · exit N, `canceled`, `timeout`, client errors → Failed. Closing the console no longer blocks or cancels a task; the task row's terminal button reopens it while running or afterward. Task metadata and output are persisted and reloaded; a running task with a job id on reopen selects its worktree, opens the console and resumes polling. Losing the job (`unknown_job`) or five consecutive poll failures fails the task with an explanatory message.
- **Logs**: `GET /api/logs?path=&service=&lines=200` for process services, polled every 2 s while the console shows them. For Compose services (detected from `~/.config/localtrees/<project>.json` services with a non-empty `compose`), the mod runs `docker ps -a --filter label=com.docker.compose.project=localtrees-<project> --format '{{.Label "com.docker.compose.service"}}|{{.Names}}'`, matches the row by compose service name (or the only row), and runs `docker logs --tail 200 <container>`; auto-refresh is skipped for Docker logs and the refresh button re-runs it. No container → `No container has been created for this compose service yet. Start the stack or the service first.` Docker stdout/stderr are joined; ANSI is stripped.
- **Missing directories**: a throttled (8 s) batched `sh -c` runs `[ -d "$d" ]` for every instance's `dir` and `repo`; both sets are compared. Repo missing: **Locate folder…** calls `pickFolder`, reads `~/.config/localtrees/<project>.json`, writes a `.bak-<timestamp>` backup, rewrites `dir` with a `writeTextFile` expected-raw guard, clears caches, remembers the project to re-select after refresh, toasts, and refreshes. **Create folder** runs `mkdir -p <repo>` with a 5 s timeout. Config path copy uses the clipboard/check/toast feedback.
- **Clipboard/opening**: clicking URL text or a copy button calls `cx.write_to_clipboard`, sets a 1.3 s check-icon state (when an icon exists) and posts a success toast `Copied to clipboard`. Opening URLs/folders runs `open <target>` on macOS or `xdg-open <target>` elsewhere with an 8 s timeout; failures toast. The dashboard button opens `<base>/`.
- **Persistence**: `localStorage` keys `localtrees.ui.v1` (`selectedKey`, `collapsed` array, `follow` boolean) and `localtrees.task.v1` (`key`, `id`, `label`, `context`, `job`, `state`, `exit`, `output`, `truncated`, timestamps); `close()` persists and awaits `localStorage.flush?.()`. Shared key `localtrees.panel.open` is set true on overlay init and false on close so the launcher highlights and its tooltip says “click to close”.
- **Launcher**: click runs `run("mod.open", {name: "localtrees"})`, which toggles the overlay. Tooltip: `LocalTrees · <summary> · click to open|close`, with parts from running, starting, exited, config problems and worktree counts, `daemon offline`, `checking`, or `no services running`.
- **Overlay**: dialog, width 0.64 of the window, height 0.86; root rounded 12, `background`, overflow hidden. It is also usable docked/embedded without the overlay close button.
- **Keyboard bindings**: `global` `alt-shift-s` → `mod.open:localtrees`; `mod:localtrees` and `mod:localtrees > Input` bind `escape` → `localtrees.escape`, handled by a `nextCommand()` loop (`clearFilter` when filter non-empty, otherwise `closeOverlay`). The root also has an Escape keydown fallback for non-overlay copies.

## Built from

Files in `mods/localtrees/`:

- `main.js` — default `LocalTrees extends View`: panel state, data polling, actions, task jobs, logs, missing-directory handling, layout/render, persisted UI/task state. A top-level `Launcher` branch is taken when `props().role === "launcher"`.
- `launcher.js` — `Launcher` controller: status-row polling and rendering (4 s visible / 6 s offline while `window().active`, summary tone/tooltip, `run("mod.open")`).
- `ui.js` — shared primitives: `ICONS` paths, `mono()`, `fade()`, `dot()`, `stateInfo()`, `button()` (primary/secondary/ghost), `iconButton()`, `hairline()`.
- `mod.json` — `place: "none"`, `title: "LocalTrees"`, dialog overlay `{width: 0.64, height: 0.86}`, palette entry `{title: "LocalTrees", command: "mod.open", args: {name: "localtrees"}, group: "Tools", words: "localtrees dev stacks servers worktrees urls logs"}`.
- SVG assets: `logo.svg`, `launcher.svg`, `refresh.svg`, `copy.svg`, `open.svg`, `x.svg`, `chevron-right.svg`, `chevron-down.svg`, `search.svg`, `branch.svg`, `spinner.svg`, `check.svg`, `terminal.svg`, `play.svg`, `stop.svg`, `alert.svg`, `link.svg`, `follow.svg`, `folder.svg`, `plus.svg`. Everything except the logo uses `currentColor`.

Herdr APIs used: `exec`, `readTextFile`, `writeTextFile`, `home`, `notify`, `panes`, `spaces`, `theme`, `window`, `props`, `shared`, `setShared`, `closeOverlay`, `nextCommand`, `pickFolder`, `checking`; `InputState`, `Input`, `ScrollHandle`, `v_flex`, `h_flex`; `View`, `div`, `svg`, `image`. It also uses Herdr's `localStorage`, `fetch`, and `import { exists } from "fs/promises"` as a fallback for directory checks when the batched shell check fails.

Programs run (`exec`): `localtrees routes --json`, `localtrees up …`, `localtrees down …`, `sh -c` directory checks, `docker ps`, `docker logs`, `mkdir -p`, `xdg-open`/`open`. Files read: `~/.local/state/localtrees/settings.json`, `~/.config/localtrees/<project>.json`; files written only by **Locate folder…**: a `.bak-<timestamp>` copy and the project JSON (`dir` field).

## Watch out

- **Disclosure**: the mod talks to `http://localtrees.localhost:<port>` (`fetch`), runs the commands above (`exec`), reads the LocalTrees state/config files, and writes only the project config's `dir` (with backup) when the user confirms **Locate folder…**. It never reads unrelated files or sends data off the machine.
- Requires LocalTrees installed and a reachable daemon. The HTTP API is the default port from `~/.local/state/localtrees/settings.json`; a custom config dir (`LOCALTREES_CONFIG`) is not discovered for Docker log detection or relocation (the default `~/.config/localtrees` is used).
- POST endpoints reject requests without an `Origin` matching `http://localtrees.localhost:<port>` and `X-LocalTrees-CSRF: 1`; the mod's `fetch` can set both. A browser fetch could not set `Origin`, which is why this works only in the mod runtime.
- Shipped layouts (`main`, `terminals`, `win98`) are replaced on every start, so the installer never edits them. `main` has no status row; the launcher icon only appears in layouts with an explicit status row or a bottom `status` block wrapped by the installer. The shortcut and palette entry work everywhere.
- The `Esc` clear-filter-then-close behavior depends on the two `mod:localtrees` escape bindings in `keys.json`; without them Herdr's dialog layer closes the overlay before the mod sees the key.
- Docker logs have no auto-refresh and require an existing container; Compose services with multiple containers and a compose service name different from the LocalTrees service id can report an ambiguous match instead of choosing one.
- Task output is capped by the daemon at its last 64 KB; the console caps display at 1200 lines. A persisted running task whose job expired (10-minute daemon retention) fails with an `unknown job` message and keeps its partial output.
- The panel overlay persists UI/task state in `localStorage`; the launcher copy never reads or writes those keys. `close()` flushes localStorage best-effort; a hard crash may lose the last write.
- The localtrees port fallback and missing-dir check use `sh`, `mkdir`, `docker`, and `xdg-open`/`open`; Windows native is out of scope (LocalTrees itself supports WSL2).
- Filesystem checks treat an empty `dir`/`repo` as missing; `Locate folder…` writes JSON with 2-space formatting (comments aren't valid in LocalTrees configs anyway).

## Done when

- `herdr-app check mods/localtrees` passes with exit 0.
- `Alt+Shift+S` or the palette opens the panel; pressing it again or `Esc` (with an empty filter) closes it. `Esc` with a typed filter clears the filter and keeps the panel open.
- With the daemon running, the sidebar lists the LocalTrees projects/worktrees; filtering types, `↑`/`↓` changes the selected worktree and scrolls it into view, `Enter` selects the first result when needed.
- Selecting a worktree shows its branch/path, services with live state and URLs, tasks with `Run`, and the launcher/current-space indicators; reopening the panel restores the selection, collapsed groups and follow toggle.
- Starting/stopping a stack changes service states and URLs without manual refresh; a failing action shows the banner with Retry and dismiss; a missing project directory shows the warning, dims Start/task buttons, and **Locate folder…** updates the config (backup created) and re-selects the project.
- Running a task shows live output and Cancel; canceling yields Canceled with retained output; closing and reopening the panel while a task runs resumes polling and finishes with the full output, exit status and result badge.
- A Compose service with a container shows `docker logs` content in the console; process logs auto-refresh every 2 s; stopping the daemon shows the offline state with Start daemon/Retry and the panel recovers when it returns.
- The launcher icon toggles the panel, highlights while it is open, and its status dot/tooltip reflect running, starting, partial/config problems, idle and offline states.
