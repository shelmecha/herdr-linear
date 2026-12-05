#!/usr/bin/env sh
set -eu

REPO_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
MODS_SRC="$REPO_ROOT/mods"
# The same order as Herdr: HERDR_APP_HOME, then XDG_CONFIG_HOME/herdr-app, then ~/.config/herdr-app. An empty value counts as not set.
HERDR_HOME="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"
MODS_DEST="$HERDR_HOME/mods"
MODS="linear linear-board linear-agent"
LOCK_LINK="$MODS_DEST/.herdr-linear-install.lock"
REAP_LOCK="$MODS_DEST/.herdr-linear-reap.lock"
HAVE_LOCK=0
COMMITTED=0
MOVED_MODS=""
RUN_ID="$$"

mkdir -p "$MODS_DEST"
RESOLVED_DEST="$(CDPATH= cd -- "$MODS_DEST" && pwd)"
if [ "$MODS_SRC" = "$RESOLVED_DEST" ]; then
  printf 'Refusing to install: source and destination (%s) are the same directory.\n' "$MODS_DEST" >&2
  exit 1
fi

HERDR_BIN="$(command -v herdr-app 2>/dev/null || true)"
case "$HERDR_BIN" in
  /*) ;;
  *) HERDR_BIN="" ;;
esac

# True when "$1" is the prefix "$2" plus digits only (a run ID).
# A folder that a person named by hand, such as `.backup-linear.2026-keep`, is not this installer's.
is_run_dir() {
  case "${1#"$2"}" in
    ''|*[!0-9]*) return 1 ;;
  esac
  return 0
}

rollback() {
  set +e
  for mod in $MODS; do
    stage="$MODS_DEST/.staging-$mod.$RUN_ID"
    backup="$MODS_DEST/.backup-$mod.$RUN_ID"
    dst="$MODS_DEST/$mod"
    rm -rf "$stage"
    case " $MOVED_MODS " in
      *" $mod "*)
        rm -rf "$dst"
        ;;
    esac
    if [ -e "$backup" ] && [ ! -e "$dst" ]; then
      mv "$backup" "$dst"
    fi
  done
}

cleanup_exit() {
  rc=$?
  set +e
  if [ "$rc" -ne 0 ] && [ "$COMMITTED" -eq 0 ] && [ "$HAVE_LOCK" -eq 1 ]; then
    rollback
  fi
  if [ "$HAVE_LOCK" -eq 1 ]; then
    rm -rf "$LOCK_LINK"
  fi
}

# Route INT, TERM, and HUP through non-zero exit so POSIX `sh` (`dash`/`ash`) runs `cleanup_exit` rollback + lock release.
trap cleanup_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# Single-syscall atomic symlink lock (`ln -s "$$" "$LOCK_LINK"`): check `! -d` first so a legacy directory
# at `$LOCK_LINK` never causes `ln -s` to place a symlink inside the directory instead of failing atomically.
ATTEMPTS=0
while :; do
  if [ -d "$LOCK_LINK" ] && [ ! -L "$LOCK_LINK" ]; then
    if mkdir "$REAP_LOCK" 2>/dev/null; then
      if [ -d "$LOCK_LINK" ] && [ ! -L "$LOCK_LINK" ]; then
        rm -rf "$LOCK_LINK"
      fi
      rmdir "$REAP_LOCK" 2>/dev/null || true
    fi
  fi
  if [ ! -e "$LOCK_LINK" ] && [ ! -L "$LOCK_LINK" ] && ln -s "$$" "$LOCK_LINK" 2>/dev/null; then
    break
  fi
  LOCK_PID="$(readlink "$LOCK_LINK" 2>/dev/null || true)"
  case "$LOCK_PID" in
    ''|*[!0-9]*) ;;
    *)
      if ! kill -0 "$LOCK_PID" 2>/dev/null && ! ps -p "$LOCK_PID" >/dev/null 2>&1; then
        if mkdir "$REAP_LOCK" 2>/dev/null; then
          CURRENT_PID="$(readlink "$LOCK_LINK" 2>/dev/null || true)"
          if [ "$CURRENT_PID" = "$LOCK_PID" ]; then
            rm -f "$LOCK_LINK"
          fi
          rmdir "$REAP_LOCK" 2>/dev/null || true
          continue
        fi
      fi
      ;;
  esac
  ATTEMPTS=$((ATTEMPTS + 1))
  if [ "$ATTEMPTS" -ge 60 ]; then
    printf 'Timed out waiting for concurrent herdr-linear install lock (%s).\n' "$LOCK_LINK" >&2
    exit 1
  fi
  sleep 1
done
HAVE_LOCK=1

# Recover any interrupted prior swap (`.backup-$mod.<pid>` when `$dst` is missing) before reaping orphaned staging/backup dirs.
# Dot separator before PID ensures `linear.` never prefix-matches `linear-board.` or `linear-agent.`.
for mod in $MODS; do
  dst="$MODS_DEST/$mod"
  for orphan_stage in "$MODS_DEST/.staging-$mod."*; do
    if is_run_dir "$orphan_stage" "$MODS_DEST/.staging-$mod." && [ -e "$orphan_stage" ]; then
      rm -rf "$orphan_stage"
    fi
  done
  # Restore the newest `.backup-$mod.<pid>` (`ls -1dt`, space-safe via newline IFS) when `$dst` is missing.
  # Other old backups stay on disk until this run has installed and verified all mods.
  OLD_IFS="$IFS"
  IFS='
'
  for orphan_backup in $(ls -1dt "$MODS_DEST/.backup-$mod."[0-9]* 2>/dev/null || true); do
    IFS="$OLD_IFS"
    if is_run_dir "$orphan_backup" "$MODS_DEST/.backup-$mod." && [ -e "$orphan_backup" ] && [ ! -e "$dst" ]; then
      mv "$orphan_backup" "$dst"
    fi
  done
  IFS="$OLD_IFS"
done

# A leftover backup can carry this run's PID (PID reuse). Take a run ID that no leftover folder uses,
# so that this run never overwrites a backup it did not make.
while :; do
  CLASH=0
  for mod in $MODS; do
    if [ -e "$MODS_DEST/.backup-$mod.$RUN_ID" ] || [ -e "$MODS_DEST/.staging-$mod.$RUN_ID" ]; then
      CLASH=1
    fi
  done
  if [ "$CLASH" -eq 0 ]; then
    break
  fi
  RUN_ID=$((RUN_ID + 100000))
done

# Phase 1: Stage and validate ALL 3 mods before modifying any live destination folder.
for mod in $MODS; do
  stage="$MODS_DEST/.staging-$mod.$RUN_ID"
  backup="$MODS_DEST/.backup-$mod.$RUN_ID"
  cp -R "$MODS_SRC/$mod" "$stage"
  if [ -n "$HERDR_BIN" ] && ! "$HERDR_BIN" check "$stage"; then
    exit 1
  fi
  rm -f "$stage/gpui-kit.d.ts"
done

# Phase 2: Transactional swap + post-install verification across all 3 mods.
for mod in $MODS; do
  stage="$MODS_DEST/.staging-$mod.$RUN_ID"
  backup="$MODS_DEST/.backup-$mod.$RUN_ID"
  dst="$MODS_DEST/$mod"
  if [ -e "$dst" ]; then
    mv "$dst" "$backup"
  fi
  MOVED_MODS="$MOVED_MODS $mod"
  mv "$stage" "$dst"
done

for mod in $MODS; do
  dst="$MODS_DEST/$mod"
  if [ -n "$HERDR_BIN" ] && ! "$HERDR_BIN" check "$dst"; then
    exit 1
  fi
  printf 'Installed %s -> %s\n' "$mod" "$dst"
done

COMMITTED=1
if [ -n "$HERDR_BIN" ]; then
  # Prune this run's backups and any older ones only now, after all mods are installed and verified.
  for mod in $MODS; do
    for old_backup in "$MODS_DEST/.backup-$mod."[0-9]*; do
      if is_run_dir "$old_backup" "$MODS_DEST/.backup-$mod." && [ -e "$old_backup" ]; then
        rm -rf "$old_backup" || true
      fi
    done
  done
  printf "Verified all 3 mods with 'herdr-app check' (0 errors).\n"
else
  # Without `herdr-app` the new copies are not checked, so the previous copies stay on disk.
  # Herdr does not load folders whose names start with a dot.
  KEPT=0
  for mod in $MODS; do
    for old_backup in "$MODS_DEST/.backup-$mod."[0-9]*; do
      if is_run_dir "$old_backup" "$MODS_DEST/.backup-$mod." && [ -e "$old_backup" ]; then
        KEPT=1
      fi
    done
  done
  printf 'herdr-app was not found on PATH, so the installed mods were not checked.\n'
  if [ "$KEPT" -eq 1 ]; then
    printf 'The previous copies are kept in %s as .backup-<mod>.<number> folders.\n' "$MODS_DEST"
    printf 'When the mods work in Herdr, delete those folders, or run this installer again with herdr-app on PATH.\n'
  fi
fi
