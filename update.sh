#!/bin/zsh
set -e
# Run from wherever this clone lives.
cd "${0:A:h}"
# policy.json and goals.md were tracked once. The pull that stopped tracking them deletes them,
# so keep a copy first and put it back after. A no-op once both are untracked here.
keep="$HOME/Library/Logs/agentspine-keep"
mkdir -p "$keep"
for f in policy.json goals.md; do [[ -f $f ]] && cp -p "$f" "$keep/$f"; done
echo "Pulling latest from origin..."
git pull origin
for f in policy.json goals.md; do [[ -f $f || ! -f $keep/$f ]] || { cp -p "$keep/$f" "$f"; echo "restored $f"; }; done
echo "Installing dependencies..."
npm install
# Kept apart from Google Chrome, which macOS cannot open normally while a headless copy of it runs.
# Each playwright-core version wants its own build. Already there: a no-op. A failure falls back to Chrome.
npm run browser:install || echo "WARNING: could not install the headless browser; AgentSpine will use Google Chrome, which can stop Chrome opening normally."
echo "Building web client..."
npm run web:build
# The Calendar/Reminders helper. The Info.plist is linked into the binary because macOS
# refuses calendar access to a process with no usage description. A failure here only
# disables those actions (mac_control retries the build on first use), so it warns.
echo "Building EventKit helper..."
mkdir -p services/eventkit/.build
swiftc -O services/eventkit/ek.swift -o services/eventkit/.build/ek \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker services/eventkit/Info.plist \
  || echo "WARNING: could not build the EventKit helper; Calendar and Reminders actions will try again on first use."
# The dashboard runs as a LaunchAgent in your login session — the only place macOS lets a
# process drive Mail, Calendar, Messages and the rest, and show their permission prompts.
# See services/dashboard/local.agentspine.dashboard.plist for why.
LABEL=local.agentspine.dashboard
AGENT_PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DAEMON_PLIST="/Library/LaunchDaemons/$LABEL.plist"

# One time only: retire the old LaunchDaemon. It must go before the agent loads, or the two
# fight over the port; and it must be removed, not just stopped, or it returns at boot. A
# copy is kept in ~/Library/Logs in case you ever want it back.
if [[ -f "$DAEMON_PLIST" ]]; then
  echo "Retiring the old LaunchDaemon (one-time, needs sudo)..."
  sudo launchctl bootout "system/$LABEL" 2>/dev/null || true
  cp "$DAEMON_PLIST" "$HOME/Library/Logs/$LABEL.daemon.plist.bak" 2>/dev/null || true
  sudo rm -f "$DAEMON_PLIST"
fi

echo "Restarting AgentSpine dashboard (LaunchAgent)..."
NODE_BIN=$(command -v node)
mkdir -p "$HOME/Library/LaunchAgents"
/usr/bin/sed -e "s|__REPO__|$PWD|g" -e "s|__HOME__|$HOME|g" -e "s|__NODE__|$NODE_BIN|g" \
  "services/dashboard/$LABEL.plist" > "$AGENT_PLIST"
plutil -lint "$AGENT_PLIST" >/dev/null
launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
# bootout returns before the job is gone; bootstrapping over it fails with "service already loaded".
for _ in {1..20}; do launchctl print "gui/$UID/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done
launchctl bootstrap "gui/$UID" "$AGENT_PLIST"

# HTTPS for the dashboard across the tailnet, so other machines get a secure context (the
# browser only allows the microphone over HTTPS or localhost). `serve`, not `funnel`: it is
# reachable from your tailnet only, never the public internet, and the dashboard token still
# applies. Tailscale persists this itself, so re-running it here is a no-op that just
# guarantees it is on. A Tailscale problem warns and never fails the update.
DASHBOARD_PORT=${DASHBOARD_PORT:-8787}
TS=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
echo "Ensuring Tailscale HTTPS proxy..."
# Never point a port that Funnel has open at the dashboard: that would put the dashboard on the
# public internet. On 2026-12-19 `tailscale funnel --bg 8788` took 443 for the device door, and this
# line would have swapped the dashboard in behind it. Only AllowFunnel has a `:443": true` entry.
if [[ -x "$TS" ]] && "$TS" serve status --json 2>/dev/null | grep -Eq ':443": *true'; then
  echo "WARNING: Tailscale Funnel is open on port 443, so the dashboard was not served there."
  echo "  Move the Funnel to its own port: tailscale funnel --https=443 off, then"
  echo "  tailscale funnel --bg --https=10000 <device port>, and run this again."
elif [[ -x "$TS" ]] && "$TS" serve --bg --https=443 "http://127.0.0.1:${DASHBOARD_PORT}" >/dev/null 2>&1; then
  TS_HOST=$("$TS" status --self --json 2>/dev/null | /usr/bin/sed -n 's/.*"DNSName": *"\([^"]*\)\.".*/\1/p' | head -1)
  echo "Dashboard on the tailnet: https://${TS_HOST:-<this machine>.ts.net}"
else
  echo "WARNING: could not configure tailscale serve (is Tailscale installed, running and logged in?). Skipping."
fi

echo "Done. Verifying service is running..."
sleep 3
launchctl print "gui/$UID/$LABEL" 2>&1 | grep -E "state =|pid =" | head -2
if curl -s -m 5 -o /dev/null "http://127.0.0.1:${DASHBOARD_PORT}/"; then
  echo "Dashboard answering on port ${DASHBOARD_PORT}."
else
  echo "WARNING: the dashboard is not answering yet. Check ~/Library/Logs/agentspine.err.log"
fi
