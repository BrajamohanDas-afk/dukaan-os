import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { handleUtterance } from "./agent.ts";
import { DB_PATH, ledgerSnapshot, openDb, seedIfEmpty } from "./db.ts";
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
    if (API_KEY === "") {
      sendJson(res, { error: "missing_key", message: "SARVAM_API_KEY is not set" }, 500);
      return;
    }
    try {
      const audio = await readBody(req, MAX_AUDIO_BYTES);
      if (audio.length === 0) {
        sendJson(res, { error: "empty_audio" }, 400);
        return;
      }
      const rawLanguage = url.searchParams.get("language")?.trim() ?? "";
      const language = isResponseLanguage(rawLanguage) ? rawLanguage : null;
      const result = await handleUtterance(db, API_KEY, audio, language);
      sendJson(res, result, 200);
    } catch (error) {
      sendJson(res, { error: "voice_failed", message: error instanceof Error ? error.message : String(error) }, 500);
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

server.listen(PORT, () => {
  console.log(`Dukaan-OS listening on http://localhost:${PORT}`);
});
