import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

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
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS entry_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price_paise INTEGER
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

export interface RecentEntry {
  id: number;
  customer: string | null;
  kind: string;
  amount_paise: number;
  paid_paise: number;
  status: string;
  created_at: string;
}

export interface LedgerSnapshot {
  customers: LedgerCustomer[];
  stock: StockRow[];
  entries: RecentEntry[];
}

export function openDb(path: string): DatabaseSync {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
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

  const entries = db
    .prepare(
      `SELECT e.id AS id,
              c.name AS customer,
              e.kind AS kind,
              e.amount_paise AS amount_paise,
              e.paid_paise AS paid_paise,
              e.status AS status,
              e.created_at AS created_at
         FROM entries e
         LEFT JOIN customers c ON c.id = e.customer_id
        ORDER BY e.id DESC
        LIMIT 15`,
    )
    .all() as unknown as RecentEntry[];

  return { customers, stock, entries };
}

const ITEM_ALIASES: Record<string, string> = {
  "आटा": "Flour",
  aata: "Flour",
  atta: "Flour",
  "gehun ka atta": "Flour",
  "तेल": "Oil",
  tel: "Oil",
  oil: "Oil",
  "चीनी": "Sugar",
  cheeni: "Sugar",
  chini: "Sugar",
  sugar: "Sugar",
  "चाय पत्ती": "Tea",
  chai: "Tea",
  "chai patti": "Tea",
  tea: "Tea",
  "चाय": "Tea",
  "दाल": "Dal",
  dal: "Dal",
  daal: "Dal",
  "चावल": "Rice",
  chawal: "Rice",
  rice: "Rice",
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
  customer: string;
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

interface CustomerRow {
  id: number;
  name: string;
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

export function seedIfEmpty(db: DatabaseSync): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM items").get() as { n: number };
  if (count.n > 0) return;
  const insert = db.prepare("INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES (?, ?, ?, ?, ?)");
  for (const item of SEED_ITEMS) {
    insert.run(item.name, normName(item.name), item.unit, item.pricePaise, item.qty);
  }
}

function findCustomer(db: DatabaseSync, name: string): CustomerRow | undefined {
  return db.prepare("SELECT id, name FROM customers WHERE name_norm = ?").get(normName(name)) as CustomerRow | undefined;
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
  for (const target of candidates) {
    const partial = all.find((row) => row.name_norm.includes(target) || target.includes(row.name_norm));
    if (partial) return partial;
  }
  return undefined;
}

function resolveItem(db: DatabaseSync, name: string, unit: string): ItemRow {
  const found = findItem(db, name);
  if (found) return found;
  const clean = name.trim();
  const info = db
    .prepare("INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES (?, ?, ?, 0, 0)")
    .run(clean, normName(clean), unit);
  return { id: Number(info.lastInsertRowid), name: clean, name_norm: normName(clean), unit, price_paise: 0, stock_qty: 0 };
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
  db.exec("BEGIN");
  try {
    const customer = findOrCreateCustomer(db, input.customer);
    const kind = input.totalPaise - input.paidPaise > 0 ? "credit" : "cash_sale";
    const info = db
      .prepare("INSERT INTO entries (customer_id, kind, amount_paise, paid_paise, raw_utterance) VALUES (?, ?, ?, ?, ?)")
      .run(customer.id, kind, input.totalPaise, input.paidPaise, input.rawUtterance);
    const entryId = Number(info.lastInsertRowid);
    for (const item of input.items) {
      const row = resolveItem(db, item.name, item.unit);
      db.prepare("INSERT INTO entry_items (entry_id, item_id, qty, unit) VALUES (?, ?, ?, ?)").run(entryId, row.id, item.qty, item.unit);
      db.prepare("UPDATE items SET stock_qty = stock_qty - ? WHERE id = ?").run(item.qty, row.id);
    }
    db.exec("COMMIT");
    return {
      entryId,
      customer: customer.name,
      totalPaise: input.totalPaise,
      paidPaise: input.paidPaise,
      balancePaise: customerBalance(db, customer.id),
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

export function catalogTotal(db: DatabaseSync, items: ItemInput[]): number | null {
  let total = 0;
  for (const item of items) {
    const row = findItem(db, item.name);
    if (!row || row.price_paise <= 0) return null;
    total += item.qty * row.price_paise;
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
