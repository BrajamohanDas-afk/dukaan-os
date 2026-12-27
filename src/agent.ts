import type { DatabaseSync } from "node:sqlite";
import {
  addCreditEntry,
  adjustStock,
  catalogTotal,
  clearStock,
  correctLastEntry,
  findCustomerByName,
  findItemStock,
  getCustomerLedger,
  getDailySummary,
  getStock,
  getStockFor,
  getUdhaar,
  getUdhaarFor,
  lastEntryContext,
  recordPayment,
  recordStockIn,
  setItemPrice,
  type CorrectEntryInput,
  type ItemInput,
} from "./db.ts";
import { classifyIntent, isResponseLanguage, resolveResponseLanguage, synthesize } from "./voice.ts";

const SARVAM_BASE = "https://api.sarvam.ai";
const CHAT_MODEL = "sarvam-105b-conversations";
const STT_MODEL = "saaras:v4";
export const FALLBACK_CONFIRMATION =
  "I could not do that. I can record a sale or payment, update stock, or check udhaar and stock. Please say it again.";

const SYSTEM_PROMPT = `You are the billing brain of a kirana shop. From the shopkeeper's utterance, call exactly one tool:
- add_credit_entry: a sale, usually on udhaar/khata, with customer and items. total_paise and paid_paise are in paise; omit both when no price was spoken, the server prices items from the catalog.
- record_payment: the customer is repaying pending udhaar; amount_paise is in paise.
- correct_last_entry: the shopkeeper is fixing the last entry (for example "150 not 180", wrong items, or wrong payment); pass only the fields that changed.
- get_udhaar: how much udhaar is pending, for a named customer or the whole khata.
- get_customer_ledger: one customer's recent khata entries and pending balance.
- get_stock: stock for a named item or all items.
- record_stock_in: stock arriving or a new product being added; item, qty, unit, and unit_price_paise if a price was spoken.
- adjust_stock: a manual stock correction with a reason; delta_qty is positive to add stock and negative to reduce it. Never use it for a price-only change.
- set_item_price: update the selling price per unit of an item without changing stock.
- clear_stock: remove all stock by setting every item quantity to 0; destructive, the server asks for confirmation.
- get_daily_summary: today's totals (entries, udhaar, cash received).
Convert rupees to paise: rupees * 100.
The utterance may be in any language; the server speaks the confirmation, so tool arguments stay in English.
- When the utterance asks about several customers or items, pass every mentioned name in the customers or items array, not just the first.
- When fixing a payment amount, use correct_last_entry with the customer and the corrected amount in new_amount_paise (new_paid_paise is also accepted, but prefer new_amount_paise).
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
      description: "Log a kirana sale for a customer: items, total amount, and cash paid now (the rest goes on udhaar).",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer name as spoken" },
          items: {
            type: "array",
            minItems: 1,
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
      name: "correct_last_entry",
      description: "Correct the most recent entry for a customer or overall: wrong total, wrong paid amount, wrong items, or wrong payment.",
      parameters: {
        type: "object",
        properties: {
          customer: { type: "string", description: "Customer whose last entry is being corrected, if named" },
          new_total_paise: { type: "integer", description: "Corrected sale total in paise" },
          new_paid_paise: { type: "integer", description: "Corrected cash paid now in paise" },
          new_amount_paise: { type: "integer", description: "Corrected payment amount in paise, for a payment entry" },
          new_items: {
            type: "array",
            minItems: 1,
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
          unit: { type: "string", description: "kg, litre, gram, pack, piece..." },
          unit_price_paise: { type: "integer", description: "Price per unit in paise, if a price was spoken" },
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
          unit_price_paise: { type: "integer", description: "New selling price per unit in paise, e.g. Rs 20 -> 2000" },
        },
        required: ["item", "unit_price_paise"],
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
  audio_base64: string;
  duplicate?: boolean;
  timings: { stt_ms: number; chat_ms: number; db_ms: number; tts_ms: number };
}

interface PendingConfirmation {
  kind: "new_customer" | "clear_stock";
  name: string;
  rawArgs: string;
  createdAt: number;
}

interface IdempotencyEntry {
  at: number;
  confirmation: string;
}

interface WriteOutcome {
  confirmation: string;
  duplicate: boolean;
}

interface StockErrorParts {
  name: string;
  avail: string;
  unit: string;
}

const PENDING_WINDOW_MS = 60_000;
const IDEMPOTENCY_WINDOW_MS = 10_000;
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
  "add karo",
  "theek hai",
  "thik hai",
  "karo",
  "confirm",
  "हाँ",
  "हां",
  "हा",
  "जी हाँ",
  "जी हां",
  "ठीक है",
  "हो",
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
const TOKEN_BOUNDARY_RE = /[\s,.!।;\-]/;
const WRITE_TOOLS: Record<string, true> = {
  add_credit_entry: true,
  record_payment: true,
  correct_last_entry: true,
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
    for (const char of stripped) {
      if (/\p{L}/u.test(char) || /\p{M}/u.test(char)) continue;
      if (char === "." || char === "'" || char === "’") continue;
      return false;
    }
  }
  return true;
}

let pending: PendingConfirmation | null = null;
let stickyLanguage: string | null = null;
const recentWrites = new Map<string, IdempotencyEntry>();

function startsWithToken(normalized: string, tokens: readonly string[]): boolean {
  for (const token of tokens) {
    if (!normalized.startsWith(token)) continue;
    const next = normalized.charAt(token.length);
    if (next === "" || TOKEN_BOUNDARY_RE.test(next)) return true;
  }
  return false;
}

function isConfirmYes(text: string): boolean {
  const normalized = text.trim().replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase();
  return startsWithToken(normalized, YES_TOKENS);
}

function isConfirmNo(text: string): boolean {
  const normalized = text.trim().replace(/^[^\p{L}\p{N}]+/u, "").toLowerCase();
  return startsWithToken(normalized, NO_TOKENS);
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

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  return asString(value, field);
}

function asPaise(value: unknown, field: string): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isInteger(n) || n < 0) throw new Error(`bad ${field}`);
  return n;
}

function asOptionalPaise(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return asPaise(value, field);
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
    return { name: asString(row.name, "item name"), qty, unit };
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

function nameMentionsCatalogItem(db: DatabaseSync, name: string): boolean {
  for (const token of name.split(/\s+/)) {
    if (token.length >= 3 && findItemStock(db, token) !== null) return true;
  }
  return false;
}

function isValidCustomerName(db: DatabaseSync, name: string): boolean {
  return isPlausiblePersonName(name) && !nameMentionsCatalogItem(db, name);
}

function mapToolError(message: string): string | null {
  if (message.startsWith("unknown_product:")) {
    const name = message.slice("unknown_product:".length);
    if (name !== "") return `${name} is not in your catalog. First add stock, for example: add 10 ${name} at 50 rupees each.`;
  }
  const insufficient = splitStockError("insufficient_stock:", message);
  if (insufficient !== null) return `Not enough ${insufficient.name} in stock. Only ${insufficient.avail} ${insufficient.unit} left.`;
  const negative = splitStockError("negative_stock:", message);
  if (negative !== null) return `That would make ${negative.name} stock negative. ${negative.avail} ${negative.unit} left.`;
  if (message === "price_missing") return "I did not hear the price. Please say it again with the amount.";
  if (message === "no_entry") return "There is no entry to correct.";
  if (message === "bad_customer") return "I did not catch the customer name. Please say it again with the customer's name.";
  if (message === "no_stock_change") return "No stock change. To change a price, say the new price.";
  if (message === "bad_args") return FALLBACK_CONFIRMATION;
  return null;
}

function runAddCreditEntry(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asString(args.customer, "customer");
  if (!isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const items = asItems(args.items);
  let totalPaise = asOptionalPaise(args.total_paise, "total_paise") ?? 0;
  if (totalPaise === 0) {
    const priced = catalogTotal(db, items);
    if (priced !== null) totalPaise = priced;
  }
  if (totalPaise <= 0) throw new Error("price_missing");
  const paidPaise = asOptionalPaise(args.paid_paise, "paid_paise") ?? 0;
  if (paidPaise > totalPaise) throw new Error("paid_paise exceeds total_paise");
  const result = addCreditEntry(db, { customer, items, totalPaise, paidPaise, rawUtterance: transcript });
  if (result.totalPaise - result.paidPaise > 0) {
    const cash = result.paidPaise > 0 ? ` (${rupees(result.paidPaise)} cash paid)` : "";
    return `${result.customer}'s khata: ${rupees(result.totalPaise)} added${cash}. Total pending ${rupees(result.balancePaise)}.`;
  }
  return `${rupees(result.totalPaise)} cash received from ${result.customer}. No udhaar.`;
}

function runRecordPayment(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asString(args.customer, "customer");
  if (!isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const amountPaise = asPaise(args.amount_paise, "amount_paise");
  const result = recordPayment(db, customer, amountPaise, transcript);
  if (result.balancePaise <= 0) return `${result.customer} paid ${rupees(result.amountPaise)}. No pending balance.`;
  return `${result.customer} paid ${rupees(result.amountPaise)}. Total pending ${rupees(result.balancePaise)}.`;
}

function runCorrectLastEntry(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const customer = asOptionalString(args.customer, "customer");
  if (customer !== undefined && !isValidCustomerName(db, customer)) throw new Error("bad_customer");
  const newTotalPaise = asOptionalPaise(args.new_total_paise, "new_total_paise");
  const newPaidPaise = asOptionalPaise(args.new_paid_paise, "new_paid_paise");
  const newAmountPaise = asOptionalPaise(args.new_amount_paise, "new_amount_paise");
  const newItems = asOptionalItems(args.new_items);
  const input: CorrectEntryInput = {
    rawUtterance: transcript,
    ...(customer !== undefined ? { customer } : {}),
    ...(newTotalPaise !== undefined ? { newTotalPaise } : {}),
    ...(newPaidPaise !== undefined ? { newPaidPaise } : {}),
    ...(newItems !== undefined ? { newItems } : {}),
    ...(newAmountPaise !== undefined ? { newAmountPaise } : {}),
  };
  const result = correctLastEntry(db, input);
  if (result.kind === "payment") {
    return `${result.customer}'s payment corrected to ${rupees(result.totalPaise)}. Total pending ${rupees(result.balancePaise)}.`;
  }
  const cash = result.paidPaise > 0 ? `, ${rupees(result.paidPaise)} cash` : "";
  return `${result.customer}'s entry corrected: ${rupees(result.totalPaise)} added${cash}. Total pending ${rupees(result.balancePaise)}.`;
}

function runGetUdhaar(db: DatabaseSync, args: Record<string, unknown>): string {
  const customer = asOptionalString(args.customer, "customer");
  const requested = [
    ...(customer !== undefined ? [customer] : []),
    ...asOptionalNameList(args.customers, "customers"),
  ];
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
    return `${name} has ${rupees(row.balancePaise)} pending.`;
  }
  const parts = result.rows.map((row) =>
    row.found ? `${row.name} ${rupees(row.balancePaise)}` : `${row.name} has no khata yet`,
  );
  return `${parts.join("; ")}. Total ${rupees(result.totalPaise)} pending.`;
}

function runGetCustomerLedger(db: DatabaseSync, args: Record<string, unknown>): string {
  const customer = asOptionalString(args.customer, "customer");
  const requested = [
    ...(customer !== undefined ? [customer] : []),
    ...asOptionalNameList(args.customers, "customers"),
  ];
  const names = uniqueNames(requested, (name) => findCustomerByName(db, name)?.name ?? name);
  if (names.length === 0) return FALLBACK_CONFIRMATION;
  if (names.length === 1) {
    const result = getCustomerLedger(db, names[0]!);
    const base = `${result.name} has ${rupees(result.balancePaise)} pending.`;
    const first = result.entries[0];
    if (first === undefined) return base;
    const count = result.entries.length === 1 ? "1 recent entry" : `${result.entries.length} recent entries`;
    const status = first.status === "corrected" ? " (corrected)" : "";
    return `${base} ${count}. Recent: ${first.kind} ${rupees(first.amountPaise)}${status}.`;
  }
  const parts = names.map((name) => {
    const result = getCustomerLedger(db, name);
    const base = `${result.name} has ${rupees(result.balancePaise)} pending.`;
    const first = result.entries[0];
    if (first === undefined) return base;
    const count = result.entries.length === 1 ? "1 recent entry" : `${result.entries.length} recent entries`;
    return `${base} ${count}.`;
  });
  return parts.join(" ");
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

function runRecordStockIn(db: DatabaseSync, args: Record<string, unknown>, transcript: string): string {
  const item = asString(args.item, "item");
  const qty = asPositiveNumber(args.qty, "qty");
  const unit = asString(args.unit, "unit");
  const unitPricePaise = asOptionalPaise(args.unit_price_paise, "unit_price_paise") ?? null;
  const result = recordStockIn(db, { item, qty, unit, unitPricePaise, rawUtterance: transcript });
  return `${result.name}: ${qty} ${result.unit} added. Now ${result.qty} ${result.unit} in stock at ${rupees(result.pricePaise)}.`;
}

function runAdjustStock(db: DatabaseSync, args: Record<string, unknown>): string {
  const item = asString(args.item, "item");
  const deltaQty = asNumber(args.delta_qty, "delta_qty");
  if (deltaQty === 0) throw new Error("no_stock_change");
  const reason = asString(args.reason, "reason");
  const result = adjustStock(db, item, deltaQty, reason);
  return `${result.name} stock adjusted to ${result.qty} ${result.unit}.`;
}

function runSetItemPrice(db: DatabaseSync, args: Record<string, unknown>): string {
  const item = asString(args.item, "item");
  const unitPricePaise = asPaise(args.unit_price_paise, "unit_price_paise");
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

function runTool(db: DatabaseSync, rawName: string, rawArgs: string, transcript: string): string {
  try {
    const args = parseArgs(rawArgs);
    switch (rawName) {
      case "add_credit_entry":
        return runAddCreditEntry(db, args, transcript);
      case "record_payment":
        return runRecordPayment(db, args, transcript);
      case "correct_last_entry":
        return runCorrectLastEntry(db, args, transcript);
      case "get_udhaar":
        return runGetUdhaar(db, args);
      case "get_customer_ledger":
        return runGetCustomerLedger(db, args);
      case "get_stock":
        return runGetStock(db, args);
      case "record_stock_in":
        return runRecordStockIn(db, args, transcript);
      case "adjust_stock":
        return runAdjustStock(db, args);
      case "set_item_price":
        return runSetItemPrice(db, args);
      case "clear_stock":
        return runClearStock(db, args);
      case "get_daily_summary":
        return runGetDailySummary(db);
      default:
        return FALLBACK_CONFIRMATION;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const mapped = mapToolError(message);
    if (mapped !== null) return mapped;
    console.error("tool_failed", rawName, message, rawArgs);
    return FALLBACK_CONFIRMATION;
  }
}

function newCustomerName(db: DatabaseSync, toolName: string, rawArgs: string): string | null {
  if (toolName !== "add_credit_entry" && toolName !== "record_payment") return null;
  try {
    const args = parseArgs(rawArgs);
    const customer = asString(args.customer, "customer");
    if (!isValidCustomerName(db, customer)) return null;
    if (toolName === "add_credit_entry") {
      const items = asItems(args.items);
      const total = asOptionalPaise(args.total_paise, "total_paise") ?? 0;
      if (total <= 0 && catalogTotal(db, items) === null) return null;
    } else {
      const amount = asPaise(args.amount_paise, "amount_paise");
      if (amount <= 0) return null;
    }
    return findCustomerByName(db, customer) === null ? customer : null;
  } catch {
    return null;
  }
}

function pruneWrites(now: number): void {
  for (const [key, entry] of recentWrites) {
    if (now - entry.at >= IDEMPOTENCY_WINDOW_MS) recentWrites.delete(key);
  }
}

function normalizeKeyText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const UNIT_SYNONYMS: Record<string, string> = {
  l: "l",
  lt: "l",
  liter: "l",
  litre: "l",
  litres: "l",
  liters: "l",
  kg: "kg",
  kgs: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogram: "kg",
  kilograms: "kg",
  g: "g",
  gm: "g",
  gms: "g",
  gram: "g",
  grams: "g",
  pc: "pc",
  pcs: "pc",
  piece: "pc",
  pieces: "pc",
  nos: "pc",
  no: "pc",
  pkt: "pack",
  pkts: "pack",
  packet: "pack",
  packets: "pack",
  pack: "pack",
  packs: "pack",
  ml: "ml",
  milliliter: "ml",
  millilitre: "ml",
  millilitres: "ml",
  dozen: "dozen",
};

function unitKey(value: string): string {
  const text = normalizeKeyText(value);
  return UNIT_SYNONYMS[text] ?? text;
}

function keyNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined && record[key] !== null)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function itemIdentity(db: DatabaseSync, value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const stock = findItemStock(db, value);
  return stock?.name ?? normalizeKeyText(value);
}

function itemKeys(db: DatabaseSync, value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .map((entry) => {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return canonicalJson(entry);
      const row = entry as Record<string, unknown>;
      return canonicalJson({
        item: itemIdentity(db, row.name),
        qty: keyNumber(row.qty),
        unit: typeof row.unit === "string" ? unitKey(row.unit) : undefined,
      });
    })
    .sort();
}

function writeDedupeKey(db: DatabaseSync, name: string, rawArgs: string): string {
  let args: Record<string, unknown>;
  try {
    args = parseArgs(rawArgs);
  } catch {
    return `${name}|${rawArgs.trim()}`;
  }
  switch (name) {
    case "add_credit_entry": {
      const total = keyNumber(args.total_paise);
      return `${name}|${canonicalJson({
        customer: typeof args.customer === "string" ? normalizeKeyText(args.customer) : undefined,
        items: itemKeys(db, args.items),
        total_paise: total !== undefined && total > 0 ? total : undefined,
        paid_paise: keyNumber(args.paid_paise) ?? 0,
      })}`;
    }
    case "record_payment":
      return `${name}|${canonicalJson({
        customer: typeof args.customer === "string" ? normalizeKeyText(args.customer) : undefined,
        amount_paise: keyNumber(args.amount_paise),
      })}`;
    case "correct_last_entry":
      return `${name}|${canonicalJson({
        customer: typeof args.customer === "string" ? normalizeKeyText(args.customer) : undefined,
        new_total_paise: keyNumber(args.new_total_paise),
        new_paid_paise: keyNumber(args.new_paid_paise),
        new_amount_paise: keyNumber(args.new_amount_paise),
        new_items: itemKeys(db, args.new_items),
      })}`;
    case "record_stock_in":
      return `${name}|${canonicalJson({
        item: itemIdentity(db, args.item),
        qty: keyNumber(args.qty),
        unit: typeof args.unit === "string" ? unitKey(args.unit) : undefined,
        unit_price_paise: keyNumber(args.unit_price_paise),
      })}`;
    case "adjust_stock":
      return `${name}|${canonicalJson({
        item: itemIdentity(db, args.item),
        delta_qty: keyNumber(args.delta_qty),
        reason: typeof args.reason === "string" ? normalizeKeyText(args.reason) : undefined,
      })}`;
    case "set_item_price":
      return `${name}|${canonicalJson({
        item: itemIdentity(db, args.item),
        unit_price_paise: keyNumber(args.unit_price_paise),
      })}`;
    case "clear_stock":
      return `${name}|${canonicalJson({
        reason: typeof args.reason === "string" ? normalizeKeyText(args.reason) : undefined,
      })}`;
    default:
      return `${name}|${canonicalJson(args)}`;
  }
}

function executeTool(db: DatabaseSync, name: string, rawArgs: string, transcript: string): WriteOutcome {
  if (Object.hasOwn(WRITE_TOOLS, name)) {
    const key = writeDedupeKey(db, name, rawArgs);
    const now = Date.now();
    const cached = recentWrites.get(key);
    if (cached !== undefined) {
      if (now - cached.at < IDEMPOTENCY_WINDOW_MS) return { confirmation: cached.confirmation, duplicate: true };
      recentWrites.delete(key);
    }
    const confirmation = runTool(db, name, rawArgs, transcript);
    if (confirmation !== FALLBACK_CONFIRMATION) {
      recentWrites.set(key, { at: now, confirmation });
      pruneWrites(now);
    }
    return { confirmation, duplicate: false };
  }
  return { confirmation: runTool(db, name, rawArgs, transcript), duplicate: false };
}

export async function handleUtterance(
  db: DatabaseSync,
  apiKey: string,
  audio: Buffer,
  requestedLanguage?: string | null,
): Promise<VoiceResult> {
  const sttStart = performance.now();
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "utterance.wav");
  form.append("model", STT_MODEL);
  form.append("mode", "codemix");
  const stt = (await sarvamFetch(apiKey, "/speech-to-text", { method: "POST", body: form })) as SttResponse;
  const sttMs = Math.round(performance.now() - sttStart);
  const languageCode = stt.language_code ?? null;
  const transcript = stt.transcript.trim();
  let responseLanguage = resolveResponseLanguage(transcript, languageCode, requestedLanguage ?? null, stickyLanguage);
  // A short confirmation can come back in the wrong script; answer it in the
  // language the confirmation prompt was spoken in.
  const pendingActive = pending !== null && Date.now() - pending.createdAt < PENDING_WINDOW_MS;
  if (
    pendingActive &&
    (requestedLanguage ?? null) === null &&
    stickyLanguage !== null &&
    isResponseLanguage(stickyLanguage) &&
    (isConfirmYes(transcript) || isConfirmNo(transcript))
  ) {
    responseLanguage = stickyLanguage;
  }
  if (transcript !== "") stickyLanguage = responseLanguage;

  let confirmation = FALLBACK_CONFIRMATION;
  let tool: ToolMeta | null = null;
  let intent: string | null = null;
  let duplicate = false;
  let chatMs = 0;
  let dbMs = 0;

  const execute = (name: string, rawArgs: string): string => {
    const dbStart = performance.now();
    const outcome = executeTool(db, name, rawArgs, transcript);
    dbMs = Math.round(performance.now() - dbStart);
    duplicate = outcome.duplicate;
    return outcome.confirmation;
  };

  if (transcript !== "") {
    if (pending !== null && Date.now() - pending.createdAt >= PENDING_WINDOW_MS) pending = null;

    let handled = false;

    if (pending !== null) {
      if (isConfirmYes(transcript)) {
        const confirmed = pending;
        pending = null;
        tool = { name: confirmed.name, arguments: confirmed.rawArgs };
        confirmation = execute(confirmed.name, confirmed.rawArgs);
        handled = true;
      } else if (isConfirmNo(transcript)) {
        pending = null;
        confirmation = "Cancelled.";
        handled = true;
      } else {
        pending = null;
      }
    }

    if (!handled) {
      const route = await classifyIntent(apiKey, transcript);
      intent = route.intent;
      if (route.intent === "summary") {
        tool = { name: "get_daily_summary", arguments: "{}" };
        const dbStart = performance.now();
        confirmation = runTool(db, "get_daily_summary", "{}", transcript);
        dbMs = Math.round(performance.now() - dbStart);
      } else if (route.intent !== "chatter") {
        const chatStart = performance.now();
        const messages: { role: string; content: string }[] = [
          { role: "system", content: SYSTEM_PROMPT },
        ];
        const recent = lastEntryContext(db);
        if (recent !== null) {
          const itemsText = recent.items === "" ? "none" : recent.items;
          messages.push({
            role: "system",
            content: `Most recent entry: customer ${recent.customer ?? "none"}, kind ${recent.kind}, amount ${rupees(recent.amountPaise)}, items ${itemsText}. If the utterance refers to the previous bill (for example "in that", "isme", "usme", or "also add") and does not name a customer, use this recent customer. If more items are added to that bill, call add_credit_entry with the recent customer and only the new items; call correct_last_entry only when the earlier entry was wrong. Never put a whole utterance or a sentence into customer; it must be a person's name.`,
          });
        }
        messages.push({ role: "user", content: transcript });
        const body = JSON.stringify({
          model: CHAT_MODEL,
          temperature: 0.2,
          max_tokens: 400,
          tool_choice: "auto",
          parallel_tool_calls: false,
          tools: TOOLS,
          messages,
        });
        const chat = (await sarvamFetch(apiKey, "/v2/chat/completions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        })) as ChatResponse;
        chatMs = Math.round(performance.now() - chatStart);
        const call = chat.choices[0]?.message.tool_calls?.[0];
        if (call !== undefined) {
          tool = { name: call.function.name, arguments: call.function.arguments };
          if (call.function.name === "clear_stock") {
            const stockCount = getStock(db).length;
            if (stockCount === 0) {
              confirmation = "Stock is already empty.";
            } else {
              pending = { kind: "clear_stock", name: call.function.name, rawArgs: call.function.arguments, createdAt: Date.now() };
              confirmation = `This will set all ${stockCount} items in stock to 0. Say yes to clear or no to cancel.`;
            }
          } else {
            const newCustomer = newCustomerName(db, call.function.name, call.function.arguments);
            if (newCustomer !== null) {
              pending = { kind: "new_customer", name: call.function.name, rawArgs: call.function.arguments, createdAt: Date.now() };
              confirmation = `${newCustomer} is a new customer. Say yes to add them, or no to cancel.`;
            } else {
              confirmation = execute(call.function.name, call.function.arguments);
            }
          }
        }
      }
    }
  }

  const ttsStart = performance.now();
  const speech = await synthesize(apiKey, confirmation, responseLanguage);
  const ttsMs = Math.round(performance.now() - ttsStart);

  return {
    transcript,
    language_code: responseLanguage,
    stt_language_code: languageCode,
    intent,
    tool,
    confirmation,
    audio_base64: speech.audioBase64,
    ...(duplicate ? { duplicate: true } : {}),
    timings: { stt_ms: sttMs, chat_ms: chatMs, db_ms: dbMs, tts_ms: ttsMs },
  };
}
