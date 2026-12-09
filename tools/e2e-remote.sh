#!/bin/bash
# WHY this file exists:
#   The full e2e suite (npm run e2e) runs for about half an hour and keeps this Mac busy starting Electron again and
#   again. This runs it on another Mac over SSH instead (the owner's always-on build Mac), detached in tmux so it
#   survives a dropped connection, and this Mac stays free.
#
# Data source:
#   This clone's files minus what git ignores (node_modules, dist, release, e2e/output, reference/ with personal
#   screenshots), .git, .claude and .env files: nothing private leaves this Mac.
#
# Data flow:
#   start  → rsync → <host>:remote-work/bow → tmux session "e2e-bow" runs this script's "run" there:
#            Node from .nvmrc (nvm or fnm) → npm ci only when package-lock.json changed since the last install →
#            npm run e2e (or one check: npm run build + node e2e/<check>.mjs) →
#            remote-work/logs/e2e-bow.log, whose last line is EXIT=<status> (0: every check passed)
#   status → each check's summary line so far, the log's last lines, and whether the run is still going
#   pull   → the log and the checks' screenshots → e2e/output/remote/ (git-ignored)
#   stop   → ends the run (only the tmux session this script made)
#
# Usage:
#   tools/e2e-remote.sh <ssh-host> start [check-name]   # e.g. start check-tab-sleep; without a name: the full suite
#   tools/e2e-remote.sh <ssh-host> status|pull|stop
#   The host needs npm, rsync and tmux, Node from .nvmrc (through nvm or fnm; otherwise the run warns and uses the
#   node on PATH), and its user logged in at the screen: the checks open invisible Electron windows, which need that
#   user's window server. The run is one Electron app at a time, like npm run e2e here.
set -euo pipefail

readonly REMOTE_FOLDER="remote-work/bow"
readonly REMOTE_LOG="remote-work/logs/e2e-bow.log"
readonly SESSION_NAME="e2e-bow"
readonly LOCAL_RESULTS="e2e/output/remote"
# Our choice: enough lines to show the running check's last results and an error with its stack.
readonly STATUS_TAIL_LINES=25
# The copy of package-lock.json that the last npm ci installed, so an unchanged lock skips the reinstall.
readonly INSTALLED_LOCK="node_modules/.bow-installed-package-lock.json"

cd "$(dirname "$0")/.."

# On the remote Mac, inside tmux: picks Node, installs when needed, runs the suite (or one check) and logs its exit
# status.
run_here() {
  local check_name="${1:-}"
  local log="$HOME/$REMOTE_LOG"
  mkdir -p "$(dirname "$log")"
  set +e
  {
    echo "e2e on $(hostname -s), $(date)"
    use_project_node
    install_when_lock_changed && run_checks "$check_name"
  } 2>&1 | tee "$log"
  local suite_status=${PIPESTATUS[0]}
  echo "EXIT=$suite_status" >> "$log"
  return "$suite_status"
}

# Node from .nvmrc: nvm (the older Mac's Arc account) or fnm (the MacBook), like CLAUDE.md's commands.
use_project_node() {
  local wanted_major
  wanted_major="$(cat .nvmrc)"
  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    source "$HOME/.nvm/nvm.sh"
    nvm use
  elif command -v fnm > /dev/null; then
    eval "$(fnm env --shell bash)"
    fnm use
  fi
  local running_major
  running_major="$(node -p 'process.versions.node.split(".")[0]')"
  echo "Node $(node -v) (.nvmrc wants $wanted_major)"
  if [ "$running_major" != "$wanted_major" ]; then
    echo "WARNING: Node $running_major is not the project's $wanted_major; results may differ from this Mac's"
  fi
}

# The full suite, or one check after a build (the way CLAUDE.md tests a small change).
run_checks() {
  local check_name="$1"
  if [ -z "$check_name" ]; then
    npm run e2e
    return $?
  fi
  npm run build && node "e2e/$check_name.mjs"
}

# npm ci takes minutes, so it runs only when the lock changed. castLabs' Electron package has no install script:
# install.js fetches its zip now instead of at the first check's start.
install_when_lock_changed() {
  if cmp -s package-lock.json "$INSTALLED_LOCK"; then
    echo "Dependencies unchanged since the last install"
    return 0
  fi
  npm ci && node node_modules/electron/install.js && cp package-lock.json "$INSTALLED_LOCK"
}

# This Mac: copies the clone over and starts the run in a detached tmux session.
start_run() {
  local host="$1"
  local check_name="${2:-}"
  if [ -n "$check_name" ] && [ ! -f "e2e/$check_name.mjs" ]; then
    echo "No check e2e/$check_name.mjs" >&2
    exit 2
  fi
  if ssh "$host" "tmux has-session -t $SESSION_NAME" 2> /dev/null; then
    echo "A run is already going on $host. Watch it: tools/e2e-remote.sh $host status" >&2
    exit 1
  fi
  echo "$host now:"
  ssh "$host" "uptime; sysctl -n vm.swapusage; df -h ~ | tail -1; mkdir -p $REMOTE_FOLDER \$(dirname $REMOTE_LOG)"
  rsync -az --delete --exclude .git --exclude .claude --exclude '.env*' --filter=':- .gitignore' ./ "$host:$REMOTE_FOLDER/"
  ssh "$host" "rm -f $REMOTE_LOG; tmux new-session -d -s $SESSION_NAME 'cd $REMOTE_FOLDER && bash tools/e2e-remote.sh run $check_name'"
  echo "Started on $host. Watch it: tools/e2e-remote.sh $host status (it is done when the log ends in EXIT=)"
}

# This Mac: what the run has reported so far.
show_status() {
  local host="$1"
  ssh "$host" "grep -E 'checks passed|^FAIL|EXIT=|WARNING' $REMOTE_LOG; echo '--- last lines'; tail -n $STATUS_TAIL_LINES $REMOTE_LOG; \
    if tmux has-session -t $SESSION_NAME 2> /dev/null; then echo '--- still running'; else echo '--- finished'; fi"
}

# This Mac: the log and the screenshots the checks took (not their throwaway profiles).
pull_results() {
  local host="$1"
  mkdir -p "$LOCAL_RESULTS"
  rsync -az "$host:$REMOTE_LOG" "$LOCAL_RESULTS/"
  rsync -az --include '*.png' --exclude '*' "$host:$REMOTE_FOLDER/e2e/output/" "$LOCAL_RESULTS/"
  echo "Copied to $LOCAL_RESULTS/"
}

if [ "${1:-}" = "run" ]; then
  run_here "${2:-}"
  exit $?
fi
host="${1:-}"
command_name="${2:-}"
case "$command_name" in
  start) start_run "$host" "${3:-}" ;;
  status) show_status "$host" ;;
  pull) pull_results "$host" ;;
  stop) ssh "$host" "tmux kill-session -t $SESSION_NAME" ;;
  *)
    echo "Usage: tools/e2e-remote.sh <ssh-host> start [check-name] | status | pull | stop" >&2
    exit 2
    ;;
esac
