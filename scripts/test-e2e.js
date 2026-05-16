#!/usr/bin/env node
/**
 * End-to-end test for the OpenClaw Token Tracker API.
 * Mocks both:
 *   - The Pixel Watch (WebSocket listener)
 *   - OpenClaw (HTTP POST /increment)
 *
 * Usage:
 *   OPENCLAW_TRACKER_HTTP_URL=https://... \
 *   OPENCLAW_TRACKER_WS_URL=wss://... \
 *   OPENCLAW_TRACKER_API_KEY=... \
 *   node scripts/test-e2e.js
 */

const https = require("https");
const { WebSocket } = require("ws");

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

const HTTP_URL = requireEnv("OPENCLAW_TRACKER_HTTP_URL").replace(/\/$/, "");
const WS_URL = requireEnv("OPENCLAW_TRACKER_WS_URL").replace(/\/$/, "");
const API_KEY = requireEnv("OPENCLAW_TRACKER_API_KEY");

// ─── HTTP helpers ─────────────────────────────────────────────────────────────

function httpRequest(method, path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(HTTP_URL + path);
    const data = body ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: url.hostname,
      path: url.pathname,
      method,
      headers: {
        "x-api-key": API_KEY,
        ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}),
      },
    }, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch { resolve({ status: res.statusCode, body: raw }); }
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ─── Main test ────────────────────────────────────────────────────────────────

async function run() {
  console.log("=== OpenClaw Token Tracker — End-to-End Test ===\n");

  // 1. GET /count (baseline)
  console.log("1. GET /count (baseline)");
  const baseline = await httpRequest("GET", "/count");
  console.log(`   → HTTP ${baseline.status}:`, JSON.stringify(baseline.body));
  console.log();

  // 2. Connect WebSocket (mock Pixel Watch)
  console.log("2. Connecting WebSocket (mock Pixel Watch)...");
  const received = [];
  const ws = new WebSocket(`${WS_URL}?token=${API_KEY}`);

  await new Promise((resolve, reject) => {
    ws.on("open",  () => { console.log("   ✓ WebSocket connected"); resolve(); });
    ws.on("error", (e) => { console.error("   ✗ WebSocket error:", e.message); reject(e); });
    setTimeout(() => reject(new Error("WebSocket connect timeout")), 10000);
  });

  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString());
    received.push(msg);
    console.log(`   ← PUSH received: totalTokens=${msg.totalTokens} (input=${msg.inputTokens} output=${msg.outputTokens})`);
  });
  ws.on("close",   (code) => console.log(`   WebSocket closed (code ${code})`));

  // Give the $connect Lambda a moment to write to DynamoDB
  await sleep(1500);
  console.log();

  // 3. Mock OpenClaw: 3 sequential requests with different token counts
  const requests = [
    { inputTokens: 150,  outputTokens: 75,  label: "short code review" },
    { inputTokens: 2400, outputTokens: 1200, label: "large file analysis" },
    { inputTokens: 500,  outputTokens: 250,  label: "bug fix suggestion" },
  ];

  for (const req of requests) {
    console.log(`3. POST /increment — mock OpenClaw "${req.label}" (in=${req.inputTokens} out=${req.outputTokens})`);
    const res = await httpRequest("POST", "/increment", {
      inputTokens: req.inputTokens,
      outputTokens: req.outputTokens,
      idempotencyKey: `e2e-${Date.now()}-${req.label.replace(/\s+/g, "-")}`,
    });
    console.log(`   → HTTP ${res.status}: totalTokens=${res.body.totalTokens}`);
    await sleep(1000); // brief pause so push arrives before next request
    console.log();
  }

  // 4. Wait a moment for final push to arrive
  await sleep(1500);

  // 5. GET /count (final state)
  console.log("4. GET /count (final — debug route)");
  const final = await httpRequest("GET", "/count");
  console.log(`   → HTTP ${final.status}:`, JSON.stringify(final.body));
  console.log();

  // 6. Summary
  console.log("5. WebSocket push summary");
  if (received.length === 0) {
    console.log("   ✗ No push messages received — check wsNotify Lambda logs");
  } else {
    console.log(`   ✓ ${received.length} push message(s) received`);
    received.forEach((m, i) => console.log(`     [${i+1}] totalTokens=${m.totalTokens}`));
  }

  ws.close();

  // 7. Test the reporter script
  console.log();
  console.log("6. Testing report-tokens.sh (mock OpenClaw calling the hook script)");
  const { execSync } = require("child_process");
  try {
    const out = execSync(
      `${__dirname}/report-tokens.sh --input-tokens 999 --output-tokens 333`,
      { encoding: "utf8" }
    );
    console.log("   →", out.trim());
  } catch (e) {
    console.log("   ✗ Script error:", e.message);
  }

  await sleep(500);
  const afterScript = await httpRequest("GET", "/count");
  console.log("   GET /count after script:", JSON.stringify(afterScript.body));

  console.log("\n=== Test complete ===");
}

run().catch((err) => {
  console.error("Fatal:", err.message);
  process.exit(1);
});
