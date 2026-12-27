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

export function ledgerSnapshot(db: DatabaseSync): LedgerSnapshot {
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
  const pendingPaise = pendingCustomers.reduce((sum, row) => sum + row.balance_paise, 0);

  const today = db
    .prepare(
      `SELECT COUNT(*) AS entries_today,
              COALESCE(SUM(CASE
                WHEN status = 'active' AND kind = 'credit' THEN amount_paise - paid_paise
                WHEN status = 'active' AND kind = 'payment' THEN -amount_paise
                ELSE 0 END), 0) AS pending_change_today_paise
         FROM entries
        WHERE date(created_at) = date('now')`,
    )
    .get() as unknown as { entries_today: number; pending_change_today_paise: number };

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
  "ময়দা": "Flour",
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
  rawUtterance: string;
}

export interface CorrectEntryInput {
  customer?: string;
  newTotalPaise?: number;
  newPaidPaise?: number;
  newItems?: ItemInput[];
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

export interface CustomerLedgerResult {
  name: string;
  balancePaise: number;
  entries: {
    id: number;
    kind: string;
    amountPaise: number;
    paidPaise: number;
    status: string;
    date: string;
  }[];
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
  "आधा लीटर": { dimension: "volume", factor: 0.5, phrase: true },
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
  // A quantity-phrase unit ("aadha kilo", "dedh kilo") already carries the amount
  // when the model sends qty != 1 alongside it; use qty as the base unit then.
  const factor = fromSpec.phrase === true && qty !== 1 ? 1 : fromSpec.factor;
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

function findCustomer(db: DatabaseSync, name: string): CustomerRow | undefined {
  const key = customerKey(name);
  if (key === "") return undefined;
  const rows = db.prepare("SELECT id, name FROM customers ORDER BY id ASC").all() as unknown as CustomerRow[];
  const exact = rows.find((row) => customerKey(row.name) === key);
  if (exact) return exact;
  const phonetic = phoneticKey(key);
  if (phonetic === "") return undefined;
  const matches = rows.filter((row) => phoneticKey(customerKey(row.name)) === phonetic);
  return matches.length === 1 ? matches[0] : undefined;
}

export function findCustomerByName(db: DatabaseSync, name: string): CustomerRow | null {
  return findCustomer(db, name) ?? null;
}

function findOrCreateCustomer(db: DatabaseSync, name: string): CustomerRow {
  const found = findCustomer(db, name);
  if (found) return found;
  const clean = name.trim();
  const info = db.prepare("INSERT INTO customers (name, name_norm) VALUES (?, ?)").run(clean, normName(clean));
  return { id: Number(info.lastInsertRowid), name: clean };
}

function findItem(db: DatabaseSync, name: string): ItemRow | undefined {
  const n = normName(name);
  if (n === "") return undefined;
  const all = db.prepare("SELECT * FROM items").all() as unknown as ItemRow[];
  const alias = ITEM_ALIASES[n];
  const candidates: string[] = [normName(alias ?? name), n];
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

function itemQty(row: ItemRow, qty: number, unit: string): number {
  const converted = convertQty(qty, unit, row.unit);
  if (converted === null) throw new Error(`unit_mismatch:${row.name}:${row.unit}:${unit}`);
  return converted;
}

export function suggestCatalogItem(db: DatabaseSync, name: string): string | null {
  const all = db.prepare("SELECT name, name_norm FROM items").all() as unknown as { name: string; name_norm: string }[];
  for (const token of normName(name).split(/\s+/)) {
    if (token.length < 3) continue;
    const alias = ITEM_ALIASES[token];
    const candidates = alias !== undefined ? [normName(alias), token] : [token];
    for (const candidate of candidates) {
      const exact = all.find((row) => row.name_norm === candidate);
      if (exact) return exact.name;
    }
  }
  return null;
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
    const customer = customerName === "" ? null : findOrCreateCustomer(db, customerName);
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
      db.prepare("INSERT INTO entry_items (entry_id, item_id, qty, unit) VALUES (?, ?, ?, ?)").run(entryId, row.id, qty, row.unit);
      db.prepare("UPDATE items SET stock_qty = ROUND(stock_qty - ?, 6) WHERE id = ?").run(qty, row.id);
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

export function recordPayment(db: DatabaseSync, customerName: string, amountPaise: number, rawUtterance: string): PaymentResult {
  db.exec("BEGIN");
  try {
    const customer = findOrCreateCustomer(db, customerName);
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
    return { totalPaise: rows.reduce((sum, row) => sum + row.balance_paise, 0), rows };
  }
  const match = findCustomer(db, customer);
  const name = match?.name ?? customer.trim();
  const balance = match ? customerBalance(db, match.id) : 0;
  return { totalPaise: balance, rows: [{ name, balance_paise: balance }] };
}

export function getUdhaarFor(db: DatabaseSync, names: string[]): UdhaarNamesResult {
  let totalPaise = 0;
  const rows = names.map((raw): UdhaarNameRow => {
    const match = findCustomer(db, raw);
    if (!match) return { name: raw.trim(), balancePaise: 0, found: false };
    const balancePaise = customerBalance(db, match.id);
    totalPaise += balancePaise;
    return { name: match.name, balancePaise, found: true };
  });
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

export function recordStockIn(db: DatabaseSync, input: StockInInput): StockResult {
  db.exec("BEGIN");
  try {
    const reason = "stock_in: " + input.rawUtterance;
    const existing = findItem(db, input.item);
    if (existing) {
      const qty = itemQty(existing, input.qty, input.unit);
      const newQty = roundQty(existing.stock_qty + qty);
      let newPrice = existing.price_paise;
      if (input.unitPricePaise !== null) {
        const perSpokenUnit = itemQty(existing, 1, input.unit);
        if (perSpokenUnit <= 0) throw new Error("bad_args");
        newPrice = Math.round(input.unitPricePaise / perSpokenUnit);
      }
      db.prepare("UPDATE items SET stock_qty = ?, price_paise = ? WHERE id = ?").run(newQty, newPrice, existing.id);
      db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(existing.id, qty, reason);
      db.exec("COMMIT");
      return { name: existing.name, unit: existing.unit, qty: newQty, pricePaise: newPrice };
    }
    const clean = input.item.trim();
    let unit = input.unit.trim();
    let qty = input.qty;
    let price = input.unitPricePaise ?? 0;
    // Store dozen-priced goods per piece when the price divides evenly, so a
    // later per-piece sale is not charged the dozen price.
    if (normName(unit) === "dozen" && price > 0 && price % 12 === 0) {
      qty = roundQty(qty * 12);
      price = price / 12;
      unit = "piece";
    }
    const info = db
      .prepare("INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES (?, ?, ?, ?, ?)")
      .run(clean, normName(clean), unit, price, qty);
    const itemId = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO stock_movements (item_id, delta_qty, reason) VALUES (?, ?, ?)").run(itemId, qty, reason);
    db.exec("COMMIT");
    return { name: clean, unit, qty, pricePaise: price };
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
          `SELECT ei.item_id AS item_id, ei.qty AS qty, ei.unit AS unit, i.name AS name
             FROM entry_items ei
             JOIN items i ON i.id = ei.item_id
            WHERE ei.entry_id = ?
            ORDER BY ei.id ASC`,
        )
        .all(original.id) as unknown as { item_id: number; qty: number; unit: string; name: string }[];
      for (const oldItem of oldItems) {
        db.prepare("UPDATE items SET stock_qty = stock_qty + ? WHERE id = ?").run(oldItem.qty, oldItem.item_id);
      }
      const itemsToUse: ItemInput[] =
        input.newItems ?? oldItems.map((oldItem) => ({ name: oldItem.name, qty: oldItem.qty, unit: oldItem.unit }));
      // Reprice from the catalog when the shopkeeper fixed a quantity without
      // speaking a new total, otherwise the old amount would stick to new qty.
      const repriced = input.newTotalPaise === undefined && input.newItems !== undefined ? catalogTotal(db, input.newItems) : null;
      const total = input.newTotalPaise ?? repriced ?? original.amount_paise;
      const paid = input.newPaidPaise ?? (original.kind === "cash_sale" ? total : original.paid_paise);
      if (!Number.isInteger(total) || total <= 0 || !Number.isInteger(paid) || paid < 0 || paid > total) {
        throw new Error("bad_args");
      }
      const kind = total - paid > 0 ? "credit" : "cash_sale";
      const info = db
        .prepare(
          "INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance, reverses_entry_id) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(original.customer_id, kind, total, paid, input.rawUtterance, original.id);
      newEntryId = Number(info.lastInsertRowid);
      for (const item of itemsToUse) {
        const row = findItem(db, item.name);
        if (!row) throw new Error("unknown_product:" + item.name);
        const qty = itemQty(row, item.qty, item.unit);
        if (row.stock_qty < qty) {
          throw new Error("insufficient_stock:" + row.name + ":" + row.stock_qty + ":" + row.unit);
        }
        db.prepare("INSERT INTO entry_items (entry_id, item_id, qty, unit) VALUES (?, ?, ?, ?)").run(
          newEntryId,
          row.id,
          qty,
          row.unit,
        );
        db.prepare("UPDATE items SET stock_qty = ROUND(stock_qty - ?, 6) WHERE id = ?").run(qty, row.id);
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

export function getCustomerLedger(db: DatabaseSync, customer: string): CustomerLedgerResult {
  const found = findCustomerByName(db, customer);
  if (!found) return { name: customer, balancePaise: 0, entries: [] };
  const rows = db
    .prepare(
      `SELECT id, kind, amount_paise, paid_paise, status, created_at
         FROM entries
        WHERE customer_id = ?
        ORDER BY id DESC
        LIMIT 5`,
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
    })),
  };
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

export function getDailySummary(db: DatabaseSync): DailySummary {
  const row = db
    .prepare(
      `SELECT
         COUNT(*) AS entries,
         COALESCE(SUM(CASE WHEN kind = 'credit' THEN amount_paise - paid_paise ELSE 0 END), 0) AS udhaar_paise,
         COALESCE(SUM(CASE WHEN kind = 'payment' THEN amount_paise ELSE 0 END), 0) AS payments_paise,
         COALESCE(SUM(CASE WHEN kind IN ('credit', 'cash_sale') THEN paid_paise ELSE 0 END), 0) AS cash_paid_paise
       FROM entries
       WHERE status = 'active'
         AND date(created_at, 'localtime') = date('now', 'localtime')`,
    )
    .get() as unknown as { entries: number; udhaar_paise: number; payments_paise: number; cash_paid_paise: number };
  return {
    entries: row.entries,
    udhaarPaise: row.udhaar_paise,
    cashPaise: row.cash_paid_paise + row.payments_paise,
    paymentsPaise: row.payments_paise,
  };
}
