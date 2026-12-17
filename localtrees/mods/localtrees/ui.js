// LocalTrees mod UI primitives: one source for colors, buttons, icons and state
// language so every surface in the panel reads like the same product.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings, theme } from "herdr";

export const ICONS = {
  logo: "mods/localtrees/logo.svg",
  refresh: "mods/localtrees/refresh.svg",
  copy: "mods/localtrees/copy.svg",
  open: "mods/localtrees/open.svg",
  x: "mods/localtrees/x.svg",
  chevronRight: "mods/localtrees/chevron-right.svg",
  chevronDown: "mods/localtrees/chevron-down.svg",
  search: "mods/localtrees/search.svg",
  branch: "mods/localtrees/branch.svg",
  spinner: "mods/localtrees/spinner.svg",
  check: "mods/localtrees/check.svg",
  terminal: "mods/localtrees/terminal.svg",
  play: "mods/localtrees/play.svg",
  stop: "mods/localtrees/stop.svg",
  alert: "mods/localtrees/alert.svg",
  link: "mods/localtrees/link.svg",
  follow: "mods/localtrees/follow.svg",
  folder: "mods/localtrees/folder.svg",
  plus: "mods/localtrees/plus.svg",
  trash: "mods/localtrees/trash.svg",
};

export const mono = () => settings()?.font_family || "JetBrains Mono";

// A theme color with its alpha multiplied. Accepts #rrggbb and #rrggbbaa.
export function fade(color, alpha) {
  if (typeof color !== "string" || !color.startsWith("#") || (color.length !== 7 && color.length !== 9)) return color;
  const base = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
  const v = Math.round(Math.max(0, Math.min(1, base * alpha)) * 255).toString(16);
  return color.slice(0, 7) + (v.length < 2 ? "0" + v : v);
}

export function dot(color, size = 7) {
  return div().flex_none().size(size).rounded(size / 2).bg(color);
}

// The five service states, in plain words (sentence case) and one semantic color.
const STATE = {
  up: { label: "Running", tone: "done" },
  starting: { label: "Starting", tone: "working" },
  down: { label: "Stopped", tone: "dim" },
  exited: { label: "Exited", tone: "blocked" },
  external: { label: "External", tone: "accent" },
  declared: { label: "Declared", tone: "dim" },
};

export function stateInfo(state) {
  const t = theme();
  const known = STATE[state];
  if (known) return { label: known.label, color: t[known.tone] ?? t.muted };
  const label = state ? String(state)[0].toUpperCase() + String(state).slice(1) : "Unknown";
  return { label, color: t.muted };
}

function clickable(el, action, o, lit) {
  if (o.off) return el.opacity(0.4);
  if (o.busy) return el.opacity(0.7);
  return el
    .cursor_pointer()
    .hover((s) => lit(s, false))
    .active((s) => lit(s, true))
    .on_click((event, cx) => {
      cx.stop_propagation();
      action(cx);
      cx.notify();
    });
}

// A labelled button. Kinds: primary (the one action this surface is for),
// secondary (a quiet outlined control) and ghost (inline, borderless).
export function button(id, label, action, o = {}) {
  const t = theme();
  const el = h_flex()
    .id(id)
    .flex_none()
    .h(o.h ?? 30)
    .px(o.px ?? 11)
    .gap(6)
    .items_center()
    .rounded(7)
    .text_size(o.size ?? 12)
    .font_medium();
  if (o.busy) {
    el.child(svg(ICONS.spinner).size(13).flex_none().spin(900));
  } else if (o.icon) {
    el.child(svg(o.icon).size(13).flex_none());
  }
  if (label) el.child(div().flex_none().whitespace_nowrap().child(label));
  if (o.tip) el.tooltip(o.tip);

  if (o.kind === "primary") {
    el.bg(o.off ? fade(t.solid, 0.45) : t.solid).text_color(t.solid_foreground);
    return clickable(el, action, o, (s, down) => s.opacity(down ? 0.76 : 0.88));
  }
  if (o.kind === "secondary") {
    el.bg(t.surface).border_1().border_color(t.border).text_color(t.foreground);
    return clickable(el, action, o, (s, down) => s.bg(down ? t.selected : t.hover).border_color(t.input));
  }
  if (o.kind === "danger") {
    el.bg(fade(t.ansi1, 0.14)).border_1().border_color(fade(t.ansi1, 0.4)).text_color(t.ansi1);
    return clickable(el, action, o, (s, down) =>
      s.bg(fade(t.ansi1, down ? 0.3 : 0.22)).border_color(t.ansi1),
    );
  }
  el.text_color(o.on ? t.foreground : t.muted);
  if (o.on) el.bg(t.selected);
  return clickable(el, action, o, (s, down) => s.bg(down ? t.selected : t.hover).text_color(t.foreground));
}

// A square icon-only control with a tooltip naming what it does.
export function iconButton(id, path, tip, action, o = {}) {
  const t = theme();
  const size = o.size ?? 28;
  const el = h_flex()
    .id(id)
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(o.radius ?? 7)
    .text_color(o.on ? t.foreground : o.color ?? t.muted)
    .tooltip(tip);
  if (o.on) el.bg(t.selected);
  el.child(
    o.busy
      ? svg(ICONS.spinner).size(o.glyph ?? 14).flex_none().spin(900).text_color(o.color ?? t.muted)
      : svg(path).size(o.glyph ?? 14).flex_none(),
  );
  return clickable(el, action, o, (s, down) =>
    s.bg(down ? t.selected : t.hover).text_color(o.hoverColor ?? t.foreground),
  );
}

// A 1px divider shared by rows inside a card.
export function hairline() {
  return div().flex_none().h(1).w_full().bg(fade(theme().border, 0.8));
}
