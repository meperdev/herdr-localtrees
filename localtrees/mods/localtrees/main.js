// LocalTrees — full Herdr App control panel for local dev stacks.
//
// Reads the daemon's HTTP API (instances, problems, per-service logs) and drives
// mutations through the localtrees CLI against the selected worktree. The UI is
// native GPUI: one worktree navigator, one detail surface (services + tasks)
// and one bottom console that shows logs or the last task's output.

import { exists } from "fs/promises";
import { View, div, svg, image } from "gpui-kit";
import {
  v_flex,
  h_flex,
  InputState,
  Input,
  ScrollHandle,
  resizable_panel,
  v_resizable,
} from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  home,
  nextCommand,
  notify,
  panes,
  pickFolder,
  props,
  readTextFile,
  setShared,
  spaces,
  theme,
  window as appWindow,
  writeTextFile,
} from "herdr";
import { ICONS, button, dot, fade, hairline, iconButton, mono, stateInfo } from "./ui.js";
import { Launcher } from "./launcher.js";

const POLL_IDLE_MS = 3000;
const POLL_BUSY_MS = 900;
const LOG_POLL_MS = 2000;
const CONSOLE_DEFAULT_H = 340;
const CONSOLE_MIN_H = 140;
const CONSOLE_MAX_H = 900;
const TASK_STORE = "localtrees.task.v1";
const UI_STORE = "localtrees.ui.v1";
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)/g;

function stripAnsi(text) {
  return String(text ?? "").replace(ANSI_RE, "");
}

function slug(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function instKey(inst) {
  return `${inst?.project ?? ""}|${inst?.dir ?? ""}`;
}

function worktreeLabel(inst) {
  return inst?.worktree || "main";
}

function cleanOutput(result) {
  return [stripAnsi(result?.stderr), stripAnsi(result?.stdout)]
    .filter((part) => part && part.trim())
    .join("\n")
    .trim();
}

async function runLocaltrees(args, options) {
  try {
    return await exec("localtrees", args, options);
  } catch (error) {
    const fallback = `${home()}/.local/bin/localtrees`;
    try {
      return await exec(fallback, args, options);
    } catch {
      throw error;
    }
  }
}

function clampConsoleHeight(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return CONSOLE_DEFAULT_H;
  return Math.round(Math.max(CONSOLE_MIN_H, Math.min(CONSOLE_MAX_H, n)));
}

function cleanPath(p) {
  const s = String(p ?? "").replace(/\\/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

function composeProjectName(project) {
  const clean = String(project ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/^-+|-+$/g, "");
  return `localtrees-${clean || "project"}`;
}

function spaceFolder(space) {
  const tabs = new Set((space?.tabs ?? []).map((tab) => tab.id));
  const live = panes().find((pane) => tabs.has(pane.tab) && pane.cwd);
  return live?.cwd || space?.folder || "";
}

export default class LocalTrees extends View {
  init(_props, cx) {
    const initialProps = props();
    if (initialProps?.role === "launcher") {
      this.launcher = new Launcher(initialProps, cx);
      return;
    }
    this.overlay = initialProps?.overlay ?? null;
    this.port = 7080;
    this.loading = true;
    this.online = null;
    this.error = null;
    this.instances = [];
    this.problems = [];
    this.selectedKey = null;
    this.collapsed = new Set();
    this.foldReady = false;
    this.busy = new Set();
    this.refreshing = false;
    this.lastRefresh = 0;
    this.daemonStarting = false;
    this.task = null;
    this.console = null;
    this.log = null;
    this.logSeq = 0;
    this.copied = null;
    this.actionError = null;
    this.confirmRemove = null;
    this.consoleHeight = CONSOLE_DEFAULT_H;
    this.missingDirs = new Set();
    this.missingRepos = new Set();
    this.pendingSelectProject = null;
    this.dirSeq = 0;
    this.lastDirCheck = 0;
    this.dockerServices = new Map();
    this.follow = true;
    this.hasSavedCollapsed = false;
    this.lastFollowKey = null;
    this.wasActive = false;
    this.listScroll = ScrollHandle.new();
    this.rowChildIndex = new Map();

    if (!checking() && this.overlay) setShared("localtrees.panel.open", true);

    this.query = InputState.new({ placeholder: "Filter worktrees" });
    this.query.on("change", (_event, cx) => cx.notify());
    this.query.on("submit", (_event, cx) => {
      this.selectFirst(cx);
      cx.notify();
    });
    this.handle = cx.focus_handle();

    if (checking()) return;
    this.loadUi();
    this.loadPersistedTask();
    cx.spawn(async (cx) => {
      await this.readPort();
      this.refresh(cx);
      if (this.task?.state === "running" && this.task.job) this.pollTaskJob(cx, this.task.job);
    });
    cx.timer.every(1200, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        let command;
        try {
          command = await nextCommand();
        } catch {
          return;
        }
        if (command !== "escape") continue;
        if (this.filterText().length > 0) this.clearFilter(cx);
        else if (this.confirmRemove) this.confirmRemove = null;
        else if (this.overlay) closeOverlay(this.overlay);
        try {
          cx.notify();
        } catch {}
      }
    });
    if (this.overlay) {
      const focusSearch = () => {
        try {
          this.query.focus();
        } catch {}
      };
      focusSearch();
      cx.timer.after(250, focusSearch);
      cx.timer.after(700, focusSearch);
      cx.timer.every(500, () => {
        if (checking() || !this.overlay) return;
        const win = appWindow();
        if (!win || win.visible === false) {
          this.wasActive = false;
          return;
        }
        if (win.active === true && !this.wasActive) {
          this.wasActive = true;
          try {
            this.query.focus();
          } catch {}
        } else if (win.active === false) {
          this.wasActive = false;
        }
      });
    }
  }

  async close() {
    if (this.launcher) return;
    if (this.overlay && !checking()) setShared("localtrees.panel.open", false);
    if (!checking()) {
      this.persistTask();
      this.persistUi();
      try {
        await localStorage.flush?.();
      } catch {}
    }
  }

  loadUi() {
    try {
      const raw = localStorage.getItem(UI_STORE);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved.selectedKey === "string") this.selectedKey = saved.selectedKey;
      if (Array.isArray(saved?.collapsed)) {
        this.collapsed = new Set(saved.collapsed.filter((id) => typeof id === "string"));
        this.hasSavedCollapsed = true;
      }
      if (typeof saved?.follow === "boolean") this.follow = saved.follow;
      if (typeof saved?.consoleHeight === "number") this.consoleHeight = clampConsoleHeight(saved.consoleHeight);
    } catch {}
  }

  persistUi() {
    try {
      localStorage.setItem(
        UI_STORE,
        JSON.stringify({
          selectedKey: this.selectedKey,
          collapsed: [...this.collapsed],
          follow: this.follow,
          consoleHeight: this.consoleHeight,
        }),
      );
    } catch {}
  }

  loadPersistedTask() {
    try {
      const raw = localStorage.getItem(TASK_STORE);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved.key !== "string" || typeof saved.id !== "string") return;
      const state = typeof saved.state === "string" ? saved.state : "error";
      this.task = {
        key: saved.key,
        id: saved.id,
        label: saved.label || saved.id,
        context: saved.context || "",
        job: saved.job || null,
        state,
        exit: typeof saved.exit === "number" ? saved.exit : null,
        output: typeof saved.output === "string" ? saved.output : "",
        truncated: saved.truncated === true,
        startedAt: saved.startedAt ?? null,
        finishedAt: saved.finishedAt ?? null,
        canceling: false,
        finishedHandled: state !== "running",
      };
      if (state === "running") {
        if (this.task.job) {
          this.selectedKey = this.task.key;
          this.console = { kind: "task", key: this.task.key, taskId: this.task.id };
        } else {
          this.task.state = "error";
          this.task.output = "The task was interrupted before the daemon returned a job id.";
          this.task.finishedHandled = true;
          this.task.finishedAt = Date.now();
        }
      }
    } catch {}
  }

  persistTask() {
    try {
      if (!this.task) {
        localStorage.removeItem(TASK_STORE);
        return;
      }
      localStorage.setItem(
        TASK_STORE,
        JSON.stringify({
          key: this.task.key,
          id: this.task.id,
          label: this.task.label,
          context: this.task.context || "",
          job: this.task.job || null,
          state: this.task.state,
          exit: typeof this.task.exit === "number" ? this.task.exit : null,
          output: this.task.output || "",
          truncated: this.task.truncated === true,
          startedAt: this.task.startedAt ?? null,
          finishedAt: this.task.finishedAt ?? null,
        }),
      );
    } catch {}
  }

  // --- data ---------------------------------------------------------------

  base() {
    return `http://localtrees.localhost${this.port === 80 ? "" : `:${this.port}`}`;
  }

  async readPort() {
    try {
      const raw = await readTextFile(`${home()}/.local/state/localtrees/settings.json`);
      if (!raw) return;
      const value = Number(JSON.parse(raw)?.port);
      if (Number.isInteger(value) && value >= 1 && value <= 65535) this.port = value;
    } catch {}
  }

  async api(path, init) {
    const response = await fetch(`${this.base()}${path}`, init);
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {}
    if (!response.ok) {
      const error = new Error(data?.error || data?.message || `Request failed (${response.status})`);
      error.status = response.status;
      error.code = data?.code || null;
      throw error;
    }
    return data;
  }

  async taskPost(path, body) {
    return this.api(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Origin: this.base(),
        "X-LocalTrees-CSRF": "1",
      },
      body: JSON.stringify(body),
    });
  }

  refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    if (!this.online) {
      try {
        cx.notify();
      } catch {}
    }
    cx.spawn(async (cx) => {
      try {
        const [instances, problems] = await Promise.all([
          this.api("/api/instances"),
          this.api("/api/problems").catch(() => null),
        ]);
        this.online = true;
        this.error = null;
        this.instances = Array.isArray(instances) ? instances : [];
        this.problems = Array.isArray(problems) ? problems : [];
        this.loading = false;
        if (Date.now() - (this.lastDirCheck || 0) >= 8000) {
          this.lastDirCheck = Date.now();
          this.checkDirs(cx);
        }
        this.afterData();
      } catch (error) {
        this.online = false;
        this.loading = false;
        this.error = String(error?.message || error || "Unreachable");
      } finally {
        this.refreshing = false;
        this.lastRefresh = Date.now();
        try {
          cx.notify();
        } catch {}
      }
    });
  }

  checkDirs(cx) {
    const seq = (this.dirSeq = (this.dirSeq || 0) + 1);
    const items = this.instances.map((inst) => ({
      key: instKey(inst),
      dir: inst.dir || "",
      repo: inst.repo || "",
    }));
    const paths = items.flatMap((item) => [item.dir, item.repo]);
    cx.spawn(async (cx) => {
      let oks = null;
      try {
        const script = 'for d do if [ -d "$d" ]; then printf "1\\n"; else printf "0\\n"; fi; done';
        const result = await exec("sh", ["-c", script, "sh", ...paths], { timeout: 5000 });
        if (result.code === 0) {
          const lines = result.stdout
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line === "0" || line === "1");
          if (lines.length === paths.length) oks = lines.map((line) => line === "1");
        }
      } catch {}
      if (!oks) {
        oks = await Promise.all(
          paths.map(async (path) => {
            if (!path) return false;
            try {
              return await exists(path);
            } catch {
              return true;
            }
          }),
        );
      }
      if (seq !== this.dirSeq) return;
      const missingDirs = new Set();
      const missingRepos = new Set();
      items.forEach((item, index) => {
        if (!oks[index * 2]) missingDirs.add(item.key);
        if (!oks[index * 2 + 1]) missingRepos.add(item.key);
      });
      const sameSet = (a, b) => a.size === b.size && [...a].every((value) => b.has(value));
      const changed = !sameSet(missingDirs, this.missingDirs) || !sameSet(missingRepos, this.missingRepos);
      this.missingDirs = missingDirs;
      this.missingRepos = missingRepos;
      if (changed) {
        try {
          cx.notify();
        } catch {}
      }
    });
  }

  async dockerServiceConfig(inst, serviceId) {
    const project = inst.project;
    let map = this.dockerServices.get(project);
    if (!map) {
      map = new Map();
      try {
        const raw = await readTextFile(`${home()}/.config/localtrees/${project}.json`);
        if (raw) {
          const config = JSON.parse(raw);
          for (const svc of config?.services ?? []) {
            if (svc && typeof svc.compose === "string" && svc.compose) map.set(svc.id, svc);
          }
        }
      } catch {}
      this.dockerServices.set(project, map);
    }
    return map.get(serviceId) ?? null;
  }

  async dockerLogs(inst, svcConfig) {
    const projectName = composeProjectName(inst.project);
    const listed = await exec(
      "docker",
      [
        "ps",
        "-a",
        "--filter",
        `label=com.docker.compose.project=${projectName}`,
        "--format",
        '{{.Label "com.docker.compose.service"}}|{{.Names}}',
      ],
      { timeout: 12000 },
    );
    if (listed.code !== 0) throw new Error(cleanOutput(listed) || `docker ps exited ${listed.code}`);
    const rows = stripAnsi(listed.stdout)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [service, ...rest] = line.split("|");
        return { service, name: rest.join("|") };
      });
    if (!rows.length) {
      throw new Error("No container has been created for this compose service yet. Start the stack or the service first.");
    }
    const match = rows.find((row) => row.service === svcConfig.id) || (rows.length === 1 ? rows[0] : null);
    if (!match) throw new Error(`Found ${rows.length} compose containers but none matches ${svcConfig.id}.`);
    const logs = await exec("docker", ["logs", "--tail", "200", match.name], { timeout: 20000 });
    if (logs.code !== 0) throw new Error(cleanOutput(logs) || `docker logs exited ${logs.code}`);
    const text = [stripAnsi(logs.stdout), stripAnsi(logs.stderr)]
      .filter((part) => part && part.trim())
      .join("\n")
      .trim();
    return text || "(no output)";
  }

  afterData() {
    const keys = new Set(this.instances.map(instKey));
    const current = this.currentKey();
    let changed = false;
    if (!this.foldReady) {
      if (this.follow && current && keys.has(current)) {
        if (this.selectedKey !== current) {
          this.selectedKey = current;
          this.copied = null;
          changed = true;
        }
      } else if (!this.selectedKey || !keys.has(this.selectedKey)) {
        const next = current && keys.has(current) ? current : this.firstSortedKey();
        if (this.selectedKey !== next) {
          this.selectedKey = next;
          this.copied = null;
          changed = true;
        }
      }
      if (!this.hasSavedCollapsed) {
        this.collapsed = new Set();
        const selected = this.selected();
        for (const group of this.groups()) {
          if (group.items.length > 1 && group.id !== selected?.project) this.collapsed.add(group.id);
        }
      }
      this.foldReady = true;
    } else if (!this.selectedKey || !keys.has(this.selectedKey)) {
      const next = current && keys.has(current) ? current : this.firstSortedKey();
      if (this.selectedKey !== next) {
        this.selectedKey = next;
        this.copied = null;
        changed = true;
      }
    }
    if (this.pendingSelectProject) {
      const target = this.instances.find((item) => item.project === this.pendingSelectProject);
      this.pendingSelectProject = null;
      if (target) {
        this.selectedKey = instKey(target);
        this.collapsed.delete(target.project);
        this.copied = null;
        changed = true;
      }
    }
    if (changed) this.persistUi();
  }

  needsFastPoll() {
    if (this.busy.size > 0 || this.daemonStarting) return true;
    if (this.task?.state === "running") return true;
    return this.instances.some((inst) => (inst.services ?? []).some((svc) => svc.state === "starting"));
  }

  tick(cx) {
    if (checking()) return;
    if (appWindow()?.visible === false) return;
    const now = Date.now();
    const interval = this.online === false ? 5000 : this.needsFastPoll() ? POLL_BUSY_MS : POLL_IDLE_MS;
    if (!this.refreshing && now - this.lastRefresh >= interval) this.refresh(cx);
    if (
      this.console?.kind === "logs" &&
      this.console.key === this.selectedKey &&
      now - (this.log?.at ?? 0) >= LOG_POLL_MS &&
      !this.log?.pending &&
      this.log?.source !== "docker"
    ) {
      const inst = this.selected();
      if (inst) this.loadLogs(inst, cx, true);
    }
  }

  // --- model helpers ------------------------------------------------------

  groups() {
    const map = new Map();
    for (const inst of this.instances) {
      const id = inst.project || "project";
      let group = map.get(id);
      if (!group) {
        group = { id, name: inst.name || inst.project || id, items: [] };
        map.set(id, group);
      }
      group.items.push(inst);
    }
    const list = [...map.values()];
    for (const group of list) {
      group.items.sort((a, b) => {
        const am = a.worktree ? 1 : 0;
        const bm = b.worktree ? 1 : 0;
        if (am !== bm) return am - bm;
        return worktreeLabel(a).localeCompare(worktreeLabel(b));
      });
    }
    list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    return list;
  }

  firstSortedKey() {
    const first = this.groups()[0]?.items?.[0];
    return first ? instKey(first) : null;
  }

  selected() {
    return this.instances.find((inst) => instKey(inst) === this.selectedKey) ?? null;
  }

  matchFolder(folder) {
    const target = cleanPath(folder);
    if (!target) return null;
    let best = null;
    let bestLength = -1;
    for (const inst of this.instances) {
      const dir = cleanPath(inst.dir);
      if (!dir) continue;
      if (target === dir || target.startsWith(`${dir}/`)) {
        if (dir.length > bestLength) {
          best = inst;
          bestLength = dir.length;
        }
      }
    }
    return best;
  }

  currentKey() {
    const active = spaces().find((space) => space.active);
    if (!active || active.machine) return null;
    const match = this.matchFolder(spaceFolder(active));
    return match ? instKey(match) : null;
  }

  filterText() {
    return String(this.query.value() ?? "").trim().toLowerCase();
  }

  matches(group, inst, query) {
    if (!query) return true;
    const haystack = [group.name, group.id, inst.worktree, inst.branch, inst.dir]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  }

  visibleGroups() {
    const query = this.filterText();
    const out = [];
    for (const group of this.groups()) {
      const items = query ? group.items.filter((inst) => this.matches(group, inst, query)) : group.items;
      if (items.length) out.push({ group, items, searching: Boolean(query) });
    }
    return out;
  }

  visibleWorktrees() {
    const rows = [];
    for (const entry of this.visibleGroups()) {
      if (entry.group.items.length === 1) {
        rows.push(entry.items[0]);
        continue;
      }
      if (entry.searching || !this.collapsed.has(entry.group.id)) rows.push(...entry.items);
    }
    return rows;
  }

  revealRow(key) {
    const index = this.rowChildIndex.get(key);
    if (typeof index !== "number") return;
    try {
      this.listScroll.scroll_to_item(index);
    } catch {}
  }

  selectFirst(cx) {
    const rows = this.visibleWorktrees();
    if (!rows.length) return;
    if (rows.some((inst) => instKey(inst) === this.selectedKey)) return;
    this.select(rows[0]);
    this.revealRow(instKey(rows[0]));
  }

  moveSelection(delta, cx) {
    const rows = this.visibleWorktrees();
    if (!rows.length) return;
    const at = rows.findIndex((inst) => instKey(inst) === this.selectedKey);
    const next =
      at === -1
        ? delta > 0
          ? rows[0]
          : rows[rows.length - 1]
        : rows[(at + delta + rows.length) % rows.length];
    this.select(next);
    this.revealRow(instKey(next));
    cx.notify();
  }

  clearFilter(cx) {
    if (!String(this.query.value() ?? "").length) return;
    this.query.set_value("");
    const selected = this.selected();
    if (selected) this.collapsed.delete(selected.project);
    this.persistUi();
    this.query.focus();
    try {
      cx.notify();
    } catch {}
  }

  toggleFollow(cx) {
    this.follow = !this.follow;
    if (this.follow) {
      const current = this.currentKey();
      const inst = current ? this.instances.find((item) => instKey(item) === current) : null;
      if (inst) this.select(inst);
    }
    this.persistUi();
    cx.notify();
  }

  syncFollow() {
    if (checking()) return;
    const current = this.currentKey();
    if (!current) return;
    if (current === this.lastFollowKey) return;
    this.lastFollowKey = current;
    if (!this.follow) return;
    if (this.selectedKey === current) return;
    const inst = this.instances.find((item) => instKey(item) === current);
    if (inst) this.select(inst);
  }

  select(inst) {
    const key = instKey(inst);
    if (this.selectedKey === key) return;
    this.selectedKey = key;
    this.copied = null;
    this.confirmRemove = null;
    this.collapsed.delete(inst.project);
    if (this.console && this.console.key !== key) this.closeConsoleState();
    this.persistUi();
  }

  closeConsoleState() {
    this.console = null;
    this.log = null;
    this.logSeq += 1;
  }

  actionKey(inst, service) {
    return `${instKey(inst)}${service ? `|${service}` : ""}`;
  }

  isBusy(inst, service) {
    return this.busy.has(this.actionKey(inst, service));
  }

  serviceLabel(inst, serviceId) {
    const svc = (inst.services ?? []).find((item) => item.id === serviceId);
    return svc?.label || serviceId;
  }

  liveCount(inst) {
    return (inst.services ?? []).filter((svc) => svc.state === "up" || svc.state === "external").length;
  }

  serviceTone(t, services) {
    if (services.some((svc) => svc.state === "exited")) return t.blocked;
    if (services.some((svc) => svc.state === "starting")) return t.working;
    return services.some((svc) => svc.state === "up" || svc.state === "external") ? t.done : t.dim;
  }

  // --- actions ------------------------------------------------------------

  startDaemon(cx) {
    if (this.daemonStarting) return;
    this.daemonStarting = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const result = await runLocaltrees(["routes", "--json"], { cwd: home(), timeout: 15000 });
        if (result.code !== 0) {
          throw new Error(cleanOutput(result) || `localtrees exited ${result.code}`);
        }
      } catch (error) {
        const message = String(error?.message || error);
        notify({
          title: "Could not start the LocalTrees daemon",
          body: message.slice(0, 280),
          level: "error",
        });
      } finally {
        this.daemonStarting = false;
        this.refresh(cx);
      }
    });
  }

  startStack(inst, service, cx) {
    const ikey = instKey(inst);
    if (this.missingDirs.has(ikey)) {
      this.actionError = {
        key: ikey,
        kind: "start",
        service: service || null,
        message: `Project directory does not exist: ${inst.dir}`,
      };
      cx.notify();
      return;
    }
    const key = this.actionKey(inst, service);
    if (this.busy.has(key)) return;
    if (this.actionError?.key === ikey) this.actionError = null;
    this.busy.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let failure = null;
      try {
        const args = ["up", "--path", inst.dir, "--wait", "1"];
        if (service) args.push("--service", service);
        const result = await runLocaltrees(args, { cwd: inst.dir, timeout: 180000 });
        if (result.code !== 0) failure = cleanOutput(result) || `localtrees exited ${result.code}`;
      } catch (error) {
        failure = String(error?.message || error);
      }
      this.busy.delete(key);
      if (failure) {
        this.actionError = {
          key: ikey,
          kind: "start",
          service: service || null,
          message: failure,
        };
        notify({
          title: service ? `Could not start ${service}` : "Could not start the stack",
          body: failure.slice(0, 280),
          level: "error",
        });
      } else if (this.actionError?.key === ikey && this.actionError?.kind === "start") {
        this.actionError = null;
      }
      this.refresh(cx);
      try {
        cx.notify();
      } catch {}
    });
  }

  stopStack(inst, cx) {
    const ikey = instKey(inst);
    const key = this.actionKey(inst, null);
    if (this.busy.has(key)) return;
    if (this.actionError?.key === ikey) this.actionError = null;
    this.busy.add(key);
    cx.notify();
    cx.spawn(async (cx) => {
      let failure = null;
      try {
        const result = await runLocaltrees(["down", "--path", inst.dir], {
          cwd: inst.dir,
          timeout: 60000,
        });
        if (result.code !== 0) failure = cleanOutput(result) || `localtrees exited ${result.code}`;
      } catch (error) {
        failure = String(error?.message || error);
      }
      this.busy.delete(key);
      if (failure) {
        this.actionError = { key: ikey, kind: "stop", service: null, message: failure };
        notify({ title: "Could not stop the stack", body: failure.slice(0, 280), level: "error" });
      } else if (this.actionError?.key === ikey && this.actionError?.kind === "stop") {
        this.actionError = null;
      }
      this.refresh(cx);
      try {
        cx.notify();
      } catch {}
    });
  }

  retryActionError(cx) {
    const error = this.actionError;
    if (!error) return;
    const inst = this.instances.find((item) => instKey(item) === error.key);
    if (!inst) {
      this.actionError = null;
      cx.notify();
      return;
    }
    this.selectedKey = error.key;
    if (error.kind === "start") this.startStack(inst, error.service || null, cx);
    else if (error.kind === "stop") this.stopStack(inst, cx);
    else if (error.kind === "remove") this.removeProject(inst, cx);
    else if (error.kind === "task") {
      const task = (inst.tasks ?? []).find((item) => item.id === error.taskId);
      if (task) this.startTask(inst, task, cx);
    }
    cx.notify();
  }

  openUrl(url, cx) {
    if (!url) return;
    const platform = appWindow()?.platform ?? "linux";
    const opener = platform === "macos" ? "open" : "xdg-open";
    cx.spawn(async () => {
      try {
        const result = await exec(opener, [url], { timeout: 8000 });
        if (result.code !== 0) throw new Error(cleanOutput(result) || `${opener} exited ${result.code}`);
      } catch (error) {
        notify({
          title: "Could not open the URL",
          body: `${url}\n${String(error?.message || error)}`.slice(0, 280),
          level: "error",
        });
      }
    });
  }

  openDashboard(cx) {
    this.openUrl(`${this.base()}/`, cx);
  }

  copyText(text, token, cx) {
    if (!text) return;
    cx.write_to_clipboard(String(text));
    this.copied = token;
    notify({
      title: "Copied to clipboard",
      body: String(text).slice(0, 140),
      level: "success",
      timeout: 1400,
    });
    cx.notify();
    cx.timer.after(1300, (next) => {
      if (this.copied === token) {
        this.copied = null;
        try {
          next.notify();
        } catch {}
      }
    });
  }

  toggleLogs(inst, svc, cx) {
    const key = instKey(inst);
    const open = this.console?.kind === "logs" && this.console.key === key && this.console.service === svc.id;
    if (open) {
      this.closeConsoleState();
      cx.notify();
      return;
    }
    this.console = { kind: "logs", key, service: svc.id };
    this.logSeq += 1;
    this.log = { key, service: svc.id, text: "", error: null, loading: true, pending: true, at: 0 };
    this.loadLogs(inst, cx, false);
    cx.notify();
  }

  loadLogs(inst, cx, quiet) {
    const current = this.console;
    if (!current || current.kind !== "logs" || current.key !== instKey(inst)) return;
    const service = current.service;
    const seq = (this.logSeq += 1);
    if (this.log && this.log.key === instKey(inst) && this.log.service === service) {
      this.log = { ...this.log, pending: true, loading: quiet ? this.log.loading : !this.log.text };
    } else {
      this.log = {
        key: instKey(inst),
        service,
        text: "",
        error: null,
        loading: true,
        pending: true,
        at: 0,
        source: null,
      };
    }
    if (!quiet) {
      try {
        cx.notify();
      } catch {}
    }
    cx.spawn(async (cx) => {
      try {
        const docker = await this.dockerServiceConfig(inst, service);
        let text = "";
        let source = "process";
        if (docker) {
          source = "docker";
          text = await this.dockerLogs(inst, docker);
        } else {
          const query = `path=${encodeURIComponent(inst.dir)}&service=${encodeURIComponent(service)}&lines=200`;
          const data = await this.api(`/api/logs?${query}`);
          text = String(data?.log ?? "");
        }
        if (seq !== this.logSeq) return;
        if (this.console?.kind !== "logs" || this.console.key !== instKey(inst) || this.console.service !== service) return;
        this.log = {
          key: instKey(inst),
          service,
          text,
          error: null,
          loading: false,
          pending: false,
          at: Date.now(),
          source,
        };
      } catch (error) {
        if (seq !== this.logSeq) return;
        if (this.console?.kind !== "logs" || this.console.key !== instKey(inst) || this.console.service !== service) return;
        this.log = {
          key: instKey(inst),
          service,
          text: this.log?.text ?? "",
          error: String(error?.message || error || "Could not read the log"),
          loading: false,
          pending: false,
          at: Date.now(),
          source: this.log?.source ?? "process",
        };
      }
      try {
        cx.notify();
      } catch {}
    });
  }

  toggleTaskOutput(inst, task, cx) {
    const key = instKey(inst);
    const open =
      this.console?.kind === "task" && this.console.key === key && this.console.taskId === task.id;
    if (open) {
      this.closeConsoleState();
    } else {
      this.console = { kind: "task", key, taskId: task.id };
      this.closeLogState();
    }
    cx.notify();
  }

  closeConsole(cx) {
    this.closeConsoleState();
    cx.notify();
  }

  taskOutcome(task, t) {
    if (!task) return { text: "", color: t.dim };
    if (task.state === "running") {
      return { text: task.canceling ? "Canceling" : "Running", color: t.working };
    }
    if (task.state === "done") {
      return task.exit === 0
        ? { text: "Exit 0", color: t.done }
        : { text: `Exit ${task.exit ?? "?"}`, color: t.ansi1 };
    }
    if (task.state === "canceled") return { text: "Canceled", color: t.blocked };
    if (task.state === "timeout") return { text: "Timed out", color: t.ansi1 };
    return { text: "Failed", color: t.ansi1 };
  }

  applyTaskResult(result) {
    const task = this.task;
    if (!task || !result) return;
    if (result.job && !task.job) task.job = result.job;
    if (typeof result.output === "string") task.output = stripAnsi(result.output);
    task.truncated = result.truncated === true;
    if (!result.state || result.state === "running") return;
    task.state = result.state;
    task.exit = typeof result.exit === "number" ? result.exit : null;
    task.finishedAt = Date.now();
    task.canceling = false;
  }

  showingTaskConsole(task) {
    return (
      Boolean(task) &&
      this.selectedKey === task.key &&
      this.console?.kind === "task" &&
      this.console.key === task.key &&
      this.console.taskId === task.id
    );
  }

  finishTask(cx) {
    const task = this.task;
    if (!task || task.state === "running" || task.finishedHandled) return;
    task.finishedHandled = true;
    task.canceling = false;
    this.persistTask();
    this.refresh(cx);
    if (!this.showingTaskConsole(task)) {
      const ok = task.state === "done" && task.exit === 0;
      const canceled = task.state === "canceled";
      let title;
      if (canceled) title = `Task ${task.id} canceled`;
      else if (ok) title = `Task ${task.id} finished`;
      else if (task.state === "timeout") title = `Task ${task.id} timed out`;
      else title = `Task ${task.id} failed`;
      const detail =
        task.state === "done" && task.exit !== 0 ? `Exit ${task.exit}` : task.label;
      notify({
        title,
        body: [detail, task.context].filter(Boolean).join(" · "),
        level: canceled ? "info" : ok ? "success" : "error",
      });
    }
    try {
      cx.notify();
    } catch {}
  }

  failTask(message, cx) {
    const task = this.task;
    if (!task || task.state !== "running") return;
    const note = String(message || "Task failed");
    task.state = "error";
    task.exit = null;
    task.canceling = false;
    task.finishedAt = Date.now();
    task.output = task.output && task.output.trim() ? `${task.output.trimEnd()}\n${note}` : note;
    this.finishTask(cx);
  }

  pollTaskJob(cx, job) {
    const task = this.task;
    if (!task || task.job !== job || task.state !== "running") return;
    const owner = task;
    cx.spawn(async (cx) => {
      let failures = 0;
      while (this.task === owner && owner.job === job && owner.state === "running") {
        try {
          const result = await this.api(
            `/api/task/status?job=${encodeURIComponent(job)}&wait_ms=1000`,
          );
          if (this.task !== owner || owner.job !== job || owner.state !== "running") return;
          failures = 0;
          this.applyTaskResult(result);
          if (owner.state !== "running") {
            this.finishTask(cx);
            return;
          }
          try {
            cx.notify();
          } catch {
            return;
          }
        } catch (error) {
          if (this.task !== owner) return;
          if (error?.code === "unknown_job") {
            this.failTask(error.message || "The daemon no longer tracks this task.", cx);
            return;
          }
          failures += 1;
          if (failures >= 5) {
            this.failTask(`Lost contact with the LocalTrees daemon: ${error?.message || error}`, cx);
            return;
          }
          await cx.sleep(1200);
        }
      }
    });
  }

  startTask(inst, task, cx) {
    if (this.task?.state === "running") return;
    const key = instKey(inst);
    if (this.missingDirs.has(key)) {
      this.actionError = {
        key,
        kind: "task",
        service: null,
        taskId: task.id,
        message: `Project directory does not exist: ${inst.dir}`,
      };
      cx.notify();
      return;
    }
    if (this.actionError?.key === key) this.actionError = null;
    const label = task.label || task.id;
    this.task = {
      key,
      id: task.id,
      label,
      context: inst.name || inst.project || "",
      job: null,
      state: "running",
      exit: null,
      output: "",
      truncated: false,
      startedAt: Date.now(),
      finishedAt: null,
      canceling: false,
      finishedHandled: false,
    };
    this.console = { kind: "task", key, taskId: task.id };
    this.closeLogState();
    this.persistTask();
    cx.notify();
    const owner = this.task;
    cx.spawn(async (cx) => {
      try {
        const result = await this.taskPost("/api/task", {
          path: inst.dir,
          id: task.id,
          wait_ms: 0,
        });
        if (this.task !== owner) return;
        this.applyTaskResult(result);
        if (owner.job) this.persistTask();
        this.refresh(cx);
        if (owner.state === "running") {
          if (!owner.job) {
            this.failTask("The daemon did not return a job id.", cx);
          } else {
            this.pollTaskJob(cx, owner.job);
            try {
              cx.notify();
            } catch {}
          }
        } else {
          this.finishTask(cx);
        }
      } catch (error) {
        if (this.task !== owner) return;
        this.failTask(error?.message || String(error), cx);
      }
    });
  }

  cancelTask(cx) {
    const task = this.task;
    if (!task || task.state !== "running" || !task.job || task.canceling) return;
    task.canceling = true;
    this.persistTask();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const result = await this.taskPost("/api/task/cancel", { job: task.job });
        if (this.task !== task) return;
        this.applyTaskResult(result);
        if (task.state === "running") {
          task.canceling = false;
          this.persistTask();
          try {
            cx.notify();
          } catch {}
          return;
        }
        this.finishTask(cx);
      } catch (error) {
        if (this.task !== task) return;
        if (error?.code === "unknown_job") {
          this.failTask(error.message || "The daemon no longer tracks this task.", cx);
          return;
        }
        task.canceling = false;
        this.persistTask();
        notify({
          title: `Could not cancel task ${task.id}`,
          body: String(error?.message || error).slice(0, 280),
          level: "error",
        });
        try {
          cx.notify();
        } catch {}
      }
    });
  }

  closeLogState() {
    this.log = null;
    this.logSeq += 1;
  }

  // --- render: chrome -----------------------------------------------------

  render(cx) {
    if (this.launcher) return this.launcher.render(cx);
    const t = theme();
    this.syncFollow();
    const root = v_flex()
      .id("lt-root")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .rounded(12)
      .track_focus(this.handle)
      .on_key_down((event, cx) => {
        const mods = event.modifiers || {};
        const plain = !mods.control && !mods.alt && !mods.platform;
        if (event.key === "escape") {
          if (this.filterText().length > 0) {
            cx.stop_propagation();
            this.clearFilter(cx);
            return;
          }
          if (this.confirmRemove) {
            cx.stop_propagation();
            this.confirmRemove = null;
            cx.notify();
            return;
          }
          if (this.overlay) {
            cx.stop_propagation();
            closeOverlay(this.overlay);
          }
          return;
        }
        if (plain && (event.key === "down" || event.key === "up") && this.instances.length) {
          cx.stop_propagation();
          this.moveSelection(event.key === "down" ? 1 : -1, cx);
        }
      })
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(12.5);
    root.child(this.topBar(t, cx));
    if (this.online !== true || !this.instances.length) {
      root.child(this.stateView(t, cx));
      return root;
    }
    root.child(
      h_flex()
        .flex_1()
        .min_h(0)
        .items_stretch()
        .child(this.sidebar(t, cx))
        .child(this.main(t, cx)),
    );
    return root;
  }

  topBar(t, cx) {
    const online = this.online === true;
    const tone = online ? t.done : this.online === false ? t.ansi1 : t.dim;
    const hostLabel = `localtrees.localhost${this.port === 80 ? "" : `:${this.port}`}`;
    const bar = h_flex()
      .id("lt-top")
      .h(54)
      .flex_none()
      .px(16)
      .gap(10)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(image(ICONS.logo).size(28).rounded(8).flex_none())
      .child(
        v_flex()
          .gap(1)
          .min_w(0)
          .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child("LocalTrees"))
          .child(div().text_size(11).text_color(t.dim).child("Local dev stacks")),
      )
      .child(div().flex_1())
      .child(
        h_flex()
          .h(26)
          .px(9)
          .gap(6)
          .flex_none()
          .items_center()
          .rounded(7)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .tooltip(
            online
              ? "LocalTrees daemon is responding"
              : this.online === false
                ? "LocalTrees daemon is unreachable"
                : "Checking the LocalTrees daemon",
          )
          .child(dot(tone, 6))
          .child(div().flex_none().font_family(mono()).text_size(11).text_color(t.muted).child(hostLabel)),
      )
      .child(
        iconButton("lt-refresh", ICONS.refresh, "Refresh", (cx) => this.refresh(cx), {
          busy: this.refreshing,
          glyph: 13,
        }),
      )
      .child(
        iconButton("lt-dashboard", ICONS.open, "Open web dashboard", (cx) => this.openDashboard(cx), {
          glyph: 13,
          off: !online,
        }),
      );
    if (this.overlay) {
      bar.child(
        iconButton("lt-close", ICONS.x, "Close", () => closeOverlay(this.overlay), { glyph: 14 }),
      );
    }
    return bar;
  }

  stateView(t, cx) {
    if (this.loading && this.online === null) {
      return v_flex()
        .flex_1()
        .min_h(0)
        .items_center()
        .justify_center()
        .gap(10)
        .child(svg(ICONS.spinner).size(22).flex_none().text_color(t.muted).spin(900))
        .child(div().text_size(12.5).text_color(t.muted).child("Connecting to LocalTrees…"));
    }
    if (this.online === false) {
      return v_flex()
        .flex_1()
        .min_h(0)
        .items_center()
        .justify_center()
        .gap(10)
        .p(32)
        .child(image(ICONS.logo).size(46).rounded(12).flex_none())
        .child(div().text_size(16).font_semibold().text_color(t.foreground).child("LocalTrees daemon is offline"))
        .child(
          div()
            .max_w(400)
            .text_center()
            .text_size(12.5)
            .line_height(1.45)
            .text_color(t.muted)
            .child("Start the daemon here, or check that it is running on the configured port."),
        )
        .when(Boolean(this.error), (el) =>
          el.child(
            div()
              .max_w(440)
              .text_center()
              .font_family(mono())
              .text_size(11)
              .text_color(t.dim)
              .child(String(this.error).slice(0, 240)),
          ),
        )
        .child(
          h_flex()
            .mt(4)
            .gap(8)
            .child(
              button("lt-start-daemon", "Start daemon", (cx) => this.startDaemon(cx), {
                kind: "primary",
                icon: ICONS.play,
                busy: this.daemonStarting,
                tip: "Run localtrees routes --json to bring the daemon up",
              }),
            )
            .child(
              button("lt-retry", "Retry", (cx) => this.refresh(cx), {
                kind: "secondary",
                icon: ICONS.refresh,
                busy: this.refreshing,
              }),
            ),
        );
    }
    return v_flex()
      .flex_1()
      .min_h(0)
      .items_center()
      .justify_center()
      .gap(10)
      .p(32)
      .child(image(ICONS.logo).size(46).rounded(12).flex_none())
      .child(div().text_size(16).font_semibold().text_color(t.foreground).child("No declared projects"))
      .child(
        div()
          .max_w(420)
          .text_center()
          .text_size(12.5)
          .line_height(1.45)
          .text_color(t.muted)
          .child("Declare a project under ~/.config/localtrees to see its worktrees, services and tasks here."),
      )
      .when(this.problems.length > 0, (el) =>
        el.child(
          div()
            .max_w(460)
            .text_center()
            .text_size(11.5)
            .text_color(t.blocked)
            .child(this.problems.slice(0, 3).join(" · ")),
        ),
      );
  }

  // --- render: sidebar ----------------------------------------------------

  sidebar(t, cx) {
    const query = this.filterText();
    const visible = this.visibleGroups();
    const current = this.currentKey();
    const list = v_flex()
      .id("lt-list")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .pb(8)
      .track_scroll(this.listScroll);
    this.rowChildIndex = new Map();
    let childIndex = 0;
    const addRow = (element) => {
      list.child(element);
      childIndex += 1;
    };

    if (!visible.length) {
      addRow(
        v_flex()
          .px(16)
          .pt(20)
          .gap(4)
          .child(div().text_size(12).font_medium().text_color(t.muted).child("No worktrees match"))
          .child(div().text_size(11.5).text_color(t.dim).child("Try the project name or branch.")),
      );
    }

    for (const entry of visible) {
      const { group, items, searching } = entry;
      if (group.items.length === 1) {
        this.rowChildIndex.set(instKey(group.items[0]), childIndex);
        addRow(this.leafProjectRow(t, group, group.items[0], current, cx));
        continue;
      }
      const open = searching || !this.collapsed.has(group.id);
      const header = h_flex()
        .id(`lt-group-${slug(group.id)}`)
        .h(30)
        .flex_none()
        .px(14)
        .gap(7)
        .items_center()
        .when(!searching, (el) => el.cursor_pointer().hover((s) => s.bg(fade(t.hover, 0.55))))
        .on_click((_event, cx) => {
          if (searching) return;
          if (this.collapsed.has(group.id)) this.collapsed.delete(group.id);
          else this.collapsed.add(group.id);
          this.persistUi();
          cx.notify();
        })
        .child(
          svg(open ? ICONS.chevronDown : ICONS.chevronRight)
            .size(12)
            .flex_none()
            .text_color(t.dim),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(11.5)
            .font_medium()
            .text_color(t.muted)
            .child(group.name),
        )
        .child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(t.dim)
            .child(String(searching ? items.length : group.items.length)),
        );
      addRow(header);
      if (!open) continue;
      for (const inst of items) {
        this.rowChildIndex.set(instKey(inst), childIndex);
        addRow(this.worktreeRow(t, inst, current, cx));
      }
    }

    const searchValue = this.query.value() ?? "";
    return v_flex()
      .id("lt-side")
      .w(268)
      .flex_none()
      .min_h(0)
      .border_r(1)
      .border_color(t.border)
      .bg(t.chrome)
      .child(
        h_flex()
          .flex_none()
          .px(14)
          .pt(12)
          .pb(10)
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .h(30)
              .pl(9)
              .pr(3)
              .gap(6)
              .items_center()
              .rounded(8)
              .border_1()
              .border_color(t.border)
              .bg(t.surface)
              .cursor_text()
              .on_click(() => this.query.focus())
              .child(svg(ICONS.search).size(13).flex_none().text_color(t.dim))
              .child(
                div()
                  .flex_1()
                  .min_w(0)
                  .child(Input.new(this.query).w_full().text_size(12).text_color(t.foreground)),
              )
              .when(searchValue.length > 0, (el) =>
                el.child(
                  iconButton(
                    "lt-clear-filter",
                    ICONS.x,
                    "Clear filter",
                    () => {
                      this.query.set_value("");
                      this.query.focus();
                    },
                    { size: 22, glyph: 11, radius: 5 },
                  ),
                ),
              ),
          ),
      )
      .child(list)
      .child(
        h_flex()
          .h(36)
          .flex_none()
          .px(14)
          .gap(6)
          .items_center()
          .justify_between()
          .border_t(1)
          .border_color(t.border)
          .child(
            div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(
              `${this.instances.length} ${this.instances.length === 1 ? "worktree" : "worktrees"} · ${this.groups().length} ${this.groups().length === 1 ? "project" : "projects"}`,
            ),
          )
          .child(
            iconButton(
              "lt-follow",
              ICONS.follow,
              this.follow
                ? "Following the active Herdr space — click to pin this panel"
                : "Follow the active Herdr space",
              (cx) => this.toggleFollow(cx),
              { size: 24, glyph: 13, on: this.follow, radius: 6 },
            ),
          ),
      );
  }

  leafProjectRow(t, group, inst, current, cx) {
    const key = instKey(inst);
    const selected = this.selectedKey === key;
    const services = inst.services ?? [];
    const live = this.liveCount(inst);
    const tone = this.serviceTone(t, services);
    return h_flex()
      .id(`lt-proj-${slug(group.id)}`)
      .h(32)
      .flex_none()
      .px(14)
      .gap(7)
      .items_center()
      .cursor_pointer()
      .when(selected, (el) => el.bg(t.selected))
      .hover((s) => s.bg(selected ? t.selected : t.hover))
      .on_click((_event, cx) => {
        this.select(inst);
        cx.notify();
      })
      .child(
        h_flex()
          .w(12)
          .flex_none()
          .items_center()
          .justify_center()
          .when(current, (el) => el.child(dot(t.accent, 5).tooltip("Current Herdr space"))),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12.5)
          .when(selected || current, (el) => el.font_medium())
          .text_color(selected ? t.foreground : t.muted)
          .child(group.name),
      )
      .when(this.missingDirs.has(key), (el) =>
        el.child(svg(ICONS.alert).size(11).flex_none().text_color(t.blocked).tooltip("Project directory does not exist")),
      )
      .when(services.length > 0, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(selected ? tone : fade(tone, 0.9))
            .child(`${live}/${services.length}`),
        ),
      );
  }

  worktreeRow(t, inst, current, cx) {
    const key = instKey(inst);
    const selected = this.selectedKey === key;
    const services = inst.services ?? [];
    const live = this.liveCount(inst);
    const tone = this.serviceTone(t, services);
    const label = worktreeLabel(inst);
    const row = h_flex()
      .id(`lt-wt-${slug(inst.project)}-${slug(label)}`)
      .h(32)
      .flex_none()
      .pl(22)
      .pr(14)
      .gap(7)
      .items_center()
      .cursor_pointer()
      .when(selected, (el) => el.bg(t.selected))
      .hover((s) => s.bg(selected ? t.selected : t.hover))
      .on_click((_event, cx) => {
        this.select(inst);
        cx.notify();
      })
      .child(
        h_flex()
          .w(6)
          .flex_none()
          .items_center()
          .justify_center()
          .when(current, (el) => el.child(dot(t.accent, 5).tooltip("Current Herdr space"))),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(12.5)
          .when(selected || current, (el) => el.font_medium())
          .text_color(selected ? t.foreground : t.muted)
          .child(label),
      )
      .when(this.missingDirs.has(key), (el) =>
        el.child(svg(ICONS.alert).size(11).flex_none().text_color(t.blocked).tooltip("Project directory does not exist")),
      )
      .when(services.length > 0, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(selected ? tone : fade(tone, 0.9))
            .child(`${live}/${services.length}`),
        ),
      );
    return row;
  }

  // --- render: main detail ------------------------------------------------

  main(t, cx) {
    const inst = this.selected();
    if (!inst) return this.stateView(t, cx);
    const key = instKey(inst);
    const detail = v_flex()
      .flex_1()
      .min_w(0)
      .min_h(0)
      .h_full()
      .child(this.detailHeader(t, inst, this.currentKey() === key, cx));
    if (this.confirmRemove === inst.project) detail.child(this.confirmRemoveBanner(t, inst, cx));
    if (this.missingDirs.has(key)) detail.child(this.missingDirectoryBanner(t, inst, cx));
    if (this.actionError?.key === key) detail.child(this.actionErrorBanner(t, cx));
    if (this.problems.length > 0) detail.child(this.problemBanner(t));
    const scroll = v_flex()
      .id("lt-detail-scroll")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .px(20)
      .pt(12)
      .pb(16)
      .gap(16)
      .child(this.urlBar(t, inst, cx))
      .child(this.servicesSection(t, inst, cx))
      .when((inst.tasks ?? []).length > 0, (el) => el.child(this.tasksSection(t, inst, cx)));
    const consoleOpen = Boolean(this.console && this.console.key === key);
    if (!consoleOpen) {
      detail.child(scroll);
      return detail;
    }
    detail.child(
      v_resizable("localtrees.detail.console")
        .flex_1()
        .min_h(0)
        .w_full()
        .on_resize((sizes) => this.onResizeConsole(sizes))
        .child(resizable_panel().min_h(0).size_range(160).child(scroll))
        .child(
          resizable_panel()
            .size(this.consoleHeight)
            .size_range(CONSOLE_MIN_H, CONSOLE_MAX_H)
            .min_h(0)
            .child(this.consoleView(t, inst, cx)),
        ),
    );
    return detail;
  }

  detailHeader(t, inst, current, cx) {
    const services = inst.services ?? [];
    const live = services.some((svc) => svc.state === "up" || svc.state === "starting");
    const stackBusy = this.isBusy(inst, null);
    const missing = this.missingDirs.has(instKey(inst));
    const title = inst.name || inst.project;
    const tag = inst.worktree;
    const branch = inst.branch;
    const titleRow = h_flex().gap(8).items_center().min_w(0);
    titleRow.child(div().min_w(0).truncate().text_size(19).font_semibold().text_color(t.foreground).child(title));
    if (tag) {
      titleRow.child(
        h_flex()
          .flex_none()
          .h(20)
          .px(7)
          .items_center()
          .rounded(5)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .tooltip(inst.dir)
          .child(div().font_family(mono()).text_size(10.5).text_color(t.muted).child(tag)),
      );
    }
    if (current) {
      titleRow.child(
        h_flex()
          .flex_none()
          .h(20)
          .px(7)
          .gap(5)
          .items_center()
          .rounded(5)
          .tooltip("This worktree belongs to the active Herdr space")
          .child(dot(t.accent, 5))
          .child(div().text_size(10.5).text_color(t.accent).child("Current space")),
      );
    }

    const meta = h_flex().gap(8).items_center().min_w(0);
    if (branch) {
      meta.child(
        h_flex()
          .flex_none()
          .gap(5)
          .items_center()
          .child(svg(ICONS.branch).size(12).flex_none().text_color(t.dim))
          .child(div().text_size(11.5).text_color(t.muted).child(branch)),
      );
      meta.child(dot(t.dim, 3));
    }
    meta.child(
      div()
        .min_w(0)
        .truncate()
        .font_family(mono())
        .text_size(11)
        .text_color(t.dim)
        .tooltip(inst.dir)
        .child(inst.dir || ""),
    );

    const actions = h_flex().flex_none().gap(6).items_center();
    if (services.length > 0 && live) {
      actions.child(
        button("lt-stop", "Stop", (cx) => this.stopStack(inst, cx), {
          kind: "secondary",
          icon: ICONS.stop,
          busy: stackBusy,
          tip: "Stop every managed service in this worktree. Docker volumes stay.",
        }),
      );
    } else if (services.length > 0) {
      actions.child(
        button("lt-start", "Start stack", (cx) => this.startStack(inst, null, cx), {
          kind: "primary",
          icon: ICONS.play,
          busy: stackBusy,
          off: missing && !stackBusy,
          tip: missing
            ? "The project directory does not exist"
            : "Start every declared service in this worktree",
        }),
      );
    }
    actions.child(
      button(
        "lt-remove-project",
        "Remove project",
        (cx) => {
          this.confirmRemove = this.confirmRemove === inst.project ? null : inst.project;
          if (this.actionError?.key === instKey(inst) && this.actionError?.kind === "remove") {
            this.actionError = null;
          }
          cx.notify();
        },
        {
          kind: "ghost",
          icon: ICONS.trash,
          off: this.busy.has(this.actionKey(inst, "__remove")),
          on: this.confirmRemove === inst.project,
          h: 30,
          px: 9,
          size: 11.5,
          tip: "Remove this project from LocalTrees",
        },
      ),
    );

    return h_flex()
      .flex_none()
      .px(20)
      .pt(16)
      .pb(12)
      .gap(12)
      .items_start()
      .justify_between()
      .child(v_flex().flex_1().min_w(0).gap(5).child(titleRow).child(meta))
      .child(actions);
  }

  onResizeConsole(sizes) {
    if (!Array.isArray(sizes) || sizes.length < 2) return;
    const next = clampConsoleHeight(sizes[1]);
    if (next === this.consoleHeight) return;
    this.consoleHeight = next;
    this.persistUi();
  }

  removeProject(inst, cx) {
    const project = inst.project;
    const name = inst.name || project;
    const projectInstances = this.instances.filter((item) => item.project === project);
    const ikey = instKey(inst);
    const busyKey = this.actionKey(inst, "__remove");
    if (this.busy.has(busyKey)) return;
    if (this.actionError?.key === ikey && this.actionError?.kind === "remove") this.actionError = null;
    this.busy.add(busyKey);
    cx.notify();
    cx.spawn(async (cx) => {
      let failure = null;
      try {
        for (const item of projectInstances) {
          if (!item.dir) continue;
          let present = false;
          try {
            present = await exists(item.dir);
          } catch {
            present = true;
          }
          if (!present) continue;
          const result = await runLocaltrees(["down", "--path", item.dir], {
            cwd: home(),
            timeout: 60000,
          });
          if (result.code !== 0) {
            throw new Error(cleanOutput(result) || `localtrees down exited ${result.code}`);
          }
        }
        const configPath = `${home()}/.config/localtrees/${project}.json`;
        const raw = await readTextFile(configPath);
        if (raw === null) throw new Error(`Config file not found: ${configPath}`);
        try {
          await writeTextFile(`${configPath}.bak-${Date.now()}`, raw, null);
        } catch {}
        const removed = await exec("rm", ["-f", "--", configPath], { timeout: 5000 });
        if (removed.code !== 0) throw new Error(cleanOutput(removed) || `rm exited ${removed.code}`);
        this.dockerServices.delete(project);
        for (const item of projectInstances) {
          const itemKey = instKey(item);
          this.missingDirs.delete(itemKey);
          this.missingRepos.delete(itemKey);
        }
        if (this.console && projectInstances.some((item) => instKey(item) === this.console.key)) {
          this.closeConsoleState();
        }
        this.confirmRemove = null;
        this.lastDirCheck = 0;
        notify({
          title: `Removed ${name}`,
          body: `Deleted ~/.config/localtrees/${project}.json`,
          level: "success",
          timeout: 2400,
        });
      } catch (error) {
        failure = String(error?.message || error);
      }
      this.busy.delete(busyKey);
      if (failure) {
        this.actionError = { key: ikey, kind: "remove", project, message: failure };
        notify({ title: `Could not remove ${name}`, body: failure.slice(0, 280), level: "error" });
      }
      this.refresh(cx);
      try {
        cx.notify();
      } catch {}
    });
  }

  confirmRemoveBanner(t, inst, cx) {
    const project = inst.project;
    const name = inst.name || project;
    const busy = this.busy.has(this.actionKey(inst, "__remove"));
    return h_flex()
      .flex_none()
      .mx(20)
      .mb(4)
      .px(10)
      .py(8)
      .gap(8)
      .items_center()
      .rounded(8)
      .bg(fade(t.ansi1, 0.1))
      .border_1()
      .border_color(fade(t.ansi1, 0.35))
      .child(svg(ICONS.trash).size(14).flex_none().text_color(t.ansi1))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().text_size(12).font_medium().text_color(t.foreground).child(`Remove project ${name}?`))
          .child(
            div()
              .text_size(11.5)
              .line_height(1.4)
              .text_color(t.muted)
              .child(
                `Stops its running services and deletes ~/.config/localtrees/${project}.json after keeping a backup. Source folders are not touched.`,
              ),
          ),
      )
      .child(
        button(
          "lt-remove-cancel",
          "Cancel",
          (cx) => {
            this.confirmRemove = null;
            cx.notify();
          },
          { kind: "secondary", h: 26, px: 9, size: 11, off: busy },
        ),
      )
      .child(
        button("lt-remove-confirm", "Remove project", (cx) => this.removeProject(inst, cx), {
          kind: "danger",
          icon: ICONS.trash,
          busy,
          h: 26,
          px: 9,
          size: 11,
          tip: "Stop this project's services and delete its LocalTrees config",
        }),
      );
  }

  relocateProject(inst, folder, cx) {
    const key = instKey(inst);
    cx.spawn(async (cx) => {
      try {
        const path = `${home()}/.config/localtrees/${inst.project}.json`;
        const raw = await readTextFile(path);
        if (!raw) throw new Error(`Config file not found: ${path}`);
        let config;
        try {
          config = JSON.parse(raw);
        } catch {
          throw new Error(`Invalid JSON in ${path}`);
        }
        const next = cleanPath(folder);
        if (!next) throw new Error("The chosen folder is not valid.");
        const text = `${JSON.stringify({ ...config, dir: next }, null, 2)}\n`;
        try {
          await writeTextFile(`${path}.bak-${Date.now()}`, raw, null);
        } catch {}
        await writeTextFile(path, text, raw);
        this.dockerServices.delete(inst.project);
        this.missingDirs.delete(key);
        this.missingRepos.delete(key);
        this.pendingSelectProject = inst.project;
        this.lastDirCheck = 0;
        if (this.actionError?.key === key) this.actionError = null;
        notify({
          title: `Updated ${inst.name || inst.project}`,
          body: `Project folder: ${next}`,
          level: "success",
          timeout: 2200,
        });
        this.refresh(cx);
      } catch (error) {
        notify({
          title: "Could not update the project config",
          body: String(error?.message || error).slice(0, 280),
          level: "error",
        });
      }
      try {
        cx.notify();
      } catch {}
    });
  }

  locateProject(inst, cx) {
    cx.spawn(async (cx) => {
      try {
        const folder = await pickFolder({
          prompt: `Choose the folder for ${inst.name || inst.project}`,
        });
        if (!folder) return;
        this.relocateProject(inst, folder, cx);
      } catch (error) {
        notify({
          title: "Could not open the folder picker",
          body: String(error?.message || error).slice(0, 280),
          level: "error",
        });
      }
    });
  }

  createProjectDir(inst, cx) {
    const dir = inst.repo || inst.dir;
    if (!dir) return;
    cx.spawn(async (cx) => {
      try {
        const result = await exec("mkdir", ["-p", dir], { timeout: 5000 });
        if (result.code !== 0) throw new Error(cleanOutput(result) || `mkdir exited ${result.code}`);
        this.lastDirCheck = 0;
        notify({ title: "Folder created", body: dir, level: "success", timeout: 2000 });
        this.refresh(cx);
      } catch (error) {
        notify({
          title: "Could not create the folder",
          body: String(error?.message || error).slice(0, 280),
          level: "error",
        });
      }
    });
  }

  missingDirectoryBanner(t, inst, cx) {
    const key = instKey(inst);
    const repoMissing = this.missingRepos.has(key) || !inst.repo;
    const configPath = `${home()}/.config/localtrees/${inst.project}.json`;
    const title = repoMissing
      ? "Project directory is missing"
      : inst.worktree
        ? "Worktree folder is missing"
        : "Project folder is missing";
    const detail = repoMissing
      ? `${inst.repo || inst.dir || "(empty path)"} does not exist. Locate the folder to update ~/.config/localtrees/${inst.project}.json.`
      : inst.worktree
        ? `${inst.dir || "(empty path)"} does not exist. The project repo is at ${inst.repo}. Recreate this worktree from git or remove its stale entry.`
        : `${inst.dir || "(empty path)"} does not exist. The project repo is at ${inst.repo}; this configured folder is missing.`;
    const actions = h_flex().flex_none().gap(6).items_center();
    if (repoMissing) {
      actions.child(
        button("lt-locate-folder", "Locate folder…", (cx) => this.locateProject(inst, cx), {
          kind: "secondary",
          icon: ICONS.folder,
          h: 26,
          px: 9,
          size: 11,
          tip: "Choose the project folder and update the localtrees config",
        }),
      );
      if ((inst.repo || inst.dir) === inst.dir) {
        actions.child(
          button("lt-create-folder", "Create folder", (cx) => this.createProjectDir(inst, cx), {
            kind: "secondary",
            icon: ICONS.plus,
            h: 26,
            px: 9,
            size: 11,
            tip: "Create the empty folder at the configured path",
          }),
        );
      }
      actions.child(
        iconButton(
          "lt-copy-config-path",
          ICONS.copy,
          "Copy config path",
          (cx) => this.copyText(configPath, `cfg:${key}`, cx),
          { size: 26, glyph: 12 },
        ),
      );
    } else {
      actions.child(
        button("lt-open-repo", "Open repo", (cx) => this.openUrl(inst.repo, cx), {
          kind: "secondary",
          icon: ICONS.folder,
          h: 26,
          px: 9,
          size: 11,
          tip: "Open the project repo folder",
        }),
      );
      actions.child(
        iconButton(
          "lt-copy-missing-path",
          ICONS.copy,
          "Copy missing path",
          (cx) => this.copyText(inst.dir || "", `miss:${key}`, cx),
          { size: 26, glyph: 12 },
        ),
      );
    }
    return h_flex()
      .flex_none()
      .mx(20)
      .mb(4)
      .px(10)
      .py(8)
      .gap(8)
      .items_center()
      .rounded(8)
      .bg(fade(t.blocked, 0.1))
      .border_1()
      .border_color(fade(t.blocked, 0.35))
      .child(svg(ICONS.alert).size(14).flex_none().text_color(t.blocked))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().text_size(12).font_medium().text_color(t.foreground).child(title))
          .child(div().text_size(11.5).line_height(1.4).text_color(t.muted).child(detail)),
      )
      .child(actions);
  }

  actionErrorBanner(t, cx) {
    const error = this.actionError;
    if (!error) return null;
    const title =
      error.kind === "stop"
        ? "Could not stop the stack"
        : error.kind === "remove"
          ? "Could not remove the project"
          : error.kind === "task"
            ? "Could not run the task"
            : error.service
              ? `Could not start ${error.service}`
              : "Could not start the stack";
    const message = String(error.message || "");
    const short = message.length > 260 ? `${message.slice(0, 260)}…` : message;
    return h_flex()
      .flex_none()
      .mx(20)
      .mb(4)
      .px(10)
      .py(8)
      .gap(8)
      .items_center()
      .rounded(8)
      .bg(fade(t.ansi1, 0.1))
      .border_1()
      .border_color(fade(t.ansi1, 0.35))
      .child(svg(ICONS.alert).size(14).flex_none().text_color(t.ansi1))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(div().text_size(12).font_medium().text_color(t.foreground).child(title))
          .child(
            div()
              .text_size(11.5)
              .line_height(1.4)
              .text_color(t.muted)
              .tooltip(message)
              .child(short),
          ),
      )
      .child(
        button("lt-action-retry", "Retry", (cx) => this.retryActionError(cx), {
          kind: "secondary",
          icon: ICONS.refresh,
          h: 26,
          px: 9,
          size: 11,
          tip: "Try this action again",
        }),
      )
      .child(
        iconButton("lt-action-dismiss", ICONS.x, "Dismiss", (cx) => {
          this.actionError = null;
          cx.notify();
        }, { size: 26, glyph: 12 }),
      );
  }

  problemBanner(t) {
    return h_flex()
      .flex_none()
      .mx(20)
      .mb(4)
      .px(10)
      .py(8)
      .gap(8)
      .items_start()
      .rounded(8)
      .bg(fade(t.blocked, 0.1))
      .border_1()
      .border_color(fade(t.blocked, 0.35))
      .child(svg(ICONS.alert).size(14).flex_none().text_color(t.blocked))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(
            div()
              .text_size(12)
              .font_medium()
              .text_color(t.foreground)
              .child(this.problems.length === 1 ? "1 config problem" : `${this.problems.length} config problems`),
          )
          .child(
            div()
              .text_size(11.5)
              .line_height(1.4)
              .text_color(t.muted)
              .child(this.problems.slice(0, 4).join(" · ")),
          ),
      );
  }

  urlBar(t, inst, cx) {
    const url = inst.url || "";
    const live = Boolean(url);
    const token = `url:${instKey(inst)}`;
    const copied = this.copied === token;
    const bar = h_flex()
      .flex_none()
      .h(40)
      .px(10)
      .gap(8)
      .items_center()
      .rounded(9)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .child(svg(ICONS.link).size(14).flex_none().text_color(live ? t.muted : t.dim));
    bar.child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .font_family(mono())
        .text_size(12)
        .text_color(live ? t.foreground : t.dim)
        .tooltip(live ? "Primary public URL — click to copy" : "The stack publishes its URL once it is running")
        .when(live, (el) =>
          el
            .cursor_pointer()
            .hover((s) => s.text_color(t.accent))
            .on_click((_event, cx) => {
              cx.stop_propagation();
              this.copyText(url, token, cx);
            }),
        )
        .child(live ? url : "No public URL — start the stack to publish it"),
    );
    if (live) {
      bar.child(
        iconButton("lt-url-copy", copied ? ICONS.check : ICONS.copy, copied ? "Copied" : "Copy URL", (cx) => this.copyText(url, token, cx), {
          size: 26,
          glyph: 13,
          color: copied ? t.done : t.muted,
          hoverColor: copied ? t.done : t.foreground,
        }),
      );
      bar.child(
        button("lt-url-open", "Open", (cx) => this.openUrl(url, cx), {
          kind: "primary",
          icon: ICONS.open,
          h: 30,
          px: 11,
          size: 12,
          tip: "Open in the default browser",
        }),
      );
    }
    return bar;
  }

  sectionHead(t, title, meta) {
    return h_flex()
      .flex_none()
      .h(20)
      .items_center()
      .justify_between()
      .child(div().text_size(12).font_medium().text_color(t.foreground).child(title))
      .when(Boolean(meta), (el) => el.child(div().text_size(11).text_color(t.dim).child(meta)));
  }

  servicesSection(t, inst, cx) {
    const services = inst.services ?? [];
    const up = services.filter((svc) => svc.state === "up" || svc.state === "external").length;
    const starting = services.some((svc) => svc.state === "starting");
    const meta =
      services.length === 0
        ? "None declared"
        : `${up} of ${services.length} running${starting ? " · starting" : ""}`;
    const section = v_flex().flex_none().gap(8).child(this.sectionHead(t, "Services", meta));
    if (!services.length) {
      section.child(
        v_flex()
          .flex_none()
          .px(12)
          .py(14)
          .rounded(10)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .child(div().text_size(12).text_color(t.dim).child("This project has no services declared.")),
      );
      return section;
    }
    const card = v_flex()
      .flex_none()
      .rounded(10)
      .bg(t.surface)
      .border_1()
      .border_color(t.border)
      .overflow_hidden();
    services.forEach((svc, index) => card.child(this.serviceRow(t, inst, svc, index === services.length - 1, cx)));
    section.child(card);
    return section;
  }

  serviceRow(t, inst, svc, last, cx) {
    const info = stateInfo(svc.state);
    const key = instKey(inst);
    const svcKey = this.actionKey(inst, svc.id);
    const svcBusy = this.busy.has(svcKey);
    const stackBusy = this.isBusy(inst, null);
    const missing = this.missingDirs.has(key);
    const logsOpen =
      this.console?.kind === "logs" && this.console.key === key && this.console.service === svc.id;
    const url = svc.url || "";
    const label = svc.label || svc.id;
    const canStart = svc.managed && (svc.state === "down" || svc.state === "exited");

    const row = h_flex()
      .id(`lt-svc-${slug(key)}-${slug(svc.id)}`)
      .min_h(52)
      .flex_none()
      .px(12)
      .py(8)
      .gap(10)
      .items_center()
      .child(
        h_flex()
          .w_full()
          .min_w(0)
          .gap(10)
          .items_center()
      .child(
        h_flex()
          .w(14)
          .flex_none()
          .items_center()
          .justify_center()
          .when(svc.state === "starting", (el) =>
            el.child(svg(ICONS.spinner).size(13).flex_none().text_color(info.color).spin(900)),
          )
          .when(svc.state !== "starting", (el) => el.child(dot(info.color, 7))),
      )
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(
            h_flex()
              .min_w(0)
              .gap(6)
              .items_center()
              .child(
                div()
                  .min_w(0)
                  .truncate()
                  .text_size(13)
                  .font_medium()
                  .text_color(t.foreground)
                  .child(label),
              )
              .child(
                div()
                  .flex_none()
                  .font_family(mono())
                  .text_size(10.5)
                  .text_color(t.dim)
                  .child(svc.id),
              ),
          )
          .when(Boolean(url), (el) =>
            el.child(
              div()
                .id(`lt-svc-url-${slug(key)}-${slug(svc.id)}`)
                .w_full()
                .min_w(0)
                .truncate()
                .font_family(mono())
                .text_size(11.5)
                .text_color(t.muted)
                .tooltip("Click to copy URL")
                .cursor_pointer()
                .hover((s) => s.text_color(t.accent))
                .on_click((_event, cx) => {
                  cx.stop_propagation();
                  this.copyText(url, `svc:${key}:${svc.id}`, cx);
                })
                .child(url),
            ),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .child(
            div()
              .flex_none()
              .pr(4)
              .text_size(11.5)
              .text_color(info.color)
              .child(info.label),
          )
          .when(canStart, (el) =>
            el.child(
              iconButton(
                `lt-svc-start-${slug(key)}-${slug(svc.id)}`,
                ICONS.play,
                `Start ${label} only`,
                (cx) => this.startStack(inst, svc.id, cx),
                {
                  size: 26,
                  glyph: 12,
                  busy: svcBusy,
                  off: !svcBusy && (stackBusy || missing),
                  color: svcBusy ? t.muted : info.color,
                },
              ),
            ),
          )
          .when(svc.managed, (el) =>
            el.child(
              iconButton(
                `lt-svc-logs-${slug(key)}-${slug(svc.id)}`,
                ICONS.terminal,
                logsOpen ? "Hide logs" : "View logs",
                (cx) => this.toggleLogs(inst, svc, cx),
                { size: 26, glyph: 13, on: logsOpen, color: logsOpen ? t.foreground : t.muted },
              ),
            ),
          )
          .when(Boolean(url), (el) =>
            el.child(
              iconButton(
                `lt-svc-open-${slug(key)}-${slug(svc.id)}`,
                ICONS.open,
                "Open in browser",
                (cx) => this.openUrl(url, cx),
                { size: 26, glyph: 13 },
              ),
            ),
          ),
      ),
      );

    if (last) return row;
    return v_flex().flex_none().child(row).child(hairline());
  }

  tasksSection(t, inst, cx) {
    const tasks = inst.tasks ?? [];
    return v_flex()
      .flex_none()
      .gap(8)
      .child(this.sectionHead(t, "Tasks", `${tasks.length} declared`))
      .child(
        v_flex()
          .flex_none()
          .rounded(10)
          .bg(t.surface)
          .border_1()
          .border_color(t.border)
          .overflow_hidden()
          .children(tasks.map((task, index) => this.taskRow(t, inst, task, index === tasks.length - 1, cx))),
      );
  }

  taskRow(t, inst, task, last, cx) {
    const key = instKey(inst);
    const mine = Boolean(this.task && this.task.key === key && this.task.id === task.id);
    const running = mine && this.task.state === "running";
    const outcome = mine ? this.taskOutcome(this.task, t) : null;
    const anyRunning = this.task?.state === "running";
    const stackBusy = this.isBusy(inst, null);
    const missing = this.missingDirs.has(key);
    const label = task.label || task.id;
    const needs = Array.isArray(task.needs) && task.needs.length ? `needs ${task.needs.join(", ")}` : "";
    const meta = [task.id, task.cmd, needs].filter(Boolean).join(" · ");
    const buttonLabel = running ? "Running" : mine ? "Run again" : "Run";

    const content = h_flex()
      .w_full()
      .min_w(0)
      .min_h(50)
      .px(12)
      .py(8)
      .gap(10)
      .items_center()
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(2)
          .child(
            h_flex()
              .min_w(0)
              .gap(7)
              .items_center()
              .child(
                div()
                  .min_w(0)
                  .truncate()
                  .text_size(13)
                  .font_medium()
                  .text_color(running ? t.working : t.foreground)
                  .child(label),
              )
              .when(mine && this.task.state !== "running", (el) =>
                el.child(
                  div()
                    .flex_none()
                    .text_size(10.5)
                    .text_color(outcome.color)
                    .child(
                      this.task.state === "done"
                        ? this.task.exit === 0
                          ? "Done"
                          : `Failed · exit ${this.task.exit ?? "?"}`
                        : outcome.text,
                    ),
                ),
              ),
          )
          .child(
            div()
              .w_full()
              .min_w(0)
              .truncate()
              .font_family(mono())
              .text_size(11)
              .text_color(t.dim)
              .tooltip(meta)
              .child(meta),
          ),
      )
      .child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .when(mine, (el) =>
            el.child(
              iconButton(
                `lt-task-out-${slug(key)}-${slug(task.id)}`,
                ICONS.terminal,
                running ? "View task progress" : "View output",
                (cx) => this.toggleTaskOutput(inst, task, cx),
                {
                  size: 26,
                  glyph: 13,
                  on:
                    this.console?.kind === "task" &&
                    this.console.key === key &&
                    this.console.taskId === task.id,
                },
              ),
            ),
          )
          .child(
            button(
              `lt-task-${slug(key)}-${slug(task.id)}`,
              buttonLabel,
              (cx) => this.startTask(inst, task, cx),
              {
                kind: "secondary",
                icon: running ? null : ICONS.play,
                busy: running,
                off: !running && (anyRunning || stackBusy || missing),
                h: 28,
                px: 9,
                size: 11.5,
                tip: missing
                  ? "The project directory does not exist"
                  : "Run this task; its needs start first",
              },
            ),
          ),
      );

    if (last) {
      return h_flex().flex_none().child(content);
    }
    return v_flex().flex_none().child(content).child(hairline());
  }

  // --- render: console ----------------------------------------------------

  consoleView(t, inst, cx) {
    const current = this.console;
    if (!current) return null;
    const isTask = current.kind === "task";
    const running = isTask && this.task?.state === "running";
    const task = isTask ? this.task : null;
    const outcome = isTask && task ? this.taskOutcome(task, t) : null;
    const title = isTask
      ? `Task · ${task?.label || current.taskId}`
      : `Logs · ${this.serviceLabel(inst, current.service)}`;
    const raw = isTask ? task?.output ?? "" : this.log?.text ?? "";
    const error = isTask ? null : this.log?.error ?? null;
    const loading = isTask ? false : Boolean(this.log?.loading);
    const token = "console";
    const copied = this.copied === token;
    const copyLabel = copied ? "Copied" : "Copy output";

    const header = h_flex()
      .h(34)
      .flex_none()
      .px(20)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .bg(t.chrome)
      .child(svg(ICONS.terminal).size(13).flex_none().text_color(t.muted))
      .child(div().min_w(0).truncate().text_size(12).font_medium().text_color(t.foreground).child(title))
      .when(isTask && task, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(10.5)
            .text_color(outcome.color)
            .child(outcome.text),
        ),
      )
      .when(!isTask && error, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child("Unavailable")))
      .child(div().flex_1())
      .when(!isTask, (el) =>
        el
          .child(
            iconButton("lt-log-refresh", ICONS.refresh, "Refresh logs", (cx) => this.loadLogs(inst, cx, false), {
              size: 26,
              glyph: 12,
              busy: loading,
            }),
          )
          .child(
            iconButton(
              "lt-console-copy",
              copied ? ICONS.check : ICONS.copy,
              copied ? "Copied" : copyLabel,
              (cx) => this.copyText(raw, token, cx),
              { size: 26, glyph: 12, off: !raw, color: copied ? t.done : t.muted },
            ),
          ),
      )
      .when(isTask, (el) =>
        el.child(
          iconButton(
            "lt-console-copy",
            copied ? ICONS.check : ICONS.copy,
            copied ? "Copied" : copyLabel,
            (cx) => this.copyText(raw, token, cx),
            { size: 26, glyph: 12, off: !raw, color: copied ? t.done : t.muted },
          ),
        ),
      )
      .when(isTask && running && task, (el) =>
        el.child(
          button(
            "lt-task-cancel",
            task.canceling ? "Canceling" : "Cancel",
            (cx) => this.cancelTask(cx),
            {
              kind: "secondary",
              icon: task.canceling ? null : ICONS.stop,
              busy: task.canceling,
              off: !task.job && !task.canceling,
              h: 26,
              px: 9,
              size: 11,
              tip: "Stop this task and its children",
            },
          ),
        ),
      )
      .child(
        iconButton("lt-console-close", ICONS.x, "Close console", (cx) => this.closeConsole(cx), {
          size: 26,
          glyph: 12,
        }),
      );

    const body = v_flex().flex_1().min_h(0).overflow_y_scrollbar().px(20).py(10).bg(t.background);
    if (loading && !raw && !error) {
      body.child(
        h_flex()
          .gap(7)
          .items_center()
          .text_size(11.5)
          .text_color(t.muted)
          .child(svg(ICONS.spinner).size(12).flex_none().spin(900))
          .child("Reading logs…"),
      );
    } else if (running && !raw) {
      body.child(
        h_flex()
          .gap(7)
          .items_center()
          .text_size(11.5)
          .text_color(t.muted)
          .child(svg(ICONS.spinner).size(12).flex_none().spin(900))
          .child(task?.canceling ? "Canceling task…" : "Running task…"),
      );
    } else if (error) {
      body.child(div().text_size(11.5).line_height(1.4).text_color(t.ansi1).child(error));
    } else if (raw) {
      if (isTask && task?.truncated) {
        body.child(
          div()
            .pb(4)
            .text_size(10.5)
            .text_color(t.dim)
            .child("Showing the last 64 KB of output."),
        );
      }
      body.child(this.linesView(raw, t));
    } else {
      body.child(
        div()
          .text_size(11.5)
          .text_color(t.dim)
          .child(isTask ? "(no output)" : "No log output yet."),
      );
    }

    return v_flex()
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .border_t(1)
      .border_color(t.border)
      .child(header)
      .child(body);
  }

  linesView(text, t) {
    const cleaned = stripAnsi(String(text ?? "")).replace(/\r\n?/g, "\n");
    const all = cleaned.split("\n");
    const limit = 1200;
    const shown = all.length > limit ? all.slice(all.length - limit) : all;
    const view = v_flex().w_full().gap(0);
    if (all.length > shown.length) {
      view.child(
        div()
          .text_size(10.5)
          .text_color(t.dim)
          .child(`… ${all.length - shown.length} earlier lines hidden`),
      );
    }
    for (const line of shown) {
      view.child(
        div()
          .w_full()
          .font_family(mono())
          .text_size(11.5)
          .line_height(1.5)
          .text_color(t.muted)
          .child(line.length ? line : " "),
      );
    }
    return view;
  }
}
