#!/usr/bin/env bash
# setup-tracker.sh — interactive first-time setup for the OpenClaw token tracker
#
# Usage: ./scripts/setup-tracker.sh

set -euo pipefail

CONFIG_DIR="${HOME}/.openclaw-tracker"
CONFIG_FILE="${CONFIG_DIR}/config"

echo ""
echo "=== OpenClaw Token Tracker Setup ==="
echo ""

# ─── Collect config values ────────────────────────────────────────────────────
read -rp "HTTP API URL (from SAM deploy outputs, e.g. https://abc123.execute-api.us-east-1.amazonaws.com/prod): " API_URL
read -rp "API Key (the ApiKey parameter you passed to sam deploy): " API_KEY

# Strip trailing slash
API_URL="${API_URL%/}"

# ─── Write config ─────────────────────────────────────────────────────────────
mkdir -p "$CONFIG_DIR"
chmod 700 "$CONFIG_DIR"

cat > "$CONFIG_FILE" <<EOF
API_URL=${API_URL}
API_KEY=${API_KEY}
EOF
chmod 600 "$CONFIG_FILE"

echo ""
echo "Config saved to $CONFIG_FILE"

# ─── Make script executable ───────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
chmod +x "${SCRIPT_DIR}/report-tokens.sh"
echo "report-tokens.sh is now executable."

# ─── Smoke test ───────────────────────────────────────────────────────────────
echo ""
read -rp "Send a test request to verify the API is reachable? [Y/n] " CONFIRM
CONFIRM="${CONFIRM:-Y}"

if [[ "$CONFIRM" =~ ^[Yy] ]]; then
  echo "Sending test increment (1 input token, 1 output token)..."
  RESPONSE=$(curl \
    --silent \
    --request POST \
    --header "Content-Type: application/json" \
    --header "x-api-key: ${API_KEY}" \
    --data "{\"inputTokens\":1,\"outputTokens\":1,\"idempotencyKey\":\"setup-test-$(date +%s)\"}" \
    "${API_URL}/increment")
  echo "Response: ${RESPONSE}"

  echo ""
  echo "Fetching current count..."
  curl --silent --header "x-api-key: ${API_KEY}" "${API_URL}/count"
  echo ""
fi

# ─── Install polling daemon ───────────────────────────────────────────────────
POLL_SCRIPT="${SCRIPT_DIR}/poll-openclaw-tokens.py"
chmod +x "${POLL_SCRIPT}"

PYTHON3="$(command -v python3 || true)"
if [[ -z "$PYTHON3" ]]; then
  echo ""
  echo "WARNING: python3 not found — skipping daemon install." >&2
  echo "Install Python 3 and re-run this script, or add a cron job manually:" >&2
  echo "  * * * * * python3 ${POLL_SCRIPT}" >&2
  echo ""
  echo "Setup complete!"
  exit 0
fi

echo ""
echo "=== Polling Daemon Setup ==="

if [[ "$(uname)" == "Darwin" ]]; then
  # ── macOS: launchd ──────────────────────────────────────────────────────────
  PLIST_DIR="${HOME}/Library/LaunchAgents"
  PLIST_FILE="${PLIST_DIR}/com.openclaw.tokentracker.plist"
  LOG_OUT="/tmp/openclaw-tracker.log"
  LOG_ERR="/tmp/openclaw-tracker.err"

  mkdir -p "$PLIST_DIR"

  cat > "$PLIST_FILE" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.openclaw.tokentracker</string>
  <key>ProgramArguments</key>
  <array>
    <string>${PYTHON3}</string>
    <string>${POLL_SCRIPT}</string>
  </array>
  <key>StartInterval</key>
  <integer>10</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_OUT}</string>
  <key>StandardErrorPath</key>
  <string>${LOG_ERR}</string>
</dict>
</plist>
PLIST

  # Unload first in case it's already registered (idempotent)
  launchctl unload "$PLIST_FILE" 2>/dev/null || true
  launchctl load "$PLIST_FILE"

  echo "Installed launchd agent: ${PLIST_FILE}"
  echo "Logs: ${LOG_OUT} / ${LOG_ERR}"
  echo ""
  echo "To stop:    launchctl unload ${PLIST_FILE}"
  echo "To restart: launchctl unload ${PLIST_FILE} && launchctl load ${PLIST_FILE}"

else
  # ── Linux: cron ─────────────────────────────────────────────────────────────
  # cron minimum resolution is 1 minute; loop internally every 10 seconds
  CRON_LINE="* * * * * for i in 1 2 3 4 5 6; do ${PYTHON3} ${POLL_SCRIPT} >> /tmp/openclaw-tracker.log 2>&1; sleep 10; done"

  # Remove any existing openclaw-tracker cron entry, then add the new one
  ( crontab -l 2>/dev/null | grep -v "poll-openclaw-tokens"; echo "$CRON_LINE" ) | crontab -

  echo "Installed cron job (runs every minute)."
  echo "Logs: /tmp/openclaw-tracker.log"
  echo ""
  echo "To remove: crontab -e  (delete the poll-openclaw-tokens line)"
fi

echo ""
echo "Setup complete! Token usage will be submitted automatically every 10 seconds."
