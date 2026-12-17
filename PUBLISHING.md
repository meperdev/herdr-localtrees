# Publishing LocalTrees for Herdr

Herdr's own guide (inside Herdr: `~/.config/herdr-app/AGENTS.md`) describes how
community layouts and mods reach **herdr.dev/mods**:

> People share layouts at herdr.dev/layouts and mods at herdr.dev/mods. Each is
> a folder laid out like this home: a layout has `layouts/<name>.json` and the
> `mods/<name>/` it needs; a mod is a piece for the person's own window, so it
> has only `mods/<name>/` and maybe a `keys.json` with the keys it expects. Both
> have a `RECIPE.md` (the brief to build it from scratch) and a `preview.png`.
> The files are one build of the recipe.
>
> To share one: put that folder in a public GitHub repo (one folder each if
> there are several), write its `RECIPE.md`, save a screenshot of it as
> `preview.png` and add the repo topic `herdr-layout` for a layout or
> `herdr-mod` for a mod. It shows up at herdr.dev/layouts or herdr.dev/mods
> within the hour.

## This repository's shape

```
herdr-localtrees/
  install.sh                 # install / uninstall
  uninstall.sh               # convenience wrapper
  README.md                  # user-facing overview and troubleshooting
  CHANGELOG.md
  LICENSE                    # MIT
  PUBLISHING.md
  localtrees/                # the mod package folder herdr.dev/mods reads
    RECIPE.md                # brief to rebuild the mod from scratch
    preview.png              # screenshot of the mod in Herdr
    keys.json                # keys the mod expects (global + mod contexts)
    mods/localtrees/         # the single mod: panel + launcher copy
      mod.json
      main.js
      launcher.js
      ui.js
      *.svg
```

The launcher (status-row icon) is a second *copy* of the same mod rendered when
a layout block passes `{"role": "launcher"}`; that keeps the package to one
`mods/<name>/` folder as herdr.dev expects. The installer merges `keys.json`
and adds the launcher block to personal layouts.

## Release checklist

1. **Verify from a clean Herdr home.** Copy `~/.config/herdr-app` to a temp
   directory or use a throwaway `HERDR_APP_HOME`, then run:
   ```sh
   HERDR_APP_HOME=/tmp/herdr-test sh install.sh --layout test-layout
   HERDR_APP_HOME=/tmp/herdr-test sh uninstall.sh
   ```
   Check that keys merge without overwriting existing values, personal layouts
   gain the launcher block (status-row append or status-block wrap), shipped
   layouts are untouched, and backups land under `.localtrees-install/backups/`.
2. **Run the mod's own check** on the packaged folder:
   ```sh
   herdr-app check localtrees/mods/localtrees
   ```
3. **Refresh `preview.png`** with a current screenshot of the panel open on a
   useful worktree (services visible, maybe one running). `herdr-app shot`
   saves the window frame.
4. **Commit and tag**:
   ```sh
   git init -b main
   git add .
   git commit -m "feat: LocalTrees for Herdr 1.0.0"
   git tag v1.0.0
   ```
5. **Create the public GitHub repo** (repository name already matches the
   installer's default `LOCALTREES_HERDR_REPO`):
   ```sh
   gh repo create meperdev/herdr-localtrees --public --source=. --remote=origin --push \
     --description "Herdr mod: control your LocalTrees dev stacks and worktrees from a native panel" \
     --tag v1.0.0
   ```
   Then add the topics herdr.dev scans for:
   ```sh
   gh repo edit meperdev/herdr-localtrees \
     --add-topic herdr-mod --add-topic herdr --add-topic localtrees
   ```
6. **Confirm the listing.** With the `herdr-mod` topic, the package folder
   `localtrees/` (containing `mods/localtrees/`, `RECIPE.md`, `preview.png`,
   `keys.json`) should appear at herdr.dev/mods within about an hour. Using the
   URL pattern of other multi-mod repos, expect an entry shaped like
   `herdr.dev/mods/meperdev/herdr-localtrees--localtrees`.
7. **Announce and cross-link.** Add a line to the LocalTrees README linking
   herdr.dev/mods and the GitHub repo, mention the installer's
   `LOCALTREES_HERDR_REPO` behavior, and attach a release with `RECIPE.md` and
   `preview.png` summarized.

## Distribution options (recommended order)

1. **herdr.dev/mods via GitHub topic** — the primary home; zero infrastructure.
   The README's one-line `curl` installer works as soon as the repo is public at
   `meperdev/herdr-localtrees`.
2. **GitHub Releases** — tag `v1.0.0`; users can pin installs with
   `LOCALTREES_HERDR_REF=v1.0.0`.
3. **LocalTrees README / docs** — cross-link the Herdr mod next to the LocalTrees
   MCP and web dashboard sections.
4. **Optional later** — an AUR package or Omarchy/gentle-shell marketplace entry
   only if there is demand; neither is needed for the Herdr gallery.

## Notes

- Never edit shipped layouts (`main`, `terminals`, `win98`) in the installer;
  they are replaced on every Herdr start.
- Keep the package to one `mods/localtrees/` folder. If another mod is added
  later, give it its own top-level folder containing `mods/<name>/`,
  `RECIPE.md` and `preview.png`, matching the toast-style repos on the gallery.
- `RECIPE.md` is the contract another agent uses to rebuild the mod from an
  empty folder; update it whenever behavior, files or keys change.
