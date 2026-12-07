# Changelog

## 0.1.1 — 2026-12-07

- Self-contained icons: bundled `spinner.svg` in `linear`, `linear-agent`, and `linear-board` instead of reading `mods/workspace-chrome/spinner.svg`, and rewrote `group.svg`, `terminal.svg`, and `git-branch.svg` without `<line>` or `<polyline>` primitives so small icons render cleanly without a Nerd Font (`verified`: `tests/icons.test.mjs`, `herdr-app check`).
- Theme contrast tests: added `QBasic` (`#0000aa`) multi-surface checks to `tests/themmey.test.mjs` (`verified`: `28/28` tests).
- Installer (`install.ps1`, `install.sh`): follow Herdr's home folder order (`HERDR_APP_HOME`, `XDG_CONFIG_HOME/herdr-app`, `~/.config/herdr-app`), keep prior backups until `herdr-app check` succeeds, and avoid reusing backup folder names or deleting hand-named backups (`verified`).

## 0.1.0 — 2026-12-06

- Initial public release of `linear`, `linear-board`, and `linear-agent` for Herdr Desktop (`verified`).
