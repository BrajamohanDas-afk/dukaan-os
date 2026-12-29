import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const tmpDir = "tmp";
mkdirSync(tmpDir, { recursive: true });
const dbBase = join(tmpDir, `check-server-${process.pid}`);
const dbPath = `${dbBase}.db`;

function cleanDb(): void {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${dbBase}${suffix}`, { force: true });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("no port"));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });
}

function baseEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.DUKAAN_PIN;
  delete env.DUKAAN_DAILY_VOICE_LIMIT;
  delete env.SARVAM_API_KEY;
  delete env.PORT;
  return env;
}

async function waitForHealth(port: number, child: ReturnType<typeof spawn>, stderr: () => string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${stderr()}`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return;
    } catch {
      /* not ready */
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`server did not become healthy: ${stderr()}`);
}

cleanDb();
const port = await freePort();
const DAILY_LIMIT = 3;
let stderrText = "";
const child = spawn(process.execPath, ["src/server.ts"], {
  env: {
    ...baseEnv(),
    PORT: String(port),
    DUKAAN_DB_PATH: dbPath,
    DUKAAN_DAILY_VOICE_LIMIT: String(DAILY_LIMIT),
    SARVAM_API_KEY: "",
  },
  stdio: ["ignore", "ignore", "pipe"],
});
child.stderr?.on("data", (chunk: Buffer) => {
  stderrText += chunk.toString();
});

const base = `http://127.0.0.1:${port}`;

async function request(path: string, init: RequestInit = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }
  return { status: res.status, body };
}

async function status(path: string, init: RequestInit = {}): Promise<number> {
  return (await request(path, init)).status;
}

try {
  await waitForHealth(port, child, () => stderrText);

  // Open server: starts without DUKAAN_PIN, and the ledger works with no headers.
  assert.equal(await status("/api/health"), 200);
  assert.equal(await status("/api/ledger"), 200);
  const appPage = await fetch(`${base}/app`, { signal: AbortSignal.timeout(5000) });
  assert.equal(appPage.status, 200);
  const appHtml = await appPage.text();
  assert.ok(appHtml.includes("Hackathon demo"), "hackathon demo note on /app");

  // Empty and oversized uploads are rejected without using the daily count.
  const emptyHeaders = { "x-session-id": "empty-session", "x-forwarded-for": "203.0.113.1" };
  assert.equal(await status("/api/voice", { method: "POST", headers: emptyHeaders, body: new Uint8Array() }), 400);
  const oversizedHeaders = { "x-session-id": "oversized-session", "x-forwarded-for": "203.0.113.2" };
  assert.equal(
    await status("/api/voice", {
      method: "POST",
      headers: oversizedHeaders,
      body: new Uint8Array(1024 * 1024 + 1),
    }),
    413,
  );

  // Per-session minute limit: 6 allow requests through (empty body reaches 400), 7th is 429.
  const sessionHeaders = { "x-session-id": "minute-session", "x-forwarded-for": "198.51.100.10" };
  for (let index = 0; index < 6; index += 1) {
    assert.equal(
      await status("/api/voice", { method: "POST", headers: sessionHeaders, body: new Uint8Array() }),
      400,
    );
  }
  const sessionLimited = await request("/api/voice", {
    method: "POST",
    headers: sessionHeaders,
    body: new Uint8Array(),
  });
  assert.equal(sessionLimited.status, 429);
  assert.equal(sessionLimited.body.message, "Too many requests. Wait a minute.");

  // Per-IP minute limit (20) even when the session ID changes each time.
  // Uses the first address in x-forwarded-for as the client IP.
  for (let index = 0; index < 20; index += 1) {
    assert.equal(
      await status("/api/voice", {
        method: "POST",
        headers: { "x-session-id": `ip-minute-${index}`, "x-forwarded-for": `198.51.100.20, 10.0.0.${index}` },
        body: new Uint8Array(),
      }),
      400,
    );
  }
  const ipLimited = await request("/api/voice", {
    method: "POST",
    headers: { "x-session-id": "ip-minute-20", "x-forwarded-for": "198.51.100.20, 10.0.0.99" },
    body: new Uint8Array(),
  });
  assert.equal(ipLimited.status, 429);
  assert.equal(ipLimited.body.message, "Too many requests. Wait a minute.");

  // Total daily limit applies even when session ID and client IP both change.
  // SARVAM_API_KEY is empty, so valid uploads stop with 500 missing_key and make no real API calls.
  for (let index = 0; index < DAILY_LIMIT; index += 1) {
    const valid = await request("/api/voice", {
      method: "POST",
      headers: { "x-session-id": `daily-${index}`, "x-forwarded-for": `203.0.113.${10 + index}` },
      body: new Uint8Array([1]),
    });
    assert.equal(valid.status, 500, `valid request ${index} should pass the daily count`);
    assert.equal(valid.body.error, "missing_key");
  }
  const dailyLimited = await request("/api/voice", {
    method: "POST",
    headers: { "x-session-id": "daily-new-session", "x-forwarded-for": "203.0.113.99" },
    body: new Uint8Array([1]),
  });
  assert.equal(dailyLimited.status, 429);
  assert.equal(
    dailyLimited.body.message,
    "The demo has reached today's voice limit. Please watch the demo video or try again tomorrow.",
  );

  // Validation still runs before the daily limit check.
  assert.equal(
    await status("/api/voice", {
      method: "POST",
      headers: { "x-session-id": "after-daily-empty", "x-forwarded-for": "203.0.113.100" },
      body: new Uint8Array(),
    }),
    400,
  );
} finally {
  child.kill();
  await new Promise((resolve) => setTimeout(resolve, 300));
  cleanDb();
}

console.log("server check ok");
