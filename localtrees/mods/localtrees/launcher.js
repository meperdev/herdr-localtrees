// LocalTrees launcher: brand mark for a status row, with live stack health.
// Rendered by the same mod when a block passes props { role: "launcher" }.
// Click opens the panel; clicking while it is open closes it (mod.open toggles).
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { checking, home, readTextFile, run, shared, theme, window as appWindow } from "herdr";

const ICON = "mods/localtrees/launcher.svg";
const POLL_VISIBLE_MS = 4000;
const POLL_OFFLINE_MS = 6000;

export class Launcher {
  constructor(props, cx) {
    this.port = 7080;
    this.instances = [];
    this.problems = 0;
    this.loaded = false;
    this.offline = false;
    this.loading = false;
    this.lastLoad = 0;
    this.bar = props?.bar === true;
    if (checking()) return;
    cx.spawn(async (cx) => {
      await this.readPort();
      this.refresh(cx);
    });
    cx.timer.every(1200, (cx) => this.tick(cx));
  }

  async readPort() {
    try {
      const raw = await readTextFile(`${home()}/.local/state/localtrees/settings.json`);
      if (!raw) return;
      const value = Number(JSON.parse(raw)?.port);
      if (Number.isInteger(value) && value >= 1 && value <= 65535) this.port = value;
    } catch {}
  }

  base() {
    return `http://localtrees.localhost${this.port === 80 ? "" : `:${this.port}`}`;
  }

  async api(path) {
    const response = await fetch(`${this.base()}${path}`);
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {}
    if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
    return data;
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const [instances, problems] = await Promise.all([
          this.api("/api/instances"),
          this.api("/api/problems").catch(() => null),
        ]);
        this.instances = Array.isArray(instances) ? instances : [];
        this.problems = Array.isArray(problems) ? problems.length : 0;
        this.offline = false;
      } catch {
        this.offline = true;
      } finally {
        this.loaded = true;
        this.loading = false;
        this.lastLoad = Date.now();
        try {
          cx.notify();
        } catch {}
      }
    });
  }

  tick(cx) {
    if (checking()) return;
    const win = appWindow();
    if (!win || win.visible === false || win.active === false) return;
    const every = this.offline ? POLL_OFFLINE_MS : POLL_VISIBLE_MS;
    if (!this.loading && Date.now() - this.lastLoad >= every) this.refresh(cx);
  }

  summary() {
    let running = 0;
    let starting = 0;
    let exited = 0;
    let partial = 0;
    for (const inst of this.instances) {
      const services = inst.services ?? [];
      const up = services.filter((s) => s.state === "up" || s.state === "external").length;
      const st = services.filter((s) => s.state === "starting").length;
      const ex = services.filter((s) => s.state === "exited").length;
      running += up;
      starting += st;
      exited += ex;
      if (up > 0 && ex > 0) partial += 1;
    }
    return { running, starting, exited, partial, worktrees: this.instances.length };
  }

  render() {
    const t = theme();
    const open = shared("localtrees.panel.open") === true;
    const sum = this.summary();
    let tone = null;
    if (this.loaded) {
      if (this.offline) tone = t.dim;
      else if (sum.partial > 0 || this.problems > 0) tone = t.blocked;
      else if (sum.starting > 0) tone = t.working;
      else if (sum.running > 0) tone = t.done;
      else tone = t.dim;
    }

    const parts = [];
    if (!this.loaded) parts.push("checking");
    else if (this.offline) parts.push("daemon offline");
    else {
      if (sum.running) parts.push(`${sum.running} running`);
      if (sum.starting) parts.push(`${sum.starting} starting`);
      if (sum.exited) parts.push(`${sum.exited} exited`);
      if (this.problems) parts.push(`${this.problems} config ${this.problems === 1 ? "problem" : "problems"}`);
      if (!parts.length) parts.push("no services running");
      if (sum.worktrees) parts.push(`${sum.worktrees} worktrees`);
    }
    const tip = `LocalTrees · ${parts.join(" · ")} · click to ${open ? "close" : "open"}`;
    const stateColor = open ? t.accent : t.muted;

    return h_flex()
      .id("lt-launcher")
      .size_full()
      .items_center()
      .justify_center()
      .when(this.bar, (el) => el.bg(t.chrome).border_t(1).border_color(t.border))
      .cursor_pointer()
      .tooltip(tip)
      .hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => {
        cx.stop_propagation();
        run("mod.open", { name: "localtrees" });
      })
      .child(
        h_flex()
          .relative()
          .size(26)
          .items_center()
          .justify_center()
          .rounded(6)
          .when(open, (el) => el.bg(t.selected))
          .child(
            svg(ICON)
              .size(15)
              .flex_none()
              .text_color(stateColor)
              .when(!open, (el) => el.hover((s) => s.text_color(t.foreground))),
          )
          .when(tone, (el) =>
            el.child(
              div()
                .absolute()
                .top(2)
                .right(2)
                .size(7)
                .rounded(4)
                .bg(tone)
                .border_1()
                .border_color(t.chrome),
            ),
          ),
      );
  }
}
