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
              COALESCE(SUM(CASE WHEN e.kind = 'credit' THEN e.amount_paise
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
