#!/usr/bin/env python3
# poll-openclaw-tokens.py — reads OpenClaw session token counts and submits
# any new usage to the openclaw token tracker API.
#
# OpenClaw stores cumulative per-session token data in:
#   ~/.state/agents/<agentId>/sessions/sessions.json
#
# This script:
#   1. Reads all sessions.json files across all agents
#   2. Sums inputTokens + cacheRead + cacheWrite (→ inputTokens for API)
#      and outputTokens across all active sessions
#   3. Compares with the last submitted total (stored in ~/.openclaw-tracker/state.json)
#   4. Submits the delta via report-tokens.sh
#   5. Updates the state file on success
#
# Designed to run every 60 seconds via launchd (macOS) or cron (Linux).
# Always exits 0 — never crashes the scheduler.
#
# Run manually to test:
#   python3 scripts/poll-openclaw-tokens.py

import glob
import hashlib
import json
import os
import subprocess
import sys
from datetime import datetime, timezone

STATE_DIR = os.path.expanduser("~/.openclaw-tracker")
STATE_FILE = os.path.join(STATE_DIR, "state.json")

# OpenClaw session files — covers all agents (default and named)
SESSION_GLOB = os.path.expanduser("~/.state/agents/*/sessions/sessions.json")


def load_state() -> dict:
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE) as f:
                return json.load(f)
        except Exception:
            pass
    return {"totalInputTokens": 0, "totalOutputTokens": 0}


def save_state(state: dict) -> None:
    os.makedirs(STATE_DIR, exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(state, f, indent=2)
        f.write("\n")
    os.replace(tmp, STATE_FILE)


def read_openclaw_totals() -> tuple[int, int]:
    """Return (total_input, total_output) summed across all OpenClaw sessions."""
    total_input = 0
    total_output = 0

    for sessions_file in glob.glob(SESSION_GLOB):
        try:
            with open(sessions_file) as f:
                data = json.load(f)
        except Exception as e:
            print(
                f"[openclaw-tracker] Warning: cannot read {sessions_file}: {e}",
                file=sys.stderr,
            )
            continue

        if not isinstance(data, dict):
            continue

        for session_key, session in data.items():
            if not isinstance(session, dict):
                continue
            # inputTokens, cacheRead, cacheWrite are all input-side billed tokens
            total_input += session.get("inputTokens", 0) or 0
            total_input += session.get("cacheRead", 0) or 0
            total_input += session.get("cacheWrite", 0) or 0
            total_output += session.get("outputTokens", 0) or 0

    return total_input, total_output


def main() -> None:
    state = load_state()
    last_input = state.get("totalInputTokens", 0)
    last_output = state.get("totalOutputTokens", 0)

    current_input, current_output = read_openclaw_totals()

    # Clamp negative deltas to 0 — sessions.json can shrink when OpenClaw prunes
    # stale sessions, but we should never report a negative usage delta.
    delta_input = max(0, current_input - last_input)
    delta_output = max(0, current_output - last_output)

    if delta_input + delta_output == 0:
        return  # Nothing new to report

    # Stable for this exact baseline->current transition, so retrying after an
    # ambiguous network failure cannot double-count the same OpenClaw usage.
    idempotency_key = hashlib.sha256(
        f"{last_input}:{last_output}:{current_input}:{current_output}".encode()
    ).hexdigest()

    # Delegate to report-tokens.sh which handles API auth and the HTTP POST
    script_dir = os.path.dirname(os.path.abspath(__file__))
    report_script = os.path.join(script_dir, "report-tokens.sh")

    if not os.path.exists(report_script):
        print(
            f"[openclaw-tracker] report-tokens.sh not found at {report_script}",
            file=sys.stderr,
        )
        return

    result = subprocess.run(
        [
            report_script,
            "--input-tokens",
            str(delta_input),
            "--output-tokens",
            str(delta_output),
            "--idempotency-key",
            idempotency_key,
        ],
        capture_output=True,
        text=True,
    )

    if result.stdout:
        print(result.stdout, end="")
    if result.stderr:
        print(result.stderr, end="", file=sys.stderr)

    # Only advance our tracked baseline on success so we don't silently drop
    # tokens if the API was temporarily unreachable.
    if result.returncode == 0:
        state["totalInputTokens"] = last_input + delta_input
        state["totalOutputTokens"] = last_output + delta_output
        state["lastChecked"] = datetime.now(timezone.utc).isoformat()
        save_state(state)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print(f"[openclaw-tracker] Unexpected error: {e}", file=sys.stderr)
    sys.exit(0)  # always exit 0 — don't break the scheduler
