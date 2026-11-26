#!/bin/bash
# One collection run: start the database, fetch every outlet, assign articles
# to events. Run by hand, or twice a day by launchd (scripts/install-schedule.sh).
#
#   scripts/collect.sh            a run
#   scripts/collect.sh --force    a run even on battery power
#
# Docker does not have to be left open. This starts it, hidden, if it is not
# running, and closes it again at the end unless other containers are in use.
# However the run ends (finished, failed, or stopped part-way), the database
# is stopped and the lock released.
set -u
# The Python that has the project's libraries: the one named by the scheduler,
# or else whichever `python3` the caller's own shell would use. Found before
# PATH is extended below, so a system Python in /usr/local/bin cannot shadow it.
PY="${PARALLAXIS_PYTHON:-$(command -v python3)}"
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin"     # launchd starts with a bare PATH
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOCK="${TMPDIR:-/tmp}/parallaxis-collect.lock"
cd "$REPO" || exit 1
say() { echo "== $(date '+%Y-%m-%d %H:%M:%S') $*"; }

# Not on battery: a run is network and processor for several minutes.
if [ "${1:-}" != "--force" ] && pmset -g batt 2>/dev/null | grep -q "Battery Power"; then
  say "on battery, skipping this run"; exit 0
fi

# One run at a time. mkdir is atomic, so two starts cannot both get the lock.
# A lock left by a run that was killed outright is taken over if its process is gone.
if ! mkdir "$LOCK" 2>/dev/null; then
  if [ -f "$LOCK/pid" ] && kill -0 "$(cat "$LOCK/pid")" 2>/dev/null; then
    say "a run is already in progress, skipping this one"; exit 0
  fi
  rm -rf "$LOCK"; mkdir "$LOCK" || exit 1
fi
echo $$ > "$LOCK/pid"

status=1
finish() {
  # Docker is closed again unless something else is using it.
  docker compose stop db >/dev/null 2>&1
  if docker info >/dev/null 2>&1 && [ -z "$(docker ps -q 2>/dev/null)" ]; then
    osascript -e 'quit app "Docker Desktop"' >/dev/null 2>&1
  fi
  rm -rf "$LOCK"
  say "collect end (exit $status)"
}
trap finish EXIT
trap 'exit 143' TERM INT HUP

say "collect start"
if ! docker info >/dev/null 2>&1; then
  open -gja Docker            # -g: do not bring it forward, -j: start hidden
  for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 3; done
fi
if ! docker info >/dev/null 2>&1; then say "Docker did not start; giving up"; exit 1; fi

docker compose up -d db >/dev/null 2>&1
for _ in $(seq 1 30); do
  docker exec parallaxis-db pg_isready -U parallaxis -d parallaxis >/dev/null 2>&1 && break
  sleep 2
done

"$PY" src/ingest.py
status=$?
"$PY" src/events.py | head -1
exit $status
