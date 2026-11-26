#!/bin/bash
# One collection run: start the database, fetch every outlet's feed, assign
# articles to events. Run by hand, or every six hours by launchd (see
# scripts/dev.parallaxis.collect.plist).
#
# Docker does not have to be left open. This starts it if needed and closes it
# again at the end, unless other containers are running in it.
set -u
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:$PATH"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PARALLAXIS_PYTHON:-$(command -v python3)}"
cd "$REPO" || exit 1
echo "== $(date '+%Y-%m-%d %H:%M:%S') collect start"

if ! docker info >/dev/null 2>&1; then
  open -ga Docker
  for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 3; done
fi
if ! docker info >/dev/null 2>&1; then echo "Docker did not start; giving up"; exit 1; fi

docker compose up -d db >/dev/null 2>&1
for _ in $(seq 1 30); do
  docker exec parallaxis-db pg_isready -U parallaxis -d parallaxis >/dev/null 2>&1 && break
  sleep 2
done

"$PY" src/ingest.py
status=$?
"$PY" src/events.py | head -1

# Docker is closed again once the run is over, unless something else is using
# it: the database is stopped, and if no other container is left running,
# Docker Desktop is quit, whoever opened it.
docker compose stop db >/dev/null 2>&1
if [ -z "$(docker ps -q 2>/dev/null)" ]; then
  osascript -e 'quit app "Docker Desktop"' >/dev/null 2>&1
fi
echo "== $(date '+%Y-%m-%d %H:%M:%S') collect end (ingest exit $status)"
exit $status
