#!/bin/bash
# Install (or remove) the twice-daily collection job for this user on macOS.
#
#   scripts/install-schedule.sh            install, or reinstall after moving the repo
#   scripts/install-schedule.sh remove     turn it off and delete it
#
# The job runs scripts/collect.sh at 09:00 and 21:00. If the Mac is asleep at
# one of those times, launchd runs it on waking. A run is skipped on battery
# power, and if the previous run has not finished. Output goes to
# ~/Library/Logs/parallaxis-collect.log.
#
# The job file is written here, with this machine's paths, and is not kept in
# the repository.
set -eu
LABEL="dev.parallaxis.collect"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO="$(cd "$(dirname "$0")/.." && pwd)"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ "${1:-}" = "remove" ]; then rm -f "$PLIST"; echo "removed"; exit 0; fi

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
hours() { for h in 9 21; do
  echo "    <dict><key>Hour</key><integer>$h</integer><key>Minute</key><integer>0</integer></dict>"; done; }
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$REPO/scripts/collect.sh</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PARALLAXIS_PYTHON</key><string>$(command -v python3)</string></dict>
  <key>StartCalendarInterval</key>
  <array>
$(hours)
  </array>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/parallaxis-collect.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/parallaxis-collect.log</string>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
PLIST
plutil -lint "$PLIST" >/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "installed: runs at 09:00 and 21:00; log at ~/Library/Logs/parallaxis-collect.log"
