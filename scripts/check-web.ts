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
assert.ok(
  appText.includes("Hackathon demo") &&
    appText.includes("shared sample data") &&
    appText.includes("don't enter real customer details"),
  "public/app.html must show the open demo note",
);
assert.ok(!appText.includes("pin-button") && !appText.includes("Enter PIN"), "public/app.html must have no PIN prompt");
assert.ok(indexText.includes("This is an open demo with one shared sample shop."), "FAQ must describe the open shared shop");
assert.ok(indexText.includes("Vercel") && indexText.includes("Render"), "landing FAQ must describe Vercel and Render hosting");
assert.ok(!/runs locally|local Node server|saves its data in data\/dukaan\.db/i.test(indexText), "landing must not claim local hosting");
assert.ok(readmeText.includes("There is no login"), "README must describe the open demo");
assert.ok(!readmeText.includes("DUKAAN_PIN"), "README must not mention DUKAAN_PIN");
assert.ok(readmeText.includes("not by a 10-second window"), "README must explain recording-ID duplicate matching");
assert.ok(
  readmeText.includes("render.yaml") && readmeText.includes("vercel.json"),
  "README must describe deploy config",
);
console.log("Item 9 hosted demo notes ok");

// New task item 6: the translated text the server actually spoke is shown on /app.
const voiceSource = readFileSync(new URL("../public/scripts/voice-console.js", import.meta.url), "utf8");
assert.ok(appText.includes('id="spoken-text"'), "public/app.html must have a spoken-text element");
assert.ok(voiceSource.includes("data.spoken_text"), "voice-console.js must read spoken_text from the reply");
assert.ok(voiceSource.includes('byId("spoken-text")'), "voice-console.js must wire the spoken-text element");
assert.ok(voiceSource.includes("const MAX_RECORD_MS = 20000;"), "voice-console.js must cap recordings at 20 seconds");
assert.ok(voiceSource.includes("Keep it under 1 MB."), "voice-console.js must show the 1 MB message");
assert.ok(!voiceSource.includes("x-pin") && !voiceSource.includes("promptForPin"), "voice-console.js must not mention PIN auth");
assert.ok(16000 * 2 * 20 + 44 < 1024 * 1024, "a 20-second 16 kHz mono WAV must fit in 1 MB");
console.log("New item 6 web spoken text ok");

// New task item 8: overpaid customer balance is shown as an advance, never a negative pending amount.
const appSource = readFileSync(new URL("../public/scripts/app.js", import.meta.url), "utf8");
const formatStart = appSource.indexOf("function formatINR(");
const formatEnd = appSource.indexOf("function formatSignedINR(");
assert.ok(formatStart >= 0 && formatEnd > formatStart, "formatINR must exist in public/scripts/app.js");
const formatFactory = new Function(
  "toNumber",
  "inr",
  "inrPaise",
  `${appSource.slice(formatStart, formatEnd)}\nreturn formatINR;`,
) as (
  toNumber: (value: unknown, fallback?: number) => number,
  inr: Intl.NumberFormat,
  inrPaise: Intl.NumberFormat,
) => (paise: number) => string;
const formatINR = formatFactory(
  (value, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback),
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }),
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
);
assert.equal(formatINR(19000), "₹190");
assert.equal(formatINR(-19000), "₹190 advance");
assert.ok(!formatINR(-19000).includes("-₹") && !formatINR(-19000).includes("₹-"));
assert.ok(appSource.includes("formatINR(balance)"), "renderKhata must format the customer balance with formatINR");
console.log("New item 8 web advance wording ok");
