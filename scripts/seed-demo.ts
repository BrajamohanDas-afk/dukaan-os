import { DB_PATH, openDb } from "../src/db.ts";

interface DemoItem {
  name: string;
  unit: string;
  pricePaise: number;
  qty: number;
}

interface DemoEntry {
  customer: string;
  kind: "credit" | "payment";
  amountPaise: number;
  note: string;
  rawUtterance: string;
  when: string;
  status?: "active" | "corrected";
  reversesEntryId?: number;
  items?: { name: string; qty: number }[];
}

const DEMO_CUSTOMERS = [
  "Ramesh Kumar",
  "Suresh Yadav",
  "Sunita Sharma",
  "Amit Patel",
  "Vikram Singh",
  "Deepak Gupta",
  "Kavita Devi",
  "Mohan Lal",
  "Anil Kumar",
  "Pooja Sharma",
  "Ravi Verma",
  "Neha Gupta",
  "Sanjay Patel",
  "Meena Kumari",
];

const DEMO_ITEMS: DemoItem[] = [
  { name: "Dal", unit: "kg", pricePaise: 12000, qty: 10 },
  { name: "Flour", unit: "kg", pricePaise: 4200, qty: 18 },
  { name: "Oil", unit: "litre", pricePaise: 14000, qty: 12 },
  { name: "Rice", unit: "kg", pricePaise: 5500, qty: 25 },
  { name: "Sugar", unit: "kg", pricePaise: 4500, qty: 15 },
  { name: "Tea", unit: "pack", pricePaise: 15000, qty: 10 },
];

console.log(`seed:demo target: ${DB_PATH}`);
const db = openDb(DB_PATH);

if (process.argv.includes("--if-empty")) {
  const existing = db.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
  if (existing.n > 0) {
    console.log(`seed:demo skipped: ${existing.n} customers already present`);
    db.close();
    process.exit(0);
  }
}

try {
  db.exec("BEGIN");

  // Clear every table first so repeated runs replace previous demo data.
  db.exec("UPDATE entries SET reverses_entry_id = NULL");
  db.exec("DELETE FROM entry_items");
  db.exec("DELETE FROM stock_movements");
  db.exec("DELETE FROM entries");
  db.exec("DELETE FROM customers");
  db.exec("DELETE FROM items");
  db.exec(
    "DELETE FROM sqlite_sequence WHERE name IN ('entries', 'entry_items', 'stock_movements', 'customers', 'items')",
  );

  const insertCustomer = db.prepare("INSERT INTO customers (name, name_norm) VALUES (?, ?)");
  const customerIds = new Map<string, number>();
  for (const name of DEMO_CUSTOMERS) {
    const info = insertCustomer.run(name, name.toLowerCase());
    customerIds.set(name, Number(info.lastInsertRowid));
  }

  const insertItem = db.prepare(
    "INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES (?, ?, ?, ?, ?)",
  );
  const itemRows = new Map<string, { id: number; unit: string }>();
  for (const item of DEMO_ITEMS) {
    const info = insertItem.run(item.name, item.name.toLowerCase(), item.unit, item.pricePaise, item.qty);
    itemRows.set(item.name, { id: Number(info.lastInsertRowid), unit: item.unit });
  }

  const insertEntry = db.prepare(
    `INSERT INTO entries
       (customer_id, kind, amount_paise, paid_paise, note, raw_utterance, status, reverses_entry_id, created_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, ?,
       CASE WHEN ? LIKE '%minutes' AND datetime('now', ?) < datetime('now', 'start of day')
            THEN datetime('now', 'start of day', '+1 minute')
            ELSE datetime('now', ?) END)`,
  );
  const insertEntryItem = db.prepare("INSERT INTO entry_items (entry_id, item_id, qty, unit) VALUES (?, ?, ?, ?)");

  const addEntry = (entry: DemoEntry): number => {
    const customerId = customerIds.get(entry.customer);
    if (customerId === undefined) throw new Error(`unknown_demo_customer:${entry.customer}`);
    const info = insertEntry.run(
      customerId,
      entry.kind,
      entry.amountPaise,
      entry.note,
      entry.rawUtterance,
      entry.status ?? "active",
      entry.reversesEntryId ?? null,
      entry.when,
      entry.when,
      entry.when,
    );
    const entryId = Number(info.lastInsertRowid);
    for (const item of entry.items ?? []) {
      const itemRow = itemRows.get(item.name);
      if (itemRow === undefined) throw new Error(`unknown_demo_item:${item.name}`);
      insertEntryItem.run(entryId, itemRow.id, item.qty, itemRow.unit);
    }
    return entryId;
  };

  // Baseline ledger from two days ago.
  addEntry({
    customer: "Ramesh Kumar",
    kind: "credit",
    amountPaise: 201000,
    note: "",
    rawUtterance: "Ramesh Kumar ka purana udhaar",
    when: "-2 days",
  });
  const correctedRameshCreditId = addEntry({
    customer: "Ramesh Kumar",
    kind: "credit",
    amountPaise: 18000,
    note: "",
    rawUtterance: "Ramesh Kumar ko 180 udhaar",
    when: "-2 days",
    status: "corrected",
  });
  addEntry({
    customer: "Suresh Yadav",
    kind: "credit",
    amountPaise: 235000,
    note: "",
    rawUtterance: "Suresh Yadav ka purana udhaar",
    when: "-2 days",
  });
  addEntry({
    customer: "Sunita Sharma",
    kind: "credit",
    amountPaise: 47000,
    note: "",
    rawUtterance: "Sunita Sharma ka purana udhaar",
    when: "-2 days",
  });
  addEntry({
    customer: "Amit Patel",
    kind: "credit",
    amountPaise: 131000,
    note: "",
    rawUtterance: "Amit Patel ka purana udhaar",
    when: "-2 days",
  });
  addEntry({
    customer: "Vikram Singh",
    kind: "credit",
    amountPaise: 50000,
    note: "",
    rawUtterance: "Vikram Singh ka purana udhaar",
    when: "-2 days",
  });
  addEntry({
    customer: "Deepak Gupta",
    kind: "credit",
    amountPaise: 68000,
    note: "",
    rawUtterance: "Deepak Gupta ka purana udhaar",
    when: "-2 days",
  });
  addEntry({
    customer: "Kavita Devi",
    kind: "credit",
    amountPaise: 264000,
    note: "",
    rawUtterance: "Kavita Devi ka purana udhaar",
    when: "-2 days",
  });
  addEntry({
    customer: "Mohan Lal",
    kind: "credit",
    amountPaise: 234000,
    note: "",
    rawUtterance: "Mohan Lal ka purana udhaar",
    when: "-2 days",
  });

  // Today's eight entries, inserted oldest first so the newest has the highest id.
  addEntry({
    customer: "Kavita Devi",
    kind: "payment",
    amountPaise: 14000,
    note: "Cash received",
    rawUtterance: "Kavita Devi ne 140 rupaye diye",
    when: "-360 minutes",
  });
  addEntry({
    customer: "Amit Patel",
    kind: "payment",
    amountPaise: 10000,
    note: "Cash received",
    rawUtterance: "Amit Patel ne 100 rupaye diye",
    when: "-300 minutes",
  });
  addEntry({
    customer: "Deepak Gupta",
    kind: "payment",
    amountPaise: 10000,
    note: "Cash received",
    rawUtterance: "Deepak Gupta ne 100 rupaye diye",
    when: "-240 minutes",
  });
  addEntry({
    customer: "Vikram Singh",
    kind: "credit",
    amountPaise: 24000,
    note: "Sugar 2 kg, Rice 3 kg",
    rawUtterance: "Vikram Singh ko sugar 2 kg aur rice 3 kg, 240 udhaar",
    when: "-180 minutes",
    items: [
      { name: "Sugar", qty: 2 },
      { name: "Rice", qty: 3 },
    ],
  });
  addEntry({
    customer: "Ramesh Kumar",
    kind: "credit",
    amountPaise: 15000,
    note: "Adjusted from ₹180 to ₹150 (corrected)",
    rawUtterance: "Nahi, Ramesh ka 180 nahi 150 karo",
    when: "-120 minutes",
    reversesEntryId: correctedRameshCreditId,
  });
  addEntry({
    customer: "Sunita Sharma",
    kind: "credit",
    amountPaise: 45000,
    note: "Oil 3 L, Tea 1 pack",
    rawUtterance: "Sunita Sharma ko oil 3 litre aur tea 1 pack, 450 udhaar",
    when: "-60 minutes",
    items: [
      { name: "Oil", qty: 3 },
      { name: "Tea", qty: 1 },
    ],
  });
  addEntry({
    customer: "Suresh Yadav",
    kind: "payment",
    amountPaise: 50000,
    note: "Cash received",
    rawUtterance: "Suresh Yadav ne 500 rupaye diye",
    when: "-18 minutes",
  });
  addEntry({
    customer: "Ramesh Kumar",
    kind: "credit",
    amountPaise: 18000,
    note: "Flour 2 kg added",
    rawUtterance: "Ramesh Kumar ko flour 2 kg, 180 udhaar",
    when: "-2 minutes",
    items: [{ name: "Flour", qty: 2 }],
  });

  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}

console.log(`seed:demo done: ${DEMO_CUSTOMERS.length} customers, ${DEMO_ITEMS.length} items`);
