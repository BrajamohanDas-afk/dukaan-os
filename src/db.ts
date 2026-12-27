import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Sanscript from "@indic-transliteration/sanscript";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL UNIQUE,
  unit TEXT NOT NULL,
  price_paise INTEGER NOT NULL,
  stock_qty REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER REFERENCES customers(id),
  kind TEXT NOT NULL CHECK (kind IN ('credit', 'payment', 'cash_sale')),
  amount_paise INTEGER NOT NULL,
  paid_paise INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  raw_utterance TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'corrected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reverses_entry_id INTEGER REFERENCES entries(id)
);

CREATE TABLE IF NOT EXISTS entry_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price_paise INTEGER
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES items(id),
  delta_qty REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export const DB_PATH: string = process.env.DUKAAN_DB_PATH ?? "data/dukaan.db";

export interface LedgerCustomer {
  name: string;
  balance_paise: number;
}

export interface StockRow {
  name: string;
  unit: string;
  qty: number;
  price_paise: number;
}

export interface EntryItemRow {
  name: string;
  qty: number;
  unit: string;
}

export interface RecentEntry {
  id: number;
  customer: string | null;
  kind: string;
  amount_paise: number;
  paid_paise: number;
  status: string;
  created_at: string;
  note: string;
  reverses_entry_id: number | null;
  reversed_amount_paise: number | null;
  items: EntryItemRow[];
}

export interface LedgerSummary {
  pending_paise: number;
  customers_count: number;
  pending_customers_count: number;
  entries_today: number;
  pending_change_today_paise: number;
  last_entry_at: string | null;
}

export interface LedgerSnapshot {
  customers: LedgerCustomer[];
  stock: StockRow[];
  entries: RecentEntry[];
  summary: LedgerSummary;
}

export function openDb(path: string): DatabaseSync {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  const entryColumns = db.prepare("PRAGMA table_info(entries)").all() as unknown as { name: string }[];
  if (!entryColumns.some((column) => column.name === "reverses_entry_id")) {
    db.exec("ALTER TABLE entries ADD COLUMN reverses_entry_id INTEGER REFERENCES entries(id)");
  }
  return db;
}

const IST_OFFSET_MS = 330 * 60_000;

export function istDayKey(nowMs = Date.now()): string {
  const shifted = new Date(nowMs + IST_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

function istDayRange(nowMs: number): { start: string; end: string } {
  const shifted = new Date(nowMs + IST_OFFSET_MS);
  const startMs = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - IST_OFFSET_MS;
  const format = (ms: number): string => {
    const date = new Date(ms);
    const pad = (value: number): string => String(value).padStart(2, "0");
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  };
  return { start: format(startMs), end: format(startMs + 24 * 60 * 60_000) };
}

function positivePendingTotal(rows: { balance_paise: number }[]): number {
  let total = 0;
  for (const row of rows) if (row.balance_paise > 0) total += row.balance_paise;
  return total;
}

export function ledgerSnapshot(db: DatabaseSync, nowMs = Date.now()): LedgerSnapshot {
  const customers = db
    .prepare(
      `SELECT c.name AS name,
              COALESCE(SUM(CASE WHEN e.kind = 'credit' THEN e.amount_paise - e.paid_paise
                                WHEN e.kind = 'payment' THEN -e.amount_paise
                                ELSE 0 END), 0) AS balance_paise
         FROM customers c
         LEFT JOIN entries e ON e.customer_id = c.id AND e.status = 'active'
        GROUP BY c.id
        ORDER BY balance_paise DESC, c.name ASC`,
    )
    .all() as unknown as LedgerCustomer[];

  const stock = db
    .prepare(
      `SELECT name, unit, stock_qty AS qty, price_paise
         FROM items
        ORDER BY name ASC`,
    )
    .all() as unknown as StockRow[];

  const entryRows = db
    .prepare(
      `SELECT e.id AS id,
              c.name AS customer,
              e.kind AS kind,
              e.amount_paise AS amount_paise,
              e.paid_paise AS paid_paise,
              e.status AS status,
              e.created_at AS created_at,
              e.note AS note,
              e.reverses_entry_id AS reverses_entry_id,
              original.amount_paise AS reversed_amount_paise
         FROM entries e
         LEFT JOIN customers c ON c.id = e.customer_id
         LEFT JOIN entries original ON original.id = e.reverses_entry_id
        ORDER BY e.id DESC
        LIMIT 15`,
    )
    .all() as unknown as {
    id: number;
    customer: string | null;
    kind: string;
    amount_paise: number;
    paid_paise: number;
    status: string;
    created_at: string;
    note: string;
    reverses_entry_id: number | null;
    reversed_amount_paise: number | null;
  }[];

  const itemRows = db
    .prepare(
      `SELECT ei.entry_id AS entry_id,
              i.name AS name,
              ei.qty AS qty,
              ei.unit AS unit
         FROM entry_items ei
         JOIN items i ON i.id = ei.item_id
         JOIN (SELECT id FROM entries ORDER BY id DESC LIMIT 15) recent ON recent.id = ei.entry_id
        ORDER BY ei.id ASC`,
    )
    .all() as unknown as { entry_id: number; name: string; qty: number; unit: string }[];

  const itemsByEntry = new Map<number, EntryItemRow[]>();
  for (const row of itemRows) {
    const item: EntryItemRow = { name: row.name, qty: row.qty, unit: row.unit };
    const list = itemsByEntry.get(row.entry_id);
    if (list) list.push(item);
    else itemsByEntry.set(row.entry_id, [item]);
  }

  const entries: RecentEntry[] = entryRows.map((row) => ({
    id: row.id,
    customer: row.customer,
    kind: row.kind,
    amount_paise: row.amount_paise,
    paid_paise: row.paid_paise,
    status: row.status,
    created_at: row.created_at,
    note: row.note,
    reverses_entry_id: row.reverses_entry_id,
    reversed_amount_paise: row.reversed_amount_paise,
    items: itemsByEntry.get(row.id) ?? [],
  }));

  const pendingCustomers = customers.filter((row) => row.balance_paise > 0);
  const pendingPaise = positivePendingTotal(customers);
  const range = istDayRange(nowMs);

  const today = db
    .prepare(
      `SELECT COUNT(*) AS entries_today,
              COALESCE(SUM(CASE
                WHEN kind = 'credit' THEN amount_paise - paid_paise
                WHEN kind = 'payment' THEN -amount_paise
                ELSE 0 END), 0) AS pending_change_today_paise
         FROM entries
        WHERE status = 'active' AND created_at >= ? AND created_at < ?`,
    )
    .get(range.start, range.end) as unknown as { entries_today: number; pending_change_today_paise: number };

  const lastEntry = db.prepare("SELECT MAX(created_at) AS last_entry_at FROM entries").get() as unknown as {
    last_entry_at: string | null;
  };

  const summary: LedgerSummary = {
    pending_paise: pendingPaise,
    customers_count: customers.length,
    pending_customers_count: pendingCustomers.length,
    entries_today: today.entries_today,
    pending_change_today_paise: today.pending_change_today_paise,
    last_entry_at: lastEntry.last_entry_at,
  };

  return { customers, stock, entries, summary };
}

const ITEM_ALIASES: Record<string, string> = {
  "आटा": "Flour",
  aata: "Flour",
  atta: "Flour",
  "gehun ka atta": "Flour",
  "गेहूं का आटा": "Flour",
  "गेहूँ का आटा": "Flour",
  floor: "Flour",
  "கோதுமை மாவு": "Flour",
  "மாவு": "Flour",
  "పిండి": "Flour",
  "గోధుమ పిండి": "Flour",
  "আটা": "Flour",
  "લોટ": "Flour",
  "ಹಿಟ್ಟು": "Flour",
  "മാവ്": "Flour",
  "पीठ": "Flour",
  "ਆਟਾ": "Flour",
  "ଅଟା": "Flour",
  "तेल": "Oil",
  tel: "Oil",
  oil: "Oil",
  "எண்ணெய்": "Oil",
  "నూనె": "Oil",
  "তেল": "Oil",
  "તેલ": "Oil",
  "ಎಣ್ಣೆ": "Oil",
  "എണ്ണ": "Oil",
  "ਤੇਲ": "Oil",
  "ତେଲ": "Oil",
  "चीनी": "Sugar",
  cheeni: "Sugar",
  chini: "Sugar",
  sugar: "Sugar",
  suger: "Sugar",
  "சர்க்கரை": "Sugar",
  "చక్కెర": "Sugar",
  "పంచదార": "Sugar",
  "চিনি": "Sugar",
  "ખાંડ": "Sugar",
  "ಸಕ್ಕರೆ": "Sugar",
  "പഞ്ചസാര": "Sugar",
  "साखर": "Sugar",
  "ਖੰਡ": "Sugar",
  "ਸ਼ੱਕਰ": "Sugar",
  "ଚିନି": "Sugar",
  "चाय पत्ती": "Tea",
  chai: "Tea",
  "chai patti": "Tea",
  tea: "Tea",
  "चाय": "Tea",
  "தேநீர்": "Tea",
  "டீ": "Tea",
  "టీ": "Tea",
  "চা": "Tea",
  "ચા": "Tea",
  "ಟೀ": "Tea",
  "ചായ": "Tea",
  "चहा": "Tea",
  "ਚਾਹ": "Tea",
  "ଚା": "Tea",
  "दाल": "Dal",
  dal: "Dal",
  daal: "Dal",
  "பருப்பு": "Dal",
  "పప్పు": "Dal",
  "ডাল": "Dal",
  "દાળ": "Dal",
  "ಬೇಳೆ": "Dal",
  "പരിപ്പ്": "Dal",
  "डाळ": "Dal",
  "ਦਾਲ": "Dal",
  "ଡାଲି": "Dal",
  "चावल": "Rice",
  chawal: "Rice",
  rice: "Rice",
  rise: "Rice",
  "அரிசி": "Rice",
  "బియ్యం": "Rice",
  "চাল": "Rice",
  "ચોખા": "Rice",
  "ಅಕ್ಕಿ": "Rice",
  "അരി": "Rice",
  "तांदूळ": "Rice",
  "ਚੌਲ": "Rice",
  "ଚାଉଳ": "Rice",
};

const SEED_ITEMS: { name: string; unit: string; pricePaise: number; qty: number }[] = [
  { name: "Flour", unit: "kg", pricePaise: 4200, qty: 20 },
  { name: "Oil", unit: "litre", pricePaise: 14000, qty: 12 },
  { name: "Sugar", unit: "kg", pricePaise: 4500, qty: 15 },
  { name: "Tea", unit: "pack", pricePaise: 15000, qty: 10 },
  { name: "Dal", unit: "kg", pricePaise: 12000, qty: 10 },
  { name: "Rice", unit: "kg", pricePaise: 5500, qty: 25 },
];

export interface ItemInput {
  name: string;
  qty: number;
  unit: string;
}

export interface CreditEntryInput {
  customer?: string;
  newCustomer?: boolean;
  items: ItemInput[];
  totalPaise: number;
  paidPaise: number;
  rawUtterance: string;
}

export interface CreditEntryResult {
  entryId: number;
  customer: string;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
}

export interface PaymentResult {
  entryId: number;
  customer: string;
  amountPaise: number;
  balancePaise: number;
}

export interface UdhaarResult {
  totalPaise: number;
  rows: LedgerCustomer[];
}

export interface UdhaarNameRow {
  name: string;
  balancePaise: number;
  found: boolean;
}

export interface UdhaarNamesResult {
  totalPaise: number;
  rows: UdhaarNameRow[];
}

export interface StockNameRow {
  name: string;
  stock: StockRow | null;
}

export interface CustomerRow {
  id: number;
  name: string;
}

export interface StockResult {
  name: string;
  unit: string;
  qty: number;
  pricePaise: number;
}

export interface StockInInput {
  item: string;
  qty: number;
  unit: string;
  unitPricePaise: number | null;
  priceUnit?: string;
  rawUtterance: string;
}

export interface CorrectEntryInput {
  customer?: string;
  newTotalPaise?: number;
  newPaidPaise?: number;
  newItems?: ItemInput[];
  removeItems?: string[];
  newAmountPaise?: number;
  rawUtterance: string;
}

export interface CorrectEntryResult {
  originalEntryId: number;
  newEntryId: number;
  customer: string;
  kind: "credit" | "cash_sale" | "payment";
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
}

export interface LedgerEntryDetail {
  id: number;
  customer: string | null;
  kind: string;
  amountPaise: number;
  paidPaise: number;
  status: string;
  date: string;
  items: EntryItemRow[];
}

export interface CustomerLedgerResult {
  name: string;
  balancePaise: number;
  entries: (Omit<LedgerEntryDetail, "customer"> & { customer?: string | null })[];
}

export interface RecentEntriesOptions {
  customer?: string;
  item?: string;
  today?: boolean;
  limit?: number;
  nowMs?: number;
}

export interface DailySummary {
  entries: number;
  udhaarPaise: number;
  cashPaise: number;
  paymentsPaise: number;
}

export interface LastEntryContext {
  customer: string | null;
  kind: string;
  amountPaise: number;
  items: string;
}

interface ItemRow {
  id: number;
  name: string;
  name_norm: string;
  unit: string;
  price_paise: number;
  stock_qty: number;
}

function normName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

type UnitDimension = "mass" | "volume" | "count";

interface UnitSpec {
  dimension: UnitDimension;
  factor: number;
  phrase?: boolean;
  family?: string;
  storage?: string;
}

const UNIT_SPECS: Record<string, UnitSpec> = {
  kg: { dimension: "mass", factor: 1 },
  kgs: { dimension: "mass", factor: 1 },
  kilo: { dimension: "mass", factor: 1 },
  kilos: { dimension: "mass", factor: 1 },
  kilogram: { dimension: "mass", factor: 1 },
  kilograms: { dimension: "mass", factor: 1 },
  quintal: { dimension: "mass", factor: 100 },
  quintals: { dimension: "mass", factor: 100 },
  g: { dimension: "mass", factor: 0.001 },
  gm: { dimension: "mass", factor: 0.001 },
  gms: { dimension: "mass", factor: 0.001 },
  gram: { dimension: "mass", factor: 0.001 },
  grams: { dimension: "mass", factor: 0.001 },
  paav: { dimension: "mass", factor: 0.25 },
  pav: { dimension: "mass", factor: 0.25 },
  "aadha kilo": { dimension: "mass", factor: 0.5, phrase: true },
  "adha kilo": { dimension: "mass", factor: 0.5, phrase: true },
  "aadha kg": { dimension: "mass", factor: 0.5, phrase: true },
  "adha kg": { dimension: "mass", factor: 0.5, phrase: true },
  "half kg": { dimension: "mass", factor: 0.5, phrase: true },
  "half kilo": { dimension: "mass", factor: 0.5, phrase: true },
  "aadha": { dimension: "mass", factor: 0.5, phrase: true },
  "dedh kilo": { dimension: "mass", factor: 1.5, phrase: true },
  "dedh kg": { dimension: "mass", factor: 1.5, phrase: true },
  "dedh": { dimension: "mass", factor: 1.5, phrase: true },
  "dhai kilo": { dimension: "mass", factor: 2.5, phrase: true },
  "dhai kg": { dimension: "mass", factor: 2.5, phrase: true },
  "dhai": { dimension: "mass", factor: 2.5, phrase: true },
  "sawa kilo": { dimension: "mass", factor: 1.25, phrase: true },
  "sawa kg": { dimension: "mass", factor: 1.25, phrase: true },
  pao: { dimension: "mass", factor: 0.25 },
  "ग्राम": { dimension: "mass", factor: 0.001 },
  "किलो": { dimension: "mass", factor: 1 },
  "किलोग्राम": { dimension: "mass", factor: 1 },
  "पाव": { dimension: "mass", factor: 0.25 },
  "आधा किलो": { dimension: "mass", factor: 0.5, phrase: true },
  "डेढ़ किलो": { dimension: "mass", factor: 1.5, phrase: true },
  "डेढ किलो": { dimension: "mass", factor: 1.5, phrase: true },
  "ढाई किलो": { dimension: "mass", factor: 2.5, phrase: true },
  "दर्जन": { dimension: "count", factor: 12 },
  "aadha litre": { dimension: "volume", factor: 0.5, phrase: true },
  "adha litre": { dimension: "volume", factor: 0.5, phrase: true },
  "aadha liter": { dimension: "volume", factor: 0.5, phrase: true },
  "half litre": { dimension: "volume", factor: 0.5, phrase: true },
  "half liter": { dimension: "volume", factor: 0.5, phrase: true },
  "aadha l": { dimension: "volume", factor: 0.5, phrase: true },
  "dedh litre": { dimension: "volume", factor: 1.5, phrase: true },
  "dedh liter": { dimension: "volume", factor: 1.5, phrase: true },
  "dedh l": { dimension: "volume", factor: 1.5, phrase: true },
  "dhai litre": { dimension: "volume", factor: 2.5, phrase: true },
  "dhai liter": { dimension: "volume", factor: 2.5, phrase: true },
  "sawa litre": { dimension: "volume", factor: 1.25, phrase: true },
  "sawa liter": { dimension: "volume", factor: 1.25, phrase: true },
  "आधा लीटर": { dimension: "volume", factor: 0.5, phrase: true },
  "डेढ़ लीटर": { dimension: "volume", factor: 1.5, phrase: true },
  "डेढ लीटर": { dimension: "volume", factor: 1.5, phrase: true },
  "ढाई लीटर": { dimension: "volume", factor: 2.5, phrase: true },
  "लीटर": { dimension: "volume", factor: 1 },
  "मिलीलीटर": { dimension: "volume", factor: 0.001 },
  l: { dimension: "volume", factor: 1 },
  lt: { dimension: "volume", factor: 1 },
  liter: { dimension: "volume", factor: 1 },
  litre: { dimension: "volume", factor: 1 },
  liters: { dimension: "volume", factor: 1 },
  litres: { dimension: "volume", factor: 1 },
  ml: { dimension: "volume", factor: 0.001 },
  milliliter: { dimension: "volume", factor: 0.001 },
  millilitre: { dimension: "volume", factor: 0.001 },
  milliliters: { dimension: "volume", factor: 0.001 },
  millilitres: { dimension: "volume", factor: 0.001 },
  pc: { dimension: "count", factor: 1 },
  pcs: { dimension: "count", factor: 1 },
  piece: { dimension: "count", factor: 1 },
  pieces: { dimension: "count", factor: 1 },
  nos: { dimension: "count", factor: 1 },
  no: { dimension: "count", factor: 1 },
  unit: { dimension: "count", factor: 1 },
  units: { dimension: "count", factor: 1 },
  pack: { dimension: "count", factor: 1 },
  packs: { dimension: "count", factor: 1 },
  packet: { dimension: "count", factor: 1 },
  packets: { dimension: "count", factor: 1 },
  pkt: { dimension: "count", factor: 1 },
  pkts: { dimension: "count", factor: 1 },
  dozen: { dimension: "count", factor: 12 },
  dz: { dimension: "count", factor: 12 },
  "aadha dozen": { dimension: "count", factor: 6, phrase: true },
  bottle: { dimension: "count", factor: 1, family: "bottle", storage: "bottle" },
  bottles: { dimension: "count", factor: 1, family: "bottle", storage: "bottle" },
  box: { dimension: "count", factor: 1, family: "box", storage: "box" },
  boxes: { dimension: "count", factor: 1, family: "box", storage: "box" },
  bag: { dimension: "count", factor: 1, family: "bag", storage: "bag" },
  bags: { dimension: "count", factor: 1, family: "bag", storage: "bag" },
};

function roundQty(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

export function convertQty(qty: number, fromUnit: string, toUnit: string): number | null {
  const from = normName(fromUnit);
  const to = normName(toUnit);
  if (from === to) return qty;
  const fromSpec = UNIT_SPECS[from];
  const toSpec = UNIT_SPECS[to];
  if (fromSpec === undefined || toSpec === undefined) return null;
  if (fromSpec.dimension !== toSpec.dimension) return null;
  if ((fromSpec.family ?? null) !== (toSpec.family ?? null)) return null;
  let factor = fromSpec.factor;
  if (fromSpec.phrase === true) {
    if (Math.abs(qty - fromSpec.factor) < 1e-9) {
      // Model already converted the phrase to its base quantity (1.5 with "dedh kilo").
      factor = 1;
    } else if (from === "aadha dozen" && qty === 0.5) {
      // "0.5" with the phrase "aadha dozen" means half a dozen, six pieces.
      factor = 12;
    }
  }
  return roundQty((qty * factor) / toSpec.factor);
}

interface IndicScriptRange {
  start: number;
  end: number;
  scheme: string;
}

const INDIC_SCRIPT_RANGES: IndicScriptRange[] = [
  { start: 0x0900, end: 0x097f, scheme: "devanagari" },
  { start: 0x0980, end: 0x09ff, scheme: "bengali" },
  { start: 0x0a00, end: 0x0a7f, scheme: "gurmukhi" },
  { start: 0x0a80, end: 0x0aff, scheme: "gujarati" },
  { start: 0x0b00, end: 0x0b7f, scheme: "oriya" },
  { start: 0x0b80, end: 0x0bff, scheme: "tamil" },
  { start: 0x0c00, end: 0x0c7f, scheme: "telugu" },
  { start: 0x0c80, end: 0x0cff, scheme: "kannada" },
  { start: 0x0d00, end: 0x0d7f, scheme: "malayalam" },
];

function scriptSchemeFor(codePoint: number): string | undefined {
  const match = INDIC_SCRIPT_RANGES.find((range) => codePoint >= range.start && codePoint <= range.end);
  return match?.scheme;
}

const IAST_FOLD: Record<string, string> = {
  "ā": "a",
  "ī": "i",
  "ū": "u",
  "ē": "e",
  "ō": "o",
  "ś": "sh",
  "ṣ": "sh",
  "ṭ": "t",
  "ḍ": "d",
  "ṇ": "n",
  "ṅ": "n",
  "ñ": "n",
  "ṉ": "n",
  "ṛ": "r",
  "ṝ": "r",
  "ḷ": "l",
  "ṃ": "m",
  "ḥ": "h",
};

function foldIast(word: string): string {
  const withoutFinalSchwa = word.endsWith("a") ? word.slice(0, -1) : word;
  let out = withoutFinalSchwa;
  for (const [from, to] of Object.entries(IAST_FOLD)) {
    out = out.split(from).join(to);
  }
  return out.normalize("NFD").replace(/\p{M}/gu, "");
}

export function customerKey(name: string): string {
  let out = "";
  let run = "";
  let runScheme: string | undefined;
  const flush = (): void => {
    if (run !== "" && runScheme !== undefined) {
      out += foldIast(Sanscript.t(run, runScheme, "iast"));
    }
    run = "";
    runScheme = undefined;
  };
  for (const ch of name) {
    const codePoint = ch.codePointAt(0);
    const scheme = codePoint === undefined ? undefined : scriptSchemeFor(codePoint);
    if (scheme !== undefined) {
      if (runScheme !== undefined && runScheme !== scheme) flush();
      run += ch;
      runScheme = scheme;
      continue;
    }
    flush();
    if (/[A-Za-z0-9]/.test(ch)) out += ch;
  }
  flush();
  return out.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function phoneticKey(key: string): string {
  return key
    .replace(/ph/g, "f")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/ee/g, "i")
    .replace(/oo/g, "u")
    .replace(/aa/g, "a")
    .replace(/w/g, "v")
    .replace(/(.)\1+/g, "$1")
    .replace(/a$/, "")
    .replace(/c/g, "s");
}

export function seedIfEmpty(db: DatabaseSync): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM items").get() as { n: number };
  if (count.n > 0) return;
  const insert = db.prepare("INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES (?, ?, ?, ?, ?)");
  for (const item of SEED_ITEMS) {
    insert.run(item.name, normName(item.name), item.unit, item.pricePaise, item.qty);
  }
}

export function isPristineDb(db: DatabaseSync): boolean {
  const counts = db
    .prepare("SELECT (SELECT COUNT(*) FROM customers) AS customers, (SELECT COUNT(*) FROM entries) AS entries, (SELECT COUNT(*) FROM stock_movements) AS movements")
    .get() as unknown as { customers: number; entries: number; movements: number };
  if (counts.customers > 0 || counts.entries > 0 || counts.movements > 0) return false;
  const items = db.prepare("SELECT name, name_norm, unit, price_paise, stock_qty FROM items ORDER BY id ASC").all() as unknown as {
    name: string;
    name_norm: string;
    unit: string;
    price_paise: number;
    stock_qty: number;
  }[];
  if (items.length === 0) return true;
  if (items.length !== SEED_ITEMS.length) return false;
  return SEED_ITEMS.every((seed, index) => {
    const row = items[index];
    return (
      row !== undefined &&
      row.name === seed.name &&
      row.name_norm === normName(seed.name) &&
      row.unit === seed.unit &&
      row.price_paise === seed.pricePaise &&
      row.stock_qty === seed.qty
    );
  });
}

export type CustomerMatch =
  | { kind: "none" }
  | { kind: "exact"; customer: CustomerRow }
  | { kind: "prefix"; customer: CustomerRow }
  | { kind: "phonetic"; customer: CustomerRow }
  | { kind: "multiple"; customers: CustomerRow[] };

const HONORIFIC_WORDS = new Set(["bhai", "ji", "bhaiya", "didi", "भाई", "जी", "भैया", "दीदी"]);

function isHonorificWord(word: string): boolean {
  const cleaned = word.trim().replace(/[^\p{L}\p{M}]/gu, "");
  if (cleaned === "") return false;
  if (HONORIFIC_WORDS.has(cleaned)) return true;
  return ["bhai", "ji", "bhaiya", "didi"].includes(customerKey(cleaned));
}

export function stripCustomerHonorifics(name: string): string {
  const words = name.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return name.trim();
  const kept = words.filter((word) => !isHonorificWord(word));
  return kept.length > 0 ? kept.join(" ") : words.join(" ");
}

function customerWordKeys(name: string): string[] {
  return stripCustomerHonorifics(name)
    .trim()
    .split(/\s+/)
    .map((part) => customerKey(part))
    .filter((key) => key !== "");
}

function nameStartsWithWords(savedName: string, spokenWords: string[]): boolean {
  const savedWords = customerWordKeys(savedName);
  if (spokenWords.length === 0 || savedWords.length < spokenWords.length) return false;
  for (let index = 0; index < spokenWords.length; index += 1) {
    if (savedWords[index] !== spokenWords[index]) return false;
  }
  return true;
}

export function matchCustomers(db: DatabaseSync, name: string): CustomerMatch {
  const rows = db.prepare("SELECT id, name FROM customers ORDER BY id ASC").all() as unknown as CustomerRow[];
  const cleanedName = stripCustomerHonorifics(name);
  const key = customerKey(cleanedName);
  if (key === "") {
    const plain = normName(cleanedName);
    if (plain === "") return { kind: "none" };
    const exactPlain = rows.filter((row) => normName(stripCustomerHonorifics(row.name)) === plain);
    if (exactPlain.length === 1) return { kind: "exact", customer: exactPlain[0]! };
    if (exactPlain.length > 1) return { kind: "multiple", customers: exactPlain };
    return { kind: "none" };
  }
  const exact = rows.filter((row) => customerKey(stripCustomerHonorifics(row.name)) === key);
  if (exact.length === 1) return { kind: "exact", customer: exact[0]! };
  if (exact.length > 1) return { kind: "multiple", customers: exact };
  const spokenWords = customerWordKeys(cleanedName);
  const prefixMatches = rows.filter((row) => nameStartsWithWords(row.name, spokenWords));
  if (prefixMatches.length === 1) return { kind: "prefix", customer: prefixMatches[0]! };
  if (prefixMatches.length > 1) return { kind: "multiple", customers: prefixMatches };
  const phonetic = phoneticKey(key);
  if (phonetic === "") return { kind: "none" };
  const soundMatches = rows.filter(
    (row) => phoneticKey(customerKey(stripCustomerHonorifics(row.name))) === phonetic,
  );
  if (soundMatches.length === 1) return { kind: "phonetic", customer: soundMatches[0]! };
  if (soundMatches.length > 1) return { kind: "multiple", customers: soundMatches };
  return { kind: "none" };
}

function findCustomer(db: DatabaseSync, name: string): CustomerRow | undefined {
  const match = matchCustomers(db, name);
  if (match.kind === "exact" || match.kind === "prefix" || match.kind === "phonetic") return match.customer;
  return undefined;
}

export function findCustomerByName(db: DatabaseSync, name: string): CustomerRow | null {
  return findCustomer(db, name) ?? null;
}

function findOrCreateCustomer(db: DatabaseSync, name: string, forceNew = false): CustomerRow {
  const clean = name.trim();
  if (!forceNew) {
    const match = matchCustomers(db, clean);
    if (match.kind === "exact" || match.kind === "prefix") return match.customer;
    if (match.kind === "multiple") {
      throw new Error("customer_ambiguous:" + match.customers.map((row) => row.name).join("|"));
    }
    if (match.kind === "phonetic") {
      throw new Error("customer_phonetic:" + match.customer.name + "|" + clean);
    }
  } else {
    const cleanedName = stripCustomerHonorifics(clean);
    const key = customerKey(cleanedName);
    const rows = db.prepare("SELECT id, name FROM customers ORDER BY id ASC").all() as unknown as CustomerRow[];
    const exact = rows.find((row) => {
      const cleanedRow = stripCustomerHonorifics(row.name);
      return (key !== "" && customerKey(cleanedRow) === key) || normName(cleanedRow) === normName(cleanedName);
    });
    if (exact) return exact;
  }
  const info = db.prepare("INSERT INTO customers (name, name_norm) VALUES (?, ?)").run(clean, normName(clean));
  return { id: Number(info.lastInsertRowid), name: clean };
}

const ITEM_NOISE_WORDS = new Set<string>([
  ...Object.keys(UNIT_SPECS),
  "packet", "packets", "pack", "packs", "pkt", "pkts", "pouch", "pouches",
  "ka", "ki", "ke", "ko", "of", "the",
  "पैकेट", "पैकेट्स", "पैक", "पाउच", "पुड़िया", "थैली",
  "का", "की", "के", "को",
]);

function isItemNoiseToken(token: string): boolean {
  const normalized = token.toLowerCase();
  if (ITEM_NOISE_WORDS.has(normalized)) return true;
  return /^[\p{Nd}]+(?:\.\d+)?(?:\p{L}+)?$/u.test(token);
}

export function cleanItemName(name: string): string {
  const tokens = name.trim().split(/\s+/).filter((token) => token !== "");
  const kept = tokens
    .map((token) => token.replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, ""))
    .filter((token) => token !== "" && !isItemNoiseToken(token));
  return kept.length > 0 ? kept.join(" ") : name.trim();
}

function itemScriptKey(name: string): string {
  const cleaned = cleanItemName(name);
  const key = customerKey(cleaned) || normName(cleaned);
  return key.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function itemConsonants(key: string): string {
  return key
    .replace(/[aeiou]/g, "")
    .replace(/(.)\1+/g, "$1");
}

function itemConsonantsMatch(a: string, b: string): boolean {
  const ka = itemScriptKey(a);
  const kb = itemScriptKey(b);
  if (ka === "" || kb === "") return false;
  if (ka === kb) return true;
  const ca = itemConsonants(ka);
  const cb = itemConsonants(kb);
  return ca.length >= 2 && ca === cb;
}

function itemNamesSimilar(a: string, b: string): boolean {
  if (itemConsonantsMatch(a, b)) return true;
  const ka = itemScriptKey(a);
  const kb = itemScriptKey(b);
  if (ka === "" || kb === "") return false;
  if (ka.length < 3 || kb.length < 3 || ka[0] !== kb[0] || Math.abs(ka.length - kb.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < ka.length && j < kb.length) {
    if (ka[i] === kb[j]) {
      i += 1;
      j += 1;
      continue;
    }
    edits += 1;
    if (edits > 1) return false;
    if (ka.length > kb.length) i += 1;
    else if (kb.length > ka.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }
  if (i < ka.length || j < kb.length) edits += 1;
  return edits <= 1;
}

function findExactItem(all: ItemRow[], query: string): ItemRow | undefined {
  const normalized = normName(query);
  if (normalized === "") return undefined;
  const alias = ITEM_ALIASES[normalized];
  const candidates: string[] = [normName(alias ?? query), normalized];
  if (alias !== undefined) {
    for (const [key, value] of Object.entries(ITEM_ALIASES)) {
      if (value === alias && !candidates.includes(normName(key))) candidates.push(normName(key));
    }
  }
  for (const target of candidates) {
    const exact = all.find((row) => row.name_norm === target);
    if (exact) return exact;
  }
  return undefined;
}

function findItem(db: DatabaseSync, name: string): ItemRow | undefined {
  const n = normName(name);
  if (n === "") return undefined;
  const all = db.prepare("SELECT * FROM items").all() as unknown as ItemRow[];
  const rawExact = findExactItem(all, name);
  if (rawExact !== undefined) return rawExact;
  const cleaned = cleanItemName(name);
  if (normName(cleaned) !== n) {
    const cleanedExact = findExactItem(all, cleaned);
    if (cleanedExact !== undefined) return cleanedExact;
  }
  const inputKey = itemScriptKey(name);
  if (inputKey === "") return undefined;
  const scriptMatches = all.filter((row) => itemScriptKey(row.name) === inputKey);
  if (scriptMatches.length === 1) return scriptMatches[0];
  return undefined;
}

function itemQty(row: ItemRow, qty: number, unit: string): number {
  const converted = convertQty(qty, unit, row.unit);
  if (converted === null) throw new Error(`unit_mismatch:${row.name}:${row.unit}:${unit}`);
  return converted;
}

function itemAliasNames(row: ItemRow): string[] {
  const names = [row.name];
  const target = ITEM_ALIASES[normName(row.name)] ?? row.name;
  for (const [key, value] of Object.entries(ITEM_ALIASES)) {
    if (value === target && !names.includes(key)) names.push(key);
  }
  return names;
}

export function suggestCatalogItem(db: DatabaseSync, name: string): string | null {
  const all = db.prepare("SELECT * FROM items").all() as unknown as ItemRow[];
  const tokens = normName(cleanItemName(name)).split(/\s+/).filter((token) => token !== "");
  for (const token of tokens) {
    if (token.length < 2) continue;
    const exact = findExactItem(all, token);
    if (exact !== undefined) return exact.name;
  }
  for (const token of tokens) {
    if (token.length < 2) continue;
    const consonantMatches = all.filter((row) =>
      itemAliasNames(row).some((candidate) => itemConsonantsMatch(token, candidate)),
    );
    if (consonantMatches.length === 1) return consonantMatches[0]!.name;
    const similar = all.filter((row) => itemAliasNames(row).some((candidate) => itemNamesSimilar(token, candidate)));
    if (similar.length === 1) return similar[0]!.name;
  }
  return null;
}

export type ItemLookup =
  | { kind: "match"; name: string }
  | { kind: "suggestion"; name: string }
  | { kind: "none" };

export function lookupItem(db: DatabaseSync, name: string): ItemLookup {
  const row = findItem(db, name);
  if (row !== undefined) return { kind: "match", name: row.name };
  const suggested = suggestCatalogItem(db, name);
  if (suggested !== null) return { kind: "suggestion", name: suggested };
  return { kind: "none" };
}


function customerBalance(db: DatabaseSync, customerId: number): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN kind = 'credit' THEN amount_paise - paid_paise
                                WHEN kind = 'payment' THEN -amount_paise
                                ELSE 0 END), 0) AS balance_paise
         FROM entries WHERE customer_id = ? AND status = 'active'`,
    )
    .get(customerId) as { balance_paise: number };
  return row.balance_paise;
}

export function addCreditEntry(db: DatabaseSync, input: CreditEntryInput): CreditEntryResult {
  if (!Number.isInteger(input.totalPaise) || input.totalPaise <= 0) throw new Error("bad_args");
  if (!Number.isInteger(input.paidPaise) || input.paidPaise < 0 || input.paidPaise > input.totalPaise) {
    throw new Error("bad_args");
  }
  const customerName = input.customer?.trim() ?? "";
  const fullyPaid = input.totalPaise - input.paidPaise <= 0;
  if (customerName === "" && !fullyPaid) throw new Error("customer_required");
  db.exec("BEGIN");
  try {
    const customer = customerName === "" ? null : findOrCreateCustomer(db, customerName, input.newCustomer === true);
    const kind = fullyPaid ? "cash_sale" : "credit";
    const info = db
      .prepare("INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance) VALUES (?, ?, ?, ?, ?)")
      .run(customer?.id ?? null, kind, input.totalPaise, input.paidPaise, input.rawUtterance);
    const entryId = Number(info.lastInsertRowid);
    for (const item of input.items) {
      const row = findItem(db, item.name);
      if (!row) throw new Error("unknown_product:" + item.name);
      const qty = itemQty(row, item.qty, item.unit);
      if (row.stock_qty < qty) {
        throw new Error("insufficient_stock:" + row.name + ":" + row.stock_qty + ":" + row.unit);
      }
      db.prepare("INSERT INTO entry_items (entry_id, item_id, qty, unit, unit_price_paise) VALUES (?, ?, ?, ?, ?)").run(
        entryId,
        row.id,
        qty,
        row.unit,
        row.price_paise,
      );
      db.prepare("UPDATE items SET stock_qty = ROUND(stock_qty - ?, 6) WHERE id = ?").run(qty, row.id);
      db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(
        row.id,
        -qty,
        "sale: " + input.rawUtterance,
      );
    }
    db.exec("COMMIT");
    return {
      entryId,
      customer: customer?.name ?? "",
      totalPaise: input.totalPaise,
      paidPaise: input.paidPaise,
      balancePaise: customer === null ? 0 : customerBalance(db, customer.id),
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function recordPayment(
  db: DatabaseSync,
  customerName: string,
  amountPaise: number,
  rawUtterance: string,
  forceNew = false,
): PaymentResult {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new Error("zero_payment");
  db.exec("BEGIN");
  try {
    const customer = findOrCreateCustomer(db, customerName, forceNew);
    const info = db
      .prepare("INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance) VALUES (?, 'payment', ?, 0, ?)")
      .run(customer.id, amountPaise, rawUtterance);
    db.exec("COMMIT");
    return { entryId: Number(info.lastInsertRowid), customer: customer.name, amountPaise, balancePaise: customerBalance(db, customer.id) };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function getUdhaar(db: DatabaseSync, customer?: string): UdhaarResult {
  const rows = ledgerSnapshot(db).customers;
  if (customer === undefined) {
    return { totalPaise: positivePendingTotal(rows), rows };
  }
  const match = findCustomer(db, customer);
  const name = match?.name ?? customer.trim();
  const balance = match ? customerBalance(db, match.id) : 0;
  return { totalPaise: balance, rows: [{ name, balance_paise: balance }] };
}

export function getUdhaarFor(db: DatabaseSync, names: string[]): UdhaarNamesResult {
  const rows = names.map((raw): UdhaarNameRow => {
    const match = findCustomer(db, raw);
    if (!match) return { name: raw.trim(), balancePaise: 0, found: false };
    const balancePaise = customerBalance(db, match.id);
    return { name: match.name, balancePaise, found: true };
  });
  const totalPaise = rows.reduce((sum, row) => sum + Math.max(0, row.balancePaise), 0);
  return { totalPaise, rows };
}

export function catalogTotal(db: DatabaseSync, items: ItemInput[]): number | null {
  let total = 0;
  for (const item of items) {
    const row = findItem(db, item.name);
    if (!row || row.price_paise <= 0) return null;
    total += itemQty(row, item.qty, item.unit) * row.price_paise;
  }
  return Math.round(total);
}

export function getStock(db: DatabaseSync, item?: string): StockRow[] {
  if (item === undefined) {
    return ledgerSnapshot(db).stock;
  }
  const row = findItem(db, item);
  if (!row) return [];
  return [{ name: row.name, unit: row.unit, qty: row.stock_qty, price_paise: row.price_paise }];
}

export function getStockFor(db: DatabaseSync, names: string[]): StockNameRow[] {
  return names.map((raw) => {
    const row = findItem(db, raw);
    if (!row) return { name: raw.trim(), stock: null };
    return {
      name: row.name,
      stock: { name: row.name, unit: row.unit, qty: row.stock_qty, price_paise: row.price_paise },
    };
  });
}

export function findItemStock(db: DatabaseSync, name: string): StockRow | null {
  const row = findItem(db, name);
  if (!row) return null;
  return { name: row.name, unit: row.unit, qty: row.stock_qty, price_paise: row.price_paise };
}

interface ResolvedStockIn {
  existing: ItemRow | null;
  name: string;
  unit: string;
  addQty: number;
  newQty: number;
  pricePaise: number;
}

function storageUnitFor(spokenUnit: string): string {
  const spec = UNIT_SPECS[normName(spokenUnit)];
  if (spec === undefined) return spokenUnit.trim();
  if (spec.dimension === "mass") return "kg";
  if (spec.dimension === "volume") return "litre";
  if (spec.storage !== undefined) return spec.storage;
  return "piece";
}

function defaultPriceUnit(spokenUnit: string): string {
  const spec = UNIT_SPECS[normName(spokenUnit)];
  if (spec === undefined) return spokenUnit.trim();
  if (spec.dimension === "mass") return "kg";
  if (spec.dimension === "volume") return "litre";
  return spokenUnit.trim();
}

function pricePerItemUnit(name: string, pricePaise: number, priceUnit: string, itemUnit: string): number {
  const perPriceUnit = convertQty(1, priceUnit, itemUnit);
  if (perPriceUnit === null) throw new Error(`unit_mismatch:${name}:${itemUnit}:${priceUnit}`);
  if (perPriceUnit <= 0) throw new Error("bad_args");
  return Math.round(pricePaise / perPriceUnit);
}

function resolveStockIn(db: DatabaseSync, input: StockInInput): ResolvedStockIn {
  const existing = findItem(db, input.item);
  const spokenPrice = input.unitPricePaise !== null && input.unitPricePaise > 0 ? input.unitPricePaise : null;
  const priceUnit = input.priceUnit ?? defaultPriceUnit(input.unit);
  if (existing) {
    const qty = itemQty(existing, input.qty, input.unit);
    const price = spokenPrice === null ? existing.price_paise : pricePerItemUnit(existing.name, spokenPrice, priceUnit, existing.unit);
    return {
      existing,
      name: existing.name,
      unit: existing.unit,
      addQty: qty,
      newQty: roundQty(existing.stock_qty + qty),
      pricePaise: price,
    };
  }
  const clean = cleanItemName(input.item);
  const unit = storageUnitFor(input.unit);
  const qty = convertQty(input.qty, input.unit, unit);
  if (qty === null) throw new Error(`unit_mismatch:${clean}:${unit}:${input.unit}`);
  const price = spokenPrice === null ? 0 : pricePerItemUnit(clean, spokenPrice, priceUnit, unit);
  return { existing: null, name: clean, unit, addQty: roundQty(qty), newQty: roundQty(qty), pricePaise: price };
}

export function stockInPriceChange(
  db: DatabaseSync,
  input: StockInInput,
): { name: string; oldPaise: number; newPaise: number } | null {
  const resolved = resolveStockIn(db, input);
  if (resolved.existing === null) return null;
  const oldPaise = resolved.existing.price_paise;
  if (oldPaise <= 0 || resolved.pricePaise <= 0) return null;
  if (Math.abs(resolved.pricePaise - oldPaise) / oldPaise <= 0.5) return null;
  return { name: resolved.name, oldPaise, newPaise: resolved.pricePaise };
}

export function recordStockIn(db: DatabaseSync, input: StockInInput): StockResult {
  db.exec("BEGIN");
  try {
    const reason = "stock_in: " + input.rawUtterance;
    const resolved = resolveStockIn(db, input);
    if (resolved.existing) {
      db.prepare("UPDATE items SET stock_qty = ?, price_paise = ? WHERE id = ?").run(
        resolved.newQty,
        resolved.pricePaise,
        resolved.existing.id,
      );
      db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(
        resolved.existing.id,
        resolved.addQty,
        reason,
      );
    } else {
      const info = db
        .prepare("INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES (?, ?, ?, ?, ?)")
        .run(resolved.name, normName(resolved.name), resolved.unit, resolved.pricePaise, resolved.newQty);
      const itemId = Number(info.lastInsertRowid);
      db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(
        itemId,
        resolved.addQty,
        reason,
      );
    }
    db.exec("COMMIT");
    return { name: resolved.name, unit: resolved.unit, qty: resolved.newQty, pricePaise: resolved.pricePaise };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function adjustStock(db: DatabaseSync, item: string, deltaQty: number, reason: string, unit?: string): StockResult {
  db.exec("BEGIN");
  try {
    const row = findItem(db, item);
    if (!row) throw new Error("unknown_product:" + item);
    const delta = unit === undefined ? deltaQty : itemQty(row, deltaQty, unit);
    const newQty = roundQty(row.stock_qty + delta);
    if (newQty < 0) {
      throw new Error("negative_stock:" + row.name + ":" + row.stock_qty + ":" + row.unit);
    }
    db.prepare("UPDATE items SET stock_qty = ? WHERE id = ?").run(newQty, row.id);
    db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(row.id, delta, reason);
    db.exec("COMMIT");
    return { name: row.name, unit: row.unit, qty: newQty, pricePaise: row.price_paise };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function setItemPrice(db: DatabaseSync, item: string, unitPricePaise: number): StockResult {
  const row = findItem(db, item);
  if (!row) throw new Error("unknown_product:" + item);
  if (!Number.isInteger(unitPricePaise) || unitPricePaise <= 0) throw new Error("bad_args");
  db.prepare("UPDATE items SET price_paise = ? WHERE id = ?").run(unitPricePaise, row.id);
  return { name: row.name, unit: row.unit, qty: row.stock_qty, pricePaise: unitPricePaise };
}

export function clearStock(db: DatabaseSync, reason: string): { count: number } {
  db.exec("BEGIN");
  try {
    const rows = db.prepare("SELECT id, stock_qty FROM items ORDER BY id ASC").all() as unknown as {
      id: number;
      stock_qty: number;
    }[];
    const insertMovement = db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)");
    const zeroStock = db.prepare("UPDATE items SET stock_qty = 0 WHERE id = ?");
    for (const row of rows) {
      if (row.stock_qty !== 0) insertMovement.run(row.id, -row.stock_qty, reason);
      zeroStock.run(row.id);
    }
    db.exec("COMMIT");
    return { count: rows.length };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

interface EntryRow {
  id: number;
  customer_id: number | null;
  kind: "credit" | "payment" | "cash_sale";
  amount_paise: number;
  paid_paise: number;
  note: string;
  raw_utterance: string;
  status: "active" | "corrected";
  created_at: string;
  reverses_entry_id: number | null;
}

export interface VoidEntryPreview {
  entryId: number;
  customer: string;
  kind: string;
  amountPaise: number;
  paidPaise: number;
  items: EntryItemRow[];
}

export interface VoidEntryResult extends VoidEntryPreview {
  balancePaise: number;
}

function findLastActiveEntry(db: DatabaseSync, customer?: string): { entry: EntryRow; customerName: string; items: EntryItemRow[] } | null {
  let entry: EntryRow | undefined;
  if (customer !== undefined) {
    const matched = findCustomer(db, customer);
    if (!matched) return null;
    entry = db
      .prepare("SELECT * FROM entries WHERE status = 'active' AND customer_id = ? ORDER BY id DESC LIMIT 1")
      .get(matched.id) as EntryRow | undefined;
  } else {
    entry = db.prepare("SELECT * FROM entries WHERE status = 'active' ORDER BY id DESC LIMIT 1").get() as EntryRow | undefined;
  }
  if (entry === undefined) return null;
  const customerRow =
    entry.customer_id === null
      ? undefined
      : (db.prepare("SELECT id, name FROM customers WHERE id = ?").get(entry.customer_id) as CustomerRow | undefined);
  return { entry, customerName: customerRow?.name ?? "", items: entryItems(db, entry.id) };
}

export function previewLastEntryVoid(db: DatabaseSync, customer?: string): VoidEntryPreview | null {
  const found = findLastActiveEntry(db, customer);
  if (found === null) return null;
  return {
    entryId: found.entry.id,
    customer: found.customerName,
    kind: found.entry.kind,
    amountPaise: found.entry.amount_paise,
    paidPaise: found.entry.paid_paise,
    items: found.items,
  };
}

export function voidLastEntry(db: DatabaseSync, customer: string | undefined, rawUtterance: string): VoidEntryResult {
  db.exec("BEGIN");
  try {
    const found = findLastActiveEntry(db, customer);
    if (found === null) throw new Error("no_entry");
    const { entry, customerName, items } = found;
    db.prepare("UPDATE entries SET status = 'corrected' WHERE id = ?").run(entry.id);
    const stockRows = db
      .prepare("SELECT item_id AS item_id, qty AS qty FROM entry_items WHERE entry_id = ?")
      .all(entry.id) as unknown as { item_id: number; qty: number }[];
    for (const item of stockRows) {
      db.prepare("UPDATE items SET stock_qty = ROUND(stock_qty + ?, 6) WHERE id = ?").run(item.qty, item.item_id);
      db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(
        item.item_id,
        item.qty,
        "void: " + rawUtterance,
      );
    }
    const balancePaise = entry.customer_id === null ? 0 : customerBalance(db, entry.customer_id);
    db.exec("COMMIT");
    return {
      entryId: entry.id,
      customer: customerName,
      kind: entry.kind,
      amountPaise: entry.amount_paise,
      paidPaise: entry.paid_paise,
      items,
      balancePaise,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function correctLastEntry(db: DatabaseSync, input: CorrectEntryInput): CorrectEntryResult {
  let original: EntryRow | undefined;
  if (input.customer !== undefined) {
    const matched = findCustomer(db, input.customer);
    if (!matched) throw new Error("no_entry");
    original = db
      .prepare("SELECT * FROM entries WHERE status = 'active' AND customer_id = ? ORDER BY id DESC LIMIT 1")
      .get(matched.id) as EntryRow | undefined;
  } else {
    original = db
      .prepare("SELECT * FROM entries WHERE status = 'active' ORDER BY id DESC LIMIT 1")
      .get() as EntryRow | undefined;
  }
  if (!original) throw new Error("no_entry");

  db.exec("BEGIN");
  try {
    const customerRow =
      original.customer_id === null
        ? undefined
        : (db.prepare("SELECT id, name FROM customers WHERE id = ?").get(original.customer_id) as CustomerRow | undefined);
    const customerName = customerRow?.name ?? "";

    db.prepare("UPDATE entries SET status = 'corrected' WHERE id = ?").run(original.id);

    let newEntryId: number;
    let resultKind: "credit" | "cash_sale" | "payment";
    let resultTotal: number;
    let resultPaid: number;

    if (original.kind === "payment") {
      const amount = input.newAmountPaise ?? input.newPaidPaise ?? input.newTotalPaise ?? original.amount_paise;
      if (!Number.isInteger(amount) || amount <= 0) throw new Error("bad_args");
      if (amount === original.amount_paise) throw new Error("no_change");
      const info = db
        .prepare(
          "INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance, reverses_entry_id) VALUES (?, 'payment', ?, 0, ?, ?)",
        )
        .run(original.customer_id, amount, input.rawUtterance, original.id);
      newEntryId = Number(info.lastInsertRowid);
      resultKind = "payment";
      resultTotal = amount;
      resultPaid = 0;
    } else {
      const oldItems = db
        .prepare(
          `SELECT ei.item_id AS item_id,
                  ei.qty AS qty,
                  ei.unit AS unit,
                  ei.unit_price_paise AS unit_price_paise,
                  i.name AS name,
                  i.price_paise AS catalog_price
             FROM entry_items ei
             JOIN items i ON i.id = ei.item_id
            WHERE ei.entry_id = ?
            ORDER BY ei.id ASC`,
        )
        .all(original.id) as unknown as {
        item_id: number;
        qty: number;
        unit: string;
        unit_price_paise: number | null;
        name: string;
        catalog_price: number;
      }[];
      const oldQty = new Map<number, number>();
      const oldValue = new Map<number, number>();
      const oldUnitPrice = new Map<number, number>();
      for (const oldItem of oldItems) {
        const unitPrice = oldItem.unit_price_paise !== null ? oldItem.unit_price_paise : oldItem.catalog_price;
        oldQty.set(oldItem.item_id, (oldQty.get(oldItem.item_id) ?? 0) + oldItem.qty);
        oldValue.set(oldItem.item_id, (oldValue.get(oldItem.item_id) ?? 0) + oldItem.qty * unitPrice);
        oldUnitPrice.set(oldItem.item_id, unitPrice);
      }
      for (const [itemId, qty] of oldQty) {
        oldUnitPrice.set(itemId, oldQty.get(itemId)! > 0 ? Math.round((oldValue.get(itemId) ?? 0) / qty) : 0);
      }
      const effective = new Map<number, { row: ItemRow; qty: number; unitPricePaise: number }>();
      for (const [itemId, qty] of oldQty) {
        const row = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow | undefined;
        if (row === undefined) throw new Error("unknown_product:" + itemId);
        effective.set(itemId, { row, qty, unitPricePaise: oldUnitPrice.get(itemId) ?? row.price_paise });
      }
      const touchedIds = new Set<number>();
      for (const removeName of input.removeItems ?? []) {
        const row = findItem(db, removeName);
        if (!row) throw new Error("unknown_product:" + removeName);
        if (!effective.has(row.id)) throw new Error("item_not_in_entry:" + row.name);
        effective.delete(row.id);
        touchedIds.add(row.id);
      }
      for (const newItem of input.newItems ?? []) {
        const row = findItem(db, newItem.name);
        if (!row) throw new Error("unknown_product:" + newItem.name);
        const qty = itemQty(row, newItem.qty, newItem.unit);
        const existing = effective.get(row.id);
        effective.set(row.id, { row, qty, unitPricePaise: existing !== undefined ? existing.unitPricePaise : row.price_paise });
        touchedIds.add(row.id);
      }
      let delta = 0;
      for (const itemId of touchedIds) {
        const newLine = effective.get(itemId);
        const row =
          newLine?.row ?? (db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as unknown as ItemRow);
        const oldLineQty = oldQty.get(itemId) ?? 0;
        const oldPrice = oldUnitPrice.get(itemId) ?? row.price_paise;
        const newPrice = newLine !== undefined ? newLine.unitPricePaise : oldPrice;
        delta += Math.round((newLine?.qty ?? 0) * newPrice) - Math.round(oldLineQty * oldPrice);
      }
      let total: number;
      if (input.newTotalPaise !== undefined) {
        total = input.newTotalPaise;
      } else if (input.newItems !== undefined || input.removeItems !== undefined) {
        total = original.amount_paise + delta;
        if (total <= 0) throw new Error("total_required");
      } else {
        total = original.amount_paise;
      }
      const paid = input.newPaidPaise ?? (original.kind === "cash_sale" ? total : original.paid_paise);
      if (!Number.isInteger(total) || total <= 0) throw new Error("total_required");
      if (!Number.isInteger(paid) || paid < 0 || paid > total) {
        throw new Error(paid > total ? `paid_exceeds_total:${paid}:${total}` : "bad_args");
      }
      const kind = total - paid > 0 ? "credit" : "cash_sale";
      const itemsUnchanged =
        effective.size === oldQty.size && [...oldQty].every(([itemId, qty]) => effective.get(itemId)?.qty === qty);
      if (total === original.amount_paise && paid === original.paid_paise && kind === original.kind && itemsUnchanged) {
        throw new Error("no_change");
      }
      const info = db
        .prepare(
          "INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance, reverses_entry_id) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(original.customer_id, kind, total, paid, input.rawUtterance, original.id);
      newEntryId = Number(info.lastInsertRowid);
      const itemIds = new Set([...oldQty.keys(), ...effective.keys()]);
      for (const itemId of itemIds) {
        const row = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as unknown as ItemRow;
        const oldLineQty = oldQty.get(itemId) ?? 0;
        const newLine = effective.get(itemId);
        const newLineQty = newLine?.qty ?? 0;
        const stockChange = roundQty(oldLineQty - newLineQty);
        const finalStock = roundQty(row.stock_qty + stockChange);
        if (finalStock < 0) {
          const available = roundQty(row.stock_qty + oldLineQty);
          throw new Error("insufficient_stock:" + row.name + ":" + available + ":" + row.unit);
        }
        if (stockChange !== 0) {
          db.prepare("UPDATE items SET stock_qty = ? WHERE id = ?").run(finalStock, itemId);
          db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(
            itemId,
            stockChange,
            "correction: " + input.rawUtterance,
          );
        }
        if (newLine !== undefined && newLineQty > 0) {
          db.prepare("INSERT INTO entry_items (entry_id, item_id, qty, unit, unit_price_paise) VALUES (?, ?, ?, ?, ?)").run(
            newEntryId,
            itemId,
            newLineQty,
            row.unit,
            newLine.unitPricePaise,
          );
        }
      }
      resultKind = kind;
      resultTotal = total;
      resultPaid = paid;
    }

    const balancePaise = original.customer_id === null ? 0 : customerBalance(db, original.customer_id);
    db.exec("COMMIT");
    return {
      originalEntryId: original.id,
      newEntryId,
      customer: customerName,
      kind: resultKind,
      totalPaise: resultTotal,
      paidPaise: resultPaid,
      balancePaise,
    };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function entryItems(db: DatabaseSync, entryId: number): EntryItemRow[] {
  return db
    .prepare(
      `SELECT i.name AS name, ei.qty AS qty, ei.unit AS unit
         FROM entry_items ei
         JOIN items i ON i.id = ei.item_id
        WHERE ei.entry_id = ?
        ORDER BY ei.id ASC`,
    )
    .all(entryId) as unknown as EntryItemRow[];
}

export function getCustomerLedger(db: DatabaseSync, customer: string): CustomerLedgerResult {
  const found = findCustomerByName(db, customer);
  if (!found) return { name: customer, balancePaise: 0, entries: [] };
  const rows = db
    .prepare(
      `SELECT id, kind, amount_paise, paid_paise, status, created_at
         FROM entries
        WHERE customer_id = ? AND status = 'active'
        ORDER BY id DESC
        LIMIT 3`,
    )
    .all(found.id) as unknown as {
    id: number;
    kind: string;
    amount_paise: number;
    paid_paise: number;
    status: string;
    created_at: string;
  }[];
  return {
    name: found.name,
    balancePaise: customerBalance(db, found.id),
    entries: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      amountPaise: row.amount_paise,
      paidPaise: row.paid_paise,
      status: row.status,
      date: row.created_at,
      items: entryItems(db, row.id),
    })),
  };
}

export function getRecentEntries(db: DatabaseSync, options: RecentEntriesOptions = {}): LedgerEntryDetail[] {
  let customerId: number | null = null;
  if (options.customer !== undefined) {
    const customer = findCustomer(db, options.customer);
    if (!customer) return [];
    customerId = customer.id;
  }
  let itemId: number | null = null;
  if (options.item !== undefined) {
    const item = findItem(db, options.item);
    if (!item) return [];
    itemId = item.id;
  }
  const conditions = ["e.status = 'active'", "e.kind IN ('credit', 'cash_sale')"];
  const params: (string | number)[] = [];
  if (customerId !== null) {
    conditions.push("e.customer_id = ?");
    params.push(customerId);
  }
  if (itemId !== null) {
    conditions.push("EXISTS (SELECT 1 FROM entry_items ei WHERE ei.entry_id = e.id AND ei.item_id = ?)");
    params.push(itemId);
  }
  if (options.today === true) {
    const range = istDayRange(options.nowMs ?? Date.now());
    conditions.push("e.created_at >= ? AND e.created_at < ?");
    params.push(range.start, range.end);
  }
  params.push(options.limit ?? 10);
  const rows = db
    .prepare(
      `SELECT e.id AS id, c.name AS customer, e.kind AS kind, e.amount_paise AS amount_paise,
              e.paid_paise AS paid_paise, e.status AS status, e.created_at AS created_at
         FROM entries e
         LEFT JOIN customers c ON c.id = e.customer_id
        WHERE ${conditions.join(" AND ")}
        ORDER BY e.id DESC
        LIMIT ?`,
    )
    .all(...params) as unknown as {
    id: number;
    customer: string | null;
    kind: string;
    amount_paise: number;
    paid_paise: number;
    status: string;
    created_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    customer: row.customer,
    kind: row.kind,
    amountPaise: row.amount_paise,
    paidPaise: row.paid_paise,
    status: row.status,
    date: row.created_at,
    items: entryItems(db, row.id),
  }));
}

export function lastEntryContext(db: DatabaseSync): LastEntryContext | null {
  const entry = db
    .prepare(
      `SELECT e.id AS id,
              c.name AS customer,
              e.kind AS kind,
              e.amount_paise AS amount_paise
         FROM entries e
         LEFT JOIN customers c ON c.id = e.customer_id
        WHERE e.status = 'active'
        ORDER BY e.id DESC
        LIMIT 1`,
    )
    .get() as unknown as { id: number; customer: string | null; kind: string; amount_paise: number } | undefined;
  if (!entry) return null;
  const itemRows = db
    .prepare(
      `SELECT i.name AS name, ei.qty AS qty, ei.unit AS unit
         FROM entry_items ei
         JOIN items i ON i.id = ei.item_id
        WHERE ei.entry_id = ?
        ORDER BY ei.id ASC`,
    )
    .all(entry.id) as unknown as { name: string; qty: number; unit: string }[];
  const items = itemRows.map((row) => `${row.name} ${row.qty} ${row.unit}`).join(", ");
  return { customer: entry.customer, kind: entry.kind, amountPaise: entry.amount_paise, items };
}

export function getDailySummary(db: DatabaseSync, nowMs = Date.now()): DailySummary {
  const range = istDayRange(nowMs);
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS entries,
         COALESCE(SUM(CASE WHEN kind = 'credit' THEN amount_paise - paid_paise ELSE 0 END), 0) AS udhaar_paise,
         COALESCE(SUM(CASE WHEN kind = 'payment' THEN amount_paise ELSE 0 END), 0) AS payments_paise,
         COALESCE(SUM(CASE WHEN kind IN ('credit', 'cash_sale') THEN paid_paise ELSE 0 END), 0) AS cash_paid_paise
       FROM entries
       WHERE status = 'active'
         AND created_at >= ? AND created_at < ?`,
    )
    .get(range.start, range.end) as unknown as { entries: number; udhaar_paise: number; payments_paise: number; cash_paid_paise: number };
  return {
    entries: row.entries,
    udhaarPaise: row.udhaar_paise,
    cashPaise: row.cash_paid_paise + row.payments_paise,
    paymentsPaise: row.payments_paise,
  };
}
