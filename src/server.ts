import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { handleUtterance } from "./agent.ts";
import { DB_PATH, istDayKey, ledgerSnapshot, openDb, seedIfEmpty } from "./db.ts";
import { isResponseLanguage } from "./voice.ts";

const PUBLIC_DIR = resolve(import.meta.dirname, "..", "public");
const PORT = Number(process.env.PORT ?? "3000");
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
};

function sendJson(res: ServerResponse, data: unknown, status: number): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

const db = openDb(DB_PATH);
seedIfEmpty(db);
const API_KEY = process.env.SARVAM_API_KEY ?? "";
const PIN = (process.env.DUKAAN_PIN ?? "").trim();
if (PIN.length < 6) {
  console.error("DUKAAN_PIN must be set to at least 6 characters. Refusing to start.");
  process.exit(1);
}

// shortcut: limits are keyed by the browser's x-session-id (client-controlled,
// resets in a new tab), not accounts; use real auth before exposing real shop data.
// In-memory buckets reset on restart and aren't shared across instances.
const AUTH_WINDOW_MS = 60_000;
const AUTH_MAX_FAILURES = 10;
const VOICE_WINDOW_MS = 60_000;
const VOICE_MAX_REQUESTS = 20;
const GLOBAL_FAILURE_WINDOW_MS = 5 * 60_000;
const GLOBAL_FAILURE_THRESHOLD = 10;
const GLOBAL_AUTH_DELAY_MS = 200;
const DAILY_VOICE_LIMIT = Number(process.env.DUKAAN_DAILY_VOICE_LIMIT ?? "300");
if (!Number.isInteger(DAILY_VOICE_LIMIT) || DAILY_VOICE_LIMIT <= 0) {
  console.error("DUKAAN_DAILY_VOICE_LIMIT must be a positive whole number. Refusing to start.");
  process.exit(1);
}
const wrongPinTimes: number[] = [];
let voiceDayKey = "";
let dailyVoiceCount = 0;
const buckets = new Map<string, { count: number; resetAt: number }>();

function pruneWrongPinTimes(now: number): void {
  while (wrongPinTimes.length > 0 && now - wrongPinTimes[0]! >= GLOBAL_FAILURE_WINDOW_MS) wrongPinTimes.shift();
}

function globalAuthDelayMs(now: number): number {
  pruneWrongPinTimes(now);
  if (wrongPinTimes.length < GLOBAL_FAILURE_THRESHOLD) return 0;
  const overflow = wrongPinTimes.length - GLOBAL_FAILURE_THRESHOLD + 1;
  return Math.min(5, overflow) * GLOBAL_AUTH_DELAY_MS;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function activeBucket(key: string): { count: number; resetAt: number } | undefined {
  const bucket = buckets.get(key);
  if (bucket === undefined) return undefined;
  if (Date.now() >= bucket.resetAt) {
    buckets.delete(key);
    return undefined;
  }
  return bucket;
}
function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  for (const [k, b] of buckets) if (now >= b.resetAt) buckets.delete(k);
  const bucket = activeBucket(key);
  if (bucket === undefined) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}
function authLocked(key: string): boolean {
  const bucket = activeBucket(key);
  return bucket !== undefined && bucket.count >= AUTH_MAX_FAILURES;
}
function clientKey(req: IncomingMessage): string {
  const rawSession = req.headers["x-session-id"];
  if (typeof rawSession === "string") {
    const sessionId = rawSession.trim().slice(0, 64);
    if (sessionId !== "") return `s:${sessionId}`;
  }
  return `ip:${req.socket.remoteAddress ?? "unknown"}`;
}
function pinMatches(supplied: string | string[] | undefined): boolean {
  if (typeof supplied !== "string") return false;
  const given = Buffer.from(supplied);
  const expected = Buffer.from(PIN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > maxBytes) throw new Error(`body exceeds ${maxBytes} bytes`);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  let url: URL;
  try {
    url = new URL(req.url ?? "/", "http://localhost");
  } catch {
    sendJson(res, { error: "bad_request" }, 400);
    return;
  }

  if (url.pathname === "/api/health") {
    sendJson(res, { ok: true }, 200);
    return;
  }
  if (url.pathname === "/api/ledger" || (req.method === "POST" && url.pathname === "/api/voice")) {
    const who = clientKey(req);
    const authKey = `auth:${who}`;
    const suppliedPinOk = pinMatches(req.headers["x-pin"]);
    if (!suppliedPinOk) {
      // Overall slowdown for wrong guesses after a threshold, independent of
      // the caller-chosen session id. A correct PIN is never globally locked.
      const delayMs = globalAuthDelayMs(Date.now());
      if (delayMs > 0) await sleep(delayMs);
      wrongPinTimes.push(Date.now());
    }
    // Check the per-session lockout before the PIN so a correct guess in a
    // locked session does not bypass it.
    if (authLocked(authKey)) {
      sendJson(res, { error: "rate_limited", message: "Too many wrong PIN attempts. Wait a minute." }, 429);
      return;
    }
    if (!suppliedPinOk) {
      if (rateLimited(authKey, AUTH_MAX_FAILURES, AUTH_WINDOW_MS)) {
        sendJson(res, { error: "rate_limited", message: "Too many wrong PIN attempts. Wait a minute." }, 429);
      } else {
        sendJson(res, { error: "unauthorized" }, 401);
      }
      return;
    }
    if (url.pathname === "/api/ledger") {
      sendJson(res, ledgerSnapshot(db), 200);
      return;
    }
    if (rateLimited(`voice:${who}`, VOICE_MAX_REQUESTS, VOICE_WINDOW_MS)) {
      sendJson(res, { error: "rate_limited", message: "Too many voice requests. Wait a minute." }, 429);
      return;
    }
    const todayIst = istDayKey();
    if (voiceDayKey !== todayIst) {
      voiceDayKey = todayIst;
      dailyVoiceCount = 0;
    }
    if (dailyVoiceCount >= DAILY_VOICE_LIMIT) {
      sendJson(res, { error: "rate_limited", message: "Daily voice limit reached. Try again tomorrow." }, 429);
      return;
    }
    dailyVoiceCount += 1;
    if (API_KEY === "") {
      sendJson(res, { error: "missing_key", message: "SARVAM_API_KEY is not set" }, 500);
      return;
    }
    try {
      const declaredLength = Number(req.headers["content-length"] ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES) {
        sendJson(res, { error: "too_large", message: "Recording is too large. Keep it under 5 MB." }, 413);
        return;
      }
      const audio = await readBody(req, MAX_AUDIO_BYTES);
      if (audio.length === 0) {
        sendJson(res, { error: "empty_audio" }, 400);
        return;
      }
      const rawLanguage = url.searchParams.get("language")?.trim() ?? "";
      const language = isResponseLanguage(rawLanguage) ? rawLanguage : null;
      const rawSession = req.headers["x-session-id"];
      const sessionId = typeof rawSession === "string" && rawSession.trim() !== "" ? rawSession.trim().slice(0, 64) : `ip:${who}`;
      const rawRecording = req.headers["x-recording-id"];
      const recordingId =
        typeof rawRecording === "string" && rawRecording.trim() !== "" ? rawRecording.trim().slice(0, 128) : null;
      const result = await handleUtterance(db, API_KEY, audio, language, sessionId, recordingId);
      sendJson(res, result, 200);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("body exceeds")) {
        sendJson(res, { error: "too_large", message: "Recording is too large. Keep it under 5 MB." }, 413);
        return;
      }
      console.error("voice_failed", error);
      sendJson(
        res,
        { error: "voice_failed", message: "The voice service could not finish that line. Please try again." },
        500,
      );
    }
    return;
  }

  let requested = url.pathname;
  if (url.pathname === "/") requested = "/index.html";
  else if (url.pathname === "/app" || url.pathname === "/app/") requested = "/app.html";
  if (requested.includes("..") || requested.includes("\0")) {
    sendJson(res, { error: "not_found" }, 404);
    return;
  }

  const filePath = resolve(join(PUBLIC_DIR, requested));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + sep)) {
    sendJson(res, { error: "not_found" }, 404);
    return;
  }

  try {
    const body = await readFile(filePath);
    res.writeHead(200, {
      "content-type": CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream",
      "content-length": body.byteLength,
    });
    res.end(body);
  } catch {
    sendJson(res, { error: "not_found" }, 404);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Dukaan-OS listening on http://0.0.0.0:${PORT}`);
});
