#!/usr/bin/env bash
# report-tokens.sh — called by OpenClaw after each AI interaction to record token usage
#
# Usage (argument style):
#   report-tokens.sh --input-tokens 100 --output-tokens 50
#   report-tokens.sh -i 100 -o 50
#   report-tokens.sh --input-tokens 100 --output-tokens 50 --idempotency-key session-123-turn-4
#
# Usage (stdin JSON style — pipe from OpenClaw hook):
#   echo '{"inputTokens":100,"outputTokens":50}' | report-tokens.sh
#
# Config file: ~/.openclaw-tracker/config
#   API_URL=https://<id>.execute-api.<region>.amazonaws.com/prod
#   API_KEY=your-secret-key
#
# To install:
#   chmod +x /path/to/report-tokens.sh
#   Add to OpenClaw's post_action_hook config:
#     post_action_hook: /path/to/report-tokens.sh

set -euo pipefail

CONFIG_FILE="${HOME}/.openclaw-tracker/config"

# ─── Load config ──────────────────────────────────────────────────────────────
if [[ ! -f "$CONFIG_FILE" ]]; then
  echo "[openclaw-tracker] ERROR: Config file not found at $CONFIG_FILE" >&2
  echo "[openclaw-tracker] Run setup-tracker.sh or create it manually:" >&2
  echo "  mkdir -p ~/.openclaw-tracker" >&2
  echo "  echo 'API_URL=https://your-api.execute-api.us-east-1.amazonaws.com/prod' >> ~/.openclaw-tracker/config" >&2
  echo "  echo 'API_KEY=your-secret-key' >> ~/.openclaw-tracker/config" >&2
  exit 0  # exit 0 so OpenClaw doesn't treat this as a hard failure
fi

# shellcheck source=/dev/null
source "$CONFIG_FILE"

if [[ -z "${API_URL:-}" || -z "${API_KEY:-}" ]]; then
  echo "[openclaw-tracker] ERROR: API_URL and API_KEY must be set in $CONFIG_FILE" >&2
  exit 0
fi

# ─── Parse arguments ──────────────────────────────────────────────────────────
INPUT_TOKENS=0
OUTPUT_TOKENS=0
MODEL=""
IDEMPOTENCY_KEY=""

# Check if stdin has data (piped JSON mode)
if [[ ! -t 0 ]]; then
  STDIN_DATA=$(cat)
  if [[ -n "$STDIN_DATA" ]]; then
    # Parse JSON with basic shell (no jq required)
    INPUT_TOKENS=$(echo "$STDIN_DATA" | grep -oP '"inputTokens"\s*:\s*\K[0-9]+' || echo 0)
    OUTPUT_TOKENS=$(echo "$STDIN_DATA" | grep -oP '"outputTokens"\s*:\s*\K[0-9]+' || echo 0)
    MODEL=$(echo "$STDIN_DATA" | grep -oP '"model"\s*:\s*"\K[^"]+' || echo "")
    IDEMPOTENCY_KEY=$(echo "$STDIN_DATA" | grep -oP '"idempotencyKey"\s*:\s*"\K[^"]+' || echo "")
  fi
fi

# Parse CLI args (override stdin values if provided)
while [[ $# -gt 0 ]]; do
  case "$1" in
    --input-tokens|-i)
      INPUT_TOKENS="${2:-0}"; shift 2 ;;
    --output-tokens|-o)
      OUTPUT_TOKENS="${2:-0}"; shift 2 ;;
    --model|-m)
      MODEL="${2:-}"; shift 2 ;;
    --idempotency-key)
      IDEMPOTENCY_KEY="${2:-}"; shift 2 ;;
    --input-tokens=*)
      INPUT_TOKENS="${1#*=}"; shift ;;
    --output-tokens=*)
      OUTPUT_TOKENS="${1#*=}"; shift ;;
    --model=*)
      MODEL="${1#*=}"; shift ;;
    --idempotency-key=*)
      IDEMPOTENCY_KEY="${1#*=}"; shift ;;
    *)
      shift ;;
  esac
done

# Validate we have something to report
TOTAL=$((INPUT_TOKENS + OUTPUT_TOKENS))
if [[ "$TOTAL" -le 0 ]]; then
  echo "[openclaw-tracker] No token usage to report (inputTokens=0, outputTokens=0)" >&2
  exit 0
fi

if [[ -z "$IDEMPOTENCY_KEY" ]]; then
  if command -v uuidgen >/dev/null 2>&1; then
    IDEMPOTENCY_KEY="$(uuidgen)"
  else
    IDEMPOTENCY_KEY="$(date +%s)-$$-${RANDOM:-0}"
  fi
fi

# ─── Build payload ────────────────────────────────────────────────────────────
PAYLOAD="{\"inputTokens\":${INPUT_TOKENS},\"outputTokens\":${OUTPUT_TOKENS},\"idempotencyKey\":\"${IDEMPOTENCY_KEY}\""
if [[ -n "$MODEL" ]]; then
  PAYLOAD="${PAYLOAD},\"model\":\"${MODEL}\""
fi
PAYLOAD="${PAYLOAD}}"

# ─── POST to API ──────────────────────────────────────────────────────────────
HTTP_STATUS=$(curl \
  --silent \
  --output /dev/null \
  --write-out "%{http_code}" \
  --max-time 5 \
  --retry 3 \
  --retry-all-errors \
  --request POST \
  --header "Content-Type: application/json" \
  --header "x-api-key: ${API_KEY}" \
  --header "Idempotency-Key: ${IDEMPOTENCY_KEY}" \
  --data "${PAYLOAD}" \
  "${API_URL}/increment" || true)

if [[ "$HTTP_STATUS" == "200" ]]; then
  echo "[openclaw-tracker] Reported: input=${INPUT_TOKENS} output=${OUTPUT_TOKENS} total=${TOTAL} idempotencyKey=${IDEMPOTENCY_KEY}"
else
  echo "[openclaw-tracker] WARNING: API returned HTTP ${HTTP_STATUS} (tokens NOT recorded)" >&2
  exit 1
fi

exit 0
