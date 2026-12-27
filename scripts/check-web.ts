import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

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

const readmeText = readFileSync(new URL("../README.md", import.meta.url), "utf8");
if (/\bCI workflow\b/i.test(readmeText)) {
  assert.ok(
    existsSync(new URL("../.github/workflows/check.yml", import.meta.url)),
    "README mentions CI workflow but .github/workflows/check.yml is missing",
  );
}
console.log("Item 8 README and workflow match ok");

const appText = readFileSync(new URL("../public/app.html", import.meta.url), "utf8");
const indexText = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
for (const [name, text] of [
  ["public/app.html", appText],
  ["public/index.html", indexText],
  ["README.md", readmeText],
] as const) {
  assert.ok(!/hosted demo/i.test(text), `${name} must not mention Hosted demo`);
  assert.ok(text.includes("data/dukaan.db"), `${name} must say data is saved in data/dukaan.db`);
}
assert.ok(
  readmeText.includes("render.yaml") && readmeText.includes("vercel.json"),
  "README must describe optional deploy config",
);
console.log("Item 9 local data notes ok");
