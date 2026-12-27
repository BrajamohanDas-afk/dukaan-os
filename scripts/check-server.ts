import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const TEST_PIN = "482913";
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

// Startup guards: PIN is required and must be at least 6 characters.
{
  const noPin = spawnSync(process.execPath, ["src/server.ts"], {
    env: { ...baseEnv(), DUKAAN_DB_PATH: dbPath, PORT: "0" },
    encoding: "utf8",
  });
  assert.notEqual(noPin.status, 0);
  assert.ok(`${noPin.stdout}${noPin.stderr}`.includes("DUKAAN_PIN"), "missing-pin message");
  const shortPin = spawnSync(process.execPath, ["src/server.ts"], {
    env: { ...baseEnv(), DUKAAN_PIN: "12345", DUKAAN_DB_PATH: dbPath, PORT: "0" },
    encoding: "utf8",
  });
  assert.notEqual(shortPin.status, 0);
}
cleanDb();

const port = await freePort();
const DAILY_LIMIT = 4;
let stderrText = "";
const child = spawn(process.execPath, ["src/server.ts"], {
  env: {
    ...baseEnv(),
    PORT: String(port),
    DUKAAN_DB_PATH: dbPath,
    DUKAAN_PIN: TEST_PIN,
    DUKAAN_DAILY_VOICE_LIMIT: String(DAILY_LIMIT),
    SARVAM_API_KEY: "test-key-never-used",
  },
  stdio: ["ignore", "ignore", "pipe"],
});
child.stderr?.on("data", (chunk: Buffer) => {
  stderrText += chunk.toString();
});

const base = `http://127.0.0.1:${port}`;

async function status(path: string, init: RequestInit = {}): Promise<number> {
  const res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
  await res.arrayBuffer();
  return res.status;
}

try {
  await waitForHealth(port, child, () => stderrText);

  // Public pages and health.
  assert.equal(await status("/api/health"), 200);
  const appPage = await fetch(`${base}/app`, { signal: AbortSignal.timeout(5000) });
  assert.equal(appPage.status, 200);
  const appHtml = await appPage.text();
  assert.ok(appHtml.includes("data/dukaan.db"), "local data notice on /app");
  assert.ok(!/hosted demo/i.test(appHtml), "no Hosted demo note on /app");

  // Auth basics.
  assert.equal(await status("/api/ledger"), 401);
  assert.equal(await status("/api/ledger", { headers: { "x-pin": "000000", "x-session-id": "basic-wrong" } }), 401);
  assert.equal(await status("/api/ledger", { headers: { "x-pin": TEST_PIN, "x-session-id": "basic-ok" } }), 200);

  // Voice daily overall limit and 413 payload guard.
  const voiceHeaders = { "x-pin": TEST_PIN, "x-session-id": "voice-limit" };
  for (let index = 0; index < 3; index += 1) {
    assert.equal(await status("/api/voice", { method: "POST", headers: voiceHeaders, body: new Uint8Array() }), 400);
  }
  const big = new Uint8Array(5 * 1024 * 1024 + 10);
  assert.equal(await status("/api/voice", { method: "POST", headers: voiceHeaders, body: big }), 413);
  assert.equal(await status("/api/voice", { method: "POST", headers: voiceHeaders, body: new Uint8Array() }), 429);

  // Rotating session IDs still hits the overall wrong-PIN slowdown.
  for (let index = 0; index < 9; index += 1) {
    assert.equal(
      await status("/api/ledger", { headers: { "x-pin": "000000", "x-session-id": `rotate-${index}` } }),
      401,
    );
  }
  const started = performance.now();
  const delayedStatus = await status("/api/ledger", {
    headers: { "x-pin": "000000", "x-session-id": "rotate-last" },
  });
  const elapsed = performance.now() - started;
  assert.equal(delayedStatus, 401);
  assert.ok(elapsed >= 150, `overall wrong-PIN delay was only ${Math.round(elapsed)}ms`);

  // The right PIN is not locked out by the overall delay when a fresh session is used.
  assert.equal(await status("/api/ledger", { headers: { "x-pin": TEST_PIN, "x-session-id": "judge-ok" } }), 200);
} finally {
  child.kill();
  await new Promise((resolve) => setTimeout(resolve, 300));
  cleanDb();
}

console.log("server check ok");
