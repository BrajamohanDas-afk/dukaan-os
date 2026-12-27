import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ledgerSnapshot, openDb, seedIfEmpty } from "../src/db.ts";
import { handleUtterance } from "../src/agent.ts";
import { tts } from "../src/voice.ts";

const TMP_DIR = join(import.meta.dirname, "..", "tmp");

async function main(): Promise<void> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is not set. Put it in .env (see .env.example).");
  }
  mkdirSync(TMP_DIR, { recursive: true });
  const db = openDb(":memory:");
  seedIfEmpty(db);
  const sessionId = "smoke";

  const utterance = "रमेश के खाते में 2 किलो आटा और 1 लीटर तेल लिख दो, 180 रुपये।";
  const rendered = await tts(apiKey, utterance, "hi-IN");
  const utteranceWav = Buffer.from(rendered.audioBase64, "base64");
  writeFileSync(join(TMP_DIR, "smoke-utterance.wav"), utteranceWav);
  let result = await handleUtterance(db, apiKey, utteranceWav, null, sessionId);
  console.log(`[1] transcript: ${result.transcript}`);
  console.log(`    tool: ${result.tool?.name ?? "none"} ${result.tool?.arguments ?? ""}`);
  console.log(`    reply: ${result.confirmation}`);

  if (result.confirmation.includes("is a new customer")) {
    const confirmRendered = await tts(apiKey, "हाँ, जोड़ दो।", "hi-IN");
    const confirmWav = Buffer.from(confirmRendered.audioBase64, "base64");
    result = await handleUtterance(db, apiKey, confirmWav, null, sessionId);
    console.log(`[2] transcript: ${result.transcript}`);
    console.log(`    tool: ${result.tool?.name ?? "none"} ${result.tool?.arguments ?? ""}`);
    console.log(`    reply: ${result.confirmation}`);
  }
  if (result.audio_base64 !== "") {
    writeFileSync(join(TMP_DIR, "smoke-confirm.wav"), Buffer.from(result.audio_base64, "base64"));
    console.log(`[3] confirmation audio written (${result.timings.tts_ms} ms TTS)`);
  } else {
    console.log(`[3] no confirmation audio${result.audio_failed ? " (audio_failed)" : ""}`);
  }
  const snapshot = ledgerSnapshot(db);
  console.log(
    `[4] khata: ${snapshot.customers.map((row) => `${row.name} ₹${Math.round(row.balance_paise / 100)}`).join(", ") || "empty"}`,
  );
  console.log(`    stock: ${snapshot.stock.map((row) => `${row.name} ${row.qty} ${row.unit}`).join(", ")}`);
  db.close();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
