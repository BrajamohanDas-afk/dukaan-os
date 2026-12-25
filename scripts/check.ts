import assert from "node:assert/strict";
import { addCreditEntry, catalogTotal, getStock, getUdhaar, openDb, recordPayment, seedIfEmpty } from "../src/db.ts";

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

console.log("ledger check ok");
db.close();
