// Synthetic-voice evaluation: every utterance is rendered with the pipeline's text-to-speech
// helper and fed back through the full voice handler. Audio is clean synthetic speech, not a
// human microphone in a noisy shop, so latencies and accuracy are a best-case baseline.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { addCreditEntry, customerKey, findCustomerByName, findItemStock, openDb, seedIfEmpty } from "../src/db.ts";
import { handleUtterance, resetConversationState, type VoiceResult } from "../src/agent.ts";
import { tts } from "../src/voice.ts";

const REPORT_PATH = join(import.meta.dirname, "..", "docs", "eval-report.md");

const WRITE_TOOLS: Record<string, true> = {
  add_credit_entry: true,
  record_payment: true,
  correct_last_entry: true,
  record_stock_in: true,
  adjust_stock: true,
};

const CUSTOMER_TOOLS: Record<string, true> = {
  add_credit_entry: true,
  record_payment: true,
  correct_last_entry: true,
};

interface Expect {
  tool: string | null;
  customer?: string;
  totalPaise?: number;
  paidPaise?: number;
  amountPaise?: number;
  items?: Record<string, number>;
  balanceCustomer?: string;
  balancePaise?: number;
  confirmationContains?: string;
  namesField?: { field: "customers" | "items"; values: string[] };
  stockItem?: string;
  stockQty?: number;
  stockUnit?: string;
  unitPricePaise?: number;
  latestEntry?: { amountPaise?: number; paidPaise?: number; items?: Record<string, number> };
}

interface EvalCase {
  id: number;
  lang: string;
  ttsLang?: string;
  category: string;
  text: string;
  before?: string[];
  setup?: (db: DatabaseSync) => void;
  expect: Expect;
}

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

// A paid-in-full sale creates the customer row with zero outstanding balance.
function ensureCustomer(db: DatabaseSync, name: string): void {
  addCreditEntry(db, {
    customer: name,
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
    totalPaise: 5500,
    paidPaise: 5500,
    rawUtterance: "eval setup: existing customer",
  });
}

function setupCredit(db: DatabaseSync, customer: string, totalPaise: number): void {
  addCreditEntry(db, {
    customer,
    items: [{ name: "Flour", qty: 2, unit: "kg" }],
    totalPaise,
    paidPaise: 0,
    rawUtterance: "eval setup: credit entry",
  });
}

function setupPayment(db: DatabaseSync, customer: string, amountPaise: number): void {
  const row = db.prepare("SELECT id FROM customers WHERE name_norm = ?").get(norm(customer)) as { id: number } | undefined;
  if (!row) throw new Error(`setup customer missing: ${customer}`);
  db.prepare("INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance) VALUES (?, 'payment', ?, 0, ?)").run(
    row.id,
    amountPaise,
    "eval setup: payment",
  );
}

function balanceOf(db: DatabaseSync, customer: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN e.kind = 'credit' THEN e.amount_paise - e.paid_paise
                                WHEN e.kind = 'payment' THEN -e.amount_paise
                                ELSE 0 END), 0) AS balance_paise
         FROM entries e
         JOIN customers c ON c.id = e.customer_id
        WHERE e.status = 'active' AND c.name_norm = ?`,
    )
    .get(norm(customer)) as { balance_paise: number } | undefined;
  return row?.balance_paise ?? 0;
}

const CASES: EvalCase[] = [
  {
    id: 1,
    lang: "hi-IN",
    category: "credit_with_price",
    text: "रमेश के खाते में 2 किलो आटा लिख दो, 84 रुपये",
    setup: (db) => ensureCustomer(db, "रमेश"),
    expect: { tool: "add_credit_entry", customer: "रमेश", totalPaise: 8400, paidPaise: 0, items: { Flour: 2 } },
  },
  {
    id: 2,
    lang: "hi-IN",
    category: "credit_without_price",
    text: "सुनीता के खाते में 1 लीटर तेल लिख दो",
    setup: (db) => ensureCustomer(db, "सुनीता"),
    expect: { tool: "add_credit_entry", customer: "सुनीता", paidPaise: 0, items: { Oil: 1 }, confirmationContains: "₹140" },
  },
  {
    id: 3,
    lang: "hi-IN",
    category: "partial_payment",
    text: "रमेश के खाते में 2 किलो आटा, 84 रुपये, 50 रुपये कैश दिए",
    setup: (db) => ensureCustomer(db, "रमेश"),
    expect: { tool: "add_credit_entry", customer: "रमेश", totalPaise: 8400, paidPaise: 5000, items: { Flour: 2 } },
  },
  {
    id: 4,
    lang: "hi-IN",
    category: "udhaar_customer",
    text: "रमेश का कितना उधार बाकी है?",
    expect: { tool: "get_udhaar" },
  },
  {
    id: 5,
    lang: "hi-IN",
    category: "daily_summary",
    text: "आज का हिसाब बताओ",
    expect: { tool: "get_daily_summary" },
  },
  {
    id: 6,
    lang: "en-IN",
    category: "credit_with_price",
    text: "Add 2 kg Sugar to Ramesh's khata for 90 rupees.",
    setup: (db) => ensureCustomer(db, "Ramesh"),
    expect: { tool: "add_credit_entry", customer: "Ramesh", totalPaise: 9000, paidPaise: 0, items: { Sugar: 2 } },
  },
  {
    id: 7,
    lang: "en-IN",
    category: "correction_credit",
    text: "Ramesh's last entry total is wrong. Set the total to 150 rupees.",
    setup: (db) => {
      setupCredit(db, "Ramesh", 18000);
    },
    expect: { tool: "correct_last_entry", balanceCustomer: "Ramesh", balancePaise: 15000 },
  },
  {
    id: 8,
    lang: "en-IN",
    category: "correction_payment",
    text: "Sunita's last payment is wrong. Set the payment amount to 20 rupees.",
    setup: (db) => {
      setupCredit(db, "Sunita", 10000);
      setupPayment(db, "Sunita", 4000);
    },
    expect: { tool: "correct_last_entry", balanceCustomer: "Sunita", balancePaise: 8000 },
  },
  {
    id: 9,
    lang: "en-IN",
    category: "stock_in_new",
    text: "Add 24 bottles of Cold Coffee to stock at 30 rupees per bottle.",
    expect: { tool: "record_stock_in", stockItem: "Cold Coffee", stockQty: 24, stockUnit: "bottle", unitPricePaise: 3000 },
  },
  {
    id: 10,
    lang: "en-IN",
    category: "unknown_product",
    text: "Add 2 kilos of Maggi to Ramesh's khata for 100 rupees.",
    setup: (db) => ensureCustomer(db, "Ramesh"),
    expect: {
      tool: "add_credit_entry",
      customer: "Ramesh",
      totalPaise: 10000,
      paidPaise: 0,
      items: { Maggi: 2 },
      confirmationContains: "not in your catalog",
    },
  },
  {
    id: 11,
    lang: "en-IN",
    category: "chatter",
    text: "Good morning, how are you today?",
    expect: { tool: null },
  },
  {
    id: 12,
    lang: "ta-IN",
    category: "credit_with_price",
    text: "ரமேஷ் கணக்கில் 2 கிலோ Sugar போடுங்கள், 90 ரூபாய்.",
    setup: (db) => ensureCustomer(db, "Ramesh"),
    expect: { tool: "add_credit_entry", customer: "Ramesh", totalPaise: 9000, paidPaise: 0, items: { Sugar: 2 } },
  },
  {
    id: 13,
    lang: "ta-IN",
    category: "credit_without_price",
    text: "சுனிதா கணக்கில் 1 லிட்டர் Oil போடுங்கள்.",
    setup: (db) => ensureCustomer(db, "Sunita"),
    expect: { tool: "add_credit_entry", customer: "Sunita", paidPaise: 0, items: { Oil: 1 }, confirmationContains: "₹140" },
  },
  {
    id: 14,
    lang: "ta-IN",
    category: "udhaar_total",
    text: "மொத்த udhaar எவ்வளவு?",
    expect: { tool: "get_udhaar" },
  },
  {
    id: 15,
    lang: "ta-IN",
    category: "payment",
    text: "ரமேஷ் 50 ரூபாய் udhaar payment செய்தார்.",
    setup: (db) => ensureCustomer(db, "Ramesh"),
    expect: { tool: "record_payment", amountPaise: 5000 },
  },
  {
    id: 16,
    lang: "ta-IN",
    category: "stock_query_item",
    text: "Sugar stock எவ்வளவு உள்ளது?",
    expect: { tool: "get_stock" },
  },
  {
    id: 17,
    lang: "te-IN",
    category: "credit_with_price",
    text: "రమేష్ ఖాతాలో 2 కిలో Rice వేయండి, 110 రూపాయలు.",
    setup: (db) => ensureCustomer(db, "Ramesh"),
    expect: { tool: "add_credit_entry", customer: "Ramesh", totalPaise: 11000, paidPaise: 0, items: { Rice: 2 } },
  },
  {
    id: 18,
    lang: "te-IN",
    category: "customer_ledger",
    text: "సునీత customer ledger చూపించండి.",
    expect: { tool: "get_customer_ledger" },
  },
  {
    id: 19,
    lang: "te-IN",
    category: "stock_in_existing",
    text: "Stock లో 10 కిలో Flour చేర్చండి, ఒక కిలో 42 రూపాయలు.",
    expect: { tool: "record_stock_in", stockItem: "Flour", stockQty: 30, stockUnit: "kg", unitPricePaise: 4200 },
  },
  {
    id: 20,
    lang: "te-IN",
    category: "adjust_stock",
    text: "Sugar stock నుండి 2 కిలో తగ్గించండి, పాడైంది.",
    expect: { tool: "adjust_stock", stockItem: "Sugar", stockQty: 13, stockUnit: "kg" },
  },
  {
    id: 21,
    lang: "te-IN",
    category: "stock_query_all",
    text: "మొత్తం stock చూపించండి.",
    expect: { tool: "get_stock" },
  },
  {
    id: 22,
    lang: "bn-IN",
    category: "credit_with_price",
    text: "রমেশের খাতায় 2 কেজি Flour লিখুন, 84 টাকা।",
    setup: (db) => ensureCustomer(db, "রমেশ"),
    expect: { tool: "add_credit_entry", customer: "রমেশ", totalPaise: 8400, paidPaise: 0, items: { Flour: 2 } },
  },
  {
    id: 23,
    lang: "bn-IN",
    category: "credit_without_price",
    text: "সুনিতার খাতায় 1 কেজি Sugar লিখুন।",
    setup: (db) => ensureCustomer(db, "সুনিতা"),
    expect: { tool: "add_credit_entry", customer: "সুনিতা", paidPaise: 0, items: { Sugar: 1 }, confirmationContains: "₹45" },
  },
  {
    id: 24,
    lang: "bn-IN",
    category: "multi_item",
    text: "রমেশের খাতায় 2 কেজি Flour এবং 1 লিটার Oil লিখুন, 224 টাকা।",
    setup: (db) => ensureCustomer(db, "রমেশ"),
    expect: {
      tool: "add_credit_entry",
      customer: "রমেশ",
      totalPaise: 22400,
      paidPaise: 0,
      items: { Flour: 2, Oil: 1 },
    },
  },
  {
    id: 25,
    lang: "bn-IN",
    category: "daily_summary",
    text: "আজকের হিসাব বলুন।",
    expect: { tool: "get_daily_summary" },
  },
  {
    id: 26,
    lang: "bn-IN",
    category: "payment",
    text: "রমেশ udhaar হিসেবে 50 টাকা payment করেছেন।",
    setup: (db) => ensureCustomer(db, "রমেশ"),
    expect: { tool: "record_payment", amountPaise: 5000 },
  },
  {
    id: 27,
    lang: "mr-IN",
    category: "credit_with_price",
    text: "रमेशच्या खात्यात 2 किलो Sugar लिहा, 90 रुपये.",
    setup: (db) => ensureCustomer(db, "रमेश"),
    expect: { tool: "add_credit_entry", customer: "रमेश", totalPaise: 9000, paidPaise: 0, items: { Sugar: 2 } },
  },
  {
    id: 28,
    lang: "mr-IN",
    category: "credit_without_price",
    text: "सुनीताच्या खात्यात 1 लिटर Oil लिहा.",
    setup: (db) => ensureCustomer(db, "सुनीता"),
    expect: { tool: "add_credit_entry", customer: "सुनीता", paidPaise: 0, items: { Oil: 1 }, confirmationContains: "₹140" },
  },
  {
    id: 29,
    lang: "mr-IN",
    category: "new_customer_confirmation",
    text: "निखिलच्या खात्यात 1 किलो Sugar लिहा, 45 रुपये.",
    expect: {
      tool: "add_credit_entry",
      customer: "निखिल",
      totalPaise: 4500,
      paidPaise: 0,
      items: { Sugar: 1 },
      confirmationContains: "new customer",
    },
  },
  {
    id: 30,
    lang: "mr-IN",
    category: "udhaar_customer",
    text: "रमेशचा किती udhaar बाकी आहे?",
    expect: { tool: "get_udhaar" },
  },
  {
    id: 31,
    lang: "hi-IN",
    category: "multi_udhaar_query",
    text: "रमेश और सुनीता का कितना उधार बाकी है?",
    setup: (db) => {
      setupCredit(db, "Ramesh", 18000);
      setupCredit(db, "Sunita", 9000);
    },
    expect: {
      tool: "get_udhaar",
      namesField: { field: "customers", values: ["Ramesh", "Sunita"] },
      confirmationContains: "₹270",
    },
  },
  {
    id: 32,
    lang: "hi-IN",
    category: "multi_stock_query",
    text: "आटा और तेल कितना बचा है?",
    expect: {
      tool: "get_stock",
      namesField: { field: "items", values: ["Flour", "Oil"] },
      confirmationContains: "Flour 20 kg, Oil 12 litre left.",
    },
  },
  {
    id: 33,
    lang: "hi-IN",
    category: "payment_correction",
    text: "नहीं, रमेश ने 100 नहीं 80 रुपये दिए थे।",
    setup: (db) => {
      ensureCustomer(db, "Ramesh");
      setupCredit(db, "Ramesh", 18000);
      setupPayment(db, "Ramesh", 10000);
    },
    expect: {
      tool: "correct_last_entry",
      balanceCustomer: "Ramesh",
      balancePaise: 10000,
      amountPaise: 8000,
      confirmationContains: "payment corrected to ₹80",
    },
  },
  {
    id: 34,
    lang: "en-IN",
    category: "A1_stock_in_price_unit",
    text: "Add 1 quintal of Rice to stock at 55 rupees per kg.",
    expect: { tool: "record_stock_in", stockItem: "Rice", stockQty: 125, stockUnit: "kg", unitPricePaise: 5500 },
  },
  {
    id: 35,
    lang: "hi-IN",
    category: "A2_first_name_query",
    text: "Ramesh aur Sunita ka kitna udhaar baki hai?",
    setup: (db) => {
      setupCredit(db, "Ramesh Kumar", 10000);
      setupCredit(db, "Sunita Sharma", 5000);
    },
    expect: {
      tool: "get_udhaar",
      namesField: { field: "customers", values: ["Ramesh", "Sunita"] },
      confirmationContains: "₹150",
    },
  },
  {
    id: 36,
    lang: "hi-IN",
    category: "A4_item_correction",
    text: "Ramesh ke bill mein rice 2 kilo nahi 1 kilo karo.",
    setup: (db) => {
      ensureCustomer(db, "Ramesh");
      addCreditEntry(db, {
        customer: "Ramesh",
        items: [
          { name: "Rice", qty: 2, unit: "kg" },
          { name: "Oil", qty: 1, unit: "litre" },
        ],
        totalPaise: 25000,
        paidPaise: 0,
        rawUtterance: "eval setup: bill with rice and oil",
      });
    },
    expect: {
      tool: "correct_last_entry",
      balanceCustomer: "Ramesh",
      balancePaise: 19500,
      latestEntry: { amountPaise: 19500, paidPaise: 0, items: { Rice: 1, Oil: 1 } },
      confirmationContains: "₹195",
    },
  },
  {
    id: 37,
    lang: "hi-IN",
    category: "A6_natural_yes",
    text: "haan kar do",
    before: ["निखिल के खाते में 1 किलो चीनी लिख दो, 45 रुपये"],
    expect: {
      tool: "add_credit_entry",
      customer: "निखिल",
      totalPaise: 4500,
      paidPaise: 0,
      items: { Sugar: 1 },
      confirmationContains: "₹45 added",
    },
  },
  {
    id: 38,
    lang: "hi-IN",
    category: "cash_sale_no_price",
    text: "1 किलो चावल कैश में ले लो",
    expect: {
      tool: "add_credit_entry",
      latestEntry: { amountPaise: 5500, paidPaise: 5500, items: { Rice: 1 } },
      confirmationContains: "₹55 cash received",
    },
  },
  {
    id: 39,
    lang: "hi-IN",
    category: "borrow_itemless",
    text: "रमेश ने 10 रुपये उधार लिए",
    setup: (db) => ensureCustomer(db, "रमेश"),
    expect: {
      tool: "add_credit_entry",
      customer: "रमेश",
      totalPaise: 1000,
      paidPaise: 0,
      balanceCustomer: "रमेश",
      balancePaise: 1000,
      confirmationContains: "₹10",
    },
  },
  {
    id: 40,
    lang: "hi-IN",
    category: "repayment_direction",
    text: "रमेश ने 10 रुपये दिए",
    setup: (db) => {
      ensureCustomer(db, "रमेश");
      setupCredit(db, "रमेश", 5000);
    },
    expect: {
      tool: "record_payment",
      customer: "रमेश",
      amountPaise: 1000,
      balanceCustomer: "रमेश",
      balancePaise: 4000,
      confirmationContains: "₹10",
    },
  },
];

if (CASES.length !== 40) throw new Error(`expected 40 cases, found ${CASES.length}`);

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

interface CaseResult {
  id: number;
  lang: string;
  category: string;
  text: string;
  expectedTool: string;
  gotTool: string;
  toolOk: boolean;
  fieldsOk: boolean;
  fieldCell: string;
  details: string[];
  ms: number;
}

function parseToolArgs(raw: string | undefined): Record<string, unknown> | null {
  if (raw === undefined) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

function numberFrom(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function paiseFromRupees(value: unknown): number | null {
  const number = numberFrom(value);
  if (number === null) return null;
  const paise = Math.round(number * 100);
  return Math.abs(number * 100 - paise) > 1e-6 ? null : paise;
}

function itemMap(db: DatabaseSync, rawItems: unknown): Record<string, number> | null {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return null;
  const out: Record<string, number> = {};
  for (const entry of rawItems) {
    if (typeof entry !== "object" || entry === null) return null;
    const row = entry as Record<string, unknown>;
    if (typeof row.name !== "string" || row.name.trim() === "") return null;
    const qty = numberFrom(row.qty);
    if (qty === null || qty <= 0) return null;
    const resolved = findItemStock(db, row.name);
    const key = norm(resolved?.name ?? row.name);
    out[key] = (out[key] ?? 0) + qty;
  }
  return out;
}

function normalizeExpectedItems(items: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, qty] of Object.entries(items)) out[norm(name)] = qty;
  return out;
}

function mapsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return bKeys.every((key) => a[key] === b[key]);
}

function evaluateFields(db: DatabaseSync, c: EvalCase, result: VoiceResult): Check[] {
  const checks: Check[] = [];
  const args = parseToolArgs(result.tool?.arguments);
  const expect = c.expect;

  if (expect.customer !== undefined) {
    const got = args !== null && typeof args.customer === "string" ? args.customer : null;
    const toolName = result.tool?.name;
    const resolved =
      got !== null && toolName !== undefined && Object.hasOwn(CUSTOMER_TOOLS, toolName)
        ? (findCustomerByName(db, got)?.name ?? got)
        : got;
    checks.push({
      name: "customer",
      ok: resolved !== null && customerKey(expect.customer) === customerKey(resolved),
      detail: `customer got ${got ?? "missing"}${resolved !== null && resolved !== got ? ` (resolved ${resolved})` : ""}, expected ${expect.customer}`,
    });
  }

  if (expect.totalPaise !== undefined) {
    const got = args !== null ? paiseFromRupees(args.total_rupees) : null;
    checks.push({
      name: "total_rupees",
      ok: got === expect.totalPaise,
      detail: `total_rupees got ${args?.total_rupees === undefined ? "missing" : JSON.stringify(args.total_rupees)} (${got ?? "invalid"} paise), expected ${expect.totalPaise} paise`,
    });
  }

  if (expect.paidPaise !== undefined) {
    let got: number | null = null;
    if (args !== null) {
      const raw = args.paid_rupees;
      got = raw === undefined || raw === null ? 0 : paiseFromRupees(raw);
    }
    checks.push({
      name: "paid_rupees",
      ok: got === expect.paidPaise,
      detail: `paid_rupees got ${got === null ? "missing" : String(got)} paise, expected ${expect.paidPaise} paise`,
    });
  }

  if (expect.amountPaise !== undefined) {
    let got: number | null = null;
    if (args !== null) {
      const raw =
        result.tool?.name === "correct_last_entry"
          ? (args.new_amount_rupees ?? args.new_paid_rupees)
          : args.amount_rupees;
      got = paiseFromRupees(raw);
    }
    checks.push({
      name: "amount_rupees",
      ok: got === expect.amountPaise,
      detail: `amount_rupees got ${got === null ? "missing" : String(got)} paise, expected ${expect.amountPaise} paise`,
    });
  }

  if (expect.items !== undefined) {
    const got = args !== null ? itemMap(db, args.items) : null;
    const expected = normalizeExpectedItems(expect.items);
    checks.push({
      name: "items",
      ok: got !== null && mapsEqual(got, expected),
      detail: `items got ${got === null ? "missing" : JSON.stringify(got)}, expected ${JSON.stringify(expected)}`,
    });
  }

  if (expect.namesField !== undefined) {
    const { field, values } = expect.namesField;
    const raw = args !== null ? args[field] : undefined;
    const got =
      Array.isArray(raw) && raw.every((entry): entry is string => typeof entry === "string") ? raw : null;
    const resolve = (name: string): string => {
      const resolved = field === "customers" ? findCustomerByName(db, name)?.name : findItemStock(db, name)?.name;
      return norm(resolved ?? name);
    };
    const gotSet = got !== null ? new Set(got.map(resolve)) : null;
    const expectedSet = new Set(values.map(resolve));
    const ok =
      gotSet !== null && gotSet.size === expectedSet.size && [...expectedSet].every((name) => gotSet.has(name));
    checks.push({
      name: field,
      ok,
      detail: `${field} got ${got === null ? "missing" : JSON.stringify(got)}, expected ${JSON.stringify(values)}`,
    });
  }

  if (expect.balancePaise !== undefined) {
    const customer = expect.balanceCustomer;
    if (customer === undefined) throw new Error(`case ${c.id}: balancePaise requires balanceCustomer`);
    const got = balanceOf(db, customer);
    checks.push({
      name: "balance_paise",
      ok: got === expect.balancePaise,
      detail: `balance_paise got ${got}, expected ${expect.balancePaise}`,
    });
  }

  if (expect.confirmationContains !== undefined) {
    const ok = result.confirmation.toLowerCase().includes(expect.confirmationContains.toLowerCase());
    checks.push({
      name: "confirmation",
      ok,
      detail: `confirmation expected to contain "${expect.confirmationContains}", got "${result.confirmation}"`,
    });
  }

  if (expect.stockItem !== undefined) {
    const stock = findItemStock(db, expect.stockItem);
    checks.push({
      name: "stock_item",
      ok: stock !== null && norm(stock.name) === norm(expect.stockItem),
      detail: `stock item got ${stock?.name ?? "missing"}, expected ${expect.stockItem}`,
    });
    if (stock !== null) {
      if (expect.stockQty !== undefined) {
        checks.push({
          name: "stock_qty",
          ok: stock.qty === expect.stockQty,
          detail: `stock qty got ${stock.qty}, expected ${expect.stockQty}`,
        });
      }
      if (expect.stockUnit !== undefined) {
        checks.push({
          name: "stock_unit",
          ok: stock.unit === expect.stockUnit,
          detail: `stock unit got ${stock.unit}, expected ${expect.stockUnit}`,
        });
      }
      if (expect.unitPricePaise !== undefined) {
        checks.push({
          name: "unit_price_paise",
          ok: stock.price_paise === expect.unitPricePaise,
          detail: `unit price got ${stock.price_paise}, expected ${expect.unitPricePaise}`,
        });
      }
    }
  }

  if (expect.latestEntry !== undefined) {
    const row = db
      .prepare("SELECT id, amount_paise, paid_paise FROM entries WHERE status = 'active' ORDER BY id DESC LIMIT 1")
      .get() as unknown as { id: number; amount_paise: number; paid_paise: number } | undefined;
    if (expect.latestEntry.amountPaise !== undefined) {
      checks.push({
        name: "entry_amount_paise",
        ok: row?.amount_paise === expect.latestEntry.amountPaise,
        detail: `latest entry amount got ${row?.amount_paise ?? "missing"}, expected ${expect.latestEntry.amountPaise}`,
      });
    }
    if (expect.latestEntry.paidPaise !== undefined) {
      checks.push({
        name: "entry_paid_paise",
        ok: row?.paid_paise === expect.latestEntry.paidPaise,
        detail: `latest entry paid got ${row?.paid_paise ?? "missing"}, expected ${expect.latestEntry.paidPaise}`,
      });
    }
    if (expect.latestEntry.items !== undefined) {
      let got: Record<string, number> | null = null;
      if (row !== undefined) {
        const itemRows = db
          .prepare(
            `SELECT i.name AS name, ei.qty AS qty
               FROM entry_items ei JOIN items i ON i.id = ei.item_id
              WHERE ei.entry_id = ?`,
          )
          .all(row.id) as unknown as { name: string; qty: number }[];
        got = {};
        for (const item of itemRows) got[norm(item.name)] = item.qty;
      }
      const expected = normalizeExpectedItems(expect.latestEntry.items);
      checks.push({
        name: "entry_items",
        ok: got !== null && mapsEqual(got, expected),
        detail: `latest entry items got ${got === null ? "missing" : JSON.stringify(got)}, expected ${JSON.stringify(expected)}`,
      });
    }
  }

  return checks;
}

function fieldCell(checks: Check[]): string {
  if (checks.length === 0) return "—";
  const failed = checks.filter((check) => !check.ok).map((check) => check.name);
  return failed.length === 0 ? "ok" : `fail: ${failed.join(", ")}`;
}

function shortText(text: string, max = 44): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const shortened = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  return shortened.replace(/\|/g, "\\|");
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function renderMarkdown(results: CaseResult[]): string {
  const toolOkCount = results.filter((result) => result.toolOk).length;
  const writeResults = results.filter((result) => Object.hasOwn(WRITE_TOOLS, result.expectedTool));
  const writeExact = writeResults.filter((result) => result.toolOk && result.fieldsOk).length;
  const sortedMs = results.map((result) => result.ms).sort((a, b) => a - b);
  const p50 = percentile(sortedMs, 50);
  const p95 = percentile(sortedMs, 95);

  const lines: string[] = [
    "# Evaluation report",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "Synthetic-voice evaluation: input audio was rendered by the pipeline's text-to-speech step, not recorded on a shop microphone. Latency is wall-clock milliseconds around the full utterance handler (speech-to-text, decisions gate, chat tool call, SQLite, translation, voice output).",
    "",
    "| # | lang | text | expected tool | got tool | fields ok | ms |",
    "|---:|---|---|---|---|---|---:|",
  ];

  for (const result of results) {
    lines.push(
      `| ${result.id} | ${result.lang} | ${shortText(result.text)} | ${result.expectedTool} | ${result.gotTool} | ${result.fieldCell} | ${result.ms} |`,
    );
  }

  lines.push(
    "",
    `Tool accuracy: ${toolOkCount}/${results.length}`,
    `Write-field exact match: ${writeExact}/${writeResults.length}`,
    `Latency: p50 ${p50} ms, p95 ${p95} ms`,
  );

  const failures = results.filter((result) => !result.toolOk || !result.fieldsOk);
  if (failures.length > 0) {
    lines.push("", "## Failures", "");
    for (const result of failures) {
      lines.push(
        `- #${result.id} ${result.category} (${result.lang}): expected tool ${result.expectedTool}, got ${result.gotTool}; ${result.details.join(" | ") || "no field checks"}`,
      );
    }
  }

  lines.push("");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const apiKey = process.env.SARVAM_API_KEY;
  if (apiKey === undefined || apiKey.trim() === "") {
    console.error("SARVAM_API_KEY is required (set it in .env or the environment).");
    process.exitCode = 1;
    return;
  }

  const results: CaseResult[] = [];

  for (const c of CASES) {
    const db = openDb(":memory:");
    try {
      seedIfEmpty(db);
      c.setup?.(db);
      resetConversationState();
      const sessionId = `eval-${c.id}`;
      for (const earlier of c.before ?? []) {
        const earlierRendered = await tts(apiKey, earlier, c.ttsLang ?? c.lang);
        const earlierAudio = Buffer.from(earlierRendered.audioBase64, "base64");
        await handleUtterance(db, apiKey, earlierAudio, null, sessionId);
      }
      const rendered = await tts(apiKey, c.text, c.ttsLang ?? c.lang);
      const audio = Buffer.from(rendered.audioBase64, "base64");
      const start = performance.now();
      const result = await handleUtterance(db, apiKey, audio, null, sessionId);
      const ms = Math.round(performance.now() - start);

      const checks = evaluateFields(db, c, result);
      const expectedTool = c.expect.tool ?? "none";
      const gotTool = result.tool?.name ?? "none";
      const fieldsOk = checks.every((check) => check.ok);
      results.push({
        id: c.id,
        lang: c.lang,
        category: c.category,
        text: c.text,
        expectedTool,
        gotTool,
        toolOk: gotTool === expectedTool,
        fieldsOk,
        fieldCell: fieldCell(checks),
        details: checks.filter((check) => !check.ok).map((check) => check.detail),
        ms,
      });
    } finally {
      db.close();
    }
  }

  const markdown = renderMarkdown(results);
  console.log(markdown);

  if (process.argv.includes("--write")) {
    mkdirSync(dirname(REPORT_PATH), { recursive: true });
    writeFileSync(REPORT_PATH, markdown, "utf8");
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
