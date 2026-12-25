import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const SARVAM_BASE = "https://api.sarvam.ai";
const TMP_DIR = join(import.meta.dirname, "..", "tmp");

interface TtsResponse {
  audios: string[];
}

interface SttResponse {
  transcript: string;
  language_code: string | null;
  language_probability: number | null;
}

interface ToolCall {
  id: string;
  type: string;
  function: { name: string; arguments: string };
}

interface ChatMessage {
  role: string;
  content: string | null;
  tool_calls?: ToolCall[];
}

interface ChatResponse {
  choices: { message: ChatMessage; finish_reason: string }[];
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "log_credit_entry",
      description:
        "Log a kirana sale on a customer's udhaar khata. Use when the shopkeeper says an item was given on credit (or partly paid).",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name as spoken" },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                qty: { type: "number" },
                unit: { type: "string" },
              },
              required: ["name", "qty", "unit"],
            },
          },
          total_paise: { type: "integer", description: "Total amount in paise, e.g. Rs 180 -> 18000" },
          paid_paise: { type: "integer", description: "Amount paid now in paise; 0 if fully on credit" },
        },
        required: ["customer", "items", "total_paise", "paid_paise"],
      },
    },
  },
];

async function apiFetch(apiKey: string, path: string, init: RequestInit): Promise<unknown> {
  const res = await fetch(`${SARVAM_BASE}${path}`, {
    ...init,
    headers: { "api-subscription-key": apiKey, ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`POST ${path} failed: ${res.status} ${text}`);
  }
  return res.json();
}

async function speak(
  apiKey: string,
  text: string,
  languageCode: string,
  speaker: string,
  outPath: string,
): Promise<number> {
  const started = performance.now();
  const body = JSON.stringify({
    text,
    language_code: languageCode,
    speaker,
    model: "bulbul:v4-flash",
    output_audio_codec: "wav",
  });
  const data = (await apiFetch(apiKey, "/text-to-speech", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  })) as TtsResponse;
  const audio = data.audios[0];
  if (!audio) {
    throw new Error("TTS returned no audio");
  }
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, Buffer.from(audio, "base64"));
  return performance.now() - started;
}

async function transcribe(apiKey: string, wavPath: string): Promise<{ data: SttResponse; ms: number }> {
  const form = new FormData();
  form.append("file", new Blob([readFileSync(wavPath)], { type: "audio/wav" }), "utterance.wav");
  form.append("model", "saaras:v4");
  form.append("mode", "codemix");
  const started = performance.now();
  const data = (await apiFetch(apiKey, "/speech-to-text", { method: "POST", body: form })) as SttResponse;
  return { data, ms: performance.now() - started };
}

async function extract(apiKey: string, transcript: string): Promise<{ data: ChatResponse; ms: number }> {
  const started = performance.now();
  const body = JSON.stringify({
    model: "sarvam-105b-conversations",
    temperature: 0.2,
    max_tokens: 400,
    tool_choice: "auto",
    parallel_tool_calls: false,
    tools: TOOLS,
    messages: [
      {
        role: "system",
        content:
          "You are the billing brain of a kirana shop. Extract the customer, items, total and paid amount from the shopkeeper's utterance and call log_credit_entry once. Convert rupees to paise.",
      },
      { role: "user", content: transcript },
    ],
  });
  const data = (await apiFetch(apiKey, "/v2/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  })) as ChatResponse;
  return { data, ms: performance.now() - started };
}

async function main(): Promise<void> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is not set. Put it in .env (see .env.example).");
  }

  const utterancePath = join(TMP_DIR, "smoke-utterance.wav");
  const confirmPath = join(TMP_DIR, "smoke-confirm.wav");

  const ttsMs = await speak(
    apiKey,
    "रमेश के खाते में दो किलो आटा और एक लीटर तेल लिख दो, एक सौ अस्सी रुपये।",
    "hi-IN",
    "ishita_hi_ads",
    utterancePath,
  );
  console.log(`[1] Sarvam TTS (test utterance): ${ttsMs.toFixed(0)} ms -> ${utterancePath}`);

  const stt = await transcribe(apiKey, utterancePath);
  console.log(`[2] Sarvam STT: ${stt.ms.toFixed(0)} ms | lang=${stt.data.language_code ?? "?"}`);
  console.log(`    transcript: ${stt.data.transcript}`);

  const chat = await extract(apiKey, stt.data.transcript);
  const message = chat.data.choices[0]?.message;
  const toolCall = message?.tool_calls?.[0];
  console.log(`[3] Sarvam chat: ${chat.ms.toFixed(0)} ms | finish=${chat.data.choices[0]?.finish_reason ?? "?"}`);
  if (toolCall) {
    console.log(`    tool: ${toolCall.function.name} ${toolCall.function.arguments}`);
  } else {
    console.log(`    no tool call, text: ${message?.content ?? ""}`);
  }

  const confirmMs = await speak(
    apiKey,
    "रमेश के खाते में एक सौ अस्सी रुपये जोड़ दिए गए हैं।",
    "hi-IN",
    "ishita_hi_ads",
    confirmPath,
  );
  console.log(`[4] Sarvam TTS (confirmation): ${confirmMs.toFixed(0)} ms -> ${confirmPath}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
