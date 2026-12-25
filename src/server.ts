import { createServer, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { DB_PATH, ledgerSnapshot, openDb } from "./db.ts";

const PUBLIC_DIR = resolve(import.meta.dirname, "..", "public");
const PORT = Number(process.env.PORT ?? "3000");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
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

  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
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
