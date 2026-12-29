import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { handleUtterance } from "./agent.ts";
import { DB_PATH, istDayKey, ledgerSnapshot, openDb, seedIfEmpty } from "./db.ts";
import { isResponseLanguage } from "./voice.ts";

const PUBLIC_DIR = resolve(import.meta.dirname, "..", "public");
const PORT = Number(process.env.PORT ?? "3000");
const MAX_AUDIO_BYTES = 1024 * 1024;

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

// In-memory demo limits: client-supplied sessions and forwarded IPs can be
// faked, so the total daily cap applies across all sessions and IPs.
const VOICE_WINDOW_MS = 60_000;
const SESSION_MINUTE_LIMIT = 6;
const SESSION_DAILY_LIMIT = 40;
const IP_MINUTE_LIMIT = 20;
const IP_DAILY_LIMIT = 100;
const DAILY_VOICE_LIMIT = Number(process.env.DUKAAN_DAILY_VOICE_LIMIT ?? "200");
if (!Number.isInteger(DAILY_VOICE_LIMIT) || DAILY_VOICE_LIMIT <= 0) {
  console.error("DUKAAN_DAILY_VOICE_LIMIT must be a positive whole number. Refusing to start.");
  process.exit(1);
}
let voiceDayKey = "";
let dailyVoiceCount = 0;
const minuteBuckets = new Map<string, { count: number; resetAt: number }>();
const sessionDailyCounts = new Map<string, number>();
const ipDailyCounts = new Map<string, number>();

function activeBucket(key: string): { count: number; resetAt: number } | undefined {
  const bucket = minuteBuckets.get(key);
  if (bucket === undefined) return undefined;
  if (Date.now() >= bucket.resetAt) {
    minuteBuckets.delete(key);
    return undefined;
  }
  return bucket;
}

function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  for (const [k, b] of minuteBuckets) if (now >= b.resetAt) minuteBuckets.delete(k);
  const bucket = activeBucket(key);
  if (bucket === undefined) {
    minuteBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  bucket.count += 1;
  return bucket.count > limit;
}

function clientIp(req: IncomingMessage): string {
  const header = req.headers["x-forwarded-for"];
  const raw = Array.isArray(header) ? header[0] : header;
  const first = typeof raw === "string" ? raw.split(",")[0]?.trim() ?? "" : "";
  return first !== "" ? first : req.socket.remoteAddress ?? "unknown";
}

function clientSession(req: IncomingMessage, ip: string): string {
  const rawSession = req.headers["x-session-id"];
  if (typeof rawSession === "string") {
    const sessionId = rawSession.trim().slice(0, 64);
    if (sessionId !== "") return sessionId;
  }
  return `ip:${ip}`;
}

function reserveDailyVoice(sessionId: string, ip: string): "ok" | "limited" {
  const todayIst = istDayKey();
  if (voiceDayKey !== todayIst) {
    voiceDayKey = todayIst;
    dailyVoiceCount = 0;
    sessionDailyCounts.clear();
    ipDailyCounts.clear();
  }
  const sessionCount = sessionDailyCounts.get(sessionId) ?? 0;
  const ipCount = ipDailyCounts.get(ip) ?? 0;
  if (
    sessionCount >= SESSION_DAILY_LIMIT ||
    ipCount >= IP_DAILY_LIMIT ||
    dailyVoiceCount >= DAILY_VOICE_LIMIT
  ) {
    return "limited";
  }
  sessionDailyCounts.set(sessionId, sessionCount + 1);
  ipDailyCounts.set(ip, ipCount + 1);
  dailyVoiceCount += 1;
  return "ok";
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
  if (url.pathname === "/api/ledger") {
    sendJson(res, ledgerSnapshot(db), 200);
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/voice") {
    const ip = clientIp(req);
    const sessionId = clientSession(req, ip);
    const sessionLimited = rateLimited(`session-minute:${sessionId}`, SESSION_MINUTE_LIMIT, VOICE_WINDOW_MS);
    const ipLimited = rateLimited(`ip-minute:${ip}`, IP_MINUTE_LIMIT, VOICE_WINDOW_MS);
    if (sessionLimited || ipLimited) {
      sendJson(res, { error: "rate_limited", message: "Too many requests. Wait a minute." }, 429);
      return;
    }
    try {
      const declaredLength = Number(req.headers["content-length"] ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > MAX_AUDIO_BYTES) {
        sendJson(res, { error: "too_large", message: "Recording is too large. Keep it under 1 MB." }, 413);
        return;
      }
      const audio = await readBody(req, MAX_AUDIO_BYTES);
      if (audio.length === 0) {
        sendJson(res, { error: "empty_audio" }, 400);
        return;
      }
      if (reserveDailyVoice(sessionId, ip) !== "ok") {
        sendJson(
          res,
          {
            error: "rate_limited",
            message: "The demo has reached today's voice limit. Please watch the demo video or try again tomorrow.",
          },
          429,
        );
        return;
      }
      if (API_KEY === "") {
        sendJson(res, { error: "missing_key", message: "SARVAM_API_KEY is not set" }, 500);
        return;
      }
      const rawLanguage = url.searchParams.get("language")?.trim() ?? "";
      const language = isResponseLanguage(rawLanguage) ? rawLanguage : null;
      const rawRecording = req.headers["x-recording-id"];
      const recordingId =
        typeof rawRecording === "string" && rawRecording.trim() !== "" ? rawRecording.trim().slice(0, 128) : null;
      const result = await handleUtterance(db, API_KEY, audio, language, sessionId, recordingId);
      sendJson(res, result, 200);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("body exceeds")) {
        sendJson(res, { error: "too_large", message: "Recording is too large. Keep it under 1 MB." }, 413);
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
