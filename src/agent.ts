import type { DatabaseSync } from "node:sqlite";
import { addCreditEntry, catalogTotal, getStock, getUdhaar, recordPayment, type ItemInput } from "./db.ts";

const SARVAM_BASE = "https://api.sarvam.ai";
const CHAT_MODEL = "sarvam-105b-conversations";
const STT_MODEL = "saaras:v4";
const TTS_MODEL = "bulbul:v4-flash";
const TTS_SPEAKER = "shubh_enhi_ads";
const TTS_LANGUAGE = "en-IN";
export const FALLBACK_CONFIRMATION = "Sorry, I did not catch that. Please say it again.";

const SYSTEM_PROMPT = `You are the billing brain of a kirana shop. From the shopkeeper's utterance, call exactly one tool:
- Sale, usually on udhaar/khata -> add_credit_entry. items: name as spoken, qty, unit. total_paise = rupees * 100, paid_paise = cash paid now (0 if none). If no price was spoken, omit total_paise and paid_paise; the server prices items from the catalog.
- Customer repaying udhaar -> record_payment.
- Asking how much udhaar is pending -> get_udhaar.
- Asking about stock -> get_stock.
A bare item with a quantity and no verb or question is not a sale; call no tool.
If the utterance is unclear or unrelated to khata or stock, call no tool.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "add_credit_entry",
      description: "Log a kirana sale for a customer: items, total amount, and cash paid now (the rest goes on udhaar).",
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
                unit: { type: "string", description: "kg, litre, gram, pack, piece..." },
              },
              required: ["name", "qty", "unit"],
            },
          },
          total_paise: { type: "integer", description: "Total amount in paise, e.g. Rs 180 -> 18000. Omit if the price was not spoken." },
          paid_paise: { type: "integer", description: "Cash paid now in paise; 0 if fully on credit. Omit if the price was not spoken." },
        },
        required: ["customer", "items"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "record_payment",
      description: "Record a repayment of pending udhaar from a customer.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name as spoken" },
          amount_paise: { type: "integer", description: "Amount paid in paise, e.g. Rs 500 -> 50000" },
        },
        required: ["customer", "amount_paise"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_udhaar",
      description: "Check pending udhaar: for one customer if named, otherwise the whole khata.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name, if one was named" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_stock",
      description: "Check stock: for one item if named, otherwise all items.",
      parameters: {
        type: "object",
        properties: {
          item: { type: "string", description: "Item name, if one was named" },
        },
      },
    },
  },
];

interface SttResponse {
  transcript: string;
  language_code: string | null;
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

interface TtsResponse {
  audios: string[];
}

export interface VoiceResult {
  transcript: string;
  language_code: string | null;
  tool: { name: string; arguments: string } | null;
  confirmation: string;
  audio_base64: string;
  timings: { stt_ms: number; chat_ms: number; db_ms: number; tts_ms: number };
}

async function sarvamFetch(apiKey: string, path: string, init: RequestInit): Promise<unknown> {
  const res = await fetch(`${SARVAM_BASE}${path}`, {
    ...init,
    headers: { "api-subscription-key": apiKey, ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`POST ${path} failed: ${res.status} ${body.slice(0, 500)}`);
  }
  return res.json();
}

function rupees(paise: number): string {
  return "₹" + Math.round(paise / 100).toLocaleString("en-IN");
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`bad ${field}`);
  return value.trim();
}

function asPaise(value: unknown, field: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isInteger(n) || n < 0) throw new Error(`bad ${field}`);
  return n;
}

function asItems(value: unknown): ItemInput[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("bad items");
  return value.map((entry) => {
    const row = entry as Record<string, unknown>;
    const qty = typeof row.qty === "number" ? row.qty : Number(row.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error("bad item qty");
    const unit = typeof row.unit === "string" && row.unit.trim() !== "" ? row.unit.trim() : "unit";
    return { name: asString(row.name, "item name"), qty, unit };
  });
}

function parseArgs(raw: string): Record<string, unknown> {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("tool arguments must be an object");
  return value as Record<string, unknown>;
}

function runTool(db: DatabaseSync, rawName: string, rawArgs: string, transcript: string): string {
  try {
    const args = parseArgs(rawArgs);
    switch (rawName) {
      case "add_credit_entry": {
        const customer = asString(args.customer, "customer");
        const items = asItems(args.items);
        let totalPaise = args.total_paise === undefined || args.total_paise === null ? 0 : asPaise(args.total_paise, "total_paise");
        if (totalPaise === 0) {
          const priced = catalogTotal(db, items);
          if (priced !== null) totalPaise = priced;
        }
        if (totalPaise <= 0) throw new Error("price_missing");
        const paidPaise = args.paid_paise === undefined || args.paid_paise === null ? 0 : asPaise(args.paid_paise, "paid_paise");
        if (paidPaise > totalPaise) throw new Error("paid_paise exceeds total_paise");
        const result = addCreditEntry(db, { customer, items, totalPaise, paidPaise, rawUtterance: transcript });
        if (totalPaise - paidPaise > 0) {
          const cash = paidPaise > 0 ? ` (${rupees(paidPaise)} cash paid)` : "";
          return `${result.customer}'s khata: ${rupees(totalPaise)} added${cash}. Total pending ${rupees(result.balancePaise)}.`;
        }
        return `${rupees(totalPaise)} cash received from ${result.customer}. No udhaar.`;
      }
      case "record_payment": {
        const customer = asString(args.customer, "customer");
        const amountPaise = asPaise(args.amount_paise, "amount_paise");
        const result = recordPayment(db, customer, amountPaise, transcript);
        if (result.balancePaise <= 0) return `${result.customer} paid ${rupees(amountPaise)}. No pending balance.`;
        return `${result.customer} paid ${rupees(amountPaise)}. Total pending ${rupees(result.balancePaise)}.`;
      }
      case "get_udhaar": {
        const customer = args.customer === undefined || args.customer === null ? undefined : asString(args.customer, "customer");
        const result = getUdhaar(db, customer);
        if (customer !== undefined) {
          const row = result.rows[0];
          return `${row?.name ?? customer} has ${rupees(result.totalPaise)} pending.`;
        }
        if (result.totalPaise <= 0) return "No udhaar pending right now.";
        const top = result.rows[0];
        const topLine = top ? ` Highest: ${top.name} with ${rupees(top.balance_paise)}.` : "";
        return `Total udhaar pending ${rupees(result.totalPaise)}.${topLine}`;
      }
      case "get_stock": {
        const item = args.item === undefined || args.item === null ? undefined : asString(args.item, "item");
        const rows = getStock(db, item);
        if (rows.length === 0) return item !== undefined ? `${item} not found in stock.` : "Stock is empty.";
        const parts = rows.map((row) => `${row.name} ${row.qty} ${row.unit}`);
        return `${parts.join(", ")} left.`;
      }
      default:
        return FALLBACK_CONFIRMATION;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("tool_failed", rawName, message, rawArgs);
    return message === "price_missing" ? "I did not hear the price. Please say it again with the amount." : FALLBACK_CONFIRMATION;
  }
}

export async function handleUtterance(db: DatabaseSync, apiKey: string, audio: Buffer): Promise<VoiceResult> {
  const sttStart = performance.now();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "utterance.wav");
  form.append("model", STT_MODEL);
  form.append("mode", "codemix");
  const stt = (await sarvamFetch(apiKey, "/speech-to-text", { method: "POST", body: form })) as SttResponse;
  const sttMs = Math.round(performance.now() - sttStart);
  const transcript = stt.transcript.trim();

  let confirmation = FALLBACK_CONFIRMATION;
  let tool: VoiceResult["tool"] = null;
  let chatMs = 0;
  let dbMs = 0;

  if (transcript !== "") {
    const chatStart = performance.now();
    const body = JSON.stringify({
      model: CHAT_MODEL,
      temperature: 0.2,
      max_tokens: 400,
      tool_choice: "auto",
      parallel_tool_calls: false,
      tools: TOOLS,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: transcript },
      ],
    });
    const chat = (await sarvamFetch(apiKey, "/v2/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    })) as ChatResponse;
    chatMs = Math.round(performance.now() - chatStart);
    const call = chat.choices[0]?.message.tool_calls?.[0];
    if (call) {
      tool = { name: call.function.name, arguments: call.function.arguments };
      const dbStart = performance.now();
      confirmation = runTool(db, call.function.name, call.function.arguments, transcript);
      dbMs = Math.round(performance.now() - dbStart);
    }
  }

  const ttsStart = performance.now();
  const ttsBody = JSON.stringify({
    text: confirmation,
    language_code: TTS_LANGUAGE,
    speaker: TTS_SPEAKER,
    model: TTS_MODEL,
    output_audio_codec: "wav",
  });
  const tts = (await sarvamFetch(apiKey, "/text-to-speech", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: ttsBody,
  })) as TtsResponse;
  const ttsMs = Math.round(performance.now() - ttsStart);

  return {
    transcript,
    language_code: stt.language_code ?? null,
    tool,
    confirmation,
    audio_base64: tts.audios[0] ?? "",
    timings: { stt_ms: sttMs, chat_ms: chatMs, db_ms: dbMs, tts_ms: ttsMs },
  };
}
