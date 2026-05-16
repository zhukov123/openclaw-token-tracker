# OpenClaw Token Tracker

Tracks token usage from the [OpenClaw AI assistant](https://openclaw.ai) and displays it on a **Pixel Watch** as a watch face complication — styled like a step counter.

```
OpenClaw AI  →  report-tokens.sh  →  AWS API  →  Pixel Watch complication
                                  (WebSocket push or polling)
```

---

## Repository Layout

```
openclaw-token-tracker/
├── scripts/
│   ├── report-tokens.sh      # Called by OpenClaw after each interaction
│   └── setup-tracker.sh      # Interactive first-time setup
├── backend/
│   ├── template.yaml         # AWS SAM infrastructure (HTTP API + WebSocket + DynamoDB)
│   └── src/
│       ├── increment.js      # POST /increment
│       ├── getCount.js       # GET /count  (debug-friendly)
│       ├── wsConnect.js      # WebSocket $connect
│       ├── wsDisconnect.js   # WebSocket $disconnect
│       └── wsNotify.js       # DynamoDB Streams → push to watch
└── wearos-app/               # Android Studio project (Wear OS 4, Kotlin)
    └── app/src/main/java/com/openclaw/tokentracker/
        ├── TokenComplicationService.kt
        ├── TokenRepository.kt
        └── api/
            ├── TokenApiService.kt
            └── WebSocketManager.kt
```

---

## Part 1 — Deploy the AWS Backend

### Prerequisites
```bash
brew install aws-sam-cli       # if not already installed
aws configure                  # set up default credentials (Access Key, region)
aws sts get-caller-identity    # confirm credentials work
node --version                 # needs Node 20+
```

### Deploy

```bash
cd backend
sam build

# First time — interactive, saves config to samconfig.toml
sam deploy --guided
# When prompted:
#   Stack Name: openclaw-token-tracker
#   Region: us-east-1  (or your preferred region)
#   ApiKey parameter: choose-a-secure-random-key
#   DayTimeZone parameter: America/New_York (or your local IANA timezone)
#   Confirm changeset: Y
#   Allow SAM to create IAM roles: Y

# Subsequent deploys (uses samconfig.toml)
sam deploy
```

At the end of `sam deploy`, note the **Outputs**:
```
HttpApiUrl = https://<id>.execute-api.<region>.amazonaws.com/prod
WsApiUrl   = wss://<id>.execute-api.<region>.amazonaws.com/prod
```

### Verify the API works

```bash
HTTP_URL=https://<id>.execute-api.<region>.amazonaws.com/prod
API_KEY=your-secret-key

# POST an increment
curl -s -X POST "$HTTP_URL/increment" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $API_KEY" \
  -d '{"inputTokens": 100, "outputTokens": 50, "idempotencyKey": "manual-test-1"}'

# GET today's count (debug route — no side effects)
curl -s "$HTTP_URL/count" -H "x-api-key: $API_KEY"

# GET a specific configured-local day
curl -s "$HTTP_URL/count?day=2026-05-02" -H "x-api-key: $API_KEY"
```

### Test real-time WebSocket push

```bash
npm install -g wscat

WS_URL=wss://<id>.execute-api.<region>.amazonaws.com/prod

# Terminal 1 — listen for pushes
wscat -c "$WS_URL?token=$API_KEY"

# Terminal 2 — fire an increment; Terminal 1 should immediately receive the new total
curl -s -X POST "$HTTP_URL/increment" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $API_KEY" \
  -d '{"inputTokens": 10, "outputTokens": 5, "idempotencyKey": "ws-test-1"}'
```

### Tail Lambda logs
```bash
sam logs --stack-name openclaw-token-tracker --tail
```

---

## Part 2 — Configure the OpenClaw Hook Script

### First-time setup (interactive)
```bash
chmod +x scripts/setup-tracker.sh scripts/report-tokens.sh
./scripts/setup-tracker.sh
```
This writes `~/.openclaw-tracker/config` with your `API_URL` and `API_KEY`.

### Manual test
```bash
./scripts/report-tokens.sh --input-tokens 200 --output-tokens 100

# Check count increased
curl -s "$HTTP_URL/count" -H "x-api-key: $API_KEY"
```

`POST /increment` requires an `idempotencyKey`. Reusing the same key returns the
current daily count without incrementing again, so OpenClaw hooks and pollers can
retry safely after timeouts or transient API failures.

### Hook into OpenClaw
Add to your OpenClaw configuration (exact setting name depends on your OpenClaw version):
```
post_action_hook: /full/path/to/scripts/report-tokens.sh
```
If OpenClaw passes token counts as arguments:
```
hook: /full/path/to/scripts/report-tokens.sh --input-tokens {input_tokens} --output-tokens {output_tokens}
```

---

## Part 3 — Build & Install the Pixel Watch App

### Set your API endpoints

Create `wearos-app/local.properties` with your deployed tracker values:
```properties
OPENCLAW_TRACKER_API_BASE_URL=https://<YOUR-ID>.execute-api.<REGION>.amazonaws.com/prod
OPENCLAW_TRACKER_WS_BASE_URL=wss://<YOUR-ID>.execute-api.<REGION>.amazonaws.com/prod
OPENCLAW_TRACKER_API_KEY=<YOUR-API-KEY>
```

`local.properties` is ignored by Git. The same names can also be provided as
environment variables when building.

### Install via ADB (Pixel Watch on same Wi-Fi)

1. On the watch: **Settings → Developer Options → ADB Debugging → ON**
2. **Settings → Developer Options → Debug over Wi-Fi → ON** → note the IP address
```bash
adb connect <watch-ip>:5555
cd wearos-app
./gradlew installDebug
adb -s <watch-ip>:5555 shell pm list packages | grep openclaw
```

### Add the complication to your watch face

1. Long-press your watch face → **Customize watch face**
2. Tap a complication slot (any position)
3. Scroll to **OpenClaw Tokens** and select it
4. The complication shows the token count as a ranged arc (like steps)

### Verify the watch is calling the API
```bash
sam logs -n GetCountFunction --stack-name openclaw-token-tracker --tail
# You should see invocations as the watch fetches the initial count
```

---

## Update Modes

The watch app supports two modes (configurable in `TokenRepository.kt` or via DataStore):

| Mode | Behaviour | Battery |
|---|---|---|
| `WEBSOCKET` (default) | Instant push from AWS when tokens are reported | Higher (radio stays active) |
| `POLL` | Fetches `GET /count` every N seconds (default 30s) | Lower |

---

## Architecture

```
OpenClaw finishes a request
    └── calls report-tokens.sh
            └── POST /increment  →  Lambda  →  DynamoDB transaction
                                      ├── token event (idempotency key, TTL)
                                      └── daily count item (userId + configured-local day)
                                                   └── DynamoDB Stream
                                                           └── wsNotify Lambda
                                                                   └── POST to each WebSocket connectionId
                                                                           └── Pixel Watch receives push
                                                                                   └── Complication rerenders
```

---

## Cost

~$0–5/month on AWS free tier for personal use. The only persistent resources are two DynamoDB tables (pay-per-request) and five Lambda functions (pay-per-invocation).
