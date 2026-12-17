#!/bin/sh
# LocalTrees for Herdr — installer / uninstaller
#
#   sh install.sh [install] [--layout NAME]
#   sh install.sh uninstall [--layout NAME]
#
# Install copies localtrees/mods/localtrees into ~/.config/herdr-app/mods,
# merges the mod's keys into keys.json, adds the launcher block to the active
# personal layout when it can (shipped layouts are never edited), and runs
# `herdr-app check`. Existing files are backed up under
# ~/.config/herdr-app/.localtrees-install/backups/<timestamp>/.
#
# Environment:
#   HERDR_APP_HOME             Herdr's folder (default ~/.config/herdr-app)
#   HERDR_APP_BIN              the herdr-app command (default: found on PATH)
#   HERDR_LOCALTREES_LAYOUT    personal layout to edit instead of the active one
#   LOCALTREES_HERDR_REPO      GitHub owner/repo for remote installs
#   LOCALTREES_HERDR_REF       git ref for remote installs (default main)

set -eu

REPO="${LOCALTREES_HERDR_REPO:-meperdev/herdr-localtrees}"
REF="${LOCALTREES_HERDR_REF:-main}"
EXAMPLE="localtrees"
MOD="localtrees"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
SHIPPED_LAYOUTS="main terminals win98"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$HERDR_HOME/.localtrees-install/backups/$STAMP"

say() { printf '%s\n' "$*"; }
die() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
LocalTrees for Herdr — install or remove the mod.

  sh install.sh [install] [--layout NAME]   install or update the mod
  sh install.sh uninstall [--layout NAME]   remove the mod, keys and launcher blocks
  sh install.sh --help

The installer needs python3 (to merge keys.json and layouts) and herdr-app.
It backs up every file it replaces under
~/.config/herdr-app/.localtrees-install/backups/<timestamp>/.

Environment:
  HERDR_APP_HOME            Herdr's folder (default ~/.config/herdr-app)
  HERDR_APP_BIN             the herdr-app command (default: found on PATH)
  HERDR_LOCALTREES_LAYOUT   layout to edit instead of the active one
  LOCALTREES_HERDR_REPO     GitHub owner/repo for remote installs
  LOCALTREES_HERDR_REF      git ref for remote installs (default main)
EOF
}

ACTION="install"
LAYOUT_OVERRIDE="${HERDR_LOCALTREES_LAYOUT:-}"
while [ $# -gt 0 ]; do
  case "$1" in
    install|uninstall) ACTION="$1" ;;
    --layout)
      [ $# -ge 2 ] || die "--layout needs a layout name"
      LAYOUT_OVERRIDE="$2"
      shift
      ;;
    --layout=*) LAYOUT_OVERRIDE="${1#--layout=}" ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1 (try --help)" ;;
  esac
  shift
done

[ -d "$HERDR_HOME" ] || die "Herdr app folder not found: $HERDR_HOME (set HERDR_APP_HOME)"
command -v python3 >/dev/null 2>&1 || die "python3 is required to merge keys.json and layouts"
python3 -c 'import json' >/dev/null 2>&1 || die "python3 is required to merge keys.json and layouts"

find_herdr() {
  if [ -n "${HERDR_APP_BIN:-}" ]; then
    [ -x "$HERDR_APP_BIN" ] || return 1
    printf '%s\n' "$HERDR_APP_BIN"
    return 0
  fi
  if command -v herdr-app >/dev/null 2>&1; then
    command -v herdr-app
    return 0
  fi
  if [ -x "$HOME/.local/bin/herdr-app" ]; then
    printf '%s\n' "$HOME/.local/bin/herdr-app"
    return 0
  fi
  return 1
}
HERDR_BIN="$(find_herdr || true)"
[ -n "$HERDR_BIN" ] || die "herdr-app not found (set HERDR_APP_BIN)"

TMP_DIR=""
cleanup() { [ -z "$TMP_DIR" ] || rm -rf "$TMP_DIR"; }
trap cleanup EXIT INT TERM HUP

resolve_source() {
  case "$0" in
    */*) SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)" ;;
    *) SCRIPT_DIR="$(pwd)" ;;
  esac
  if [ -f "$SCRIPT_DIR/$EXAMPLE/mods/$MOD/mod.json" ]; then
    SRC="$SCRIPT_DIR/$EXAMPLE"
    return 0
  fi
  TMP_DIR="$(mktemp -d 2>/dev/null || mktemp -d -t localtrees-herdr)"
  URL="https://github.com/$REPO/archive/refs/heads/$REF.tar.gz"
  say "Downloading $REPO ($REF)..."
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$URL" -o "$TMP_DIR/repo.tar.gz"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$TMP_DIR/repo.tar.gz" "$URL"
  else
    die "curl or wget is required for remote installs"
  fi
  tar -xzf "$TMP_DIR/repo.tar.gz" -C "$TMP_DIR"
  FOUND="$(find "$TMP_DIR" -maxdepth 6 -type f -path "*/$EXAMPLE/mods/$MOD/mod.json" | head -n 1 || true)"
  [ -n "$FOUND" ] || die "package $EXAMPLE/mods/$MOD/mod.json not found in $REPO@$REF"
  SRC="$(dirname "$(dirname "$(dirname "$FOUND")")")"
}

install_mod() {
  resolve_source
  mkdir -p "$HERDR_HOME/mods" "$BACKUP_DIR"
  if [ -d "$HERDR_HOME/mods/$MOD" ]; then
    cp -R "$HERDR_HOME/mods/$MOD" "$BACKUP_DIR/mods-$MOD"
    rm -rf "$HERDR_HOME/mods/$MOD"
  fi
  cp -R "$SRC/mods/$MOD" "$HERDR_HOME/mods/$MOD"
  say "Installed $HERDR_HOME/mods/$MOD"
  "$HERDR_BIN" check "$HERDR_HOME/mods/$MOD" || die "herdr-app check failed for $HERDR_HOME/mods/$MOD"

  python3 - "$SRC/keys.json" "$HERDR_HOME/keys.json" "$BACKUP_DIR/keys.json" "$HERDR_HOME/layouts" "$HERDR_BIN" "$LAYOUT_OVERRIDE" "$BACKUP_DIR" "$SHIPPED_LAYOUTS" "$MOD" <<'PY'
import copy
import json
import os
import shutil
import subprocess
import sys

key_src, key_dst, key_bak, layouts_dir, herdr_bin, layout_override, backup_dir, shipped_text, mod = sys.argv[1:10]
shipped = set(shipped_text.split())
chosen_layout = None


def load_json(path):
    with open(path, encoding="utf-8-sig") as handle:
        return json.load(handle)


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, ensure_ascii=False)
        handle.write("\n")


def launcher_block(bar):
    props = {"role": "launcher"}
    if bar:
        props["bar"] = True
    return {
        "id": "localtrees-launcher",
        "type": "block",
        "size": {"px": 32},
        "content": {"mod": mod, "props": props},
    }


def has_launcher(node):
    if isinstance(node, dict):
        content = node.get("content")
        if isinstance(content, dict) and content.get("mod") == mod:
            props = content.get("props") if isinstance(content.get("props"), dict) else {}
            if props.get("role") == "launcher":
                return True
        for child in node.get("children") or []:
            if has_launcher(child):
                return True
    elif isinstance(node, list):
        for child in node:
            if has_launcher(child):
                return True
    return False


def migrate_old_launcher(node):
    changed = False
    if isinstance(node, dict):
        content = node.get("content")
        if isinstance(content, dict) and content.get("mod") == "localtrees-launcher":
            content["mod"] = mod
            props = content.get("props") if isinstance(content.get("props"), dict) else {}
            props["role"] = "launcher"
            content["props"] = props
            changed = True
        for child in node.get("children") or []:
            changed = migrate_old_launcher(child) or changed
    elif isinstance(node, list):
        for child in node:
            changed = migrate_old_launcher(child) or changed
    return changed


def convert_status_block(parent):
    if not isinstance(parent, dict):
        return False
    kids = parent.get("children")
    if isinstance(kids, list):
        if kids:
            last = kids[-1]
            if (
                isinstance(last, dict)
                and last.get("type") == "block"
                and last.get("id") == "status"
            ):
                content = last.get("content")
                if (
                    isinstance(content, dict)
                    and content.get("mod") in ("gentle-status", "workspace-status")
                ):
                    inner = copy.deepcopy(last)
                    inner["size"] = {"weight": 1}
                    kids[-1] = {
                        "id": "status-bar",
                        "type": "row",
                        "resizable": False,
                        "size": last.get("size", {"px": 28}),
                        "children": [inner, launcher_block(True)],
                    }
                    return True
        for child in kids:
            if convert_status_block(child):
                return True
    return False


def append_to_status_row(parent):
    if not isinstance(parent, dict):
        return False
    if parent.get("type") == "row" and parent.get("id") in ("status-row", "status-bar"):
        parent.setdefault("children", []).append(launcher_block(False))
        return True
    for child in parent.get("children") or []:
        if append_to_status_row(child):
            return True
    return False


def merge_keys():
    try:
        wanted = load_json(key_src)
    except Exception as error:
        print("keys.json: could not read package keys (%s); skipped" % error)
        return
    existed = os.path.exists(key_dst)
    if existed:
        try:
            keys = load_json(key_dst)
        except Exception as error:
            print("keys.json: invalid JSON (%s); left untouched" % error)
            return
    else:
        keys = {}
    changed = False
    for section, entries in wanted.items():
        if not isinstance(entries, dict):
            continue
        current = keys.get(section)
        if not isinstance(current, dict):
            if current is not None:
                print("keys.json: kept existing %s section (not a JSON object)" % section)
                continue
            current = {}
            keys[section] = current
        for key, value in entries.items():
            if key in current:
                if current[key] != value:
                    print(
                        "keys.json: kept existing %s %s = %s (wanted %s)"
                        % (section, key, current[key], value)
                    )
            else:
                current[key] = value
                changed = True
    if changed:
        if existed:
            os.makedirs(os.path.dirname(key_bak), exist_ok=True)
            shutil.copy2(key_dst, key_bak)
        save_json(key_dst, keys)
        print("Updated %s" % key_dst)
    else:
        print("keys.json: LocalTrees keys already present")


def install_layout():
    global chosen_layout
    layout = layout_override.strip()
    if not layout:
        try:
            raw = subprocess.check_output([herdr_bin, "status"], text=True, stderr=subprocess.DEVNULL)
            layout = (json.loads(raw) or {}).get("layout", "")
        except Exception as error:
            print("Could not read the active layout (%s); skipping layout setup" % error)
            return
    if not layout:
        print("No active layout found; skipping layout setup")
        return
    if layout in shipped:
        print(
            "Active layout '%s' ships with Herdr and is replaced on every start; left untouched."
            % layout
        )
        print("  Alt+Shift+S and the LocalTrees palette entry work in every layout.")
        print("  To show the tree icon, add the launcher block to a personal layout:")
        print('    {"id":"localtrees-launcher","type":"block","size":{"px":32},"content":{"mod":"localtrees","props":{"role":"launcher"}}}')
        return
    path = os.path.join(layouts_dir, layout + ".json")
    if not os.path.isfile(path):
        print("Layout file not found: %s; skipping layout setup" % path)
        print("  Pass --layout <personal-layout> or paste the launcher block into one by hand.")
        return
    chosen_layout = layout
    try:
        data = load_json(path)
    except Exception as error:
        print("Layout %s: invalid JSON (%s); left untouched" % (path, error))
        return
    changed = migrate_old_launcher(data)
    if has_launcher(data):
        if changed:
            os.makedirs(os.path.join(backup_dir, "layouts"), exist_ok=True)
            shutil.copy2(path, os.path.join(backup_dir, "layouts", layout + ".json"))
            save_json(path, data)
            print("Updated layout '%s': migrated the old launcher mod to mod %s" % (layout, mod))
        else:
            print("Layout '%s' already has the LocalTrees launcher" % layout)
        return
    if convert_status_block(data):
        changed = True
    elif append_to_status_row(data):
        changed = True
    if not changed:
        print("No status row found in layout '%s'; shortcut and palette still work." % layout)
        print("  To show the tree icon, add this block inside a row of that layout:")
        print('    {"id":"localtrees-launcher","type":"block","size":{"px":32},"content":{"mod":"localtrees","props":{"role":"launcher"}}}')
        return
    os.makedirs(os.path.join(backup_dir, "layouts"), exist_ok=True)
    shutil.copy2(path, os.path.join(backup_dir, "layouts", layout + ".json"))
    save_json(path, data)
    print("Updated layout '%s': added the LocalTrees launcher" % layout)


def sync_active_layout():
    # An external edit to the layout file is not seen by a running window, and a
    # later layout command (resize/show/hide from another mod) can save the stale
    # tree back over it. Push the edited tree through layout.set so the live
    # window and its click state both own the launcher.
    if not chosen_layout:
        return
    path = os.path.join(layouts_dir, chosen_layout + ".json")
    try:
        data = load_json(path)
        if not has_launcher(data):
            return
    except Exception:
        return
    try:
        raw = subprocess.check_output([herdr_bin, "status"], text=True, stderr=subprocess.DEVNULL)
        active = (json.loads(raw) or {}).get("layout", "")
    except Exception:
        return
    if active != chosen_layout:
        return
    try:
        result = subprocess.run(
            [herdr_bin, "do", "layout.set", "--layout", json.dumps(data, separators=(",", ":"))],
            text=True,
            capture_output=True,
            timeout=10,
        )
    except Exception:
        return
    if result.returncode == 0:
        print("Reloaded layout '%s' in the running Herdr window" % chosen_layout)


merge_keys()
install_layout()
sync_active_layout()
PY

  say "LocalTrees for Herdr installed."
  say "  Panel: Alt+Shift+S, the LocalTrees palette entry, or the tree icon in the status row."
  say "  Backups: $BACKUP_DIR"
}

uninstall_mod() {
  mkdir -p "$BACKUP_DIR"
  if [ -d "$HERDR_HOME/mods/$MOD" ]; then
    cp -R "$HERDR_HOME/mods/$MOD" "$BACKUP_DIR/mods-$MOD"
    rm -rf "$HERDR_HOME/mods/$MOD"
    say "Removed $HERDR_HOME/mods/$MOD"
  else
    say "Mod folder not present: $HERDR_HOME/mods/$MOD"
  fi
  if [ -d "$HERDR_HOME/mods/localtrees-launcher" ]; then
    cp -R "$HERDR_HOME/mods/localtrees-launcher" "$BACKUP_DIR/mods-localtrees-launcher"
    rm -rf "$HERDR_HOME/mods/localtrees-launcher"
    say "Removed old $HERDR_HOME/mods/localtrees-launcher"
  fi

  python3 - "$HERDR_HOME/keys.json" "$BACKUP_DIR/keys.json" "$HERDR_HOME/layouts" "$BACKUP_DIR" "$MOD" <<'PY'
import json
import os
import shutil
import sys

key_dst, key_bak, layouts_dir, backup_dir, mod = sys.argv[1:6]

EXPECTED_KEYS = {
    "global": {
        "alt-shift-s": "mod.open:localtrees",
    },
    "mod:localtrees": {
        "escape": "localtrees.escape",
    },
    "mod:localtrees > Input": {
        "escape": "localtrees.escape",
    },
}


def load_json(path):
    with open(path, encoding="utf-8-sig") as handle:
        return json.load(handle)


def save_json(path, data):
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2, ensure_ascii=False)
        handle.write("\n")


def remove_launchers(node):
    changed = False
    if isinstance(node, dict):
        kids = node.get("children")
        if isinstance(kids, list):
            new_kids = []
            for child in kids:
                content = child.get("content") if isinstance(child, dict) else None
                ours = False
                if isinstance(content, dict):
                    if content.get("mod") == "localtrees-launcher":
                        ours = True
                    else:
                        props = content.get("props") if isinstance(content.get("props"), dict) else {}
                        if content.get("mod") == mod and props.get("role") == "launcher":
                            ours = True
                if ours:
                    changed = True
                    continue
                if remove_launchers(child):
                    changed = True
                new_kids.append(child)
            out = []
            for child in new_kids:
                if (
                    isinstance(child, dict)
                    and child.get("type") == "row"
                    and child.get("id") == "status-bar"
                    and isinstance(child.get("children"), list)
                    and len(child["children"]) == 1
                ):
                    only = child["children"][0]
                    if isinstance(only, dict) and only.get("type") == "block" and only.get("id") == "status":
                        restored = dict(only)
                        restored["size"] = child.get("size", {"px": 28})
                        out.append(restored)
                        changed = True
                        continue
                out.append(child)
            if changed:
                node["children"] = out
    elif isinstance(node, list):
        for child in list(node):
            if remove_launchers(child):
                changed = True
    return changed


def clean_layouts():
    if not os.path.isdir(layouts_dir):
        return
    for name in sorted(os.listdir(layouts_dir)):
        if not name.endswith(".json"):
            continue
        path = os.path.join(layouts_dir, name)
        try:
            data = load_json(path)
        except Exception:
            continue
        if remove_launchers(data):
            os.makedirs(os.path.join(backup_dir, "layouts"), exist_ok=True)
            shutil.copy2(path, os.path.join(backup_dir, "layouts", name))
            save_json(path, data)
            print("Updated layout %s: removed LocalTrees launcher blocks" % name[:-5])


def clean_keys():
    if not os.path.isfile(key_dst):
        return
    try:
        keys = load_json(key_dst)
    except Exception as error:
        print("keys.json: invalid JSON (%s); left untouched" % error)
        return
    changed = False
    for section, expected in EXPECTED_KEYS.items():
        current = keys.get(section)
        if not isinstance(current, dict):
            continue
        for key, value in expected.items():
            if current.get(key) == value:
                del current[key]
                changed = True
        if not current:
            keys.pop(section, None)
    if changed:
        os.makedirs(os.path.dirname(key_bak), exist_ok=True)
        shutil.copy2(key_dst, key_bak)
        save_json(key_dst, keys)
        print("Updated %s: removed LocalTrees keys" % key_dst)


clean_layouts()
clean_keys()
PY

  say "LocalTrees for Herdr uninstalled."
  say "  Backups kept under $BACKUP_DIR"
}

case "$ACTION" in
  install) install_mod ;;
  uninstall) uninstall_mod ;;
esac
