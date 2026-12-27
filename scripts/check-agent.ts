import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { addCreditEntry, findCustomerByName, getStock, openDb, recordStockIn, seedIfEmpty } from "../src/db.ts";
import { classifyConfirmation, handleUtterance, isPlausiblePersonName, type VoiceResult } from "../src/agent.ts";
import { resolveResponseLanguage } from "../src/voice.ts";

// --- isPlausiblePersonName ---
assert.equal(isPlausiblePersonName("रमेश"), true);
assert.equal(isPlausiblePersonName("Ramesh"), true);
assert.equal(isPlausiblePersonName("Sunita Sharma"), true);
assert.equal(isPlausiblePersonName("S. Ramesh"), true);
assert.equal(isPlausiblePersonName("रमेश कुमार"), true);

assert.equal(isPlausiblePersonName(""), false);
assert.equal(isPlausiblePersonName("In that also add 1 kg of rice and 5 packets of tea."), false);
assert.equal(isPlausiblePersonName("Ramesh 2kg"), false);
assert.equal(isPlausiblePersonName("Ramesh, add"), false);
assert.equal(isPlausiblePersonName("one two three four five"), false);
console.log("isPlausiblePersonName ok");

// --- resolveResponseLanguage ---
assert.equal(resolveResponseLanguage("Give me the stock", null, null, null), "en-IN");
assert.equal(resolveResponseLanguage("Do it now", null, null, null), "en-IN");
assert.equal(resolveResponseLanguage("Ramesh ke khate mein 2 kilo aata", null, null, null), "hi-IN");

const nativeCases: { text: string; expected: string }[] = [
  { text: "रमेश", expected: "hi-IN" },
  { text: "ரமேஷ்", expected: "ta-IN" },
  { text: "రమేష్", expected: "te-IN" },
  { text: "রমেশ", expected: "bn-IN" },
  { text: "ರಮೇಶ್", expected: "kn-IN" },
  { text: "രമേഷ്", expected: "ml-IN" },
  { text: "રમેશ", expected: "gu-IN" },
  { text: "ਰਮੇਸ਼", expected: "pa-IN" },
  { text: "ରମେଶ", expected: "or-IN" },
];
for (const nativeCase of nativeCases) {
  assert.equal(resolveResponseLanguage(nativeCase.text, "en-IN", null, "en-IN"), nativeCase.expected);
}

assert.equal(resolveResponseLanguage("हाँ", "hi-IN", null, "en-IN"), "hi-IN");
assert.equal(resolveResponseLanguage("haan", "ta-IN", null, "ta-IN"), "ta-IN");
assert.equal(resolveResponseLanguage("Give me the stock", null, null, "ta-IN"), "en-IN");
assert.equal(resolveResponseLanguage("", "en-IN", null, "hi-IN"), "hi-IN");
assert.equal(resolveResponseLanguage("Give me the stock", "en-IN", "ta-IN", "hi-IN"), "ta-IN");
console.log("resolveResponseLanguage ok");

// --- mocked network ---
interface MockToolCall {
  name: string;
  arguments: string;
}

interface MockChatMessage {
  role: string;
  content: string | null;
}

interface CapturedChatBody {
  messages?: MockChatMessage[];
}

let mockTranscript = "";
let mockIntent = "chatter";
let mockToolCall: MockToolCall | null = null;
const capturedChatBodies: CapturedChatBody[] = [];
let chatCallCount = 0;
let mockTtsStatus = 200;

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const mockFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url).pathname;
  if (path === "/speech-to-text") {
    return jsonResponse({ transcript: mockTranscript, language_code: "en-IN" });
  }
  if (path === "/v2/systemone") {
    return jsonResponse({ answers: { intent: { choice: mockIntent, confidence: 0.9 } } });
  }
  if (path === "/v2/chat/completions") {
    chatCallCount += 1;
    const bodyText = typeof init?.body === "string" ? init.body : "";
    capturedChatBodies.push(JSON.parse(bodyText) as CapturedChatBody);
    const tool = mockToolCall;
    if (tool === null) {
      return jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
    }
    return jsonResponse({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "call_1", type: "function", function: tool }],
          },
          finish_reason: "tool_calls",
        },
      ],
    });
  }
  if (path === "/translate") {
    const parsed = typeof init?.body === "string" ? (JSON.parse(init.body) as { input?: string }) : {};
    return jsonResponse({ translated_text: parsed.input ?? "" });
  }
  if (path === "/text-to-speech") {
    if (mockTtsStatus !== 200) {
      return new Response("service unavailable", { status: mockTtsStatus });
    }
    return jsonResponse({ audios: ["AA=="] });
  }
  throw new Error(`unexpected fetch path: ${path}`);
};
globalThis.fetch = mockFetch;

function configureMock(transcript: string, intent: string, tool: MockToolCall | null): void {
  mockTranscript = transcript;
  mockIntent = intent;
  mockToolCall = tool;
}

async function speak(db: DatabaseSync): Promise<VoiceResult> {
  return handleUtterance(db, "test-key", Buffer.from("fake-audio"), null);
}

function countCustomers(db: DatabaseSync): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM customers").get() as { count: number };
  return row.count;
}

const db = openDb(":memory:");
seedIfEmpty(db);

// (1) follow-up sale uses recent-entry context and reuses the previous customer
addCreditEntry(db, {
  customer: "रमेश",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "test seed entry",
});
const followUpTranscript = "In that also add 1 kg of rice and 5 packets of tea.";
configureMock(followUpTranscript, "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "रमेश",
    items: [
      { name: "Rice", qty: 1, unit: "kg" },
      { name: "Tea", qty: 5, unit: "pack" },
    ],
  }),
});
let reply = await speak(db);
assert.ok(reply.confirmation.includes("रमेश's khata"), `follow-up reply was: ${reply.confirmation}`);
const latestChatBody = capturedChatBodies.at(-1);
const systemTexts = (latestChatBody?.messages ?? [])
  .filter((message) => message.role === "system")
  .map((message) => message.content ?? "");
assert.ok(systemTexts.length >= 2, "recent-entry context should add a second system message");
assert.ok(systemTexts.some((text) => text.includes("रमेश")), "system messages should include the recent customer");
console.log("follow-up context ok");

// (2) bogus customer (the whole sentence) must not create a customer or offer new-customer confirmation
const customersBeforeBogus = countCustomers(db);
const chatBeforeBogus = chatCallCount;
configureMock(followUpTranscript, "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: followUpTranscript,
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
  }),
});
reply = await speak(db);
assert.equal(chatCallCount, chatBeforeBogus + 1, "no pending confirmation should remain after a successful known-customer write");
assert.ok(!reply.confirmation.includes("is a new customer"), `bogus customer reply was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes("did not catch the customer name"), `bogus customer reply was: ${reply.confirmation}`);
assert.equal(findCustomerByName(db, followUpTranscript), null);
assert.equal(countCustomers(db), customersBeforeBogus);
configureMock("rice tea", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "rice tea",
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
  }),
});
reply = await speak(db);
assert.ok(!reply.confirmation.includes("is a new customer"), `item-word customer reply was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes("did not catch the customer name"), `item-word customer reply was: ${reply.confirmation}`);
assert.equal(countCustomers(db), customersBeforeBogus);
console.log("bogus customer rejection ok");

// (3) set_item_price updates the price without changing stock
recordStockIn(db, { item: "Maggie", qty: 10, unit: "pack", unitPricePaise: 0, rawUtterance: "test stock in Maggie" });
assert.equal(getStock(db, "Maggie")[0]?.price_paise, 0);
configureMock("Update the price of Maggie of one packet to ₹20.", "stock_adjust", {
  name: "set_item_price",
  arguments: JSON.stringify({ item: "Maggie", unit_price_paise: 2000 }),
});
reply = await speak(db);
assert.equal(getStock(db, "Maggie")[0]?.price_paise, 2000);
assert.equal(getStock(db, "Maggie")[0]?.qty, 10);
assert.ok(reply.confirmation.includes("₹20"), `price reply was: ${reply.confirmation}`);
console.log("set_item_price ok");

// (4) clear_stock asks confirmation, then executes on "haan" without calling chat
const stockCountBefore = getStock(db).length;
const riceBefore = getStock(db, "Rice")[0]?.qty ?? 0;
assert.ok(riceBefore > 0);
configureMock("Remove all my inventory", "stock_adjust", {
  name: "clear_stock",
  arguments: JSON.stringify({ reason: "Remove all my inventory" }),
});
reply = await speak(db);
assert.ok(reply.confirmation.includes("Say yes to clear"), `clear prompt was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes(`all ${stockCountBefore} items in stock to 0`), `clear prompt was: ${reply.confirmation}`);
assert.equal(getStock(db, "Rice")[0]?.qty, riceBefore);

configureMock("haan", "chatter", null);
const chatBeforeConfirm = chatCallCount;
reply = await speak(db);
assert.equal(chatCallCount, chatBeforeConfirm, "confirmation must not call chat completions");
assert.ok(reply.confirmation.startsWith("Stock cleared."), `clear reply was: ${reply.confirmation}`);
assert.ok(getStock(db).every((row) => row.qty === 0), "all stock quantities should be 0 after clear");
console.log("clear_stock confirmation ok");

// (5) adjust_stock with delta 0 is rejected with a price hint
configureMock("Update the price of Maggie of one packet to ₹20.", "stock_adjust", {
  name: "adjust_stock",
  arguments: JSON.stringify({ item: "Maggie", delta_qty: 0, reason: "Price update: one packet to ₹20" }),
});
reply = await speak(db);
assert.ok(reply.confirmation.includes("No stock change"), `zero-delta reply was: ${reply.confirmation}`);
console.log("adjust_stock zero delta ok");

// (6) pending confirmations are isolated per session
configureMock("SessionTestUser bought 1 kg rice for 50 rupees", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({ customer: "SessionTestUser", items: [{ name: "Rice", qty: 1, unit: "kg" }], total_paise: 5000 }),
});
const promptA = await handleUtterance(db, "test-key", Buffer.from("fake-audio"), null, "session-a");
assert.ok(promptA.confirmation.includes("new customer"), `session-a prompt was: ${promptA.confirmation}`);
configureMock("yes", "chatter", null);
const replyB = await handleUtterance(db, "test-key", Buffer.from("fake-audio"), null, "session-b");
assert.ok(!replyB.confirmation.startsWith("Stock cleared") && replyB.tool === null, "session-b 'yes' must not confirm session-a pending");
assert.equal(findCustomerByName(db, "SessionTestUser"), null);
configureMock("no", "chatter", null);
await handleUtterance(db, "test-key", Buffer.from("fake-audio"), null, "session-a");
assert.equal(findCustomerByName(db, "SessionTestUser"), null);
console.log("per-session pending isolation ok");

// (7) ambiguous yes+no asks again and keeps the pending action
assert.equal(classifyConfirmation("Haan nahi rehne do"), "ambiguous");
assert.equal(classifyConfirmation("haan"), "yes");
assert.equal(classifyConfirmation("nahi"), "no");
assert.equal(classifyConfirmation("nahi mat karo"), "no");
assert.equal(classifyConfirmation("haan ji"), "yes");
const ambDb = openDb(":memory:");
seedIfEmpty(ambDb);
configureMock("Add 1 kg Sugar to Mohan's khata, 45 rupees", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Mohan",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_paise: 4500,
    paid_paise: 0,
  }),
});
reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "amb");
assert.ok(reply.confirmation.includes("new customer"), `new customer prompt was: ${reply.confirmation}`);
configureMock("Haan nahi rehne do", "chatter", null);
reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "amb");
assert.ok(reply.confirmation.includes("both yes and no"), `ambiguous reply was: ${reply.confirmation}`);
assert.equal(findCustomerByName(ambDb, "Mohan"), null, "ambiguous answer must not save the sale");
configureMock("haan", "chatter", null);
reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "amb");
assert.ok(reply.confirmation.includes("Mohan's khata"), `confirm reply was: ${reply.confirmation}`);
assert.ok(findCustomerByName(ambDb, "Mohan"));
assert.equal(getStock(ambDb, "Sugar")[0]?.qty, 14);
console.log("ambiguous confirmation ok");

// (8) walk-in cash sale works without customer; partial without customer asks for a name
configureMock("2 kg sugar cash, 90 rupees", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    items: [{ name: "Sugar", qty: 2, unit: "kg" }],
    total_paise: 9000,
    paid_paise: 9000,
  }),
});
reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "walkin");
assert.ok(reply.confirmation.includes("₹90 cash received. No udhaar."), `walk-in reply was: ${reply.confirmation}`);
assert.equal(getStock(ambDb, "Sugar")[0]?.qty, 12);
assert.equal(findCustomerByName(ambDb, "Walk-in"), null);
configureMock("1 kg rice udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
    total_paise: 5500,
    paid_paise: 0,
  }),
});
reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "walkin");
assert.ok(reply.confirmation.includes("For udhaar I need the customer's name"), `no-customer udhaar reply was: ${reply.confirmation}`);
assert.equal(getStock(ambDb, "Rice")[0]?.qty, 25);
ambDb.close();
console.log("walk-in cash sale ok");

// (9) a refusal is not cached, so retrying after stock-in succeeds right away
const retryDb = openDb(":memory:");
seedIfEmpty(retryDb);
addCreditEntry(retryDb, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "seed",
});
const bigFlourArgs = JSON.stringify({
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 100, unit: "kg" }],
  total_paise: 420000,
  paid_paise: 0,
});
configureMock("Ramesh ko 100 kg flour udhaar", "credit", { name: "add_credit_entry", arguments: bigFlourArgs });
reply = await handleUtterance(retryDb, "test-key", Buffer.from("fake-audio"), null, "retry");
assert.ok(reply.confirmation.includes("Not enough Flour in stock"), `refusal reply was: ${reply.confirmation}`);
recordStockIn(retryDb, { item: "Flour", qty: 100, unit: "kg", unitPricePaise: null, rawUtterance: "100 kg flour aaya" });
reply = await handleUtterance(retryDb, "test-key", Buffer.from("fake-audio"), null, "retry");
assert.ok(reply.confirmation.includes("Ramesh's khata"), `retry after stock-in reply was: ${reply.confirmation}`);
assert.equal(getStock(retryDb, "Flour")[0]?.qty, 19);
retryDb.close();
console.log("refusal not cached ok");

// (10) new-product suggestion asks instead of merging into a catalog item
configureMock("2 litre coconut oil udhaar, 600 rupees", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Coconut Oil", qty: 2, unit: "litre" }],
    total_paise: 60000,
    paid_paise: 0,
  }),
});
const sugDb = openDb(":memory:");
seedIfEmpty(sugDb);
addCreditEntry(sugDb, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "seed",
});
reply = await handleUtterance(sugDb, "test-key", Buffer.from("fake-audio"), null, "suggest");
assert.ok(reply.confirmation.includes("Did you mean Oil?"), `suggestion reply was: ${reply.confirmation}`);
assert.equal(getStock(sugDb, "Oil")[0]?.price_paise, 14000);
assert.equal(getStock(sugDb, "Oil")[0]?.qty, 12);
sugDb.close();
console.log("product suggestion ok");

// (11) strict confirmations: a yes word plus short fillers is a yes; a sentence is not
assert.equal(classifyConfirmation("haan"), "yes");
assert.equal(classifyConfirmation("haan ji"), "yes");
assert.equal(classifyConfirmation("haan, jod do"), "yes");
assert.equal(classifyConfirmation("हाँ, जोड़ दो"), "yes");
assert.equal(classifyConfirmation("Ramesh ke khate mein 1 kilo cheeni bhi add karo"), null);
assert.equal(classifyConfirmation("haan Ramesh ke khate mein 1 kilo cheeni add karo"), null);
assert.equal(classifyConfirmation("haan add karo"), "yes");
// A6 natural yes/no fillers
for (const yes of ["Haan kar do", "haan likh do", "haan bhai", "yes please", "yes add them", "हाँ कर दो"]) {
  assert.equal(classifyConfirmation(yes), "yes", `expected yes: ${yes}`);
}
for (const no of ["nahi rehne do", "no thanks"]) {
  assert.equal(classifyConfirmation(no), "no", `expected no: ${no}`);
}
assert.equal(classifyConfirmation("Haan nahi rehne do"), "ambiguous");
const pendingDb = openDb(":memory:");
seedIfEmpty(pendingDb);
addCreditEntry(pendingDb, {
  customer: "Ramesh",
  items: [{ name: "Flour", qty: 1, unit: "kg" }],
  totalPaise: 4200,
  paidPaise: 0,
  rawUtterance: "seed",
});
configureMock("Suresh ke khate mein 1 kg cheeni likh do, 55 rupaye", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Suresh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_paise: 5500,
    paid_paise: 0,
  }),
});
reply = await handleUtterance(pendingDb, "test-key", Buffer.from("fake-audio"), null, "strict");
assert.ok(reply.confirmation.includes("Suresh is a new customer"), `Suresh prompt was: ${reply.confirmation}`);
const rameshSaleMock = {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_paise: 4500,
    paid_paise: 0,
  }),
};
// A reply that starts with a yes word but continues as a sentence keeps waiting.
configureMock("haan Ramesh ke khate mein 1 kilo cheeni bhi add karo", "credit", rameshSaleMock);
reply = await handleUtterance(pendingDb, "test-key", Buffer.from("fake-audio"), null, "strict");
assert.ok(reply.confirmation.includes("Please say yes to confirm"), `retry reply was: ${reply.confirmation}`);
assert.equal(findCustomerByName(pendingDb, "Suresh"), null);
assert.equal(getStock(pendingDb, "Sugar")[0]?.qty, 15);
// A new command (no leading yes/no) replaces the waiting sale and never confirms it.
configureMock("Ramesh ke khate mein 1 kilo cheeni bhi add karo", "credit", rameshSaleMock);
reply = await handleUtterance(pendingDb, "test-key", Buffer.from("fake-audio"), null, "strict");
assert.ok(reply.confirmation.includes("Ramesh's khata"), `new sale reply was: ${reply.confirmation}`);
assert.equal(findCustomerByName(pendingDb, "Suresh"), null, "the pending Suresh sale must not be saved");
assert.equal(findCustomerByName(pendingDb, "Ramesh")?.name, "Ramesh");
assert.equal(getStock(pendingDb, "Sugar")[0]?.qty, 14);
pendingDb.close();
console.log("strict confirmation pending sale ok");

// (12) paid_in_full prices a cash sale from the catalog with no customer/price;
// empty customer string is treated as no customer
const cashDb = openDb(":memory:");
seedIfEmpty(cashDb);
configureMock("1 kilo chawal cash", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
    paid_in_full: true,
  }),
});
reply = await handleUtterance(cashDb, "test-key", Buffer.from("fake-audio"), null, "cash");
assert.ok(reply.confirmation.includes("₹55 cash received. No udhaar."), `paid_in_full reply was: ${reply.confirmation}`);
assert.equal(getStock(cashDb, "Rice")[0]?.qty, 24);
configureMock("2 kilo cheeni cash, 90 rupaye", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "",
    items: [{ name: "Sugar", qty: 2, unit: "kg" }],
    total_paise: 9000,
    paid_paise: 9000,
  }),
});
reply = await handleUtterance(cashDb, "test-key", Buffer.from("fake-audio"), null, "cash");
assert.ok(reply.confirmation.includes("₹90 cash received. No udhaar."), `empty customer reply was: ${reply.confirmation}`);
assert.equal(getStock(cashDb, "Sugar")[0]?.qty, 13);
const cashCustomers = cashDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number };
assert.equal(cashCustomers.n, 0);
cashDb.close();
console.log("paid in full and empty customer ok");

// (13) unknown product with no price still returns the "Did you mean Oil?" hint
const oilDb = openDb(":memory:");
seedIfEmpty(oilDb);
configureMock("Ramesh ke khate mein cooking oil likh do", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Cooking oil", qty: 1, unit: "litre" }],
  }),
});
reply = await handleUtterance(oilDb, "test-key", Buffer.from("fake-audio"), null, "oil");
assert.ok(reply.confirmation.includes("Did you mean Oil?"), `unknown no-price reply was: ${reply.confirmation}`);
assert.ok(!reply.confirmation.includes("I did not hear the price"), `should not ask for price first: ${reply.confirmation}`);
oilDb.close();
console.log("unknown product before price ok");

// (14) A2/A4/A6/A1/A3/B4 agent flows
// A3: a voice failure after a write returns text + audio_failed, and saves only once
const a3Db = openDb(":memory:");
seedIfEmpty(a3Db);
addCreditEntry(a3Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
configureMock("Ramesh bought 2 kg rice for 110 rupees", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    total_paise: 11000,
    paid_paise: 0,
  }),
});
mockTtsStatus = 503;
reply = await handleUtterance(a3Db, "test-key", Buffer.from("fake-audio"), null, "a3");
mockTtsStatus = 200;
assert.equal(reply.audio_base64, "");
assert.equal(reply.audio_failed, true);
assert.ok(reply.confirmation.includes("₹110"), `A3 reply was: ${reply.confirmation}`);
const a3Entries = a3Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number };
assert.equal(a3Entries.n, 2);
assert.equal(getStock(a3Db, "Rice")[0]?.qty, 23);
a3Db.close();
console.log("A3 audio failure text ok");

// A2: first-name sale uses the full saved name; two names asks; multi-name query answers both
const a2AgentDb = openDb(":memory:");
seedIfEmpty(a2AgentDb);
addCreditEntry(a2AgentDb, { customer: "Ramesh Kumar", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
addCreditEntry(a2AgentDb, { customer: "Sunita Sharma", items: [], totalPaise: 5000, paidPaise: 0, rawUtterance: "seed" });
configureMock("Ramesh ko 3 kg sugar udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 3, unit: "kg" }],
    total_paise: 13500,
    paid_paise: 0,
  }),
});
reply = await handleUtterance(a2AgentDb, "test-key", Buffer.from("fake-audio"), null, "a2");
assert.ok(reply.confirmation.includes("Ramesh Kumar's khata"), `A2 sale reply was: ${reply.confirmation}`);
configureMock("Ramesh aur Sunita ka kitna udhaar baki hai", "query_udhaar", {
  name: "get_udhaar",
  arguments: JSON.stringify({ customers: ["Ramesh", "Sunita"] }),
});
reply = await handleUtterance(a2AgentDb, "test-key", Buffer.from("fake-audio"), null, "a2");
assert.ok(reply.confirmation.includes("Ramesh Kumar") && reply.confirmation.includes("Sunita Sharma"), `A2 query was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes("₹235") && reply.confirmation.includes("₹50"), `A2 balances were: ${reply.confirmation}`);
addCreditEntry(a2AgentDb, { customer: "Ramesh Sharma", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
const a2EntriesBefore = (a2AgentDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
configureMock("Ramesh ko 1 kg rice udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
    total_paise: 5500,
    paid_paise: 0,
  }),
});
reply = await handleUtterance(a2AgentDb, "test-key", Buffer.from("fake-audio"), null, "a2");
assert.ok(reply.confirmation.includes("more than one customer"), `A2 ambiguous reply was: ${reply.confirmation}`);
const a2EntriesAfter = (a2AgentDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
assert.equal(a2EntriesAfter, a2EntriesBefore);
configureMock("new customer Ramesh ko 2 kg flour udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Flour", qty: 2, unit: "kg" }],
    total_paise: 8400,
    paid_paise: 0,
  }),
});
reply = await handleUtterance(a2AgentDb, "test-key", Buffer.from("fake-audio"), null, "a2");
assert.ok(reply.confirmation.includes("Ramesh's khata"), `A2 explicit new reply was: ${reply.confirmation}`);
assert.equal(findCustomerByName(a2AgentDb, "Ramesh")?.name, "Ramesh");
a2AgentDb.close();
console.log("A2 first name and ambiguity ok");

// A4: item correction through the tool keeps other items
const a4AgentDb = openDb(":memory:");
seedIfEmpty(a4AgentDb);
addCreditEntry(a4AgentDb, {
  customer: "Ramesh",
  items: [
    { name: "Rice", qty: 2, unit: "kg" },
    { name: "Oil", qty: 1, unit: "litre" },
  ],
  totalPaise: 25000,
  paidPaise: 0,
  rawUtterance: "seed",
});
configureMock("Ramesh ka rice 1 kg kar do", "correct", {
  name: "correct_last_entry",
  arguments: JSON.stringify({ customer: "Ramesh", new_items: [{ name: "Rice", qty: 1, unit: "kg" }] }),
});
reply = await handleUtterance(a4AgentDb, "test-key", Buffer.from("fake-audio"), null, "a4");
assert.ok(reply.confirmation.includes("₹195"), `A4 reply was: ${reply.confirmation}`);
configureMock("Ramesh ke bill se oil hata do", "correct", {
  name: "correct_last_entry",
  arguments: JSON.stringify({ customer: "Ramesh", remove_items: ["Oil"] }),
});
reply = await handleUtterance(a4AgentDb, "test-key", Buffer.from("fake-audio"), null, "a4");
assert.ok(reply.confirmation.includes("₹55"), `A4 remove reply was: ${reply.confirmation}`);
a4AgentDb.close();
console.log("A4 item correction tool ok");

// A6: natural yes confirms; natural no cancels
for (const [phrase, expected] of [["haan kar do", "Mohan's khata"], ["nahi rehne do", "Cancelled."]] as const) {
  const a6Db = openDb(":memory:");
  seedIfEmpty(a6Db);
  configureMock("Add 2 kg Sugar to Gopal's khata, 90 rupees", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Gopal",
      items: [{ name: "Sugar", qty: 2, unit: "kg" }],
      total_paise: 9000,
      paid_paise: 0,
    }),
  });
  reply = await handleUtterance(a6Db, "test-key", Buffer.from("fake-audio"), null, `a6-${phrase}`);
  assert.ok(reply.confirmation.includes("new customer"), `A6 prompt was: ${reply.confirmation}`);
  configureMock(phrase, "chatter", null);
  reply = await handleUtterance(a6Db, "test-key", Buffer.from("fake-audio"), null, `a6-${phrase}`);
  assert.ok(reply.confirmation.includes(expected === "Mohan's khata" ? "Gopal's khata" : expected), `A6 reply for ${phrase}: ${reply.confirmation}`);
  if (phrase.startsWith("haan")) {
    assert.equal(getStock(a6Db, "Sugar")[0]?.qty, 13);
  } else {
    assert.equal(findCustomerByName(a6Db, "Gopal"), null);
    assert.equal(getStock(a6Db, "Sugar")[0]?.qty, 15);
  }
  a6Db.close();
}
console.log("A6 natural yes/no ok");

// A1: large price change asks yes/no before writing
const a1AgentDb = openDb(":memory:");
seedIfEmpty(a1AgentDb);
configureMock("Sugar 1 kg stock mein daalo, 100 rupaye kilo", "stock_in", {
  name: "record_stock_in",
  arguments: JSON.stringify({ item: "Sugar", qty: 1, unit: "kg", unit_price_paise: 10000 }),
});
reply = await handleUtterance(a1AgentDb, "test-key", Buffer.from("fake-audio"), null, "a1");
assert.ok(reply.confirmation.includes("more than 50%"), `A1 price prompt was: ${reply.confirmation}`);
assert.equal(getStock(a1AgentDb, "Sugar")[0]?.price_paise, 4500);
assert.equal(getStock(a1AgentDb, "Sugar")[0]?.qty, 15);
configureMock("haan", "chatter", null);
reply = await handleUtterance(a1AgentDb, "test-key", Buffer.from("fake-audio"), null, "a1");
assert.ok(reply.confirmation.includes("Sugar"), `A1 confirm reply was: ${reply.confirmation}`);
assert.equal(getStock(a1AgentDb, "Sugar")[0]?.price_paise, 10000);
assert.equal(getStock(a1AgentDb, "Sugar")[0]?.qty, 16);
a1AgentDb.close();
console.log("A1 price change confirmation ok");

// B4: part-paid correction explains the paid amount problem
const b4AgentDb = openDb(":memory:");
seedIfEmpty(b4AgentDb);
addCreditEntry(b4AgentDb, {
  customer: "Suresh",
  items: [{ name: "Rice", qty: 2, unit: "kg" }],
  totalPaise: 11000,
  paidPaise: 8000,
  rawUtterance: "seed",
});
configureMock("Suresh ka rice 1 kg kar do", "correct", {
  name: "correct_last_entry",
  arguments: JSON.stringify({ customer: "Suresh", new_items: [{ name: "Rice", qty: 1, unit: "kg" }] }),
});
reply = await handleUtterance(b4AgentDb, "test-key", Buffer.from("fake-audio"), null, "b4");
assert.ok(
  reply.confirmation.includes("paid amount ₹80") && reply.confirmation.includes("₹55") && reply.confirmation.includes("How much was paid?"),
  `B4 reply was: ${reply.confirmation}`,
);
b4AgentDb.close();
console.log("B4 part-paid message ok");

db.close();
console.log("agent check ok");
