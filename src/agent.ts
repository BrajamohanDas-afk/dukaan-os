import type { DatabaseSync } from "node:sqlite";
import {
  addCreditEntry,
  adjustStock,
  catalogTotal,
  cleanItemName,
  clearStock,
  convertQty,
  correctLastEntry,
  customerKey,
  findCustomerByName,
  findItemStock,
  getCustomerLedger,
  getDailySummary,
  getRecentEntries,
  getStock,
  getStockFor,
  getUdhaar,
  getUdhaarFor,
  istDayKey,
  lastEntryContext,
  matchCustomers,
  previewLastEntryVoid,
  recordPayment,
  recordStockIn,
  setItemPrice,
  stockInPriceChange,
  stripCustomerHonorifics,
  suggestCatalogItem,
  voidLastEntry,
  type CorrectEntryInput,
  type EntryItemRow,
  type ItemInput,
  type LedgerEntryDetail,
} from "./db.ts";
import { classifyIntent, isResponseLanguage, resolveResponseLanguage, synthesize } from "./voice.ts";

const SARVAM_BASE = "https://api.sarvam.ai";
const CHAT_MODEL = "sarvam-105b-conversations";
const STT_MODEL = "saaras:v4";
export const FALLBACK_CONFIRMATION =
  "I could not do that. I can record a sale or payment, update stock, or check udhaar and stock. Please say it again.";

const SYSTEM_PROMPT = `You are the billing brain of a kirana shop. From the shopkeeper's utterance, call one tool per action, in the order the actions were spoken:
- add_credit_entry: a sale, usually on udhaar/khata, with customer and items. total_rupees and paid_rupees are in rupees (at most two decimals); omit both when no price was spoken, the server prices items from the catalog. For a fully paid walk-in cash sale with no customer name, omit customer and set paid_rupees equal to total_rupees. For any udhaar (paid_rupees less than total_rupees), customer is required. When the speaker says cash or paid in full but does not say a price, omit customer, total_rupees and paid_rupees and set paid_in_full true; the server prices the items from the catalog and marks the sale paid in full. For money a customer borrowed / took on udhaar with no items (English "borrowed", Hindi "उधार लिए", Odia "ଉଧାର ନେଲେ"), call add_credit_entry with customer, total_rupees and paid_rupees 0, and omit items.
- record_payment: the customer is repaying pending udhaar (English "paid", Hindi "रुपये दिए", Odia "ଦେଲେ"); amount_rupees is in rupees. Never use it when the customer borrowed money.
- void_last_entry: delete / void the most recent entry for a named customer or overall; the server keeps the row as history and asks for confirmation. Use it when the speaker asks to delete or void an entry, not when fixing its values.
- correct_last_entry: the shopkeeper is fixing the last entry (for example "150 not 180", wrong items, or wrong payment). new_items changes only the named items and keeps the rest of the bill; use remove_items for item names to remove, and new_total_rupees only when a new total was spoken. Pass only the fields that changed.
- get_udhaar: how much udhaar is pending, for a named customer or the whole khata.
- get_customer_ledger: one customer's recent khata entries (last 3, with items, amounts and day) and pending balance.
- get_recent_entries: recent sales entries across customers, optionally filtered by customer, item, or today only.
- get_stock: stock for a named item or all items.
- record_stock_in: stock arriving or a new product being added; item, qty, unit, and unit_price_rupees if a price was spoken. unit_price_rupees is the price per price_unit in rupees; pass price_unit when the price is quoted per a different unit (for example 1 quintal at ₹55 per kg -> qty 1, unit quintal, price_unit kg). If price_unit is omitted, mass prices are per kg, volume prices per litre, and count prices per the spoken unit (for example 1 dozen at ₹72 -> qty 1, unit dozen, unit_price_rupees 72).
- adjust_stock: a manual stock correction with a reason; delta_qty is positive to add stock and negative to reduce it. Never use it for a price-only change.
- set_item_price: update the selling price per unit of an item without changing stock.
- clear_stock: remove all stock by setting every item quantity to 0; destructive, the server asks for confirmation.
- get_daily_summary: today's totals (entries, udhaar, cash received).
All amount fields are in rupees, not paise, with at most two decimals (for example ₹180 -> 180, ₹22.50 -> 22.50). The server converts rupees to paise.
- Pass quantity and unit as spoken. The server converts grams to kg, ml to litre, paav (250 g), aadha kilo, dedh kilo, dhai kilo and dozen to the item's unit; do not convert them yourself.
- Item names never contain a quantity or unit; put the product name only in name and its amount in qty and unit (for example name "Rice", qty 2, unit "kg", never name "Rice 2 kg").
- Use the exact product name the speaker said; if they say a brand or a different product (for example coconut oil, not just oil), pass the full name, never a shorter catalog word.
The utterance may be in any language; the server speaks the confirmation, so tool arguments stay in English.
- When the utterance asks about several customers or items, pass every mentioned name in the customers or items array, not just the first.
- When fixing a payment amount, use correct_last_entry with the customer and the corrected amount in new_amount_rupees (new_paid_rupees is also accepted, but prefer new_amount_rupees).
- When the requested quantity is more than the available stock, still call add_credit_entry so the ledger refuses it with the exact available quantity.
- A price-only change must use set_item_price, not adjust_stock.
- Use clear_stock when asked to empty or remove all stock or inventory.
- When the speaker adds more items to the previous bill ("in that also add ...", "isme ... bhi add karo"), call add_credit_entry for the same customer with only the newly added items; use correct_last_entry only when fixing a wrong earlier entry.
- Never put a whole utterance or a sentence into customer; customer must only be a person's name.
- Never answer from general knowledge: always call a tool, or call no tool if the utterance is unclear or unrelated to khata or stock.
A bare item with a quantity and no verb or question is not a sale; call no tool if the utterance is unclear or unrelated to khata or stock.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "add_credit_entry",
      description: "Log a kirana sale or borrowed udhaar for a customer: items, total amount, and cash paid now (the rest goes on udhaar). Omit items for borrowed money with no items.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name as spoken. Omit only for a fully paid walk-in cash sale." },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                qty: { type: "number" },
                unit: { type: "string", description: "Unit as spoken: kg, gram, litre, ml, pack, piece, dozen, paav..." },
              },
              required: ["name", "qty", "unit"],
            },
          },
          total_rupees: { type: "number", description: "Total amount in rupees, e.g. ₹180 -> 180, at most 2 decimals. Omit if the price was not spoken." },
          paid_rupees: { type: "number", description: "Cash paid now in rupees, e.g. ₹50 -> 50; 0 if fully on credit. Omit if the price was not spoken." },
          paid_in_full: { type: "boolean", description: "True when the speaker says cash or paid in full without a spoken price; the server computes the total from the catalog and marks it fully paid." },
        },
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
          amount_rupees: { type: "number", description: "Amount paid in rupees, e.g. ₹500 -> 500, at most 2 decimals." },
        },
        required: ["customer", "amount_rupees"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "correct_last_entry",
      description: "Correct the most recent entry for a customer or overall: wrong total, wrong paid amount, wrong items, or wrong payment.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer whose last entry is being corrected, if named" },
          new_total_rupees: { type: "number", description: "Corrected sale total in rupees, at most 2 decimals" },
          new_paid_rupees: { type: "number", description: "Corrected cash paid now in rupees, at most 2 decimals" },
          new_amount_rupees: { type: "number", description: "Corrected payment amount in rupees, for a payment entry" },
          remove_items: {
            type: "array",
            items: { type: "string" },
            description: "Item names to remove from the bill; other items stay",
          },
          new_items: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                name: { type: "string" },
                qty: { type: "number" },
                unit: { type: "string", description: "Unit as spoken: kg, gram, litre, ml, pack, piece, dozen..." },
              },
              required: ["name", "qty", "unit"],
            },
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_udhaar",
      description: "Check pending udhaar: for named customers, otherwise the whole khata. When a question names several customers, fill customers with every name.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name, if one was named" },
          customers: {
            type: "array",
            items: { type: "string" },
            description: "All customer names mentioned, when more than one is asked about",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_customer_ledger",
      description: "Check recent khata entries and pending balance for one or more named customers.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name" },
          customers: {
            type: "array",
            items: { type: "string" },
            description: "All customer names mentioned, when more than one is asked about",
          },
        },
        anyOf: [{ required: ["customer"] }, { required: ["customers"] }],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_recent_entries",
      description: "Check recent sales entries across customers, optionally filtered by customer, item, or today.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Only entries for this customer" },
          item: { type: "string", description: "Only entries containing this item" },
          today: { type: "boolean", description: "True for today's entries only" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "void_last_entry",
      description: "Delete / void the most recent entry for a customer or overall. Keeps the row as history and restores stock; the server asks for confirmation.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer whose last entry is voided, if named" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_stock",
      description: "Check stock: for named items, otherwise all items. When a question names several items, fill items with every name.",
      parameters: {
        type: "object",
        properties: {
          item: { type: "string", description: "Item name, if one was named" },
          items: {
            type: "array",
            items: { type: "string" },
            description: "All item names mentioned, when more than one is asked about",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "record_stock_in",
      description: "Record stock arriving for an item, or add a new product to the catalog.",
      parameters: {
        type: "object",
        properties: {
          item: { type: "string", description: "Item name as spoken" },
          qty: { type: "number", description: "Quantity received" },
          unit: { type: "string", description: "Unit as spoken: kg, gram, litre, ml, pack, piece, dozen, quintal..." },
          price_unit: { type: "string", description: "Unit the spoken price is per: kg, gram, litre, ml, dozen, piece... Omit when the price is per kg, per litre, or per the spoken count unit." },
          unit_price_rupees: { type: "number", description: "Price per price_unit in rupees, at most 2 decimals, if a price was spoken." },
        },
        required: ["item", "qty", "unit"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "adjust_stock",
      description: "Adjust stock manually with a reason, for example damaged goods or a recounted shelf.",
      parameters: {
        type: "object",
        properties: {
          item: { type: "string", description: "Item name as spoken" },
          delta_qty: { type: "number", description: "Positive to add stock, negative to reduce stock" },
          unit: { type: "string", description: "Unit as spoken for delta_qty: kg, gram, litre, ml, pack, piece, dozen..." },
          reason: { type: "string", description: "Why the stock is being adjusted" },
        },
        required: ["item", "delta_qty", "reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_item_price",
      description: "Update the selling price per unit for an item without changing its stock.",
      parameters: {
        type: "object",
        properties: {
          item: { type: "string", description: "Item name as spoken" },
          unit_price_rupees: { type: "number", description: "New selling price per unit in rupees, e.g. ₹20 -> 20, at most 2 decimals." },
        },
        required: ["item", "unit_price_rupees"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "clear_stock",
      description: "Remove all stock, setting every item quantity to 0. Destructive; the server asks for confirmation.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", description: "Why all stock is being removed" },
        },
        required: ["reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_daily_summary",
      description: "Get today's summary: entry count, udhaar given, and cash received.",
      parameters: {
        type: "object",
        properties: {},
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

interface ToolMeta {
  name: string;
  arguments: string;
}

export interface VoiceResult {
  transcript: string;
  language_code: string | null;
  stt_language_code: string | null;
  intent: string | null;
  tool: ToolMeta | null;
  confirmation: string;
  spoken_text: string;
  audio_base64: string;
  audio_failed?: boolean;
  duplicate?: boolean;
  timings: { stt_ms: number; chat_ms: number; db_ms: number; tts_ms: number };
}

type ToolPending =
  | { kind: "paid_amount" }
  | { kind: "customer_choice"; candidates: string[] };

interface PendingToolCall {
  name: string;
  arguments: string;
}

interface PendingConfirmation {
  kind:
    | "new_customer"
    | "clear_stock"
    | "price_change"
    | "customer_choice"
    | "paid_amount"
    | "void_entry"
    | "item_suggestion"
    | "new_product"
    | "direction_confirm";
  name: string;
  rawArgs: string;
  createdAt: number;
  candidates?: string[];
  remaining?: PendingToolCall[];
  originalArgs?: string;
  originalItem?: string;
}

interface WriteOutcome {
  confirmation: string;
  wrote: boolean;
  pending?: ToolPending;
}

interface CachedUtterance {
  at: number;
  result: VoiceResult;
}

interface StockErrorParts {
  name: string;
  avail: string;
  unit: string;
}

const PENDING_WINDOW_MS = 60_000;
const RECORDING_CACHE_MS = 10 * 60_000;
const CHATTER_SKIP_CONFIDENCE = 0.8;
const YES_TOKENS = [
  "yes",
  "yeah",
  "yep",
  "haan",
  "han",
  "ha",
  "haa",
  "ji haan",
  "haan ji",
  "ok",
  "okay",
  "theek hai",
  "thik hai",
  "confirm",
  "हाँ",
  "हां",
  "हा",
  "जी हाँ",
  "जी हां",
  "ठीक है",
  "जोड़ दो",
  "ஆம்",
  "ஆமா",
  "சரி",
  "అవును",
  "సరే",
  "হ্যাঁ",
  "হঁ",
  "হাঁ",
  "ঠিক আছে",
  "होय",
  "हो जाओ",
  "હા",
  "હાં",
  "હા જી",
  "જી",
  "ઠીક છે",
  "સરી",
  "હાઉ",
  "ਹਾਂ",
  "ਜੀ",
  "ਠੀਕ ਹੈ",
  "ಹೌದು",
  "ಸರಿ",
  "അതെ",
  "ശരി",
  "ହଁ",
  "ଠିକ୍",
].sort((a, b) => b.length - a.length);
const NO_TOKENS = [
  "no",
  "nahi",
  "na",
  "naa",
  "cancel",
  "mat karo",
  "ruko",
  "nahin",
  "नहीं",
  "ना",
  "मत करो",
  "रुको",
  "இல்லை",
  "வேண்டாம்",
  "లేదు",
  "వద్దు",
  "না",
  "নয়",
  "नको",
  "ના",
  "નહીં",
  "નહી",
  "રદ કરો",
  "ਨਹੀਂ",
  "ਰੱਦ",
  "ಇಲ್ಲ",
  "ಬೇಡ",
  "ഇല്ല",
  "വേണ്ട",
  "ନା",
  "ନାହିଁ",
].sort((a, b) => b.length - a.length);
const WRITE_TOOLS: Record<string, true> = {
  add_credit_entry: true,
  record_payment: true,
  correct_last_entry: true,
  void_last_entry: true,
  record_stock_in: true,
  adjust_stock: true,
  set_item_price: true,
  clear_stock: true,
};

const PERSON_NAME_EDGE_PUNCTUATION_RE = /^[.'’]+|[.'’]+$/g;

export function isPlausiblePersonName(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 48) return false;
  const tokens = trimmed.split(/\s+/);
  if (tokens.length < 1 || tokens.length > 4) return false;
  for (const token of tokens) {
    const stripped = token.replace(PERSON_NAME_EDGE_PUNCTUATION_RE, "");
    if (stripped === "") return false;
    if (/^[0-9]{1,4}$/.test(stripped)) continue;
    if (/[0-9]/.test(stripped)) return false;
    for (let index = 0; index < stripped.length; index += 1) {
      const char = stripped[index]!;
      if (/\p{L}|\p{M}/u.test(char)) continue;
      if (char === "." || char === "'" || char === "’") continue;
      if (char === "-" && index > 0 && index < stripped.length - 1) continue;
      return false;
    }
  }
  return true;
}

interface SessionState {
  pending: PendingConfirmation | null;
  stickyLanguage: string | null;
  touchedAt: number;
}
const sessions = new Map<string, SessionState>();
const recordingCache = new Map<string, CachedUtterance>();
const recordingInFlight = new Map<string, Promise<VoiceResult>>();

export function resetConversationState(): void {
  sessions.clear();
  recordingCache.clear();
  recordingInFlight.clear();
}

function replyWords(text: string): string[] {
  const normalized = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
  return normalized === "" ? [] : normalized.split(/\s+/);
}

function toWordTokens(tokens: readonly string[]): string[][] {
  return tokens.map((token) => replyWords(token)).filter((words) => words.length > 0);
}

const YES_TOKEN_WORDS = toWordTokens(YES_TOKENS);
const NO_TOKEN_WORDS = toWordTokens(NO_TOKENS);

const FILLER_WORDS = new Set(
  [
    "kar", "do", "karo", "kardo", "likh", "likho", "likhdo", "jod", "add", "it", "them", "this", "please", "pls",
    "bhai", "ji", "rehne", "rehna", "thanks", "thank", "you", "ok", "okay",
    "कर", "दो", "करो", "लिख", "लिखो", "भाई", "जी", "प्लीज़", "कृपया", "रहने", "छोड़ो", "थैंक्स", "जोड़ो",
    "কর", "দো", "লিখ", "করো", "ভাই", "দয়া", "করে",
    "செய்", "யு", "எழுது", "தயவு", "செய்யுங்கள்",
    "చేయి", "రాయి", "దయచేసి", "అన్నా",
    "કર", "દો", "લખ", "કૃપા", "ભાઈ",
    "ಮಾಡಿ", "ಬರೆಯಿರಿ", "ದಯವಿಟ್ಟು",
    "ചെയ്യൂ", "എഴുതൂ", "ദയവായി",
    "ਕਰ", "ਦਿਓ", "ਲਿਖੋ", "ਕਿਰਪਾ",
    "କର", "ଦିଅ", "ଲେଖ", "ଦୟା",
    "करा", "द्या", "लिहा", "कृपया",
  ].map((word) => word.toLowerCase()),
);

function tokenLengthAt(words: readonly string[], token: readonly string[], start: number): number | null {
  if (start + token.length > words.length) return null;
  for (let index = 0; index < token.length; index += 1) {
    if (words[start + index] !== token[index]) return null;
  }
  return token.length;
}

function containsTokenSequence(words: readonly string[], tokens: readonly string[][]): boolean {
  for (let start = 0; start < words.length; start += 1) {
    for (const token of tokens) {
      if (tokenLengthAt(words, token, start) !== null) return true;
    }
  }
  return false;
}

function startsWithTokenSequence(words: readonly string[], tokens: readonly string[][]): boolean {
  return tokens.some((token) => tokenLengthAt(words, token, 0) !== null);
}

function consumesWholeReply(words: readonly string[], tokens: readonly string[][]): boolean {
  const reachable = new Array<boolean>(words.length + 1).fill(false);
  reachable[0] = true;
  for (let start = 0; start < words.length; start += 1) {
    if (!reachable[start]) continue;
    for (const token of tokens) {
      const length = tokenLengthAt(words, token, start);
      if (length !== null) reachable[start + length] = true;
    }
    if (FILLER_WORDS.has(words[start]!)) reachable[start + 1] = true;
  }
  return reachable[words.length] === true;
}

type ConfirmationAttempt = "yes" | "no" | "ambiguous" | "retry" | "none";

function confirmationAttempt(text: string): ConfirmationAttempt {
  const words = replyWords(text);
  if (words.length === 0) return "none";
  const hasYes = containsTokenSequence(words, YES_TOKEN_WORDS);
  const hasNo = containsTokenSequence(words, NO_TOKEN_WORDS);
  if (hasYes && hasNo) return "ambiguous";
  if (hasYes) {
    if (consumesWholeReply(words, YES_TOKEN_WORDS)) return "yes";
    return startsWithTokenSequence(words, YES_TOKEN_WORDS) ? "retry" : "none";
  }
  if (hasNo) {
    if (consumesWholeReply(words, NO_TOKEN_WORDS)) return "no";
    return startsWithTokenSequence(words, NO_TOKEN_WORDS) ? "retry" : "none";
  }
  return "none";
}

export function classifyConfirmation(text: string): "yes" | "no" | "ambiguous" | null {
  const attempt = confirmationAttempt(text);
  return attempt === "yes" || attempt === "no" || attempt === "ambiguous" ? attempt : null;
}

async function sarvamFetch(apiKey: string, path: string, init: RequestInit, timeoutMs = 15_000): Promise<unknown> {
  const res = await fetch(`${SARVAM_BASE}${path}`, {
    ...init,
    headers: { "api-subscription-key": apiKey, ...(init.headers ?? {}) },
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`POST ${path} failed: ${res.status} ${body.slice(0, 500)}`);
  }
  return res.json();
}

function rupees(paise: number): string {
  const rounded = Math.round(paise);
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100).toLocaleString("en-IN");
  const cents = abs % 100;
  return `₹${sign}${whole}${cents === 0 ? "" : "." + String(cents).padStart(2, "0")}`;
}

function balancePhrase(paise: number): string {
  if (paise < 0) return `${rupees(-paise)} advance`;
  if (paise === 0) return "no pending balance";
  return `${rupees(paise)} pending`;
}

function qtyLabel(qty: number): string {
  return Number.isInteger(qty) ? String(qty) : String(Math.round(qty * 1000) / 1000);
}

function itemsText(items: readonly (EntryItemRow | ItemInput)[]): string {
  return items.map((item) => `${item.name} ${qtyLabel(item.qty)} ${item.unit}`).join(", ");
}

function entryDateLabel(date: string, nowMs = Date.now()): string {
  const parsed = Date.parse(/T/.test(date) ? date : `${date.replace(" ", "T")}Z`);
  if (!Number.isFinite(parsed)) return date.slice(0, 10);
  const day = istDayKey(parsed);
  if (day === istDayKey(nowMs)) return "today";
  if (day === istDayKey(nowMs - 86_400_000)) return "yesterday";
  return day;
}

function ledgerEntryText(entry: Pick<LedgerEntryDetail, "kind" | "amountPaise" | "date" | "items">): string {
  const when = entryDateLabel(entry.date);
  if (entry.kind === "payment") return `payment ${rupees(entry.amountPaise)} (${when})`;
  const items = itemsText(entry.items);
  if (entry.kind === "cash_sale") return `${items === "" ? "cash sale" : items} ${rupees(entry.amountPaise)} cash (${when})`;
  return `${items === "" ? "udhaar" : items} ${rupees(entry.amountPaise)} (${when})`;
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`bad ${field}`);
  return value.trim();
}

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return asString(value, field);
}

function asOptionalCustomer(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error("bad_customer");
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function asRupees(value: unknown, field: string): number {
  const raw = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isFinite(raw) || raw < 0) throw new Error(`bad ${field}`);
  const paise = Math.round(raw * 100);
  if (Math.abs(raw * 100 - paise) > 1e-6) throw new Error(`bad_rupees:${field}`);
  return paise;
}

function asOptionalRupees(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return asRupees(value, field);
}

function asNumber(value: unknown, field: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(n)) throw new Error(`bad ${field}`);
  return n;
}

function asPositiveNumber(value: unknown, field: string): number {
  const n = asNumber(value, field);
  if (n <= 0) throw new Error(`bad ${field}`);
  return n;
}

function asItems(value: unknown): ItemInput[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("bad items");
  return value.map((entry) => {
    const row = entry as Record<string, unknown>;
    const qty = typeof row.qty === "number" ? row.qty : Number(row.qty);
    if (!Number.isFinite(qty) || qty <= 0) throw new Error("bad item qty");
    const unit = typeof row.unit === "string" && row.unit.trim() !== "" ? row.unit.trim() : "unit";
    return { name: cleanItemName(asString(row.name, "item name")), qty, unit };
  });
}

function asOptionalItems(value: unknown): ItemInput[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value) && value.length === 0) return undefined;
  return asItems(value);
}

function asOptionalNameList(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`bad ${field}`);
  const names: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") throw new Error(`bad ${field}`);
    const name = entry.trim();
    if (name !== "") names.push(name);
  }
  return names;
}

function uniqueNames(names: readonly string[], resolve: (name: string) => string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const display = resolve(raw);
    const key = display.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(display);
  }
  return result;
}

function parseArgs(raw: string): Record<string, unknown> {
  if (raw.trim() === "") return {};
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("tool arguments must be an object");
  return value as Record<string, unknown>;
}

function splitStockError(prefix: string, message: string): StockErrorParts | null {
  if (!message.startsWith(prefix)) return null;
  const parts = message.slice(prefix.length).split(":");
  const name = parts[0];
  const avail = parts[1];
  const unit = parts.slice(2).join(":");
  if (name === undefined || name === "" || avail === undefined || avail === "" || unit === "") return null;
  return { name, avail, unit };
}

function isValidCustomerName(db: DatabaseSync, name: string): boolean {
  if (!isPlausiblePersonName(name) || findItemStock(db, name) !== null) return false;
  const words = name.trim().split(/\s+/).filter((word) => /\p{L}/u.test(word));
  if (words.length === 0) return false;
  return words.some((word) => findItemStock(db, word) === null);
}

function mapToolError(db: DatabaseSync, message: string): string | null {
  if (message.startsWith("unknown_product:")) {
    const name = message.slice("unknown_product:".length);
    if (name !== "") {
      const suggestion = suggestCatalogItem(db, name);
      if (suggestion !== null) {
        return `${name} is not in your catalog. Did you mean ${suggestion}? If it is a new product, first add stock, for example: add 10 ${name} at 50 rupees each.`;
      }
      return `${name} is not in your catalog. First add stock, for example: add 10 ${name} at 50 rupees each.`;
    }
  }
  if (message.startsWith("unit_mismatch:")) {
    const parts = message.slice("unit_mismatch:".length).split(":");
    const name = parts[0];
    const itemUnit = parts[1];
    const spokenUnit = parts.slice(2).join(":");
    if (name !== undefined && name !== "" && itemUnit !== undefined && itemUnit !== "") {
      return `${name} is measured in ${itemUnit}, not ${spokenUnit === "" ? "that unit" : spokenUnit}. Please say the quantity in ${itemUnit}.`;
    }
  }
  const insufficient = splitStockError("insufficient_stock:", message);
  if (insufficient !== null) return `Not enough ${insufficient.name} in stock. Only ${insufficient.avail} ${insufficient.unit} left.`;
  const negative = splitStockError("negative_stock:", message);
  if (negative !== null) return `That would make ${negative.name} stock negative. ${negative.avail} ${negative.unit} left.`;
  if (message === "price_missing") return "I did not hear the price. Please say it again with the amount.";
  if (message === "customer_required") return "For udhaar I need the customer's name. For a fully paid walk-in cash sale, say that the full amount was paid in cash.";
  if (message === "no_entry") return "There is no entry to correct.";
  if (message === "no_change") return "Nothing changed. That entry already matches what you said.";
  if (message === "bad_customer") return "I did not catch the customer name. Please say it again with the customer's name.";
  if (message === "no_stock_change") return "No stock change. To change a price, say the new price.";
  if (message === "zero_payment") return "The payment amount must be more than zero.";
  if (message.startsWith("customer_ambiguous:")) {
    const names = message.slice("customer_ambiguous:".length).split("|").filter((name) => name !== "");
    return `There is more than one customer: ${names.join(", ")}. Please say the full name.`;
  }
  if (message.startsWith("customer_phonetic:")) {
    const [existing, spoken] = message.slice("customer_phonetic:".length).split("|");
    return `I found a similar customer, ${existing ?? "one"}. Say the full name ${existing ?? ""} to use that khata, or say new customer ${spoken ?? ""} to add a new customer.`;
  }
  if (message.startsWith("item_not_in_entry:")) {
    return `${message.slice("item_not_in_entry:".length)} is not in that entry.`;
  }
  if (message === "total_required") return "That would make the total zero or less. Please say the new total.";
  if (message.startsWith("paid_exceeds_total:")) {
    const [paid, total] = message.slice("paid_exceeds_total:".length).split(":");
    const paidPaise = Number(paid);
    const totalPaise = Number(total);
    if (Number.isFinite(paidPaise) && Number.isFinite(totalPaise)) {
      return `The paid amount ${rupees(paidPaise)} is more than the new total ${rupees(totalPaise)}. How much was paid?`;
    }
    return "The paid amount is more than the new total. How much was paid?";
  }
  if (message.startsWith("bad_rupees:")) return "Please say the amount in rupees, with at most two decimals.";
  if (message === "bad_args") return FALLBACK_CONFIRMATION;
  return null;
}

const EXPLICIT_NEW_CUSTOMER_RE =
  /\bnew\s+customer\b|\bnaya\s+(?:customer|grahak)\b|\bnayi\s+(?:customer|grahak)\b|नया\s+(?:कस्टमर|ग्राहक)|नई\s+(?:कस्टमर|ग्राहक)|નવો\s+ગ્રાહક|নতুন\s+গ্রাহক/iu;

function wantsNewCustomer(transcript: string): boolean {
  return EXPLICIT_NEW_CUSTOMER_RE.test(transcript);
}

function ambiguousCustomerReply(db: DatabaseSync, names: string[]): string | null {
  for (const name of names) {
    const match = matchCustomers(db, name);
    if (match.kind === "multiple") {
      return `There is more than one customer: ${match.customers.map((row) => row.name).join(", ")}. Please say the full name.`;
    }
  }
  return null;
}

function runAddCreditEntry(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asOptionalCustomer(args.customer);
  if (customer !== undefined && !isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const items = asOptionalItems(args.items) ?? [];
  // Check products and units before price so an unknown product gets its
  // "Did you mean ...?" hint even when no price was spoken.
  for (const item of items) {
    const stock = findItemStock(db, item.name);
    if (stock === null) throw new Error("unknown_product:" + item.name);
    if (convertQty(item.qty, item.unit, stock.unit) === null) {
      throw new Error(`unit_mismatch:${stock.name}:${stock.unit}:${item.unit}`);
    }
  }
  const paidInFull = args.paid_in_full === true;
  let totalPaise = asOptionalRupees(args.total_rupees, "total_rupees") ?? 0;
  if (totalPaise === 0) {
    const priced = catalogTotal(db, items);
    if (priced !== null) totalPaise = priced;
  }
  if (totalPaise <= 0) throw new Error("price_missing");
  const spokenPaidPaise = asOptionalRupees(args.paid_rupees, "paid_rupees");
  const paidPaise = paidInFull ? totalPaise : spokenPaidPaise ?? 0;
  if (paidPaise > totalPaise) throw new Error("paid_paise exceeds total_paise");
  if (customer === undefined && paidPaise < totalPaise) throw new Error("customer_required");
  const result = addCreditEntry(db, {
    ...(customer !== undefined ? { customer } : {}),
    ...(wantsNewCustomer(transcript) ? { newCustomer: true } : {}),
    items,
    totalPaise,
    paidPaise,
    rawUtterance: transcript,
  });
  if (result.totalPaise - result.paidPaise > 0) {
    const cash = result.paidPaise > 0 ? ` (${rupees(result.paidPaise)} cash paid)` : "";
    return `${result.customer}'s khata: ${rupees(result.totalPaise)} added${cash}. ${result.customer} has ${balancePhrase(result.balancePaise)}.`;
  }
  if (result.customer === "") return `${rupees(result.totalPaise)} cash received. No udhaar.`;
  return `${rupees(result.totalPaise)} cash received from ${result.customer}. No udhaar.`;
}

function runRecordPayment(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asString(args.customer, "customer");
  if (!isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const amountPaise = asRupees(args.amount_rupees, "amount_rupees");
  const result = recordPayment(db, customer, amountPaise, transcript, wantsNewCustomer(transcript));
  if (result.balancePaise < 0) {
    return `${result.customer} paid ${rupees(result.amountPaise)}. ${result.customer} has ${balancePhrase(result.balancePaise)}.`;
  }
  if (result.balancePaise === 0) return `${result.customer} paid ${rupees(result.amountPaise)}. No pending balance.`;
  return `${result.customer} paid ${rupees(result.amountPaise)}. Total pending ${rupees(result.balancePaise)}.`;
}

function runCorrectLastEntry(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asOptionalCustomer(args.customer);
  if (customer !== undefined && !isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const newTotalPaise = asOptionalRupees(args.new_total_rupees, "new_total_rupees");
  const newPaidPaise = asOptionalRupees(args.new_paid_rupees, "new_paid_rupees");
  const newAmountPaise = asOptionalRupees(args.new_amount_rupees, "new_amount_rupees");
  const newItems = asOptionalItems(args.new_items);
  const removeItems = asOptionalNameList(args.remove_items, "remove_items");
  const input: CorrectEntryInput = {
    rawUtterance: transcript,
    ...(customer !== undefined ? { customer } : {}),
    ...(newTotalPaise !== undefined ? { newTotalPaise } : {}),
    ...(newPaidPaise !== undefined ? { newPaidPaise } : {}),
    ...(newItems !== undefined ? { newItems } : {}),
    ...(removeItems.length > 0 ? { removeItems } : {}),
    ...(newAmountPaise !== undefined ? { newAmountPaise } : {}),
  };
  const result = correctLastEntry(db, input);
  if (result.kind === "payment") {
    return `${result.customer}'s payment corrected to ${rupees(result.totalPaise)}. ${result.customer} has ${balancePhrase(result.balancePaise)}.`;
  }
  const cash = result.paidPaise > 0 ? `, ${rupees(result.paidPaise)} cash` : "";
  const who = result.customer === "" ? "Cash sale" : `${result.customer}'s entry`;
  const balance = result.customer === "" ? "" : ` ${result.customer} has ${balancePhrase(result.balancePaise)}.`;
  return `${who} corrected: ${rupees(result.totalPaise)} added${cash}.${balance}`;
}

function runVoidLastEntry(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asOptionalCustomer(args.customer);
  if (customer !== undefined && !isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const result = voidLastEntry(db, customer, transcript);
  const items = itemsText(result.items);
  const detail =
    result.kind === "payment"
      ? `payment ${rupees(result.amountPaise)}`
      : `${items === "" ? "entry" : items} ${rupees(result.amountPaise)}`;
  const who = result.customer === "" ? "Cash sale" : `${result.customer}'s`;
  const balance = result.customer === "" ? "" : ` ${result.customer} has ${balancePhrase(result.balancePaise)}.`;
  return `${who} last entry voided: ${detail}.${balance}`;
}

function runGetUdhaar(db: DatabaseSync, args: Record<string, unknown>): string {
  const customer = asOptionalString(args.customer, "customer");
  const requested = [
    ...(customer !== undefined ? [customer] : []),
    ...asOptionalNameList(args.customers, "customers"),
  ];
  const ambiguous = ambiguousCustomerReply(db, requested);
  if (ambiguous !== null) return ambiguous;
  const names = uniqueNames(requested, (name) => findCustomerByName(db, name)?.name ?? name);
  if (names.length === 0) {
    const result = getUdhaar(db);
    if (result.totalPaise <= 0) return "No udhaar pending right now.";
    const top = result.rows
      .filter((row) => row.balance_paise > 0)
      .slice(0, 3)
      .map((row) => `${row.name} ${rupees(row.balance_paise)}`);
    const list = top.length > 0 ? ` ${top.join(", ")}.` : "";
    return `Total udhaar pending ${rupees(result.totalPaise)}.${list}`;
  }
  const result = getUdhaarFor(db, names);
  if (names.length === 1) {
    const row = result.rows[0];
    const name = row?.name ?? names[0]!;
    if (row === undefined || !row.found) return `No customer named ${name} in the khata.`;
    return `${name} has ${balancePhrase(row.balancePaise)}.`;
  }
  const parts = result.rows.map((row) =>
    row.found ? `${row.name} ${balancePhrase(row.balancePaise)}` : `${row.name} has no khata yet`,
  );
  return `${parts.join("; ")}. Total ${rupees(result.totalPaise)} pending.`;
}

function runGetCustomerLedger(db: DatabaseSync, args: Record<string, unknown>): string {
  const customer = asOptionalString(args.customer, "customer");
  const requested = [
    ...(customer !== undefined ? [customer] : []),
    ...asOptionalNameList(args.customers, "customers"),
  ];
  const ambiguous = ambiguousCustomerReply(db, requested);
  if (ambiguous !== null) return ambiguous;
  const names = uniqueNames(requested, (name) => findCustomerByName(db, name)?.name ?? name);
  if (names.length === 0) return FALLBACK_CONFIRMATION;
  if (names.length === 1) {
    const result = getCustomerLedger(db, names[0]!);
    const base = `${result.name} has ${balancePhrase(result.balancePaise)}.`;
    if (result.entries.length === 0) return base;
    const count = result.entries.length === 1 ? "1 recent entry" : `${result.entries.length} recent entries`;
    const lines = result.entries.map((entry) => ledgerEntryText(entry));
    return `${base} ${count}: ${lines.join(", ")}.`;
  }
  const parts = names.map((name) => {
    const result = getCustomerLedger(db, name);
    const base = `${result.name} has ${balancePhrase(result.balancePaise)}.`;
    if (result.entries.length === 0) return base;
    const count = result.entries.length === 1 ? "1 recent entry" : `${result.entries.length} recent entries`;
    return `${base} ${count}.`;
  });
  return parts.join(" ");
}

function runGetRecentEntries(db: DatabaseSync, args: Record<string, unknown>): string {
  const customer = asOptionalString(args.customer, "customer");
  if (customer !== undefined) {
    const match = matchCustomers(db, customer);
    if (match.kind === "multiple") {
      throw new Error("customer_ambiguous:" + match.customers.map((row) => row.name).join("|"));
    }
  }
  const item = asOptionalString(args.item, "item");
  const today = args.today === true;
  const entries = getRecentEntries(db, {
    ...(customer !== undefined ? { customer } : {}),
    ...(item !== undefined ? { item } : {}),
    ...(today ? { today } : {}),
  });
  if (entries.length === 0) return "No recent entries found.";
  const lines = entries
    .slice(0, 10)
    .map((entry) => `${entry.customer ?? "Cash sale"}: ${ledgerEntryText(entry)}`);
  return `Recent entries: ${lines.join("; ")}.`;
}

function runGetStock(db: DatabaseSync, args: Record<string, unknown>): string {
  const item = asOptionalString(args.item, "item");
  const requested = [
    ...(item !== undefined ? [item] : []),
    ...asOptionalNameList(args.items, "items"),
  ];
  const names = uniqueNames(requested, (name) => findItemStock(db, name)?.name ?? name);
  if (names.length === 0) {
    const rows = getStock(db);
    if (rows.length === 0) return "Stock is empty.";
    const parts = rows.map((row) => `${row.name} ${row.qty} ${row.unit}`);
    return `${parts.join(", ")} left.`;
  }
  if (names.length === 1) {
    const name = names[0]!;
    const rows = getStock(db, name);
    if (rows.length === 0) return `${name} not found in stock.`;
    const row = rows[0]!;
    return `${row.name} ${row.qty} ${row.unit} left.`;
  }
  const results = getStockFor(db, names);
  const found: string[] = [];
  const missing: string[] = [];
  for (const entry of results) {
    if (entry.stock === null || entry.stock === undefined) {
      missing.push(`${entry.name} not found in stock`);
    } else {
      found.push(`${entry.stock.name} ${entry.stock.qty} ${entry.stock.unit}`);
    }
  }
  const segments: string[] = [];
  if (found.length > 0) segments.push(`${found.join(", ")} left`);
  segments.push(...missing);
  return `${segments.join(", ")}.`;
}

function parseStockInArgs(args: Record<string, unknown>) {
  const item = asString(args.item, "item");
  const qty = asPositiveNumber(args.qty, "qty");
  const unit = asString(args.unit, "unit");
  const unitPricePaise = asOptionalRupees(args.unit_price_rupees, "unit_price_rupees") ?? null;
  const priceUnit = asOptionalString(args.price_unit, "price_unit");
  return { item, qty, unit, unitPricePaise, ...(priceUnit !== undefined ? { priceUnit } : {}), rawUtterance: "" };
}

function stockInPricePrompt(db: DatabaseSync, rawArgs: string): string | null {
  try {
    const change = stockInPriceChange(db, parseStockInArgs(parseArgs(rawArgs)));
    if (change === null) return null;
    return `This changes ${change.name} price from ${rupees(change.oldPaise)} to ${rupees(change.newPaise)} per unit, more than 50%. Say yes to update the price or no to cancel.`;
  } catch {
    return null;
  }
}

function runRecordStockIn(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const parsed = parseStockInArgs(args);
  const result = recordStockIn(db, { ...parsed, rawUtterance: transcript });
  const added = convertQty(parsed.qty, parsed.unit, result.unit) ?? parsed.qty;
  return `${result.name}: ${added} ${result.unit} added. Now ${result.qty} ${result.unit} in stock at ${rupees(result.pricePaise)}.`;
}

function runAdjustStock(db: DatabaseSync, args: Record<string, unknown>): string {
  const item = asString(args.item, "item");
  const deltaQty = asNumber(args.delta_qty, "delta_qty");
  if (deltaQty === 0) throw new Error("no_stock_change");
  const reason = asString(args.reason, "reason");
  const unit = asOptionalString(args.unit, "unit");
  const result = adjustStock(db, item, deltaQty, reason, unit);
  return `${result.name} stock adjusted to ${result.qty} ${result.unit}.`;
}

function runSetItemPrice(db: DatabaseSync, args: Record<string, unknown>): string {
  const item = asString(args.item, "item");
  const unitPricePaise = asRupees(args.unit_price_rupees, "unit_price_rupees");
  const result = setItemPrice(db, item, unitPricePaise);
  return `${result.name} price set to ${rupees(result.pricePaise)} per ${result.unit}.`;
}

function runClearStock(db: DatabaseSync, args: Record<string, unknown>): string {
  const reason = asString(args.reason, "reason");
  const result = clearStock(db, reason);
  if (result.count === 0) return "Stock is already empty.";
  return `Stock cleared. ${result.count} items set to 0.`;
}

function runGetDailySummary(db: DatabaseSync): string {
  const result = getDailySummary(db);
  return `Today: ${result.entries} entries, ${rupees(result.udhaarPaise)} on udhaar, ${rupees(result.cashPaise)} cash received.`;
}

interface ToolOutcome {
  text: string;
  ok: boolean;
  pending?: ToolPending;
}

function pendingForToolError(message: string): ToolPending | null {
  if (message.startsWith("paid_exceeds_total:")) return { kind: "paid_amount" };
  if (message.startsWith("customer_ambiguous:")) {
    const candidates = message.slice("customer_ambiguous:".length).split("|").filter((name) => name !== "");
    return candidates.length > 0 ? { kind: "customer_choice", candidates } : null;
  }
  if (message.startsWith("customer_phonetic:")) {
    const existing = message.slice("customer_phonetic:".length).split("|")[0];
    return existing !== undefined && existing !== "" ? { kind: "customer_choice", candidates: [existing] } : null;
  }
  return null;
}

function runTool(db: DatabaseSync, rawName: string, rawArgs: string, transcript: string): ToolOutcome {
  try {
    const args = parseArgs(rawArgs);
    switch (rawName) {
      case "add_credit_entry":
        return { text: runAddCreditEntry(db, args, transcript), ok: true };
      case "record_payment":
        return { text: runRecordPayment(db, args, transcript), ok: true };
      case "correct_last_entry":
        return { text: runCorrectLastEntry(db, args, transcript), ok: true };
      case "void_last_entry":
        return { text: runVoidLastEntry(db, args, transcript), ok: true };
      case "get_udhaar":
        return { text: runGetUdhaar(db, args), ok: true };
      case "get_customer_ledger":
        return { text: runGetCustomerLedger(db, args), ok: true };
      case "get_recent_entries":
        return { text: runGetRecentEntries(db, args), ok: true };
      case "get_stock":
        return { text: runGetStock(db, args), ok: true };
      case "record_stock_in":
        return { text: runRecordStockIn(db, args, transcript), ok: true };
      case "adjust_stock":
        return { text: runAdjustStock(db, args), ok: true };
      case "set_item_price":
        return { text: runSetItemPrice(db, args), ok: true };
      case "clear_stock":
        return { text: runClearStock(db, args), ok: true };
      case "get_daily_summary":
        return { text: runGetDailySummary(db), ok: true };
      default:
        return { text: FALLBACK_CONFIRMATION, ok: false };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const mapped = mapToolError(db, message);
    if (mapped !== null) {
      const pending = pendingForToolError(message);
      return { text: mapped, ok: false, ...(pending !== null ? { pending } : {}) };
    }
    console.error("tool_failed", rawName, message, rawArgs);
    return { text: FALLBACK_CONFIRMATION, ok: false };
  }
}

function withArgUpdate(rawArgs: string, patch: Record<string, unknown>): string {
  try {
    return JSON.stringify({ ...parseArgs(rawArgs), ...patch });
  } catch {
    return JSON.stringify(patch);
  }
}

function parsePlainAmountAnswer(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

type PaidFollowUp =
  | { kind: "amount"; rupees: number }
  | { kind: "new_command" }
  | { kind: "unclear" };

function parsePaidFollowUp(calls: PendingToolCall[]): PaidFollowUp {
  if (calls.length === 0) return { kind: "unclear" };
  if (calls.length === 1 && calls[0]!.name === "correct_last_entry") {
    let args: Record<string, unknown>;
    try {
      args = parseArgs(calls[0]!.arguments);
    } catch {
      return { kind: "unclear" };
    }
    if (
      Object.hasOwn(args, "new_items") ||
      Object.hasOwn(args, "remove_items") ||
      Object.hasOwn(args, "new_total_rupees") ||
      Object.hasOwn(args, "new_total_paise")
    ) {
      return { kind: "new_command" };
    }
    const raw = args.new_paid_rupees ?? args.new_amount_rupees;
    if (raw === undefined || raw === null) return { kind: "unclear" };
    try {
      return { kind: "amount", rupees: asRupees(raw, "new_paid_rupees") / 100 };
    } catch {
      return { kind: "unclear" };
    }
  }
  return { kind: "new_command" };
}

function extractShortNewCustomerName(text: string): string | null {
  const trimmed = text.trim().replace(/[.!?।]+$/u, "");
  const patterns = [
    /^(?:please\s+)?new\s+customer(?:\s+name)?[\s:,-]+(.+)$/iu,
    /^(?:please\s+)?naya\s+(?:customer|grahak)[\s:,-]+(.+)$/iu,
    /^(?:please\s+)?nayi\s+(?:customer|grahak)[\s:,-]+(.+)$/iu,
    /^नया\s+(?:customer|कस्टमर|ग्राहक)[\s:,-]+(.+)$/u,
    /^नई\s+(?:customer|कस्टमर|ग्राहक)[\s:,-]+(.+)$/u,
  ];
  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match?.[1] === undefined) continue;
    const name = match[1].trim();
    if (isPlausiblePersonName(name)) return name;
  }
  return null;
}

function nameWordKeys(name: string): string[] {
  return stripCustomerHonorifics(name)
    .trim()
    .split(/\s+/)
    .map((part) => customerKey(part))
    .filter((key) => key !== "");
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  if (i < a.length || j < b.length) edits += 1;
  return edits <= 1;
}

function similarNameKey(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  return editDistanceAtMostOne(a, b);
}

const CUSTOMER_CHOICE_FILLERS = new Set(["ka", "ki", "ke", "ko", "wala", "wali", "wale", "vala", "vali", "vale"]);

function originalChoiceCustomer(pending: PendingConfirmation): string | null {
  try {
    const args = parseArgs(pending.rawArgs);
    return typeof args.customer === "string" && args.customer.trim() !== "" ? args.customer.trim() : null;
  } catch {
    return null;
  }
}

function sameCustomerWords(a: string, b: string): boolean {
  const aKeys = nameWordKeys(a);
  const bKeys = nameWordKeys(b);
  return aKeys.length > 0 && aKeys.length === bKeys.length && aKeys.every((key, index) => key === bKeys[index]);
}

type CustomerChoiceResult =
  | { kind: "choose"; name: string }
  | { kind: "new"; name: string }
  | { kind: "repeat" }
  | { kind: "none" };

function resolveCustomerChoice(pending: PendingConfirmation, transcript: string): CustomerChoiceResult {
  const newName = extractShortNewCustomerName(transcript);
  if (newName !== null) return { kind: "new", name: newName };
  const original = originalChoiceCustomer(pending);
  if (original !== null && sameCustomerWords(transcript, original)) return { kind: "repeat" };
  const answerKeys = nameWordKeys(transcript).filter((key) => !CUSTOMER_CHOICE_FILLERS.has(key));
  if (answerKeys.length === 0) return { kind: "none" };
  const matches = (pending.candidates ?? []).filter((candidate) => {
    const candidateKeys = nameWordKeys(candidate);
    return (
      answerKeys.length <= candidateKeys.length &&
      answerKeys.every((key) => candidateKeys.some((candidateKey) => similarNameKey(key, candidateKey)))
    );
  });
  if (matches.length === 1) return { kind: "choose", name: matches[0]! };
  return { kind: "none" };
}

function customerChoiceQuestion(pending: PendingConfirmation): string {
  const candidates = pending.candidates ?? [];
  if (candidates.length > 1) {
    return `There is more than one customer: ${candidates.join(", ")}. Please say the full name.`;
  }
  if (candidates.length === 1) {
    const original = originalChoiceCustomer(pending) ?? "a new customer";
    return `I found a similar customer, ${candidates[0]}. Say the full name ${candidates[0]} to use that khata, or say new customer ${original} to add a new customer.`;
  }
  return "Please say the customer's full name.";
}

function newCustomerName(db: DatabaseSync, toolName: string, rawArgs: string): string | null {
  if (toolName !== "add_credit_entry" && toolName !== "record_payment") return null;
  try {
    const args = parseArgs(rawArgs);
    const customer = asOptionalCustomer(args.customer);
    if (customer === undefined) return null;
    if (!isValidCustomerName(db, customer)) return null;
    if (toolName === "add_credit_entry") {
      const items = asOptionalItems(args.items) ?? [];
      const total = asOptionalRupees(args.total_rupees, "total_rupees") ?? 0;
      if (total <= 0 && (items.length === 0 || catalogTotal(db, items) === null)) return null;
    } else {
      const amount = asRupees(args.amount_rupees, "amount_rupees");
      if (amount <= 0) return null;
    }
    return matchCustomers(db, customer).kind === "none" ? customer : null;
  } catch {
    return null;
  }
}

function callItemNames(toolName: string, args: Record<string, unknown>): string[] {
  const names: string[] = [];
  const pushName = (value: unknown): void => {
    if (typeof value === "string" && value.trim() !== "") names.push(value);
  };
  const pushRows = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    for (const row of value) {
      if (typeof row === "object" && row !== null) pushName((row as Record<string, unknown>).name);
    }
  };
  if (toolName === "add_credit_entry") pushRows(args.items);
  if (toolName === "correct_last_entry") {
    pushRows(args.new_items);
    if (Array.isArray(args.remove_items)) for (const name of args.remove_items) pushName(name);
  }
  if (
    toolName === "record_stock_in" ||
    toolName === "adjust_stock" ||
    toolName === "set_item_price" ||
    toolName === "get_recent_entries"
  ) {
    pushName(args.item);
  }
  if (toolName === "get_stock") {
    pushName(args.item);
    if (Array.isArray(args.items)) for (const name of args.items) pushName(name);
  }
  return names;
}

function itemSuggestionForCall(
  db: DatabaseSync,
  toolName: string,
  rawArgs: string,
): { original: string; suggestion: string } | null {
  let args: Record<string, unknown>;
  try {
    args = parseArgs(rawArgs);
  } catch {
    return null;
  }
  for (const name of callItemNames(toolName, args)) {
    if (findItemStock(db, name) !== null) continue;
    const suggestion = suggestCatalogItem(db, name);
    if (suggestion !== null) return { original: name, suggestion };
  }
  return null;
}

function withSuggestedItem(toolName: string, rawArgs: string, original: string, suggestion: string): string {
  let args: Record<string, unknown>;
  try {
    args = parseArgs(rawArgs);
  } catch {
    return rawArgs;
  }
  const originalKey = cleanItemName(original).toLowerCase();
  const replaceName = (value: unknown): unknown =>
    typeof value === "string" && cleanItemName(value).toLowerCase() === originalKey ? suggestion : value;
  const replaceRows = (value: unknown): unknown => {
    if (!Array.isArray(value)) return value;
    return value.map((row) => {
      if (typeof row !== "object" || row === null) return row;
      const record = row as Record<string, unknown>;
      return { ...record, name: replaceName(record.name) };
    });
  };
  if (toolName === "add_credit_entry") args.items = replaceRows(args.items);
  if (toolName === "correct_last_entry") {
    args.new_items = replaceRows(args.new_items);
    if (Array.isArray(args.remove_items)) args.remove_items = args.remove_items.map((name) => replaceName(name));
  }
  if (
    toolName === "record_stock_in" ||
    toolName === "adjust_stock" ||
    toolName === "set_item_price" ||
    toolName === "get_recent_entries"
  ) {
    args.item = replaceName(args.item);
  }
  if (toolName === "get_stock") {
    args.item = replaceName(args.item);
    if (Array.isArray(args.items)) args.items = args.items.map((name) => replaceName(name));
  }
  return JSON.stringify(args);
}

const BORROW_TRANSCRIPT_RE =
  /\bborrow(?:ed|ing|s)?\b|\btook\b[^.;!?]{0,40}\b(?:udh+a*r|credit|loan|khata)\b|\budh+a*r\w*\s+(?:le|li|liya|liye|liyaa|lena|lene)\b|\bkar[zj]\w*\s+(?:le|li|liya|liye|liyaa|lena|lene)\b|(?:उधार|कर्ज़?|ऋण)[^.;!?]{0,30}(?:ले|लि|ली)[\p{L}\p{M}]*|(?:ଉଧାର|ଋଣ)[^.;!?]{0,30}ନେ\S*/iu;

function isBorrowTranscript(transcript: string): boolean {
  return BORROW_TRANSCRIPT_RE.test(transcript);
}

const NEW_PRODUCT_RE =
  /\bnew\s+(?:product|item)\b|\bnaya\s+(?:item|product)\b|नया\s+(?:आइटम|प्रोडक्ट|item|product)|ନୂଆ\s+(?:ଉତ୍ପାଦ|ଆଇଟମ)/iu;

function wantsNewProduct(transcript: string): boolean {
  return NEW_PRODUCT_RE.test(transcript);
}

function clauseMentionsCustomer(clause: string, customer: string): boolean {
  const clauseKeys = clause
    .split(/\s+/)
    .map((word) => customerKey(word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")))
    .filter((key) => key !== "");
  const customerKeys = nameWordKeys(customer);
  return (
    customerKeys.length > 0 &&
    customerKeys.every((key) => clauseKeys.some((wordKey) => wordKey === key || similarNameKey(wordKey, key)))
  );
}

function transcriptForCustomer(transcript: string, customer: string): string {
  const clauses = transcript
    .split(/(?:[,;.!?।]+|\s+(?:aur|and|then|और|ଏବଂ|ଓ)\s+)/iu)
    .map((clause) => clause.trim())
    .filter((clause) => clause !== "");
  const matching = clauses.filter((clause) => clauseMentionsCustomer(clause, customer));
  return matching.length > 0 ? matching.join(" ") : transcript;
}

function executeTool(db: DatabaseSync, name: string, rawArgs: string, transcript: string): WriteOutcome {
  const outcome = runTool(db, name, rawArgs, transcript);
  const wrote = outcome.ok && outcome.text !== FALLBACK_CONFIRMATION && Object.hasOwn(WRITE_TOOLS, name);
  return { confirmation: outcome.text, wrote, ...(outcome.pending !== undefined ? { pending: outcome.pending } : {}) };
}
async function askChatToolCalls(
  db: DatabaseSync,
  apiKey: string,
  transcript: string,
): Promise<{ calls: PendingToolCall[]; ms: number }> {
  const chatStart = performance.now();
  const messages: { role: string; content: string }[] = [{ role: "system", content: SYSTEM_PROMPT }];
  const recent = lastEntryContext(db);
  if (recent !== null) {
    const itemsText = recent.items === "" ? "none" : recent.items;
    messages.push({
      role: "system",
      content: `Most recent entry: customer ${recent.customer ?? "none"}, kind ${recent.kind}, amount ${rupees(recent.amountPaise)}, items ${itemsText}. If the utterance refers to the previous bill (for example "in that", "isme", "usme", or "also add") and does not name a customer, use this recent customer. If more items are added to that bill, call add_credit_entry with the recent customer and only the new items; call correct_last_entry only when the earlier entry was wrong. Do not reuse the recent customer for a walk-in cash sale or for an unrelated new sale; omit customer when the speaker only says cash and no customer name. Never put a whole utterance or a sentence into customer; it must be a person's name.`,
    });
  }
  messages.push({ role: "user", content: transcript });
  const body = JSON.stringify({
    model: CHAT_MODEL,
    temperature: 0.2,
    max_tokens: 400,
    tool_choice: "auto",
    tools: TOOLS,
    messages,
  });
  const chat = (await sarvamFetch(
    apiKey,
    "/v2/chat/completions",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    },
    20_000,
  )) as ChatResponse;
  const calls = (chat.choices[0]?.message.tool_calls ?? []).map((call) => ({
    name: call.function.name,
    arguments: call.function.arguments,
  }));
  return { calls, ms: Math.round(performance.now() - chatStart) };
}

async function processUtterance(
  db: DatabaseSync,
  apiKey: string,
  audio: Buffer,
  requestedLanguage?: string | null,
  sessionId = "default",
  recordingId?: string | null,
): Promise<VoiceResult> {
  const now = Date.now();
  if (recordingId !== undefined && recordingId !== null && recordingId !== "") {
    const cached = recordingCache.get(recordingId);
    if (cached !== undefined) {
      if (now - cached.at < RECORDING_CACHE_MS) return { ...cached.result, duplicate: true };
      recordingCache.delete(recordingId);
    }
  }
  let session = sessions.get(sessionId);
  if (session === undefined) {
    session = { pending: null, stickyLanguage: null, touchedAt: now };
    sessions.set(sessionId, session);
  }
  session.touchedAt = now;
  if (sessions.size > 500) {
    for (const [key, entry] of sessions) {
      if (now - entry.touchedAt > 60 * 60_000) sessions.delete(key);
    }
  }

  const sttStart = performance.now();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "utterance.wav");
  form.append("model", STT_MODEL);
  form.append("mode", "codemix");
  const keyterms: string[] = [];
  const seenTerms = new Set<string>();
  const termRows = [
    ...(db.prepare("SELECT name FROM items ORDER BY id ASC").all() as unknown as { name: string }[]),
    ...(db.prepare("SELECT name FROM customers ORDER BY id DESC LIMIT 50").all() as unknown as { name: string }[]),
  ];
  for (const row of termRows) {
    const term = row.name.trim();
    if (term === "" || term.length > 64 || seenTerms.has(term)) continue;
    seenTerms.add(term);
    keyterms.push(term);
    if (keyterms.length >= 50) break;
  }
  if (keyterms.length > 0) form.append("keyterms", JSON.stringify(keyterms));
  let stt: SttResponse | null = null;
  let sttError: unknown = null;
  // Speech-to-text happens before any database write, so one retry is safe.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      stt = (await sarvamFetch(apiKey, "/speech-to-text", { method: "POST", body: form }, 15_000)) as SttResponse;
      break;
    } catch (error) {
      sttError = error;
    }
  }
  if (stt === null) throw sttError instanceof Error ? sttError : new Error(String(sttError));
  const sttMs = Math.round(performance.now() - sttStart);
  const languageCode = stt.language_code ?? null;
  const transcript = stt.transcript.trim();
  let responseLanguage = resolveResponseLanguage(transcript, languageCode, requestedLanguage ?? null, session.stickyLanguage);
  // A short confirmation can come back in the wrong script; answer it in the
  // language the confirmation prompt was spoken in.
  const pendingActive = session.pending !== null && Date.now() - session.pending.createdAt < PENDING_WINDOW_MS;
  if (
    pendingActive &&
    (requestedLanguage ?? null) === null &&
    session.stickyLanguage !== null &&
    isResponseLanguage(session.stickyLanguage) &&
    confirmationAttempt(transcript) !== "none"
  ) {
    responseLanguage = session.stickyLanguage;
  }
  if (transcript !== "") session.stickyLanguage = responseLanguage;

  let confirmation = FALLBACK_CONFIRMATION;
  let tool: ToolMeta | null = null;
  let intent: string | null = null;
  let wroteAny = false;
  let pendingReplaced = false;
  let chatMs = 0;
  let dbMs = 0;
  let lastPending: ToolPending | null = null;
  let lastWrote = false;

  const execute = (name: string, rawArgs: string): string => {
    const dbStart = performance.now();
    lastPending = null;
    const outcome = executeTool(db, name, rawArgs, transcript);
    dbMs = Math.round(performance.now() - dbStart);
    lastWrote = outcome.wrote;
    if (outcome.wrote) wroteAny = true;
    if (outcome.pending !== undefined) lastPending = outcome.pending;
    return outcome.confirmation;
  };

  const rememberPending = (name: string, rawArgs: string, remaining: PendingToolCall[] = []): boolean => {
    if (lastPending === null) return false;
    session.pending =
      lastPending.kind === "paid_amount"
        ? { kind: "paid_amount", name, rawArgs, createdAt: Date.now() }
        : { kind: "customer_choice", name, rawArgs, createdAt: Date.now(), candidates: lastPending.candidates };
    if (remaining.length > 0) session.pending.remaining = remaining;
    return true;
  };

  const processToolCalls = (calls: PendingToolCall[], parts: string[], earlierAllSaved: boolean): void => {
    let allSaved = earlierAllSaved;
    const pushSavedNote = (): void => {
      if (parts.length > 0 && allSaved) parts.push("The earlier actions were saved.");
    };
    for (let index = 0; index < calls.length; index += 1) {
      const call = calls[index]!;
      const remaining = calls.slice(index + 1);
      tool = { name: call.name, arguments: call.arguments };
      if (call.name === "clear_stock") {
        const stockCount = getStock(db).length;
        if (stockCount === 0) {
          parts.push("Stock is already empty.");
        } else {
          session.pending = {
            kind: "clear_stock",
            name: call.name,
            rawArgs: call.arguments,
            createdAt: Date.now(),
            ...(remaining.length > 0 ? { remaining } : {}),
          };
          pushSavedNote();
          parts.push(`This will set all ${stockCount} items in stock to 0. Say yes to clear or no to cancel.`);
          return;
        }
      } else if (call.name === "void_last_entry") {
        let voidCustomer: string | undefined;
        try {
          voidCustomer = asOptionalCustomer(parseArgs(call.arguments).customer);
        } catch {
          voidCustomer = undefined;
        }
        if (voidCustomer !== undefined) {
          const customerMatch = matchCustomers(db, voidCustomer);
          if (customerMatch.kind === "multiple") {
            const candidates = customerMatch.customers.map((row) => row.name);
            session.pending = {
              kind: "customer_choice",
              name: call.name,
              rawArgs: call.arguments,
              createdAt: Date.now(),
              candidates,
              ...(remaining.length > 0 ? { remaining } : {}),
            };
            pushSavedNote();
            parts.push(`There is more than one customer: ${candidates.join(", ")}. Please say the full name.`);
            return;
          }
        }
        const preview = previewLastEntryVoid(db, voidCustomer);
        if (preview === null) {
          parts.push("There is no entry to void.");
        } else {
          session.pending = {
            kind: "void_entry",
            name: call.name,
            rawArgs: call.arguments,
            createdAt: Date.now(),
            ...(remaining.length > 0 ? { remaining } : {}),
          };
          pushSavedNote();
          const items = itemsText(preview.items);
          const detail =
            preview.kind === "payment"
              ? `payment ${rupees(preview.amountPaise)}`
              : `${items === "" ? "entry" : items} ${rupees(preview.amountPaise)}`;
          const who = preview.customer === "" ? "Cash sale" : `${preview.customer}'s`;
          parts.push(`${who} last entry: ${detail}. Say yes to void it or no to cancel.`);
          return;
        }
      } else if (call.name === "record_stock_in") {
        const suggestion = wantsNewProduct(transcript) ? null : itemSuggestionForCall(db, call.name, call.arguments);
        if (suggestion !== null) {
          session.pending = {
            kind: "item_suggestion",
            name: call.name,
            rawArgs: withSuggestedItem(call.name, call.arguments, suggestion.original, suggestion.suggestion),
            originalArgs: call.arguments,
            originalItem: cleanItemName(suggestion.original),
            createdAt: Date.now(),
            ...(remaining.length > 0 ? { remaining } : {}),
          };
          pushSavedNote();
          parts.push(`Did you mean ${suggestion.suggestion}? Say yes to use ${suggestion.suggestion}, or no to cancel.`);
          return;
        }
        const priceQuestion = stockInPricePrompt(db, call.arguments);
        if (priceQuestion !== null) {
          session.pending = {
            kind: "price_change",
            name: call.name,
            rawArgs: call.arguments,
            createdAt: Date.now(),
            ...(remaining.length > 0 ? { remaining } : {}),
          };
          pushSavedNote();
          parts.push(priceQuestion);
          return;
        }
        parts.push(execute(call.name, call.arguments));
        allSaved = allSaved && lastWrote;
        if (rememberPending(call.name, call.arguments, remaining)) return;
      } else {
        const suggestion = itemSuggestionForCall(db, call.name, call.arguments);
        if (suggestion !== null) {
          session.pending = {
            kind: "item_suggestion",
            name: call.name,
            rawArgs: withSuggestedItem(call.name, call.arguments, suggestion.original, suggestion.suggestion),
            createdAt: Date.now(),
            ...(remaining.length > 0 ? { remaining } : {}),
          };
          pushSavedNote();
          parts.push(`Did you mean ${suggestion.suggestion}? Say yes to use ${suggestion.suggestion}, or no to cancel.`);
          return;
        }
        if (call.name === "record_payment") {
          let borrow: { customer: string; amountPaise: number; converted: string } | null = null;
          try {
            const args = parseArgs(call.arguments);
            const customer = asString(args.customer, "customer");
            if (isBorrowTranscript(transcriptForCustomer(transcript, customer))) {
              const amountPaise = asRupees(args.amount_rupees, "amount_rupees");
              borrow = {
                customer,
                amountPaise,
                converted: JSON.stringify({ customer, total_rupees: args.amount_rupees, paid_rupees: 0 }),
              };
            }
          } catch {
            borrow = null;
          }
          if (borrow !== null) {
            const newCustomer = wantsNewCustomer(transcript)
              ? null
              : newCustomerName(db, "add_credit_entry", borrow.converted);
            if (newCustomer !== null) {
              session.pending = {
                kind: "new_customer",
                name: "add_credit_entry",
                rawArgs: borrow.converted,
                createdAt: Date.now(),
                ...(remaining.length > 0 ? { remaining } : {}),
              };
              pushSavedNote();
              parts.push(`${newCustomer} is a new customer and took ${rupees(borrow.amountPaise)} on udhaar. Say yes to add them, or no to cancel.`);
              return;
            }
            session.pending = {
              kind: "direction_confirm",
              name: "add_credit_entry",
              rawArgs: borrow.converted,
              createdAt: Date.now(),
              ...(remaining.length > 0 ? { remaining } : {}),
            };
            pushSavedNote();
            parts.push(`Did you mean ${borrow.customer} borrowed ${rupees(borrow.amountPaise)} on udhaar? Say yes to add it to their khata, or no to cancel.`);
            return;
          }
        }
        const newCustomer = wantsNewCustomer(transcript)
          ? null
          : newCustomerName(db, call.name, call.arguments);
        if (newCustomer !== null) {
          session.pending = {
            kind: "new_customer",
            name: call.name,
            rawArgs: call.arguments,
            createdAt: Date.now(),
            ...(remaining.length > 0 ? { remaining } : {}),
          };
          pushSavedNote();
          parts.push(`${newCustomer} is a new customer. Say yes to add them, or no to cancel.`);
          return;
        }
        parts.push(execute(call.name, call.arguments));
        allSaved = allSaved && lastWrote;
        if (rememberPending(call.name, call.arguments, remaining)) return;
      }
    }
  };

  const runConfirmedAction = (
    name: string,
    rawArgs: string,
    remaining: PendingToolCall[],
    initialParts: string[],
  ): string[] => {
    const parts = [...initialParts];
    lastPending = null;
    parts.push(execute(name, rawArgs));
    if (lastPending !== null) {
      rememberPending(name, rawArgs, remaining);
    } else if (remaining.length > 0) {
      processToolCalls(remaining, parts, lastWrote);
    }
    return parts;
  };

  if (transcript !== "") {
    if (session.pending !== null && Date.now() - session.pending.createdAt >= PENDING_WINDOW_MS) session.pending = null;

    let handled = false;

    if (session.pending !== null) {
      const pending = session.pending;
      const remaining = pending.remaining ?? [];
      if (pending.kind === "paid_amount") {
        const plainAmount = parsePlainAmountAnswer(transcript);
        if (plainAmount !== null) {
          const updated = withArgUpdate(pending.rawArgs, { new_paid_rupees: plainAmount });
          session.pending = null;
          tool = { name: pending.name, arguments: updated };
          confirmation = runConfirmedAction(pending.name, updated, remaining, []).join(" ");
          handled = true;
        } else {
          const asked = await askChatToolCalls(db, apiKey, transcript);
          chatMs = asked.ms;
          const followUp = parsePaidFollowUp(asked.calls);
          if (followUp.kind === "amount") {
            const updated = withArgUpdate(pending.rawArgs, { new_paid_rupees: followUp.rupees });
            session.pending = null;
            tool = { name: pending.name, arguments: updated };
            confirmation = runConfirmedAction(pending.name, updated, remaining, []).join(" ");
            handled = true;
          } else if (followUp.kind === "new_command") {
            session.pending = null;
            pendingReplaced = true;
          } else {
            confirmation = "I did not understand the amount. How much was paid?";
            handled = true;
          }
        }
      } else if (pending.kind === "customer_choice") {
        const candidates = pending.candidates ?? [];
        const customerAnswer = confirmationAttempt(transcript);
        const finishChoice = (chosen: string): string => {
          const updated = withArgUpdate(pending.rawArgs, { customer: chosen });
          session.pending = null;
          if (pending.name === "void_last_entry") {
            const parts: string[] = [];
            processToolCalls([{ name: "void_last_entry", arguments: updated }, ...remaining], parts, true);
            return parts.join(" ");
          }
          tool = { name: pending.name, arguments: updated };
          return runConfirmedAction(pending.name, updated, remaining, []).join(" ");
        };
        if (customerAnswer === "no") {
          session.pending = null;
          const parts = ["Cancelled."];
          if (remaining.length > 0) processToolCalls(remaining, parts, false);
          confirmation = parts.join(" ");
          handled = true;
        } else if (customerAnswer === "yes") {
          if (candidates.length === 1) {
            confirmation = finishChoice(candidates[0]!);
          } else {
            confirmation = customerChoiceQuestion(pending);
          }
          handled = true;
        } else if (customerAnswer === "ambiguous" || customerAnswer === "retry") {
          confirmation = customerChoiceQuestion(pending);
          handled = true;
        } else {
          const resolved = resolveCustomerChoice(pending, transcript);
          if (resolved.kind === "choose" || resolved.kind === "new") {
            confirmation = finishChoice(resolved.name);
            handled = true;
          } else if (resolved.kind === "repeat") {
            confirmation = customerChoiceQuestion(pending);
            handled = true;
          }
        }
      } else {
        const answer = confirmationAttempt(transcript);
        if (answer === "yes") {
          const confirmed = pending;
          session.pending = null;
          tool = { name: confirmed.name, arguments: confirmed.rawArgs };
          confirmation = runConfirmedAction(confirmed.name, confirmed.rawArgs, remaining, []).join(" ");
          handled = true;
        } else if (answer === "no") {
          if (pending.kind === "item_suggestion" && pending.name === "record_stock_in") {
            const originalArgs = pending.originalArgs ?? pending.rawArgs;
            const originalItem = pending.originalItem ?? "";
            session.pending = {
              kind: "new_product",
              name: pending.name,
              rawArgs: originalArgs,
              createdAt: Date.now(),
              ...(pending.originalItem !== undefined ? { originalItem: pending.originalItem } : {}),
              ...(remaining.length > 0 ? { remaining } : {}),
            };
            confirmation = `Add ${originalItem} as a new product? Say yes to add it, or no to cancel.`;
            handled = true;
          } else {
            session.pending = null;
            const parts = ["Cancelled."];
            if (remaining.length > 0) processToolCalls(remaining, parts, false);
            confirmation = parts.join(" ");
            handled = true;
          }
        } else if (answer === "ambiguous" || answer === "retry") {
          // Keep the pending action; ask again instead of guessing.
          confirmation =
            answer === "ambiguous"
              ? "I heard both yes and no. Please say yes to confirm or no to cancel."
              : "Please say yes to confirm or no to cancel.";
          handled = true;
        }
      }
      if (!handled) {
        session.pending = null;
        pendingReplaced = true;
      }
    }

    if (!handled) {
      const route = await classifyIntent(apiKey, transcript);
      intent = route.intent;
      const skipChat = route.intent === "chatter" && route.confidence >= CHATTER_SKIP_CONFIDENCE;
      if (route.intent === "summary") {
        tool = { name: "get_daily_summary", arguments: "{}" };
        const dbStart = performance.now();
        confirmation = runTool(db, "get_daily_summary", "{}", transcript).text;
        dbMs = Math.round(performance.now() - dbStart);
      } else if (!skipChat) {
        const asked = await askChatToolCalls(db, apiKey, transcript);
        chatMs = asked.ms;
        const parts: string[] = [];
        processToolCalls(asked.calls, parts, true);
        if (parts.length > 0) confirmation = parts.join(" ");
      }
    }
  }

  if (pendingReplaced) {
    confirmation = `${confirmation} The previous waiting request was not saved.`;
  }

  const ttsStart = performance.now();
  let audioBase64 = "";
  let audioFailed = false;
  let spokenText = confirmation;
  try {
    const speech = await synthesize(apiKey, confirmation, responseLanguage);
    audioBase64 = speech.audioBase64;
    spokenText = speech.spokenText;
  } catch (error) {
    console.error("tts_failed", error instanceof Error ? error.message : String(error));
    audioFailed = true;
  }
  const ttsMs = Math.round(performance.now() - ttsStart);

  const result: VoiceResult = {
    transcript,
    language_code: responseLanguage,
    stt_language_code: languageCode,
    intent,
    tool,
    confirmation,
    spoken_text: spokenText,
    audio_base64: audioBase64,
    ...(audioFailed ? { audio_failed: true } : {}),
    timings: { stt_ms: sttMs, chat_ms: chatMs, db_ms: dbMs, tts_ms: ttsMs },
  };
  if (recordingId !== undefined && recordingId !== null && recordingId !== "" && wroteAny) {
    recordingCache.set(recordingId, { at: Date.now(), result });
    if (recordingCache.size > 500) {
      const cutoff = Date.now() - RECORDING_CACHE_MS;
      for (const [id, entry] of recordingCache) if (entry.at < cutoff) recordingCache.delete(id);
    }
  }
  return result;
}

export async function handleUtterance(
  db: DatabaseSync,
  apiKey: string,
  audio: Buffer,
  requestedLanguage?: string | null,
  sessionId = "default",
  recordingId?: string | null,
): Promise<VoiceResult> {
  if (recordingId === undefined || recordingId === null || recordingId === "") {
    return processUtterance(db, apiKey, audio, requestedLanguage, sessionId, recordingId);
  }
  const now = Date.now();
  const cached = recordingCache.get(recordingId);
  if (cached !== undefined) {
    if (now - cached.at < RECORDING_CACHE_MS) return { ...cached.result, duplicate: true };
    recordingCache.delete(recordingId);
  }
  const running = recordingInFlight.get(recordingId);
  if (running !== undefined) {
    const result = await running;
    return { ...result, duplicate: true };
  }
  const task = processUtterance(db, apiKey, audio, requestedLanguage, sessionId, recordingId);
  recordingInFlight.set(recordingId, task);
  try {
    return await task;
  } finally {
    if (recordingInFlight.get(recordingId) === task) recordingInFlight.delete(recordingId);
  }
}
