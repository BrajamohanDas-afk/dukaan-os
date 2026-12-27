import assert from "node:assert/strict";

const store = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).sessionStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, String(value));
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
};
(globalThis as unknown as Record<string, unknown>).window = { prompt: () => null };

const headersSeen: Record<string, string>[] = [];
let attempts = 0;
globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
  attempts += 1;
  headersSeen.push({ ...((init?.headers ?? {}) as Record<string, string>) });
  if (attempts === 1) throw new TypeError("network dropped");
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}) as typeof fetch;

// @ts-expect-error browser module has no type declarations
const voiceModule = await import("../public/scripts/voice-console.js");
assert.equal(typeof voiceModule.fetchVoiceWithRetry, "function");
const response = await voiceModule.fetchVoiceWithRetry("http://localhost/api/voice", {
  method: "POST",
  headers: { "content-type": "audio/wav", "x-recording-id": "rec-one" },
  body: new Blob(["x"]),
});
assert.equal(response.status, 200);
assert.equal(attempts, 2);
assert.equal(headersSeen[0]?.["x-recording-id"], "rec-one");
assert.equal(headersSeen[1]?.["x-recording-id"], "rec-one");
console.log("Item 7 web voice retry ok");
