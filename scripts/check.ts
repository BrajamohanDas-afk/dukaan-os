import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  addCreditEntry,
  adjustStock,
  catalogTotal,
  clearStock,
  convertQty,
  correctLastEntry,
  customerKey,
  findCustomerByName,
  findItemStock,
  getCustomerLedger,
  getDailySummary,
  getStock,
  getStockFor,
  getUdhaar,
  getUdhaarFor,
  isPristineDb,
  lastEntryContext,
  matchCustomers,
  ledgerSnapshot,
  openDb,
  recordPayment,
  recordStockIn,
  seedIfEmpty,
  setItemPrice,
  stockInPriceChange,
  suggestCatalogItem,
} from "../src/db.ts";

const db = openDb(":memory:");
seedIfEmpty(db);

const sale = addCreditEntry(db, {
  customer: "रमेश",
  items: [
    { name: "आटा", qty: 2, unit: "kg" },
    { name: "aata", qty: 1, unit: "kg" },
  ],
  totalPaise: 18000,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.equal(sale.balancePaise, 18000);
assert.equal(getStock(db, "आटा").find((row) => row.name === "Flour")?.qty, 17);

const payment = recordPayment(db, "रमेश", 5000, "test");
assert.equal(payment.balancePaise, 13000);

assert.equal(catalogTotal(db, [{ name: "आटा", qty: 2, unit: "kg" }]), 8400);
assert.equal(catalogTotal(db, [{ name: "mystery", qty: 1, unit: "kg" }]), null);

const udhaar = getUdhaar(db);
assert.equal(udhaar.totalPaise, 13000);
assert.equal(udhaar.rows[0]?.name, "रमेश");

const partial = addCreditEntry(db, {
  customer: "सुनीता",
  items: [{ name: "चीनी", qty: 1, unit: "kg" }],
  totalPaise: 10000,
  paidPaise: 4000,
  rawUtterance: "test",
});
assert.equal(partial.balancePaise, 6000);

const legacy = openDb(":memory:");
legacy
  .prepare("INSERT INTO items (name, name_norm, unit, price_paise, stock_qty) VALUES ('आटा', 'आटा', 'kg', 4200, 20)")
  .run();
const legacySale = addCreditEntry(legacy, {
  customer: "राजेश",
  items: [{ name: "आटा", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.equal(legacySale.balancePaise, 4200);
assert.equal(getStock(legacy, "aata")[0]?.qty, 19);
legacy.close();

// unknown_product sale does not auto-create the item, entry, or customer
const fresh = openDb(":memory:");
seedIfEmpty(fresh);
assert.throws(
  () =>
    addCreditEntry(fresh, {
      customer: "Mystery",
      items: [{ name: "mystery", qty: 1, unit: "kg" }],
      totalPaise: 1000,
      paidPaise: 0,
      rawUtterance: "test",
    }),
  /unknown_product:mystery/,
);
assert.equal(findItemStock(fresh, "mystery"), null);
assert.equal(findCustomerByName(fresh, "Mystery"), null);

// insufficient stock guard
assert.throws(
  () =>
    addCreditEntry(fresh, {
      customer: "Ravi",
      items: [{ name: "Flour", qty: 21, unit: "kg" }],
      totalPaise: 88200,
      paidPaise: 0,
      rawUtterance: "test",
    }),
  /insufficient_stock:Flour:20:kg/,
);
assert.equal(findItemStock(fresh, "Flour")?.qty, 20);
assert.equal(findCustomerByName(fresh, "Ravi"), null);

// bad_args validation on addCreditEntry
assert.throws(
  () =>
    addCreditEntry(fresh, {
      customer: "X",
      items: [{ name: "Flour", qty: 1, unit: "kg" }],
      totalPaise: 0,
      paidPaise: 0,
      rawUtterance: "test",
    }),
  /bad_args/,
);
assert.throws(
  () =>
    addCreditEntry(fresh, {
      customer: "X",
      items: [{ name: "Flour", qty: 1, unit: "kg" }],
      totalPaise: 100,
      paidPaise: 200,
      rawUtterance: "test",
    }),
  /bad_args/,
);

// stock-in: existing item and new product
const stockInExisting = recordStockIn(fresh, {
  item: "आटा",
  qty: 5,
  unit: "kg",
  unitPricePaise: 4300,
  rawUtterance: "5 kg atta aaya",
});
assert.deepEqual(stockInExisting, { name: "Flour", unit: "kg", qty: 25, pricePaise: 4300 });
const stockInNew = recordStockIn(fresh, {
  item: "Ghee",
  qty: 4,
  unit: "kg",
  unitPricePaise: 60000,
  rawUtterance: "4 kg ghee aaya",
});
assert.deepEqual(stockInNew, { name: "Ghee", unit: "kg", qty: 4, pricePaise: 60000 });
assert.equal(findItemStock(fresh, "ghee")?.qty, 4);
assert.equal(findItemStock(fresh, "ghee")?.price_paise, 60000);
const stockInNewNoPrice = recordStockIn(fresh, {
  item: "Masala",
  qty: 2,
  unit: "pack",
  unitPricePaise: null,
  rawUtterance: "2 masala aaya",
});
// A1: new count products are stored in the canonical piece unit.
assert.deepEqual(stockInNewNoPrice, { name: "Masala", unit: "piece", qty: 2, pricePaise: 0 });
const movements = fresh
  .prepare("SELECT delta_qty, reason FROM stock_movements ORDER BY id ASC")
  .all() as unknown as { delta_qty: number; reason: string }[];
assert.equal(movements.length, 3);
assert.equal(movements[0]?.delta_qty, 5);
assert.equal(movements[0]?.reason, "stock_in: 5 kg atta aaya");
fresh.close();

// stock adjustment with delta and negative guard
const adjustDb = openDb(":memory:");
seedIfEmpty(adjustDb);
assert.deepEqual(adjustStock(adjustDb, "Rice", 2, "found extra bags"), {
  name: "Rice",
  unit: "kg",
  qty: 27,
  pricePaise: 5500,
});
assert.equal(adjustStock(adjustDb, "rice", -5, "damaged bags").qty, 22);
assert.throws(() => adjustStock(adjustDb, "Rice", -23, "too much"), /negative_stock:Rice:22:kg/);
assert.equal(findItemStock(adjustDb, "Rice")?.qty, 22);
assert.throws(() => adjustStock(adjustDb, "unicorn", 1, "nope"), /unknown_product:unicorn/);
adjustDb.close();

// correcting the last credit entry: stock restore/re-deduct, audit trail, balance
const corr = openDb(":memory:");
seedIfEmpty(corr);
const corrSale = addCreditEntry(corr, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 2, unit: "kg" }],
  totalPaise: 8400,
  paidPaise: 0,
  rawUtterance: "2 kg atta",
});
assert.equal(corrSale.balancePaise, 8400);
assert.equal(findItemStock(corr, "Flour")?.qty, 18);
const corrected = correctLastEntry(corr, {
  newTotalPaise: 7000,
  newItems: [{ name: "Flour", qty: 1, unit: "kg" }],
  rawUtterance: "nahi 70 nahi 84",
});
assert.equal(corrected.originalEntryId, corrSale.entryId);
assert.notEqual(corrected.newEntryId, corrSale.entryId);
assert.equal(corrected.customer, "Ramesh");
assert.equal(corrected.kind, "credit");
assert.equal(corrected.totalPaise, 7000);
assert.equal(corrected.paidPaise, 0);
assert.equal(corrected.balancePaise, 7000);
assert.equal(findItemStock(corr, "Flour")?.qty, 19);
const originalRow = corr
  .prepare("SELECT status FROM entries WHERE id = ?")
  .get(corrSale.entryId) as unknown as { status: string };
assert.equal(originalRow.status, "corrected");
const newRow = corr
  .prepare("SELECT status, reverses_entry_id, paid_paise, amount_paise FROM entries WHERE id = ?")
  .get(corrected.newEntryId) as unknown as {
  status: string;
  reverses_entry_id: number | null;
  paid_paise: number;
  amount_paise: number;
};
assert.equal(newRow.status, "active");
assert.equal(newRow.reverses_entry_id, corrSale.entryId);
assert.equal(newRow.amount_paise, 7000);

// customer ledger
const ledger = getCustomerLedger(corr, "ramesh");
assert.equal(ledger.name, "Ramesh");
assert.equal(ledger.balancePaise, 7000);
assert.equal(ledger.entries.length, 1);
assert.equal(ledger.entries[0]?.id, corrected.newEntryId);
assert.equal(ledger.entries[0]?.kind, "credit");
assert.equal(ledger.entries[0]?.amountPaise, 7000);
assert.equal(ledger.entries[0]?.status, "active");
assert.equal(typeof ledger.entries[0]?.date, "string");
assert.equal(ledger.entries[0]?.items[0]?.name, "Flour");
assert.equal(ledger.entries[0]?.items[0]?.qty, 1);
assert.equal(ledger.entries[0]?.items[0]?.unit, "kg");
assert.deepEqual(getCustomerLedger(corr, "nobody"), { name: "nobody", balancePaise: 0, entries: [] });

// correcting the last payment entry
const corrPay = recordPayment(corr, "Ramesh", 3000, "3000 mila");
assert.equal(corrPay.balancePaise, 4000);
const correctedPay = correctLastEntry(corr, { newAmountPaise: 2500, rawUtterance: "nahi 25 nahi 30" });
assert.equal(correctedPay.originalEntryId, corrPay.entryId);
assert.equal(correctedPay.kind, "payment");
assert.equal(correctedPay.totalPaise, 2500);
assert.equal(correctedPay.paidPaise, 0);
assert.equal(correctedPay.balancePaise, 4500);
const oldPayRow = corr.prepare("SELECT status FROM entries WHERE id = ?").get(corrPay.entryId) as unknown as { status: string };
assert.equal(oldPayRow.status, "corrected");
const newPayRow = corr
  .prepare("SELECT reverses_entry_id, kind FROM entries WHERE id = ?")
  .get(correctedPay.newEntryId) as unknown as { reverses_entry_id: number | null; kind: string };
assert.equal(newPayRow.reverses_entry_id, corrPay.entryId);
assert.equal(newPayRow.kind, "payment");
corr.close();

// correction guards and rollback
const guardDb = openDb(":memory:");
seedIfEmpty(guardDb);
addCreditEntry(guardDb, {
  customer: "Sita",
  items: [{ name: "Rice", qty: 5, unit: "kg" }],
  totalPaise: 27500,
  paidPaise: 0,
  rawUtterance: "5 kg chawal",
});
assert.throws(
  () => correctLastEntry(guardDb, { newItems: [{ name: "Rice", qty: 999, unit: "kg" }], rawUtterance: "bad" }),
  /insufficient_stock:Rice:25:kg/,
);
assert.throws(
  () => correctLastEntry(guardDb, { newItems: [{ name: "mystery", qty: 1, unit: "kg" }], rawUtterance: "bad" }),
  /unknown_product:mystery/,
);
assert.throws(() => correctLastEntry(guardDb, { newTotalPaise: 0, rawUtterance: "bad" }), /total_required/);
assert.throws(
  () => correctLastEntry(guardDb, { newTotalPaise: 1000, newPaidPaise: 2000, rawUtterance: "bad" }),
  /paid_exceeds_total:2000:1000/,
);
assert.throws(() => correctLastEntry(guardDb, { customer: "nobody", rawUtterance: "bad" }), /no_entry/);
const guardRow = guardDb
  .prepare("SELECT status, amount_paise FROM entries WHERE id = 1")
  .get() as unknown as { status: string; amount_paise: number };
assert.equal(guardRow.status, "active");
assert.equal(guardRow.amount_paise, 27500);
assert.equal(findItemStock(guardDb, "Rice")?.qty, 20);
guardDb.close();
const emptyDb = openDb(":memory:");
assert.throws(() => correctLastEntry(emptyDb, { rawUtterance: "bad" }), /no_entry/);
emptyDb.close();

// daily summary counts today's active entries
const dailyDb = openDb(":memory:");
seedIfEmpty(dailyDb);
addCreditEntry(dailyDb, {
  customer: "A",
  items: [{ name: "Rice", qty: 1, unit: "kg" }],
  totalPaise: 5500,
  paidPaise: 0,
  rawUtterance: "test",
});
addCreditEntry(dailyDb, {
  customer: "B",
  items: [{ name: "Sugar", qty: 2, unit: "kg" }],
  totalPaise: 9000,
  paidPaise: 4000,
  rawUtterance: "test",
});
recordPayment(dailyDb, "A", 2000, "test");
assert.deepEqual(getDailySummary(dailyDb), {
  entries: 3,
  udhaarPaise: 10500,
  cashPaise: 6000,
  paymentsPaise: 2000,
});
dailyDb.close();

// cross-script customer resolution maps Devanagari and Latin names to the same key
assert.equal(customerKey("रमेश"), "ramesh");
assert.equal(customerKey("Ramesh"), "ramesh");
assert.equal(customerKey("सुरेश"), customerKey("Suresh"));
assert.equal(customerKey("राजेश"), customerKey("Rajesh"));
assert.equal(customerKey("सुनीता"), customerKey("Sunita"));
assert.equal(customerKey("ramesh"), "ramesh");
const namesDb = openDb(":memory:");
seedIfEmpty(namesDb);
const hindiSale = addCreditEntry(namesDb, {
  customer: "रमेश",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.equal(hindiSale.customer, "रमेश");
const hindiCustomer = findCustomerByName(namesDb, "रमेश");
const englishCustomer = findCustomerByName(namesDb, "Ramesh");
assert.ok(hindiCustomer);
assert.ok(englishCustomer);
assert.equal(englishCustomer.id, hindiCustomer.id);
assert.equal(englishCustomer.name, "रमेश");
assert.equal(findCustomerByName(namesDb, "ramesh")?.id, hindiCustomer.id);
const englishPayment = recordPayment(namesDb, "Ramesh", 2000, "test");
assert.equal(englishPayment.customer, "रमेश");
assert.equal(englishPayment.balancePaise, 2200);
const englishSale = addCreditEntry(namesDb, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 1, unit: "kg" }],
  totalPaise: 5500,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.equal(englishSale.customer, "रमेश");
assert.equal(englishSale.balancePaise, 7700);
const customerCount = namesDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
assert.equal(customerCount.n, 1);
const correctedByEnglish = correctLastEntry(namesDb, {
  customer: "Ramesh",
  newTotalPaise: 5000,
  rawUtterance: "test",
});
assert.equal(correctedByEnglish.originalEntryId, englishSale.entryId);
assert.equal(correctedByEnglish.customer, "रमेश");
assert.equal(correctedByEnglish.balancePaise, 7200);
namesDb.close();

// native-script item aliases resolve to catalog items
const aliasDb = openDb(":memory:");
seedIfEmpty(aliasDb);
assert.equal(findItemStock(aliasDb, "சர்க்கரை")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "పిండి")?.name, "Flour");
assert.equal(findItemStock(aliasDb, "চিনি")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "साखर")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "எண்ணெய்")?.name, "Oil");
assert.equal(findItemStock(aliasDb, "చక్కెర")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "ખાંડ")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "ಸಕ್ಕರೆ")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "പഞ്ചസാര")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "ਖੰਡ")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "ଚିନି")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "floor")?.name, "Flour");
assert.equal(findItemStock(aliasDb, "maida"), null);
assert.equal(findItemStock(aliasDb, "Coconut Oil"), null);
assert.equal(findItemStock(aliasDb, "Tea Biscuit"), null);
assert.equal(findItemStock(aliasDb, "Dalda"), null);
assert.equal(findItemStock(aliasDb, "suger")?.name, "Sugar");
assert.equal(findItemStock(aliasDb, "rise")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "தேநீர்")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "టీ")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "চা")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "ચા")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "ಟೀ")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "ചായ")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "चहा")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "ਚਾਹ")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "ଚା")?.name, "Tea");
assert.equal(findItemStock(aliasDb, "பருப்பு")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "పప్పు")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "ডাল")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "દાળ")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "ಬೇಳೆ")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "പരിപ്പ്")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "डाळ")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "ਦਾਲ")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "ଡାଲି")?.name, "Dal");
assert.equal(findItemStock(aliasDb, "அரிசி")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "బియ్యం")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "চাল")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "ચોખા")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "ಅಕ್ಕಿ")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "അരി")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "तांदूळ")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "ਚੌਲ")?.name, "Rice");
assert.equal(findItemStock(aliasDb, "ଚାଉଳ")?.name, "Rice");
aliasDb.close();

// phonetic fallback resolves Latin spelling variants when unique
const phoneticDb = openDb(":memory:");
seedIfEmpty(phoneticDb);
addCreditEntry(phoneticDb, {
  customer: "सुनीता",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
addCreditEntry(phoneticDb, {
  customer: "रमेश",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.equal(findCustomerByName(phoneticDb, "Sunitha")?.name, "सुनीता");
assert.equal(findCustomerByName(phoneticDb, "Ramesh")?.name, "रमेश");
addCreditEntry(phoneticDb, {
  customer: "Rajesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
const rajeshRow = findCustomerByName(phoneticDb, "Rajesh");
const rameshRow = findCustomerByName(phoneticDb, "Ramesh");
assert.ok(rajeshRow);
assert.ok(rameshRow);
assert.equal(rajeshRow.name, "Rajesh");
assert.equal(rameshRow.name, "रमेश");
assert.notEqual(rajeshRow.id, rameshRow.id);
assert.equal(findCustomerByName(phoneticDb, "रमेश")?.name, "रमेश");
phoneticDb.close();

const phonetic2Db = openDb(":memory:");
seedIfEmpty(phonetic2Db);
addCreditEntry(phonetic2Db, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
addCreditEntry(phonetic2Db, {
  customer: "Rameshwar",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.equal(findCustomerByName(phonetic2Db, "Ramesh")?.name, "Ramesh");
assert.equal(findCustomerByName(phonetic2Db, "Ramesha")?.name, "Ramesh");
assert.equal(findCustomerByName(phonetic2Db, "Rameshwar")?.name, "Rameshwar");
phonetic2Db
  .prepare("INSERT INTO customers (name, name_norm) VALUES (?, ?)")
  .run("Sunita", "sunita");
phonetic2Db
  .prepare("INSERT INTO customers (name, name_norm) VALUES (?, ?)")
  .run("Sunitha", "sunitha");
assert.equal(findCustomerByName(phonetic2Db, "Sunitha")?.name, "Sunitha");
assert.equal(findCustomerByName(phonetic2Db, "Suneeta"), null);
phonetic2Db.close();

// payment correction accepts newPaidPaise: credit 180, payment 100 corrected to 80 leaves 100 owed
const payFixDb = openDb(":memory:");
seedIfEmpty(payFixDb);
const payFixCredit = addCreditEntry(payFixDb, {
  customer: "रमेश",
  items: [{ name: "आटा", qty: 2, unit: "kg" }],
  totalPaise: 18000,
  paidPaise: 0,
  rawUtterance: "2 kilo atta likh do, 180 rupaye",
});
assert.equal(payFixCredit.balancePaise, 18000);
const originalPayment = recordPayment(payFixDb, "रमेश", 10000, "Ramesh ne 100 rupaye diye");
assert.equal(originalPayment.balancePaise, 8000);
const fixedPayment = correctLastEntry(payFixDb, {
  customer: "रमेश",
  newPaidPaise: 8000,
  rawUtterance: "nahi, Ramesh ne 100 nahi 80 rupaye diye the",
});
assert.equal(fixedPayment.originalEntryId, originalPayment.entryId);
assert.equal(fixedPayment.kind, "payment");
assert.equal(fixedPayment.totalPaise, 8000);
assert.equal(fixedPayment.paidPaise, 0);
assert.equal(fixedPayment.balancePaise, 10000);
const oldPaymentRow = payFixDb
  .prepare("SELECT status FROM entries WHERE id = ?")
  .get(originalPayment.entryId) as unknown as { status: string };
assert.equal(oldPaymentRow.status, "corrected");
const fixedPaymentRow = payFixDb
  .prepare("SELECT status, reverses_entry_id, kind, amount_paise FROM entries WHERE id = ?")
  .get(fixedPayment.newEntryId) as unknown as {
  status: string;
  reverses_entry_id: number | null;
  kind: string;
  amount_paise: number;
};
assert.equal(fixedPaymentRow.status, "active");
assert.equal(fixedPaymentRow.reverses_entry_id, originalPayment.entryId);
assert.equal(fixedPaymentRow.kind, "payment");
assert.equal(fixedPaymentRow.amount_paise, 8000);
payFixDb.close();

// multi-name lookups resolve cross-script names and report unknown entries without throwing
const multiDb = openDb(":memory:");
seedIfEmpty(multiDb);
addCreditEntry(multiDb, {
  customer: "रमेश",
  items: [{ name: "आटा", qty: 2, unit: "kg" }],
  totalPaise: 18000,
  paidPaise: 0,
  rawUtterance: "test",
});
recordPayment(multiDb, "रमेश", 10000, "test");
addCreditEntry(multiDb, {
  customer: "सुनीता",
  items: [{ name: "चीनी", qty: 2, unit: "kg" }],
  totalPaise: 9000,
  paidPaise: 0,
  rawUtterance: "test",
});
const udhaarLatin = getUdhaarFor(multiDb, ["Ramesh", "Sunita"]);
assert.equal(udhaarLatin.totalPaise, 17000);
assert.equal(udhaarLatin.rows.length, 2);
assert.deepEqual(udhaarLatin.rows[0], { name: "रमेश", balancePaise: 8000, found: true });
assert.deepEqual(udhaarLatin.rows[1], { name: "सुनीता", balancePaise: 9000, found: true });
assert.deepEqual(udhaarLatin, getUdhaarFor(multiDb, ["रमेश", "सुनीता"]));
assert.deepEqual(getUdhaarFor(multiDb, ["रमेश", "Nobody"]), {
  totalPaise: 8000,
  rows: [
    { name: "रमेश", balancePaise: 8000, found: true },
    { name: "Nobody", balancePaise: 0, found: false },
  ],
});
const stockFor = getStockFor(multiDb, ["आटा", "tel"]);
assert.equal(stockFor.length, 2);
assert.deepEqual(stockFor[0], { name: "Flour", stock: { name: "Flour", unit: "kg", qty: 18, price_paise: 4200 } });
assert.deepEqual(stockFor[1], { name: "Oil", stock: { name: "Oil", unit: "litre", qty: 12, price_paise: 14000 } });
assert.deepEqual(getStockFor(multiDb, ["mystery"]), [{ name: "mystery", stock: null }]);
multiDb.close();

// ledgerSnapshot extension: entry detail fields, items, reversal info, and summary
const snapDb = openDb(":memory:");
seedIfEmpty(snapDb);
const snapRameshCredit = addCreditEntry(snapDb, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 2, unit: "kg" }],
  totalPaise: 20000,
  paidPaise: 5000,
  rawUtterance: "test",
});
const snapRameshCashSale = addCreditEntry(snapDb, {
  customer: "Ramesh",
  items: [{ name: "Sugar", qty: 1, unit: "kg" }],
  totalPaise: 3000,
  paidPaise: 3000,
  rawUtterance: "test",
});
recordPayment(snapDb, "Ramesh", 5000, "test");
const snapSunitaCredit = addCreditEntry(snapDb, {
  customer: "Sunita",
  items: [{ name: "Oil", qty: 1, unit: "litre" }],
  totalPaise: 12000,
  paidPaise: 0,
  rawUtterance: "test",
});
const snapVikramCredit = addCreditEntry(snapDb, {
  customer: "Vikram",
  items: [{ name: "Sugar", qty: 1, unit: "kg" }],
  totalPaise: 10000,
  paidPaise: 0,
  rawUtterance: "test",
});
const snapVikramFix = correctLastEntry(snapDb, {
  newTotalPaise: 7000,
  newItems: [{ name: "Sugar", qty: 2, unit: "kg" }],
  rawUtterance: "test",
});
addCreditEntry(snapDb, { customer: "Mohan", items: [], totalPaise: 4000, paidPaise: 0, rawUtterance: "test" });
recordPayment(snapDb, "Mohan", 4000, "test");
snapDb.prepare("UPDATE entries SET note = ? WHERE id = ?").run("Oil 1 L", snapSunitaCredit.entryId);

const snap = ledgerSnapshot(snapDb);
assert.deepEqual(
  snap.customers.map((row) => ({ name: row.name, balance_paise: row.balance_paise })),
  [
    { name: "Sunita", balance_paise: 12000 },
    { name: "Ramesh", balance_paise: 10000 },
    { name: "Vikram", balance_paise: 7000 },
    { name: "Mohan", balance_paise: 0 },
  ],
);
assert.equal(snap.summary.pending_paise, 29000);
assert.equal(snap.summary.customers_count, 4);
assert.equal(snap.summary.pending_customers_count, 3);
// B8: entries_today counts active entries only (a corrected original is excluded)
assert.equal(snap.summary.entries_today, 7);
// pending change only counts active entries: +15000 +12000 +7000 +4000 -5000 -4000
assert.equal(snap.summary.pending_change_today_paise, 29000);
assert.equal(snap.entries.length, 8);
assert.equal(typeof snap.summary.last_entry_at, "string");
assert.equal(snap.summary.last_entry_at, snap.entries[0]?.created_at);

const latestEntry = snap.entries[0];
assert.equal(latestEntry?.customer, "Mohan");
assert.equal(latestEntry?.kind, "payment");
assert.equal(latestEntry?.amount_paise, 4000);
assert.equal(latestEntry?.note, "");
assert.equal(latestEntry?.reverses_entry_id, null);
assert.equal(latestEntry?.reversed_amount_paise, null);
assert.deepEqual(latestEntry?.items, []);

const rameshCreditEntry = snap.entries.find((entry) => entry.id === snapRameshCredit.entryId);
assert.equal(rameshCreditEntry?.kind, "credit");
assert.equal(rameshCreditEntry?.paid_paise, 5000);
assert.equal(rameshCreditEntry?.note, "");
assert.equal(rameshCreditEntry?.reverses_entry_id, null);
assert.equal(rameshCreditEntry?.reversed_amount_paise, null);
assert.deepEqual(rameshCreditEntry?.items, [{ name: "Flour", qty: 2, unit: "kg" }]);

const cashSaleEntry = snap.entries.find((entry) => entry.id === snapRameshCashSale.entryId);
assert.equal(cashSaleEntry?.kind, "cash_sale");
assert.equal(cashSaleEntry?.paid_paise, 3000);
assert.deepEqual(cashSaleEntry?.items, [{ name: "Sugar", qty: 1, unit: "kg" }]);

const sunitaEntry = snap.entries.find((entry) => entry.id === snapSunitaCredit.entryId);
assert.equal(sunitaEntry?.note, "Oil 1 L");
assert.deepEqual(sunitaEntry?.items, [{ name: "Oil", qty: 1, unit: "litre" }]);

const vikramFixEntry = snap.entries.find((entry) => entry.id === snapVikramFix.newEntryId);
assert.equal(vikramFixEntry?.status, "active");
assert.equal(vikramFixEntry?.kind, "credit");
assert.equal(vikramFixEntry?.amount_paise, 7000);
assert.equal(vikramFixEntry?.reverses_entry_id, snapVikramCredit.entryId);
assert.equal(vikramFixEntry?.reversed_amount_paise, 10000);
assert.deepEqual(vikramFixEntry?.items, [{ name: "Sugar", qty: 2, unit: "kg" }]);

const vikramOriginalEntry = snap.entries.find((entry) => entry.id === snapVikramCredit.entryId);
assert.equal(vikramOriginalEntry?.status, "corrected");
assert.equal(vikramOriginalEntry?.reverses_entry_id, null);
assert.equal(vikramOriginalEntry?.reversed_amount_paise, null);
assert.deepEqual(vikramOriginalEntry?.items, [{ name: "Sugar", qty: 1, unit: "kg" }]);
snapDb.close();

// empty database yields zeroed summary and null last_entry_at
const emptySnapDb = openDb(":memory:");
assert.deepEqual(ledgerSnapshot(emptySnapDb), {
  customers: [],
  stock: [],
  entries: [],
  summary: {
    pending_paise: 0,
    customers_count: 0,
    pending_customers_count: 0,
    entries_today: 0,
    pending_change_today_paise: 0,
    last_entry_at: null,
  },
});
emptySnapDb.close();

// cross-script customer keys and lookups across all supported Indic scripts
assert.equal(customerKey("ரமேஷ்"), "ramesh");
assert.equal(customerKey("రమేష్"), "ramesh");
assert.equal(customerKey("রমেশ"), "ramesh");
assert.equal(customerKey("ರಮೇಶ"), "ramesh");
assert.equal(customerKey("രമേഷ്"), "ramesh");
assert.equal(customerKey("રમેશ"), "ramesh");
assert.equal(customerKey("ରମେଶ"), "ramesh");
assert.equal(customerKey("ਰਮੇਸ਼"), "ramesh");
assert.equal(customerKey("சுனிதா"), "cunita");
assert.equal(customerKey("रमेश कुमार"), customerKey("Ramesh Kumar"));
assert.equal(customerKey("रमेश कुमार"), "rameshkumar");

const crossDb = openDb(":memory:");
seedIfEmpty(crossDb);
addCreditEntry(crossDb, {
  customer: "रमेश",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test",
});
const rameshCustomer = findCustomerByName(crossDb, "रमेश");
assert.ok(rameshCustomer);
assert.equal(rameshCustomer.name, "रमेश");
for (const variant of ["ரமேஷ்", "రమేష్", "রমেশ", "ರಮೇಶ", "രമേഷ്", "રમેશ", "ରମେଶ", "ਰਮੇਸ਼", "Ramesh"]) {
  const match = findCustomerByName(crossDb, variant);
  assert.ok(match, "expected cross-script match for " + variant);
  assert.equal(match.id, rameshCustomer.id);
  assert.equal(match.name, "रमेश");
}
const countAfterRamesh = crossDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
assert.equal(countAfterRamesh.n, 1);

addCreditEntry(crossDb, {
  customer: "सुनीता",
  items: [{ name: "Sugar", qty: 1, unit: "kg" }],
  totalPaise: 4500,
  paidPaise: 0,
  rawUtterance: "test",
});
const tamilSunita = findCustomerByName(crossDb, "சுனிதா");
assert.ok(tamilSunita);
assert.equal(tamilSunita.name, "सुनीता");
assert.notEqual(tamilSunita.id, rameshCustomer.id);

addCreditEntry(crossDb, {
  customer: "रमेश कुमार",
  items: [],
  totalPaise: 1000,
  paidPaise: 0,
  rawUtterance: "test",
});
const kumarCustomer = findCustomerByName(crossDb, "Ramesh Kumar");
assert.ok(kumarCustomer);
assert.equal(kumarCustomer.name, "रमेश कुमार");
assert.notEqual(kumarCustomer.id, rameshCustomer.id);
assert.equal(findCustomerByName(crossDb, "रमेश कुमार")?.id, kumarCustomer.id);
const countAfterKumar = crossDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
assert.equal(countAfterKumar.n, 3);
crossDb.close();

// setItemPrice updates price without moving stock
const priceDb = openDb(":memory:");
seedIfEmpty(priceDb);
const sugarBefore = findItemStock(priceDb, "Sugar");
assert.ok(sugarBefore);
assert.deepEqual(setItemPrice(priceDb, "Sugar", 4800), {
  name: "Sugar",
  unit: "kg",
  qty: sugarBefore.qty,
  pricePaise: 4800,
});
const sugarAfter = findItemStock(priceDb, "Sugar");
assert.equal(sugarAfter?.price_paise, 4800);
assert.equal(sugarAfter?.qty, sugarBefore.qty);
const priceMovementCount = priceDb.prepare("SELECT COUNT(*) AS n FROM stock_movements").get() as unknown as { n: number };
assert.equal(priceMovementCount.n, 0);
assert.throws(() => setItemPrice(priceDb, "unicorn", 1000), /unknown_product:unicorn/);
assert.throws(() => setItemPrice(priceDb, "Sugar", 0), /bad_args/);
assert.throws(() => setItemPrice(priceDb, "Sugar", 1.5), /bad_args/);
priceDb.close();

// clearStock zeroes every item and writes negative movements for non-zero stock
const clearDb = openDb(":memory:");
seedIfEmpty(clearDb);
const clearBefore = clearDb
  .prepare("SELECT id, stock_qty FROM items ORDER BY id ASC")
  .all() as unknown as { id: number; stock_qty: number }[];
assert.ok(clearBefore.length > 0);
const cleared = clearStock(clearDb, "diwali stock check");
assert.equal(cleared.count, clearBefore.length);
const clearAfter = clearDb
  .prepare("SELECT id, stock_qty FROM items ORDER BY id ASC")
  .all() as unknown as { id: number; stock_qty: number }[];
assert.equal(clearAfter.length, clearBefore.length);
for (const row of clearAfter) assert.equal(row.stock_qty, 0);
const clearMovements = clearDb
  .prepare("SELECT item_id, delta_qty, reason FROM stock_movements ORDER BY id ASC")
  .all() as unknown as { item_id: number; delta_qty: number; reason: string }[];
const nonZeroBefore = clearBefore.filter((row) => row.stock_qty !== 0);
assert.equal(clearMovements.length, nonZeroBefore.length);
for (const movement of clearMovements) {
  const original = clearBefore.find((row) => row.id === movement.item_id);
  assert.ok(original);
  assert.equal(movement.delta_qty, -original.stock_qty);
  assert.ok(movement.delta_qty < 0);
  assert.equal(movement.reason, "diwali stock check");
}
assert.equal(findItemStock(clearDb, "Flour")?.qty, 0);
assert.equal(clearStock(clearDb, "again").count, clearBefore.length);
const movementCountAfterSecond = clearDb.prepare("SELECT COUNT(*) AS n FROM stock_movements").get() as unknown as { n: number };
assert.equal(movementCountAfterSecond.n, nonZeroBefore.length);
clearDb.close();

// lastEntryContext reports the latest active entry with aggregated item text
const ctxDb = openDb(":memory:");
assert.equal(lastEntryContext(ctxDb), null);
seedIfEmpty(ctxDb);
addCreditEntry(ctxDb, {
  customer: "रमेश",
  items: [
    { name: "Flour", qty: 2, unit: "kg" },
    { name: "Sugar", qty: 1, unit: "kg" },
  ],
  totalPaise: 9000,
  paidPaise: 0,
  rawUtterance: "test",
});
assert.deepEqual(lastEntryContext(ctxDb), {
  customer: "रमेश",
  kind: "credit",
  amountPaise: 9000,
  items: "Flour 2 kg, Sugar 1 kg",
});
recordPayment(ctxDb, "रमेश", 1000, "test");
assert.deepEqual(lastEntryContext(ctxDb), {
  customer: "रमेश",
  kind: "payment",
  amountPaise: 1000,
  items: "",
});
ctxDb.close();

// unit conversion: grams, paav, aadha/dedh/dhai kilo, dozen
assert.equal(convertQty(500, "gram", "kg"), 0.5);
assert.equal(convertQty(5, "g", "kg"), 0.005);
assert.equal(convertQty(1, "paav", "kg"), 0.25);
assert.equal(convertQty(1, "aadha kilo", "kg"), 0.5);
assert.equal(convertQty(1, "dedh kilo", "kg"), 1.5);
assert.equal(convertQty(1, "dhai kilo", "kg"), 2.5);
assert.equal(convertQty(1, "dozen", "pack"), 12);
assert.equal(convertQty(1, "kg", "litre"), null);

const unitDb = openDb(":memory:");
seedIfEmpty(unitDb);
assert.equal(catalogTotal(unitDb, [{ name: "Sugar", qty: 500, unit: "gram" }]), 2250);
const gramSale = addCreditEntry(unitDb, {
  customer: "Ramesh",
  items: [{ name: "Sugar", qty: 500, unit: "gram" }],
  totalPaise: 2250,
  paidPaise: 0,
  rawUtterance: "500 gram cheeni",
});
assert.equal(gramSale.balancePaise, 2250);
assert.equal(findItemStock(unitDb, "Sugar")?.qty, 14.5);
addCreditEntry(unitDb, {
  customer: "Ramesh",
  items: [{ name: "Sugar", qty: 5, unit: "gram" }],
  totalPaise: 100,
  paidPaise: 0,
  rawUtterance: "5 gram cheeni",
});
assert.equal(findItemStock(unitDb, "Sugar")?.qty, 14.495);
assert.equal(catalogTotal(unitDb, [{ name: "Sugar", qty: 1, unit: "paav" }]), 1125);
assert.equal(catalogTotal(unitDb, [{ name: "Sugar", qty: 1, unit: "dedh kilo" }]), 6750);
recordStockIn(unitDb, { item: "Sugar", qty: 500, unit: "gram", unitPricePaise: null, rawUtterance: "500 gram cheeni aayi" });
assert.equal(findItemStock(unitDb, "Sugar")?.qty, 14.995);
recordStockIn(unitDb, { item: "Tea", qty: 1, unit: "dozen", unitPricePaise: null, rawUtterance: "1 dozen chai patti aayi" });
assert.equal(findItemStock(unitDb, "Tea")?.qty, 22);
const dozenSale = addCreditEntry(unitDb, {
  customer: "Ramesh",
  items: [{ name: "Tea", qty: 1, unit: "dozen" }],
  totalPaise: 180000,
  paidPaise: 0,
  rawUtterance: "1 dozen chai patti",
});
assert.equal(dozenSale.balancePaise, 182350);
assert.equal(findItemStock(unitDb, "Tea")?.qty, 10);
unitDb.close();

// kilogram sale over-count rejection must not touch stock
const convDb = openDb(":memory:");
seedIfEmpty(convDb);
assert.throws(
  () =>
    addCreditEntry(convDb, {
      customer: "Ramesh",
      items: [{ name: "Sugar", qty: 50000, unit: "gram" }],
      totalPaise: 225000,
      paidPaise: 0,
      rawUtterance: "50 kg cheeni",
    }),
  /insufficient_stock:Sugar:15:kg/,
);
assert.equal(findItemStock(convDb, "Sugar")?.qty, 15);

// walk-in cash sale without a customer (fully paid) works; partial without customer is refused
const walkIn = addCreditEntry(convDb, {
  items: [{ name: "Sugar", qty: 2, unit: "kg" }],
  totalPaise: 9000,
  paidPaise: 9000,
  rawUtterance: "2 kilo cheeni cash",
});
assert.equal(walkIn.customer, "");
assert.equal(walkIn.balancePaise, 0);
const walkInRow = convDb
  .prepare("SELECT customer_id, kind FROM entries WHERE id = ?")
  .get(walkIn.entryId) as unknown as { customer_id: number | null; kind: string };
assert.equal(walkInRow.customer_id, null);
assert.equal(walkInRow.kind, "cash_sale");
assert.equal(findItemStock(convDb, "Sugar")?.qty, 13);
assert.throws(
  () =>
    addCreditEntry(convDb, {
      items: [{ name: "Rice", qty: 1, unit: "kg" }],
      totalPaise: 5500,
      paidPaise: 0,
      rawUtterance: "1 kilo chawal udhaar",
    }),
  /customer_required/,
);
assert.equal(findItemStock(convDb, "Rice")?.qty, 25);
convDb.close();

// quantity correction without a new total reprices from the catalog
const repriceDb = openDb(":memory:");
seedIfEmpty(repriceDb);
const riceSale = addCreditEntry(repriceDb, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 0,
  rawUtterance: "2 kilo chawal 110 rupaye",
});
const riceFix = correctLastEntry(repriceDb, {
  customer: "Ramesh",
  newItems: [{ name: "Rice", qty: 1, unit: "kg" }],
  rawUtterance: "2 kilo nahi 1 kilo",
});
assert.equal(riceFix.totalPaise, 5500);
assert.equal(riceFix.balancePaise, 5500);
assert.equal(findItemStock(repriceDb, "Rice")?.qty, 24);
assert.equal(riceSale.entryId, riceFix.originalEntryId);
const repricedItems = repriceDb
  .prepare("SELECT qty, unit FROM entry_items WHERE entry_id = ?")
  .all(riceFix.newEntryId) as unknown as { qty: number; unit: string }[];
assert.equal(repricedItems.length, 1);
assert.equal(repricedItems[0]?.qty, 1);
assert.equal(repricedItems[0]?.unit, "kg");
repriceDb.close();

// suggestion for a new product that shares a catalog word
const sugDb = openDb(":memory:");
seedIfEmpty(sugDb);
assert.equal(suggestCatalogItem(sugDb, "Coconut Oil"), "Oil");
assert.equal(suggestCatalogItem(sugDb, "Tea Biscuit"), "Tea");
assert.equal(suggestCatalogItem(sugDb, "maida"), null);
assert.equal(suggestCatalogItem(sugDb, "Dalda"), null);
assert.equal(findItemStock(sugDb, "चना"), null);
assert.equal(suggestCatalogItem(sugDb, "चना"), "Sugar");
assert.equal(findItemStock(sugDb, "तिल"), null);
assert.equal(suggestCatalogItem(sugDb, "तिल"), "Oil");
assert.equal(findItemStock(sugDb, "Dalia"), null);
assert.equal(suggestCatalogItem(sugDb, "Dalia"), "Dal");

// more units: aadha litre, quintal, and phrase unit not multiplying a numeric qty
assert.equal(convertQty(1, "aadha litre", "litre"), 0.5);
assert.equal(convertQty(1, "aadha litre", "litre"), 0.5);
assert.equal(convertQty(1, "quintal", "kg"), 100);
assert.equal(convertQty(1.5, "dedh kilo", "kg"), 1.5);
assert.equal(convertQty(1, "dedh kilo", "kg"), 1.5);
assert.equal(convertQty(1, "aadha dozen", "pack"), 6);

// eggs at Rs 72 a dozen: new item stored per piece (12 pieces at Rs 6),
// and restocking a per-piece item by dozen keeps the price per piece.
const eggDb = openDb(":memory:");
seedIfEmpty(eggDb);
const eggStock = recordStockIn(eggDb, { item: "Eggs", qty: 1, unit: "dozen", unitPricePaise: 7200, rawUtterance: "1 dozen eggs 72" });
assert.deepEqual({ name: eggStock.name, unit: eggStock.unit, qty: eggStock.qty, pricePaise: eggStock.pricePaise }, {
  name: "Eggs",
  unit: "piece",
  qty: 12,
  pricePaise: 600,
});
assert.equal(catalogTotal(eggDb, [{ name: "Eggs", qty: 1, unit: "piece" }]), 600);
assert.equal(catalogTotal(eggDb, [{ name: "Eggs", qty: 1, unit: "dozen" }]), 7200);
const eggRestock = recordStockIn(eggDb, { item: "Eggs", qty: 1, unit: "dozen", unitPricePaise: 12000, rawUtterance: "1 dozen eggs 120" });
assert.equal(eggRestock.qty, 24);
assert.equal(eggRestock.unit, "piece");
assert.equal(eggRestock.pricePaise, 1000);
eggDb.close();

// correcting a fully paid cash sale keeps paid equal to the new total
const cashFixDb = openDb(":memory:");
seedIfEmpty(cashFixDb);
const cashSale = addCreditEntry(cashFixDb, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 11000,
  rawUtterance: "2 kg chawal cash",
});
assert.equal(cashSale.balancePaise, 0);
const cashFix = correctLastEntry(cashFixDb, {
  newItems: [{ name: "Rice", qty: 1, unit: "kg" }],
  rawUtterance: "2 kg nahi 1 kg",
});
assert.equal(cashFix.totalPaise, 5500);
assert.equal(cashFix.paidPaise, 5500);
assert.equal(cashFix.kind, "cash_sale");
assert.equal(cashFix.balancePaise, 0);
assert.equal(findItemStock(cashFixDb, "Rice")?.qty, 24);
const cashFixRow = cashFixDb
  .prepare("SELECT amount_paise, paid_paise, kind FROM entries WHERE id = ?")
  .get(cashFix.newEntryId) as unknown as { amount_paise: number; paid_paise: number; kind: string };
assert.equal(cashFixRow.amount_paise, 5500);
assert.equal(cashFixRow.paid_paise, 5500);
assert.equal(cashFixRow.kind, "cash_sale");
cashFixDb.close();

// A1: stock-in price_unit conversion and default price bases
const a1Db = openDb(":memory:");
seedIfEmpty(a1Db);
const quintalDefault = recordStockIn(a1Db, {
  item: "Rice",
  qty: 1,
  unit: "quintal",
  unitPricePaise: 5500,
  rawUtterance: "1 quintal rice 55 rupaye kilo",
});
assert.deepEqual({ ...quintalDefault }, { name: "Rice", unit: "kg", qty: 125, pricePaise: 5500 });
assert.equal(findItemStock(a1Db, "Rice")?.price_paise, 5500);
const gramDefault = recordStockIn(a1Db, {
  item: "Sugar",
  qty: 500,
  unit: "gram",
  unitPricePaise: 4500,
  rawUtterance: "500 gram sugar 45 rupaye kilo",
});
assert.equal(gramDefault.unit, "kg");
assert.equal(gramDefault.qty, 15.5);
assert.equal(gramDefault.pricePaise, 4500);
const quintalExplicit = recordStockIn(a1Db, {
  item: "Rice",
  qty: 1,
  unit: "quintal",
  unitPricePaise: 5500,
  priceUnit: "quintal",
  rawUtterance: "1 quintal rice 55 rupaye quintal",
});
assert.equal(quintalExplicit.pricePaise, 55);
const eggDozen = recordStockIn(a1Db, {
  item: "Eggs",
  qty: 2,
  unit: "dozen",
  unitPricePaise: 7200,
  rawUtterance: "2 dozen eggs 72 rupees dozen",
});
assert.deepEqual({ ...eggDozen }, { name: "Eggs", unit: "piece", qty: 24, pricePaise: 600 });
const priceChange = stockInPriceChange(a1Db, {
  item: "Sugar",
  qty: 1,
  unit: "kg",
  unitPricePaise: 10000,
  rawUtterance: "sugar 100",
});
assert.deepEqual(priceChange, { name: "Sugar", oldPaise: 4500, newPaise: 10000 });
assert.equal(
  stockInPriceChange(a1Db, { item: "Sugar", qty: 1, unit: "kg", unitPricePaise: 5000, rawUtterance: "sugar 50" }),
  null,
);
assert.equal(
  stockInPriceChange(a1Db, { item: "Sugar", qty: 1, unit: "kg", unitPricePaise: 0, rawUtterance: "sugar no price" }),
  null,
);
a1Db.close();

// A2: first-name matching across scripts, ambiguity, new-customer override
const a2Db = openDb(":memory:");
seedIfEmpty(a2Db);
addCreditEntry(a2Db, { customer: "Ramesh Kumar", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
addCreditEntry(a2Db, { customer: "Sunita Sharma", items: [], totalPaise: 5000, paidPaise: 0, rawUtterance: "seed" });
assert.equal(matchCustomers(a2Db, "Ramesh").kind, "prefix");
assert.equal(findCustomerByName(a2Db, "Ramesh")?.name, "Ramesh Kumar");
assert.equal(findCustomerByName(a2Db, "रमेश")?.name, "Ramesh Kumar");
const prefixSale = addCreditEntry(a2Db, {
  customer: "Ramesh",
  items: [{ name: "Sugar", qty: 1, unit: "kg" }],
  totalPaise: 4500,
  paidPaise: 0,
  rawUtterance: "Ramesh ko cheeni",
});
assert.equal(prefixSale.customer, "Ramesh Kumar");
assert.equal(prefixSale.balancePaise, 14500);
const customerCountA2 = a2Db.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
assert.equal(customerCountA2.n, 2);
addCreditEntry(a2Db, { customer: "Ramesh Sharma", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
assert.equal(matchCustomers(a2Db, "Ramesh").kind, "multiple");
assert.throws(
  () =>
    addCreditEntry(a2Db, {
      customer: "Ramesh",
      items: [],
      totalPaise: 1000,
      paidPaise: 0,
      rawUtterance: "ambiguous",
    }),
  /customer_ambiguous:Ramesh Kumar\|Ramesh Sharma/,
);
const explicitNew = addCreditEntry(a2Db, {
  customer: "Ramesh",
  newCustomer: true,
  items: [],
  totalPaise: 2000,
  paidPaise: 0,
  rawUtterance: "new customer Ramesh",
});
assert.equal(explicitNew.customer, "Ramesh");
assert.equal(explicitNew.balancePaise, 2000);
// cross-script spelling is a direct match, not sound-only
const scriptMatch = matchCustomers(a2Db, "सुनीता");
assert.equal(scriptMatch.kind, "prefix");
assert.equal(scriptMatch.customer.name, "Sunita Sharma");
// B6: similar-sounding but differently spelled name asks instead of merging
addCreditEntry(a2Db, { customer: "Vijaya", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
assert.equal(matchCustomers(a2Db, "Vijay").kind, "phonetic");
assert.throws(
  () => addCreditEntry(a2Db, { customer: "Vijay", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "vijay" }),
  /customer_phonetic:Vijaya\|Vijay/,
);
a2Db.close();

// A4: item-level corrections keep the rest of the bill and adjust the total
const a4Db = openDb(":memory:");
seedIfEmpty(a4Db);
addCreditEntry(a4Db, {
  customer: "Ramesh",
  items: [
    { name: "Rice", qty: 2, unit: "kg" },
    { name: "Oil", qty: 1, unit: "litre" },
  ],
  totalPaise: 25000,
  paidPaise: 0,
  rawUtterance: "2 kg rice 1 litre oil 250",
});
const a4Fix = correctLastEntry(a4Db, {
  customer: "Ramesh",
  newItems: [{ name: "Rice", qty: 1, unit: "kg" }],
  rawUtterance: "rice 1 kg",
});
assert.equal(a4Fix.totalPaise, 19500);
assert.equal(a4Fix.balancePaise, 19500);
assert.equal(findItemStock(a4Db, "Rice")?.qty, 24);
assert.equal(findItemStock(a4Db, "Oil")?.qty, 11);
const a4Items = a4Db
  .prepare(
    `SELECT i.name AS name, ei.qty AS qty, ei.unit AS unit
       FROM entry_items ei JOIN items i ON i.id = ei.item_id
      WHERE ei.entry_id = ? ORDER BY i.name`,
  )
  .all(a4Fix.newEntryId) as unknown as { name: string; qty: number; unit: string }[];
assert.deepEqual(
  a4Items.map((row) => ({ name: row.name, qty: row.qty, unit: row.unit })),
  [
    { name: "Oil", qty: 1, unit: "litre" },
    { name: "Rice", qty: 1, unit: "kg" },
  ],
);
const a4Remove = correctLastEntry(a4Db, {
  customer: "Ramesh",
  removeItems: ["Oil"],
  rawUtterance: "oil hata do",
});
assert.equal(a4Remove.totalPaise, 5500);
assert.equal(findItemStock(a4Db, "Oil")?.qty, 12);
const a4Swap = correctLastEntry(a4Db, {
  customer: "Ramesh",
  removeItems: ["Rice"],
  newItems: [{ name: "Sugar", qty: 1, unit: "kg" }],
  rawUtterance: "rice ki jagah sugar",
});
assert.equal(a4Swap.totalPaise, 4500);
assert.equal(findItemStock(a4Db, "Rice")?.qty, 25);
assert.equal(findItemStock(a4Db, "Sugar")?.qty, 14);
assert.throws(
  () => correctLastEntry(a4Db, { customer: "Ramesh", removeItems: ["Oil"], rawUtterance: "oil hatao" }),
  /item_not_in_entry:Oil/,
);
const zeroDb = openDb(":memory:");
seedIfEmpty(zeroDb);
const zeroSale = addCreditEntry(zeroDb, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4000,
  paidPaise: 0,
  rawUtterance: "flour 40",
});
assert.ok(zeroSale.entryId > 0);
assert.throws(
  () => correctLastEntry(zeroDb, { customer: "Ramesh", removeItems: ["Flour"], rawUtterance: "flour hatao" }),
  /total_required/,
);
zeroDb.close();
// B4: part-paid correction that would leave paid > total
const b4Db = openDb(":memory:");
seedIfEmpty(b4Db);
addCreditEntry(b4Db, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 8000,
  rawUtterance: "2 kg rice 110, 80 paid",
});
assert.throws(
  () => correctLastEntry(b4Db, { customer: "Ramesh", newItems: [{ name: "Rice", qty: 1, unit: "kg" }], rawUtterance: "1 kg" }),
  /paid_exceeds_total:8000:5500/,
);
b4Db.close();
a4Db.close();

// A5: pristine detection and seed-demo --if-empty protects real data
const pristineDb = openDb(":memory:");
assert.equal(isPristineDb(pristineDb), true);
seedIfEmpty(pristineDb);
assert.equal(isPristineDb(pristineDb), true);
addCreditEntry(pristineDb, {
  items: [{ name: "Sugar", qty: 1, unit: "kg" }],
  totalPaise: 4500,
  paidPaise: 4500,
  rawUtterance: "walk-in cash",
});
assert.equal(isPristineDb(pristineDb), false);
pristineDb.close();
const changedPriceDb = openDb(":memory:");
seedIfEmpty(changedPriceDb);
setItemPrice(changedPriceDb, "Sugar", 4700);
assert.equal(isPristineDb(changedPriceDb), false);
changedPriceDb.close();

mkdirSync("tmp", { recursive: true });
const seedDbPath = join("tmp", `audit-seed-${process.pid}.db`);
rmSync(seedDbPath, { force: true });
{
  const seedDb = openDb(seedDbPath);
  seedIfEmpty(seedDb);
  addCreditEntry(seedDb, {
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    totalPaise: 4500,
    paidPaise: 4500,
    rawUtterance: "walk-in cash",
  });
  seedDb.close();
  const result = spawnSync(process.execPath, ["scripts/seed-demo.ts", "--if-empty"], {
    env: { ...process.env, DUKAAN_DB_PATH: seedDbPath },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("skipped"), result.stdout);
  const reopened = openDb(seedDbPath);
  const count = reopened.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number };
  assert.equal(count.n, 1);
  const customerCount = reopened.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
  assert.equal(customerCount.n, 0);
  reopened.close();
}
rmSync(seedDbPath, { force: true });
rmSync(`${seedDbPath}-wal`, { force: true });
rmSync(`${seedDbPath}-shm`, { force: true });

// B5: a zero price in stock-in means no price given
const b5Db = openDb(":memory:");
seedIfEmpty(b5Db);
const b5Stock = recordStockIn(b5Db, {
  item: "Sugar",
  qty: 2,
  unit: "kg",
  unitPricePaise: 0,
  rawUtterance: "2 kg sugar no price",
});
assert.equal(b5Stock.pricePaise, 4500);
assert.equal(b5Stock.qty, 17);
assert.equal(findItemStock(b5Db, "Sugar")?.price_paise, 4500);
b5Db.close();

// B8: shared totals are positive balances only, active entries only
const b8Db = openDb(":memory:");
seedIfEmpty(b8Db);
addCreditEntry(b8Db, { customer: "Advance", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
recordPayment(b8Db, "Advance", 15000, "overpaid");
addCreditEntry(b8Db, { customer: "Owes", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
const b8Udhaar = getUdhaar(b8Db);
assert.equal(b8Udhaar.totalPaise, 10000);
assert.equal(ledgerSnapshot(b8Db).summary.pending_paise, 10000);
assert.equal(getUdhaarFor(b8Db, ["Advance", "Owes"]).totalPaise, 10000);
const b8FixDb = openDb(":memory:");
seedIfEmpty(b8FixDb);
addCreditEntry(b8FixDb, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "seed",
});
correctLastEntry(b8FixDb, { customer: "Ramesh", newTotalPaise: 4000, rawUtterance: "fix" });
assert.equal(ledgerSnapshot(b8FixDb).summary.entries_today, 1);
assert.equal(getDailySummary(b8FixDb).entries, 1);
b8FixDb.close();
b8Db.close();

// B9: "today" uses IST (UTC+5:30) in both screen snapshot and voice summary
const b9Db = openDb(":memory:");
seedIfEmpty(b9Db);
const b9First = addCreditEntry(b9Db, {
  customer: "Ramesh",
  items: [],
  totalPaise: 10000,
  paidPaise: 0,
  rawUtterance: "2 am IST",
});
const b9Second = addCreditEntry(b9Db, {
  customer: "Sunita",
  items: [],
  totalPaise: 5000,
  paidPaise: 0,
  rawUtterance: "11:30 pm IST yesterday",
});
b9Db.prepare("UPDATE entries SET created_at = ? WHERE id = ?").run("2026-12-27 20:30:00", b9First.entryId);
b9Db.prepare("UPDATE entries SET created_at = ? WHERE id = ?").run("2026-12-27 18:00:00", b9Second.entryId);
const b9Now = Date.parse("2026-12-28T10:00:00+05:30");
const b9Snap = ledgerSnapshot(b9Db, b9Now);
assert.equal(b9Snap.summary.entries_today, 1);
assert.equal(b9Snap.summary.pending_change_today_paise, 10000);
const b9Daily = getDailySummary(b9Db, b9Now);
assert.equal(b9Daily.entries, 1);
assert.equal(b9Daily.udhaarPaise, 10000);
b9Db.close();

// C1: spoken fractions
assert.equal(convertQty(2, "aadha kilo", "kg"), 1);
assert.equal(convertQty(0.5, "dozen", "piece"), 6);
assert.equal(convertQty(0.5, "aadha dozen", "piece"), 6);
assert.equal(convertQty(1, "aadha dozen", "piece"), 6);
assert.equal(convertQty(1.5, "dedh kilo", "kg"), 1.5);
assert.equal(convertQty(1, "dedh litre", "litre"), 1.5);
const c2Db = openDb(":memory:");
seedIfEmpty(c2Db);
assert.equal(findItemStock(c2Db, "ময়দা"), null);
c2Db.close();

// C3: a zero payment is refused
const c3Db = openDb(":memory:");
seedIfEmpty(c3Db);
addCreditEntry(c3Db, { customer: "Ramesh", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
assert.throws(() => recordPayment(c3Db, "Ramesh", 0, "zero payment"), /zero_payment/);
assert.equal(getUdhaarFor(c3Db, ["Ramesh"]).rows[0]?.balancePaise, 10000);
c3Db.close();

// C4: sales and corrections write stock movements and store unit price
const c4Db = openDb(":memory:");
seedIfEmpty(c4Db);
addCreditEntry(c4Db, {
  customer: "Ramesh",
  items: [{ name: "Sugar", qty: 2, unit: "kg" }],
  totalPaise: 9000,
  paidPaise: 0,
  rawUtterance: "2 kg sugar",
});
const c4Sale = c4Db
  .prepare(
    `SELECT sm.delta_qty AS delta_qty, sm.reason AS reason, ei.unit_price_paise AS unit_price
       FROM stock_movements sm
       JOIN items i ON i.id = sm.item_id
       JOIN entry_items ei ON ei.item_id = i.id
      WHERE i.name = 'Sugar'`,
  )
  .get() as unknown as { delta_qty: number; reason: string; unit_price: number };
assert.equal(c4Sale.delta_qty, -2);
assert.ok(c4Sale.reason.startsWith("sale: "));
assert.equal(c4Sale.unit_price, 4500);
correctLastEntry(c4Db, {
  customer: "Ramesh",
  newItems: [{ name: "Sugar", qty: 1, unit: "kg" }],
  rawUtterance: "sugar 1 kg",
});
const c4Correction = c4Db
  .prepare(
    `SELECT delta_qty, reason FROM stock_movements
      WHERE reason LIKE 'correction: %' ORDER BY id DESC LIMIT 1`,
  )
  .get() as unknown as { delta_qty: number; reason: string };
assert.equal(c4Correction.delta_qty, 1);
assert.ok(c4Correction.reason.includes("sugar 1 kg"));
c4Db.close();

// C5: Urdu customer name falls back to the plain normalised name
const c5Db = openDb(":memory:");
seedIfEmpty(c5Db);
const c5First = addCreditEntry(c5Db, { customer: "محمد", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
const c5Second = addCreditEntry(c5Db, { customer: "محمد", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
assert.equal(c5First.customer, "محمد");
assert.equal(c5Second.customer, "محمد");
assert.equal(c5Second.balancePaise, 2000);
assert.equal((c5Db.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number }).n, 1);
c5Db.close();

// Item 1: singular and plural count units match; bottle is not a box
const i1Db = openDb(":memory:");
seedIfEmpty(i1Db);
assert.equal(convertQty(1, "bottles", "bottle"), 1);
assert.equal(convertQty(1, "boxes", "box"), 1);
assert.equal(convertQty(1, "bags", "bag"), 1);
assert.equal(convertQty(1, "bottle", "box"), null);
assert.equal(convertQty(1, "bag", "box"), null);
const i1Stock = recordStockIn(i1Db, {
  item: "Cold Coffee",
  qty: 24,
  unit: "bottles",
  unitPricePaise: 3000,
  priceUnit: "bottle",
  rawUtterance: "24 bottles",
});
assert.deepEqual({ ...i1Stock }, { name: "Cold Coffee", unit: "bottle", qty: 24, pricePaise: 3000 });
assert.equal(catalogTotal(i1Db, [{ name: "Cold Coffee", qty: 1, unit: "bottle" }]), 3000);
assert.equal(catalogTotal(i1Db, [{ name: "Cold Coffee", qty: 1, unit: "bottles" }]), 3000);
const i1Sale = addCreditEntry(i1Db, {
  customer: "Ramesh",
  items: [{ name: "Cold Coffee", qty: 1, unit: "bottle" }],
  totalPaise: 3000,
  paidPaise: 0,
  rawUtterance: "1 bottle",
});
assert.equal(i1Sale.balancePaise, 3000);
assert.equal(findItemStock(i1Db, "Cold Coffee")?.qty, 23);
assert.throws(
  () =>
    addCreditEntry(i1Db, {
      customer: "Ramesh",
      items: [{ name: "Cold Coffee", qty: 1, unit: "box" }],
      totalPaise: 3000,
      paidPaise: 0,
      rawUtterance: "1 box",
    }),
  /unit_mismatch:Cold Coffee:bottle:box/,
);
assert.equal(findItemStock(i1Db, "Cold Coffee")?.qty, 23);
i1Db.close();
console.log("Item 1 singular/plural count units ok");

// Item 2: correction total uses the unit price saved with the sale
const i2Db = openDb(":memory:");
seedIfEmpty(i2Db);
addCreditEntry(i2Db, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 0,
  rawUtterance: "2 kg rice 110",
});
setItemPrice(i2Db, "Rice", 10000);
const i2Fix = correctLastEntry(i2Db, {
  customer: "Ramesh",
  newItems: [{ name: "Rice", qty: 1, unit: "kg" }],
  rawUtterance: "rice 1 kg",
});
assert.equal(i2Fix.totalPaise, 5500);
assert.equal(i2Fix.balancePaise, 5500);
const i2Saved = i2Db
  .prepare(
    `SELECT ei.unit_price_paise AS unit_price
       FROM entry_items ei JOIN items i ON i.id = ei.item_id
      WHERE ei.entry_id = ? AND i.name = 'Rice'`,
  )
  .get(i2Fix.newEntryId) as unknown as { unit_price: number };
assert.equal(i2Saved.unit_price, 5500);
const i2Add = correctLastEntry(i2Db, {
  customer: "Ramesh",
  newItems: [{ name: "Sugar", qty: 1, unit: "kg" }],
  rawUtterance: "sugar bhi add karo",
});
assert.equal(i2Add.totalPaise, 10000);
i2Db.close();
console.log("Item 2 saved sale unit price correction ok");

// Item 6: ignore honorifics when matching a customer, except when they are the whole name
const i6Db = openDb(":memory:");
seedIfEmpty(i6Db);
addCreditEntry(i6Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
addCreditEntry(i6Db, { customer: "Anil Verma", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
addCreditEntry(i6Db, { customer: "Bhai", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
for (const variant of ["Ramesh bhai", "Ramesh ji", "Ramesh bhaiya", "Ramesh didi", "Ramesh भाई", "Ramesh जी"]) {
  assert.equal(findCustomerByName(i6Db, variant)?.name, "Ramesh", `honorific match failed for ${variant}`);
}
assert.equal(findCustomerByName(i6Db, "Anil Verma bhai")?.name, "Anil Verma");
assert.equal(findCustomerByName(i6Db, "Bhai")?.name, "Bhai");
assert.equal(matchCustomers(i6Db, "Bhai").kind, "exact");
i6Db.close();

// Item 2: item matching strips quantity/unit/pack words, crosses scripts and small spelling differences.
const itemMatchDb = openDb(":memory:");
seedIfEmpty(itemMatchDb);
assert.equal(findItemStock(itemMatchDb, "Tea packet")?.name, "Tea");
assert.equal(findItemStock(itemMatchDb, "चावल 2 kg")?.name, "Rice");
recordStockIn(itemMatchDb, { item: "मैगी", qty: 10, unit: "pack", unitPricePaise: 1400, rawUtterance: "10 मैगी" });
assert.equal(findItemStock(itemMatchDb, "Maigi")?.name, "मैगी");
assert.equal(findItemStock(itemMatchDb, "Maggi"), null);
assert.equal(suggestCatalogItem(itemMatchDb, "Maggi"), "मैगी");
assert.equal(findItemStock(itemMatchDb, "Maggie"), null);
assert.equal(suggestCatalogItem(itemMatchDb, "Maggie"), "मैगी");
assert.equal(findItemStock(itemMatchDb, "Maggi packet"), null);
assert.equal(suggestCatalogItem(itemMatchDb, "Maggi packet"), "मैगी");
assert.equal(findItemStock(itemMatchDb, "Maggi ka packet"), null);
assert.equal(suggestCatalogItem(itemMatchDb, "Maggi ka packet"), "मैगी");
assert.equal(findItemStock(itemMatchDb, "Coconut Oil"), null);
assert.equal(suggestCatalogItem(itemMatchDb, "Coconut Oil"), "Oil");
assert.equal(findItemStock(itemMatchDb, "Tea Biscuit"), null);
assert.equal(suggestCatalogItem(itemMatchDb, "Tea Biscuit"), "Tea");
const itemMatchEnDb = openDb(":memory:");
seedIfEmpty(itemMatchEnDb);
recordStockIn(itemMatchEnDb, { item: "Maggi", qty: 10, unit: "pack", unitPricePaise: 1400, rawUtterance: "10 Maggi" });
assert.equal(findItemStock(itemMatchEnDb, "मैगी"), null);
assert.equal(suggestCatalogItem(itemMatchEnDb, "मैगी"), "Maggi");
assert.equal(findItemStock(itemMatchEnDb, "Maggie"), null);
assert.equal(suggestCatalogItem(itemMatchEnDb, "Maggie"), "Maggi");
assert.equal(findItemStock(itemMatchEnDb, "मैगी पैकेट"), null);
assert.equal(suggestCatalogItem(itemMatchEnDb, "मैगी पैकेट"), "Maggi");
itemMatchEnDb.close();
itemMatchDb.close();

// Silent matching never merges similar-sounding names; suggestions keep them discoverable.
const neverMatchPairs: [string, string][] = [
  ["चना", "चीनी"],
  ["चूना", "चीनी"],
  ["तिल", "तेल"],
  ["मूंग", "Maggi"],
  ["Dalia", "Dal"],
  ["Til", "Tel"],
  ["Chana", "Chini"],
];
for (const [first, second] of neverMatchPairs) {
  for (const [saved, query] of [
    [first, second],
    [second, first],
  ] as const) {
    const pairDb = openDb(":memory:");
    recordStockIn(pairDb, { item: saved, qty: 10, unit: "kg", unitPricePaise: 1000, rawUtterance: `seed ${saved}` });
    assert.equal(findItemStock(pairDb, query), null, `${query} must not silently match ${saved}`);
    assert.equal(suggestCatalogItem(pairDb, query), saved, `${query} should suggest ${saved}`);
    pairDb.close();
  }
}

// Item 3: correction accepts a spoken item name with quantity/unit in it.
const corr3Db = openDb(":memory:");
seedIfEmpty(corr3Db);
addCreditEntry(corr3Db, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 0,
  rawUtterance: "seed",
});
const corr3 = correctLastEntry(corr3Db, {
  customer: "Ramesh",
  newItems: [{ name: "चावल 2 kg", qty: 1, unit: "kg" }],
  rawUtterance: "1 kg rice",
});
assert.equal(corr3.totalPaise, 5500);
const corr3Items = corr3Db
  .prepare(`SELECT i.name AS name, ei.qty AS qty, ei.unit AS unit FROM entry_items ei JOIN items i ON i.id = ei.item_id WHERE ei.entry_id = ?`)
  .all(corr3.newEntryId) as unknown as { name: string; qty: number; unit: string }[];
assert.equal(corr3Items.length, 1);
assert.equal(corr3Items[0]?.name, "Rice");
assert.equal(corr3Items[0]?.qty, 1);
assert.equal(corr3Items[0]?.unit, "kg");
corr3Db.close();

// Item 4: a correction that changes nothing writes nothing.
const noopDb = openDb(":memory:");
seedIfEmpty(noopDb);
addCreditEntry(noopDb, {
  customer: "Ramesh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 0,
  rawUtterance: "seed",
});
const noopEntriesBefore = (noopDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
assert.throws(
  () =>
    correctLastEntry(noopDb, {
      customer: "Ramesh",
      newItems: [{ name: "Rice", qty: 2, unit: "kg" }],
      rawUtterance: "same",
    }),
  /no_change/,
);
assert.equal((noopDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, noopEntriesBefore);
assert.equal(findItemStock(noopDb, "Rice")?.qty, 23);
const noopStatus = noopDb.prepare("SELECT status FROM entries ORDER BY id DESC LIMIT 1").get() as unknown as { status: string };
assert.equal(noopStatus.status, "active");
noopDb.close();

console.log("wave B ledger fixes ok");
console.log("wave A ledger fixes ok");
console.log("unit and product fixes ok");
console.log("ledger check ok");
db.close();
