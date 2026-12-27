import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { addCreditEntry, correctLastEntry, findCustomerByName, getStock, getUdhaarFor, openDb, recordPayment, recordStockIn, seedIfEmpty } from "../src/db.ts";
import { classifyConfirmation, handleUtterance, isPlausiblePersonName, type VoiceResult } from "../src/agent.ts";
import { classifyIntent, numbersMatch, resolveResponseLanguage, synthesize } from "../src/voice.ts";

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
// B7: shop names with hyphens, digits and item words; bare item name still refused
assert.equal(isPlausiblePersonName("Chai wala"), true);
assert.equal(isPlausiblePersonName("Sharma-ji"), true);
assert.equal(isPlausiblePersonName("Flat 302 aunty"), true);
assert.equal(isPlausiblePersonName("Sugar"), true);
assert.equal(isPlausiblePersonName("Ramesh 2kg"), false);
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
// B13: Devanagari + detected Marathi speaks Marathi, not Hindi
assert.equal(resolveResponseLanguage("रमेश", "mr-IN", null, null), "mr-IN");
assert.equal(resolveResponseLanguage("रमेश", "hi-IN", null, null), "hi-IN");
assert.equal(resolveResponseLanguage("रमेश", "mr-IN", "hi-IN", null), "hi-IN");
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
let mockConfidence = 0.9;
let mockSttLanguage = "en-IN";
let mockToolCall: MockToolCall | null = null;
let mockToolCallsList: MockToolCall[] | null = null;
const capturedChatBodies: CapturedChatBody[] = [];
let chatCallCount = 0;
let intentCallCount = 0;
let sttCallCount = 0;
let mockSttFailures = 0;
let mockIntentFailures = 0;
let mockChatFailures = 0;
let mockTtsStatus = 200;
let mockSttGate: Promise<void> | null = null;
let mockTranslateText: string | null = null;
let lastSttKeyterms: string[] | null = null;
const capturedTtsTexts: { text: string; language_code?: string | undefined }[] = [];
let allFetchHadSignal = true;

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const mockFetch: typeof fetch = async (input, init) => {
  if (!init || init.signal === undefined || init.signal === null) allFetchHadSignal = false;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const path = new URL(url).pathname;
  if (path === "/speech-to-text") {
    sttCallCount += 1;
    if (mockSttFailures > 0) {
      mockSttFailures -= 1;
      return new Response("stt unavailable", { status: 503 });
    }
    if (mockSttGate !== null) await mockSttGate;
    lastSttKeyterms = null;
    if (init?.body instanceof FormData) {
      const raw = init.body.get("keyterms");
      if (typeof raw === "string") {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.every((term): term is string => typeof term === "string")) {
            lastSttKeyterms = parsed;
          }
        } catch {
          lastSttKeyterms = null;
        }
      }
    }
    return jsonResponse({ transcript: mockTranscript, language_code: mockSttLanguage });
  }
  if (path === "/v2/systemone") {
    intentCallCount += 1;
    if (mockIntentFailures > 0) {
      mockIntentFailures -= 1;
      return new Response("intent unavailable", { status: 503 });
    }
    return jsonResponse({ answers: { intent: { choice: mockIntent, confidence: mockConfidence } } });
  }
  if (path === "/v2/chat/completions") {
    chatCallCount += 1;
    if (mockChatFailures > 0) {
      mockChatFailures -= 1;
      return new Response("chat unavailable", { status: 503 });
    }
    const bodyText = typeof init?.body === "string" ? init.body : "";
    capturedChatBodies.push(JSON.parse(bodyText) as CapturedChatBody);
    const tools = mockToolCallsList ?? (mockToolCall !== null ? [mockToolCall] : []);
    if (tools.length === 0) {
      return jsonResponse({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
    }
    return jsonResponse({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: tools.map((tool, index) => ({ id: `call_${index + 1}`, type: "function", function: tool })),
          },
          finish_reason: "tool_calls",
        },
      ],
    });
  }
  if (path === "/translate") {
    const parsed = typeof init?.body === "string" ? (JSON.parse(init.body) as { input?: string }) : {};
    return jsonResponse({ translated_text: mockTranslateText !== null ? mockTranslateText : (parsed.input ?? "") });
  }
  if (path === "/text-to-speech") {
    if (mockTtsStatus !== 200) {
      return new Response("service unavailable", { status: mockTtsStatus });
    }
    if (typeof init?.body === "string") {
      const parsed = JSON.parse(init.body) as { text?: string; language_code?: string };
      capturedTtsTexts.push({ text: parsed.text ?? "", language_code: parsed.language_code });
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
  mockToolCallsList = null;
}

function configureMockTools(transcript: string, intent: string, tools: MockToolCall[]): void {
  mockTranscript = transcript;
  mockIntent = intent;
  mockToolCallsList = tools;
  mockToolCall = null;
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
  arguments: JSON.stringify({ item: "Maggie", unit_price_rupees: 20 }),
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
  arguments: JSON.stringify({ customer: "SessionTestUser", items: [{ name: "Rice", qty: 1, unit: "kg" }], total_rupees: 50 }),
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
    total_rupees: 45,
    paid_rupees: 0,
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
    total_rupees: 90,
    paid_rupees: 90,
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
    total_rupees: 55,
    paid_rupees: 0,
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
  total_rupees: 4200,
  paid_rupees: 0,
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
    total_rupees: 600,
    paid_rupees: 0,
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
    total_rupees: 55,
    paid_rupees: 0,
  }),
});
reply = await handleUtterance(pendingDb, "test-key", Buffer.from("fake-audio"), null, "strict");
assert.ok(reply.confirmation.includes("Suresh is a new customer"), `Suresh prompt was: ${reply.confirmation}`);
const rameshSaleMock = {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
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
// B12: replacing a waiting action says it was not saved
assert.ok(reply.confirmation.includes("previous waiting request was not saved"), `drop notice was: ${reply.confirmation}`);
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
    total_rupees: 90,
    paid_rupees: 90,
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
    total_rupees: 110,
    paid_rupees: 0,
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
    total_rupees: 135,
    paid_rupees: 0,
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
    total_rupees: 55,
    paid_rupees: 0,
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
    total_rupees: 84,
    paid_rupees: 0,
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
      total_rupees: 90,
      paid_rupees: 0,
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
  arguments: JSON.stringify({ item: "Sugar", qty: 1, unit: "kg", unit_price_rupees: 100 }),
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

// B3: repeats are detected by recording id, not content
const b3Db = openDb(":memory:");
seedIfEmpty(b3Db);
addCreditEntry(b3Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
configureMock("Ramesh ko 1 kg sugar udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
  }),
});
reply = await handleUtterance(b3Db, "test-key", Buffer.from("fake-audio"), null, "b3", "rec-b3-1");
assert.equal(reply.duplicate, undefined);
assert.equal((b3Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, 2);
assert.equal(getStock(b3Db, "Sugar")[0]?.qty, 14);
reply = await handleUtterance(b3Db, "test-key", Buffer.from("fake-audio"), null, "b3", "rec-b3-1");
assert.equal(reply.duplicate, true);
assert.equal((b3Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, 2);
assert.equal(getStock(b3Db, "Sugar")[0]?.qty, 14);
reply = await handleUtterance(b3Db, "test-key", Buffer.from("fake-audio"), null, "b3", "rec-b3-2");
assert.equal(reply.duplicate, undefined);
assert.equal((b3Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, 3);
assert.equal(getStock(b3Db, "Sugar")[0]?.qty, 13);
b3Db.close();
console.log("B3 recording idempotency ok");

// B7: common shop names allowed; bare item name refused
const b7Db = openDb(":memory:");
seedIfEmpty(b7Db);
configureMock("Chai wala ko 1 kg sugar udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Chai wala",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
  }),
});
reply = await handleUtterance(b7Db, "test-key", Buffer.from("fake-audio"), null, "b7");
assert.ok(reply.confirmation.includes("Chai wala is a new customer"), `B7 shop name reply was: ${reply.confirmation}`);
configureMock("haan", "chatter", null);
reply = await handleUtterance(b7Db, "test-key", Buffer.from("fake-audio"), null, "b7");
assert.ok(reply.confirmation.includes("Chai wala's khata"), `B7 confirm reply was: ${reply.confirmation}`);
configureMock("Sugar ko 1 kg chini udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Sugar",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
  }),
});
const b7EntriesBefore = (b7Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
reply = await handleUtterance(b7Db, "test-key", Buffer.from("fake-audio"), null, "b7");
assert.ok(reply.confirmation.includes("did not catch the customer name"), `B7 bare item reply was: ${reply.confirmation}`);
assert.equal((b7Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, b7EntriesBefore);
b7Db.close();
console.log("B7 shop names ok");

// B10: two tool calls run in order; a question keeps the earlier save
const b10Db = openDb(":memory:");
seedIfEmpty(b10Db);
addCreditEntry(b10Db, { customer: "Ramesh", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
addCreditEntry(b10Db, { customer: "Sunita", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
configureMockTools("Ramesh ko 1 kg sugar udhaar aur Sunita ne 20 rupaye diye", "credit", [
  {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  },
  { name: "record_payment", arguments: JSON.stringify({ customer: "Sunita", amount_rupees: 20 }) },
]);
reply = await handleUtterance(b10Db, "test-key", Buffer.from("fake-audio"), null, "b10");
assert.ok(reply.confirmation.includes("Ramesh's khata"), `B10 sale part was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes("Sunita paid ₹20"), `B10 payment part was: ${reply.confirmation}`);
assert.equal(getStock(b10Db, "Sugar")[0]?.qty, 14);
assert.equal(findCustomerByName(b10Db, "Sunita")?.name, "Sunita");
assert.equal(getUdhaarFor(b10Db, ["Ramesh"]).rows[0]?.balancePaise, 14500);
assert.equal(getUdhaarFor(b10Db, ["Sunita"]).rows[0]?.balancePaise, 8000);
configureMockTools("Ramesh ko 2 kg sugar aur Mohan ne 10 rupaye diye", "credit", [
  {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Sugar", qty: 2, unit: "kg" }],
      total_rupees: 90,
      paid_rupees: 0,
    }),
  },
  { name: "record_payment", arguments: JSON.stringify({ customer: "Mohan", amount_rupees: 10 }) },
]);
reply = await handleUtterance(b10Db, "test-key", Buffer.from("fake-audio"), null, "b10b");
assert.ok(reply.confirmation.includes("Ramesh's khata"), `B10b saved part was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes("earlier actions were saved"), `B10b saved note was: ${reply.confirmation}`);
assert.ok(reply.confirmation.includes("Mohan is a new customer"), `B10b waiting part was: ${reply.confirmation}`);
assert.equal(findCustomerByName(b10Db, "Mohan"), null);
assert.equal(getStock(b10Db, "Sugar")[0]?.qty, 12);
b10Db.close();
console.log("B10 multiple tool calls ok");

// B11: chatter skips the chat model only at high confidence
const b11Db = openDb(":memory:");
seedIfEmpty(b11Db);
configureMock("Ramesh ko 1 kg sugar udhaar", "chatter", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
  }),
});
mockConfidence = 0.2;
reply = await handleUtterance(b11Db, "test-key", Buffer.from("fake-audio"), null, "b11");
assert.ok(reply.confirmation.includes("Ramesh is a new customer"), `B11 low confidence reply was: ${reply.confirmation}`);
mockConfidence = 0.9;
configureMock("hello", "chatter", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
  }),
});
reply = await handleUtterance(b11Db, "test-key", Buffer.from("fake-audio"), null, "b11");
assert.ok(reply.confirmation.includes("could not do that"), `B11 high confidence reply was: ${reply.confirmation}`);
assert.equal(findCustomerByName(b11Db, "Ramesh"), null);
b11Db.close();
console.log("B11 chatter confidence ok");

// B13: Marathi detected with Devanagari gives Marathi response language
const b13Db = openDb(":memory:");
seedIfEmpty(b13Db);
mockSttLanguage = "mr-IN";
configureMock("रमेश", "chatter", null);
reply = await handleUtterance(b13Db, "test-key", Buffer.from("fake-audio"), null, "b13");
mockSttLanguage = "en-IN";
assert.equal(reply.language_code, "mr-IN");
b13Db.close();
console.log("B13 Marathi language ok");

// B14: STT/intent retry once; chat does not retry; every call has a timeout signal
const b14Db = openDb(":memory:");
seedIfEmpty(b14Db);
mockSttFailures = 1;
const sttBefore = sttCallCount;
configureMock("hello", "chatter", null);
reply = await handleUtterance(b14Db, "test-key", Buffer.from("fake-audio"), null, "b14");
assert.equal(sttCallCount - sttBefore, 2);
assert.ok(reply.confirmation.includes("could not do that"));
mockIntentFailures = 1;
const intentBefore = intentCallCount;
const b14Intent = await classifyIntent("test-key", "hello");
assert.equal(intentCallCount - intentBefore, 2);
assert.equal(b14Intent.intent, "chatter");
configureMock("Ramesh ko 1 kg sugar udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45,
    paid_rupees: 0,
  }),
});
mockChatFailures = 1;
const chatBefore = chatCallCount;
let chatThrew = false;
try {
  await handleUtterance(b14Db, "test-key", Buffer.from("fake-audio"), null, "b14chat");
} catch {
  chatThrew = true;
}
assert.equal(chatThrew, true);
assert.equal(chatCallCount - chatBefore, 1);
assert.equal((b14Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, 0);
assert.equal(allFetchHadSignal, true);
b14Db.close();
console.log("B14 timeouts and retry policy ok");

// B16: tool amounts are rupees converted to paise; >2 decimals rejected
const b16Db = openDb(":memory:");
seedIfEmpty(b16Db);
addCreditEntry(b16Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
configureMock("Ramesh ko 1 kg sugar udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    total_rupees: 45.5,
    paid_rupees: 0,
  }),
});
reply = await handleUtterance(b16Db, "test-key", Buffer.from("fake-audio"), null, "b16");
assert.ok(reply.confirmation.includes("₹45.50"), `B16 decimal reply was: ${reply.confirmation}`);
const b16Row = b16Db.prepare("SELECT amount_paise FROM entries ORDER BY id DESC LIMIT 1").get() as unknown as { amount_paise: number };
assert.equal(b16Row.amount_paise, 4550);
const b16EntriesBefore = (b16Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
configureMock("Ramesh ko 2 kg sugar udhaar", "credit", {
  name: "add_credit_entry",
  arguments: JSON.stringify({
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 2, unit: "kg" }],
    total_rupees: 90.123,
    paid_rupees: 0,
  }),
});
reply = await handleUtterance(b16Db, "test-key", Buffer.from("fake-audio"), null, "b16");
assert.ok(reply.confirmation.includes("at most two decimals"), `B16 decimals reply was: ${reply.confirmation}`);
assert.equal((b16Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, b16EntriesBefore);
b16Db.close();
console.log("B16 rupee amounts ok");

// C12: item and customer names are sent as REST speech-to-text keyterms
const c12Db = openDb(":memory:");
seedIfEmpty(c12Db);
addCreditEntry(c12Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
configureMock("hello", "chatter", null);
reply = await handleUtterance(c12Db, "test-key", Buffer.from("fake-audio"), null, "c12");
const c12Terms = lastSttKeyterms as string[] | null;
assert.ok(c12Terms !== null && c12Terms.includes("Flour") && c12Terms.includes("Ramesh"), `C12 keyterms: ${JSON.stringify(c12Terms)}`);
assert.ok(c12Terms !== null && c12Terms.length <= 50);
c12Db.close();
console.log("C12 keyterms ok");

// C6: translated numbers are checked against the original
assert.equal(numbersMatch("₹180 added. Total ₹1,234.50", "₹१८० जोड़ा। कुल ₹1,234.50"), true);
assert.equal(numbersMatch("₹180 added", "₹108 added"), false);
assert.equal(numbersMatch("₹180 added", "₹180 added"), true);
capturedTtsTexts.length = 0;
mockTranslateText = "₹108 added";
const c6Bad = await synthesize("test-key", "₹180 added", "hi-IN");
assert.equal(c6Bad.spokenText, "₹180 added");
assert.equal(c6Bad.language, "en-IN");
assert.equal(capturedTtsTexts.at(-1)?.text, "₹180 added");
assert.equal(capturedTtsTexts.at(-1)?.language_code, "en-IN");
capturedTtsTexts.length = 0;
mockTranslateText = "₹१८० added";
const c6Good = await synthesize("test-key", "₹180 added", "hi-IN");
assert.equal(c6Good.spokenText, "₹१८० added");
assert.equal(c6Good.language, "hi-IN");
mockTranslateText = null;
console.log("C6 translated number check ok");

// Item 3: follow-up questions keep the waiting action
const item3PaidCases: { phrase: string; amount: number; viaChat: boolean; field?: "new_paid_rupees" | "new_amount_rupees" }[] = [
  { phrase: "50", amount: 50, viaChat: false },
  { phrase: "50 rupaye", amount: 50, viaChat: true, field: "new_paid_rupees" },
  { phrase: "pachaas rupaye", amount: 50, viaChat: true, field: "new_paid_rupees" },
  { phrase: "50 diye", amount: 50, viaChat: true, field: "new_paid_rupees" },
  { phrase: "sirf 50", amount: 50, viaChat: true, field: "new_amount_rupees" },
  { phrase: "chalis rupaye", amount: 50, viaChat: true, field: "new_paid_rupees" },
  { phrase: "0", amount: 0, viaChat: false },
  { phrase: "ஐம்பது ரூபாய்", amount: 50, viaChat: true, field: "new_paid_rupees" },
];
for (const [index, item3Case] of item3PaidCases.entries()) {
  const item3PaidDb = openDb(":memory:");
  seedIfEmpty(item3PaidDb);
  addCreditEntry(item3PaidDb, {
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    totalPaise: 11000,
    paidPaise: 8000,
    rawUtterance: "2 kg rice 110, 80 paid",
  });
  configureMock("Ramesh ka rice 1 kg kar do", "correct", {
    name: "correct_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh", new_items: [{ name: "Rice", qty: 1, unit: "kg" }] }),
  });
  const item3PaidSession = `i3-paid-${index}`;
  let item3Reply = await handleUtterance(item3PaidDb, "test-key", Buffer.from("fake-audio"), null, item3PaidSession);
  assert.ok(item3Reply.confirmation.includes("How much was paid?"), `item3 paid question: ${item3Reply.confirmation}`);
  if (item3Case.viaChat) {
    configureMock(item3Case.phrase, "correct", {
      name: "correct_last_entry",
      arguments: JSON.stringify({ [item3Case.field ?? "new_paid_rupees"]: item3Case.amount }),
    });
  } else {
    configureMock(item3Case.phrase, "chatter", null);
  }
  item3Reply = await handleUtterance(item3PaidDb, "test-key", Buffer.from("fake-audio"), null, item3PaidSession);
  const item3Latest = item3PaidDb
    .prepare("SELECT amount_paise, paid_paise FROM entries WHERE status = 'active' ORDER BY id DESC LIMIT 1")
    .get() as unknown as { amount_paise: number; paid_paise: number };
  assert.equal(item3Latest.amount_paise, 5500, `item3 total for ${item3Case.phrase}`);
  assert.equal(item3Latest.paid_paise, item3Case.amount * 100, `item3 paid for ${item3Case.phrase}`);
  assert.equal(
    getUdhaarFor(item3PaidDb, ["Ramesh"]).rows[0]?.balancePaise,
    5500 - item3Case.amount * 100,
    `item3 balance for ${item3Case.phrase}`,
  );
  item3PaidDb.close();
}

// Paid follow-up: unresolved answer asks again and keeps waiting; a full new command replaces it
{
  const item1AskDb = openDb(":memory:");
  seedIfEmpty(item1AskDb);
  addCreditEntry(item1AskDb, {
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    totalPaise: 11000,
    paidPaise: 8000,
    rawUtterance: "2 kg rice 110, 80 paid",
  });
  configureMock("Ramesh ka rice 1 kg kar do", "correct", {
    name: "correct_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh", new_items: [{ name: "Rice", qty: 1, unit: "kg" }] }),
  });
  let item1Reply = await handleUtterance(item1AskDb, "test-key", Buffer.from("fake-audio"), null, "i1-ask");
  assert.ok(item1Reply.confirmation.includes("How much was paid?"), item1Reply.confirmation);
  configureMock("kuch bhi nahi", "chatter", null);
  item1Reply = await handleUtterance(item1AskDb, "test-key", Buffer.from("fake-audio"), null, "i1-ask");
  assert.ok(item1Reply.confirmation.includes("How much was paid?"), `item1 re-ask: ${item1Reply.confirmation}`);
  const item1Before = item1AskDb
    .prepare("SELECT amount_paise FROM entries WHERE status = 'active' ORDER BY id DESC LIMIT 1")
    .get() as unknown as { amount_paise: number };
  assert.equal(item1Before.amount_paise, 11000);
  configureMock("50", "chatter", null);
  item1Reply = await handleUtterance(item1AskDb, "test-key", Buffer.from("fake-audio"), null, "i1-ask");
  const item1AfterAsk = item1AskDb
    .prepare("SELECT amount_paise, paid_paise FROM entries WHERE status = 'active' ORDER BY id DESC LIMIT 1")
    .get() as unknown as { amount_paise: number; paid_paise: number };
  assert.equal(item1AfterAsk.amount_paise, 5500);
  assert.equal(item1AfterAsk.paid_paise, 5000);

  addCreditEntry(item1AskDb, {
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    totalPaise: 11000,
    paidPaise: 8000,
    rawUtterance: "2 kg rice 110, 80 paid again",
  });
  configureMock("Ramesh ka rice 1 kg kar do", "correct", {
    name: "correct_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh", new_items: [{ name: "Rice", qty: 1, unit: "kg" }] }),
  });
  item1Reply = await handleUtterance(item1AskDb, "test-key", Buffer.from("fake-audio"), null, "i1-replace");
  assert.ok(item1Reply.confirmation.includes("How much was paid?"), item1Reply.confirmation);
  configureMock("Ramesh ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  item1Reply = await handleUtterance(item1AskDb, "test-key", Buffer.from("fake-audio"), null, "i1-replace");
  assert.ok(item1Reply.confirmation.includes("Ramesh's khata"), item1Reply.confirmation);
  assert.ok(item1Reply.confirmation.includes("previous waiting request was not saved"), item1Reply.confirmation);
  item1AskDb.close();
}
console.log("paid follow-up cases ok");

// Item 2: customer-choice answers, yes/no, repeat, and selection wording
{
  const i2Db = openDb(":memory:");
  seedIfEmpty(i2Db);
  addCreditEntry(i2Db, { customer: "Vijaya", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
  const vijaySale = {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Vijay",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  };
  configureMock("Vijay ko 1 kg sugar udhaar", "credit", vijaySale);
  let i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-repeat");
  assert.ok(i2Reply.confirmation.includes("similar customer, Vijaya"), i2Reply.confirmation);
  configureMock("Vijay", "chatter", null);
  i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-repeat");
  assert.ok(i2Reply.confirmation.includes("similar customer, Vijaya"), `repeat reply: ${i2Reply.confirmation}`);
  assert.equal(getUdhaarFor(i2Db, ["Vijaya"]).rows[0]?.balancePaise, 10000);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 15);
  configureMock("Vijaya wala", "chatter", null);
  i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-repeat");
  assert.ok(i2Reply.confirmation.includes("Vijaya's khata"), `wala reply: ${i2Reply.confirmation}`);
  assert.equal(getUdhaarFor(i2Db, ["Vijaya"]).rows[0]?.balancePaise, 14500);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 14);
  i2Db.close();
}
{
  const i2Db = openDb(":memory:");
  seedIfEmpty(i2Db);
  addCreditEntry(i2Db, { customer: "Vijaya", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
  configureMock("Vijay ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Vijay",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-yes-one");
  configureMock("haan", "chatter", null);
  const i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-yes-one");
  assert.ok(i2Reply.confirmation.includes("Vijaya's khata"), i2Reply.confirmation);
  assert.equal(getUdhaarFor(i2Db, ["Vijaya"]).rows[0]?.balancePaise, 14500);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 14);
  i2Db.close();
}
{
  const i2Db = openDb(":memory:");
  seedIfEmpty(i2Db);
  addCreditEntry(i2Db, { customer: "Vijaya", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
  configureMock("Vijay ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Vijay",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-no-one");
  configureMock("nahi", "chatter", null);
  const i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-no-one");
  assert.ok(i2Reply.confirmation.includes("Cancelled."), i2Reply.confirmation);
  assert.equal(getUdhaarFor(i2Db, ["Vijaya"]).rows[0]?.balancePaise, 10000);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 15);
  i2Db.close();
}
{
  const i2Db = openDb(":memory:");
  seedIfEmpty(i2Db);
  addCreditEntry(i2Db, { customer: "Anil Kumar", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  addCreditEntry(i2Db, { customer: "Anil Verma", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("Anil ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Anil",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  let i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-many-yes");
  assert.ok(i2Reply.confirmation.includes("more than one customer"), i2Reply.confirmation);
  configureMock("haan", "chatter", null);
  i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-many-yes");
  assert.ok(i2Reply.confirmation.includes("more than one customer"), `many haan reply: ${i2Reply.confirmation}`);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 15);
  configureMock("Anil Verma ka", "chatter", null);
  i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-many-yes");
  assert.ok(i2Reply.confirmation.includes("Anil Verma's khata"), i2Reply.confirmation);
  assert.equal(getUdhaarFor(i2Db, ["Anil Verma"]).rows[0]?.balancePaise, 4500);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 14);
  i2Db.close();
}
{
  const i2Db = openDb(":memory:");
  seedIfEmpty(i2Db);
  addCreditEntry(i2Db, { customer: "Anil Kumar", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  addCreditEntry(i2Db, { customer: "Anil Verma", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("Anil ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Anil",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-many-no");
  configureMock("nahi", "chatter", null);
  const i2Reply = await handleUtterance(i2Db, "test-key", Buffer.from("fake-audio"), null, "i2-many-no");
  assert.ok(i2Reply.confirmation.includes("Cancelled."), i2Reply.confirmation);
  assert.equal(getUdhaarFor(i2Db, ["Anil Verma"]).rows[0]?.balancePaise, 0);
  assert.equal(getUdhaarFor(i2Db, ["Anil Kumar"]).rows[0]?.balancePaise, 0);
  assert.equal(getStock(i2Db, "Sugar")[0]?.qty, 15);
  i2Db.close();
}
console.log("customer choice follow-ups ok");

for (const [index, answer] of ["Anil Verma", "Verma", "अनिल वर्मा"].entries()) {
  const item3AnilDb = openDb(":memory:");
  seedIfEmpty(item3AnilDb);
  addCreditEntry(item3AnilDb, { customer: "Anil Kumar", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  addCreditEntry(item3AnilDb, { customer: "Anil Verma", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  const item3AnilEntriesBefore = (item3AnilDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
  configureMock("Anil ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Anil",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  const item3AnilSession = `i3-anil-${index}`;
  let item3Reply = await handleUtterance(item3AnilDb, "test-key", Buffer.from("fake-audio"), null, item3AnilSession);
  assert.ok(item3Reply.confirmation.includes("more than one customer"), `item3 anil question: ${item3Reply.confirmation}`);
  assert.equal(
    (item3AnilDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n,
    item3AnilEntriesBefore,
  );
  configureMock(answer, "chatter", null);
  item3Reply = await handleUtterance(item3AnilDb, "test-key", Buffer.from("fake-audio"), null, item3AnilSession);
  assert.ok(item3Reply.confirmation.includes("Anil Verma's khata"), `item3 anil answer ${answer}: ${item3Reply.confirmation}`);
  assert.equal(getStock(item3AnilDb, "Sugar")[0]?.qty, 14);
  assert.equal(getUdhaarFor(item3AnilDb, ["Anil Verma"]).rows[0]?.balancePaise, 4500);
  assert.equal(getUdhaarFor(item3AnilDb, ["Anil Kumar"]).rows[0]?.balancePaise, 0);
  item3AnilDb.close();
}

// Vijay / Vijaya: old khata vs explicit new customer, for sales and payments
for (const mode of ["sale-old", "sale-new", "payment-old", "payment-new"] as const) {
  const vijayDb = openDb(":memory:");
  seedIfEmpty(vijayDb);
  addCreditEntry(vijayDb, { customer: "Vijaya", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
  const session = `i3-${mode}`;
  if (mode.startsWith("sale")) {
    configureMock("Vijay ko 1 kg sugar udhaar", "credit", {
      name: "add_credit_entry",
      arguments: JSON.stringify({
        customer: "Vijay",
        items: [{ name: "Sugar", qty: 1, unit: "kg" }],
        total_rupees: 45,
        paid_rupees: 0,
      }),
    });
  } else {
    configureMock("Vijay ne 50 rupaye diye", "payment", {
      name: "record_payment",
      arguments: JSON.stringify({ customer: "Vijay", amount_rupees: 50 }),
    });
  }
  let reply = await handleUtterance(vijayDb, "test-key", Buffer.from("fake-audio"), null, session);
  assert.ok(reply.confirmation.includes("similar customer, Vijaya"), `${mode} question: ${reply.confirmation}`);
  configureMock(mode.endsWith("old") ? "Vijaya" : "new customer Vijay", "chatter", null);
  reply = await handleUtterance(vijayDb, "test-key", Buffer.from("fake-audio"), null, session);
  if (mode === "sale-old") {
    assert.ok(reply.confirmation.includes("Vijaya's khata"), `sale-old reply: ${reply.confirmation}`);
    assert.equal(getUdhaarFor(vijayDb, ["Vijaya"]).rows[0]?.balancePaise, 14500);
    assert.equal((vijayDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number }).n, 1);
  } else if (mode === "sale-new") {
    assert.ok(reply.confirmation.includes("Vijay's khata"), `sale-new reply: ${reply.confirmation}`);
    assert.equal(getUdhaarFor(vijayDb, ["Vijay"]).rows[0]?.balancePaise, 4500);
    assert.equal(getUdhaarFor(vijayDb, ["Vijaya"]).rows[0]?.balancePaise, 10000);
    assert.equal((vijayDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number }).n, 2);
  } else if (mode === "payment-old") {
    assert.ok(reply.confirmation.includes("Vijaya paid ₹50"), `payment-old reply: ${reply.confirmation}`);
    assert.equal(getUdhaarFor(vijayDb, ["Vijaya"]).rows[0]?.balancePaise, 5000);
    assert.equal((vijayDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number }).n, 1);
  } else {
    assert.ok(reply.confirmation.includes("Vijay paid ₹50"), `payment-new reply: ${reply.confirmation}`);
    assert.equal(getUdhaarFor(vijayDb, ["Vijay"]).rows[0]?.balancePaise, -5000);
    assert.equal(getUdhaarFor(vijayDb, ["Vijaya"]).rows[0]?.balancePaise, 10000);
    assert.equal((vijayDb.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number }).n, 2);
  }
  vijayDb.close();
}

// A full new command replaces an unresolved customer-choice action
{
  const replaceDb = openDb(":memory:");
  seedIfEmpty(replaceDb);
  addCreditEntry(replaceDb, { customer: "Anil Kumar", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  addCreditEntry(replaceDb, { customer: "Anil Verma", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  addCreditEntry(replaceDb, { customer: "Sunita", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("Anil ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Anil",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  let reply = await handleUtterance(replaceDb, "test-key", Buffer.from("fake-audio"), null, "i3-replace");
  assert.ok(reply.confirmation.includes("more than one customer"), reply.confirmation);
  configureMock("Sunita ko 2 kg rice udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Sunita",
      items: [{ name: "Rice", qty: 2, unit: "kg" }],
      total_rupees: 110,
      paid_rupees: 0,
    }),
  });
  reply = await handleUtterance(replaceDb, "test-key", Buffer.from("fake-audio"), null, "i3-replace");
  assert.ok(reply.confirmation.includes("Sunita's khata"), reply.confirmation);
  assert.ok(reply.confirmation.includes("previous waiting request was not saved"), reply.confirmation);
  assert.equal(getStock(replaceDb, "Sugar")[0]?.qty, 15);
  assert.equal(getStock(replaceDb, "Rice")[0]?.qty, 23);
  replaceDb.close();
}
console.log("Item 3 follow-up questions ok");

// Item 4: two actions keep the remaining action after a pending question
for (const answer of ["haan", "nahi"]) {
  const item4Db = openDb(":memory:");
  seedIfEmpty(item4Db);
  addCreditEntry(item4Db, { customer: "Ramesh", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
  configureMockTools("Suresh ko 1 kg sugar udhaar aur Ramesh ne 50 rupaye diye", "credit", [
    {
      name: "add_credit_entry",
      arguments: JSON.stringify({
        customer: "Suresh",
        items: [{ name: "Sugar", qty: 1, unit: "kg" }],
        total_rupees: 45,
        paid_rupees: 0,
      }),
    },
    { name: "record_payment", arguments: JSON.stringify({ customer: "Ramesh", amount_rupees: 50 }) },
  ]);
  const item4Session = `i4-${answer}`;
  let item4Reply = await handleUtterance(item4Db, "test-key", Buffer.from("fake-audio"), null, item4Session);
  assert.ok(item4Reply.confirmation.includes("Suresh is a new customer"), `item4 prompt: ${item4Reply.confirmation}`);
  assert.equal(findCustomerByName(item4Db, "Suresh"), null);
  configureMock(answer, "chatter", null);
  item4Reply = await handleUtterance(item4Db, "test-key", Buffer.from("fake-audio"), null, item4Session);
  assert.equal(getUdhaarFor(item4Db, ["Ramesh"]).rows[0]?.balancePaise, 5000);
  if (answer === "haan") {
    assert.equal(getUdhaarFor(item4Db, ["Suresh"]).rows[0]?.balancePaise, 4500);
    assert.equal(getStock(item4Db, "Sugar")[0]?.qty, 14);
    assert.ok(item4Reply.confirmation.includes("Suresh's khata"), item4Reply.confirmation);
    assert.ok(item4Reply.confirmation.includes("Ramesh paid ₹50"), item4Reply.confirmation);
  } else {
    assert.equal(findCustomerByName(item4Db, "Suresh"), null);
    assert.equal(getStock(item4Db, "Sugar")[0]?.qty, 15);
    assert.ok(item4Reply.confirmation.includes("Ramesh paid ₹50"), item4Reply.confirmation);
  }
  item4Db.close();
}
console.log("Item 4 queued actions ok");

// Item 5: do not say earlier actions were saved when one failed
{
  const item5Db = openDb(":memory:");
  seedIfEmpty(item5Db);
  addCreditEntry(item5Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
  configureMockTools("Ramesh ko 100 kg flour aur Suresh ko 1 kg sugar udhaar", "credit", [
    {
      name: "add_credit_entry",
      arguments: JSON.stringify({
        customer: "Ramesh",
        items: [{ name: "Flour", qty: 100, unit: "kg" }],
        total_rupees: 4200,
        paid_rupees: 0,
      }),
    },
    {
      name: "add_credit_entry",
      arguments: JSON.stringify({
        customer: "Suresh",
        items: [{ name: "Sugar", qty: 1, unit: "kg" }],
        total_rupees: 45,
        paid_rupees: 0,
      }),
    },
  ]);
  const item5Reply = await handleUtterance(item5Db, "test-key", Buffer.from("fake-audio"), null, "i5");
  assert.ok(item5Reply.confirmation.includes("Not enough Flour"), item5Reply.confirmation);
  assert.ok(item5Reply.confirmation.includes("Suresh is a new customer"), item5Reply.confirmation);
  assert.ok(!item5Reply.confirmation.includes("The earlier actions were saved"), item5Reply.confirmation);
  item5Db.close();
}
console.log("Item 5 earlier-saved wording ok");

// Item 6: honorifics are ignored in speech matching
{
  const item6Db = openDb(":memory:");
  seedIfEmpty(item6Db);
  addCreditEntry(item6Db, { customer: "Anil Verma", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("Anil Verma ji ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Anil Verma ji",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  const item6Reply = await handleUtterance(item6Db, "test-key", Buffer.from("fake-audio"), null, "i6");
  assert.ok(item6Reply.confirmation.includes("Anil Verma's khata"), item6Reply.confirmation);
  assert.equal((item6Db.prepare("SELECT COUNT(*) AS n FROM customers").get() as unknown as { n: number }).n, 1);
  assert.equal(getUdhaarFor(item6Db, ["Anil Verma"]).rows[0]?.balancePaise, 4500);
  item6Db.close();
}
console.log("Item 6 honorifics ok");

// Item 7: same recording id while the first request is still running
{
  const item7Db = openDb(":memory:");
  seedIfEmpty(item7Db);
  addCreditEntry(item7Db, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
  configureMock("Ramesh ko 1 kg sugar udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  let releaseStt!: () => void;
  mockSttGate = new Promise<void>((resolve) => {
    releaseStt = resolve;
  });
  const first = handleUtterance(item7Db, "test-key", Buffer.from("fake-audio"), null, "i7", "i7-same-id");
  const second = handleUtterance(item7Db, "test-key", Buffer.from("fake-audio"), null, "i7", "i7-same-id");
  releaseStt();
  mockSttGate = null;
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.ok(firstResult.confirmation.includes("Ramesh's khata"), firstResult.confirmation);
  assert.equal(secondResult.confirmation, firstResult.confirmation);
  assert.equal(secondResult.duplicate, true);
  assert.equal((item7Db.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, 2);
  assert.equal(getStock(item7Db, "Sugar")[0]?.qty, 14);
  item7Db.close();
}
console.log("Item 7 server in-flight recording ok");

// New task item 1: history and recent entries
{
  const historyDb = openDb(":memory:");
  seedIfEmpty(historyDb);
  const sugarEntry = addCreditEntry(historyDb, {
    customer: "Ramesh",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    totalPaise: 4500,
    paidPaise: 0,
    rawUtterance: "sugar",
  });
  const riceSale = addCreditEntry(historyDb, {
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    totalPaise: 11000,
    paidPaise: 0,
    rawUtterance: "rice sale",
  });
  correctLastEntry(historyDb, {
    customer: "Ramesh",
    newItems: [{ name: "Rice", qty: 1, unit: "kg" }],
    rawUtterance: "rice corrected",
  });
  const oilEntry = addCreditEntry(historyDb, {
    customer: "Ramesh",
    items: [{ name: "Oil", qty: 1, unit: "litre" }],
    totalPaise: 14000,
    paidPaise: 0,
    rawUtterance: "oil",
  });
  addCreditEntry(historyDb, { customer: "Sunita", items: [{ name: "Tea", qty: 1, unit: "pack" }], totalPaise: 15000, paidPaise: 0, rawUtterance: "tea" });
  historyDb.prepare("UPDATE entries SET created_at = ? WHERE id = ?").run("2025-01-15 10:00:00", sugarEntry.entryId);
  historyDb.prepare("UPDATE entries SET created_at = datetime('now', '-1 day') WHERE id = ?").run(oilEntry.entryId);

  configureMock("Ramesh ka poora hisaab do", "statement", { name: "get_customer_ledger", arguments: JSON.stringify({ customer: "Ramesh" }) });
  let reply = await handleUtterance(historyDb, "test-key", Buffer.from("fake-audio"), null, "new1-ledger");
  const ledgerText = reply.confirmation;
  assert.ok(ledgerText.includes("today"), ledgerText);
  assert.ok(ledgerText.includes("yesterday"), ledgerText);
  assert.ok(ledgerText.includes("2025-01-15"), ledgerText);
  assert.ok(ledgerText.includes("Rice 1 kg"), ledgerText);
  assert.ok(ledgerText.includes("Oil 1 litre"), ledgerText);
  assert.ok(ledgerText.includes("Sugar 1 kg"), ledgerText);
  assert.ok(ledgerText.includes("₹55") && ledgerText.includes("₹140") && ledgerText.includes("₹45"), ledgerText);
  assert.ok(ledgerText.includes("₹240"), ledgerText);
  assert.ok(!ledgerText.includes("Rice 2 kg"), ledgerText);
  assert.ok(!ledgerText.includes("₹110"), ledgerText);

  configureMock("Who took what recently", "statement", { name: "get_recent_entries", arguments: JSON.stringify({}) });
  reply = await handleUtterance(historyDb, "test-key", Buffer.from("fake-audio"), null, "new1-recent");
  assert.ok(reply.confirmation.includes("Ramesh") && reply.confirmation.includes("Rice 1 kg"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("Rice 2 kg"), reply.confirmation);

  configureMock("Who took rice recently", "statement", { name: "get_recent_entries", arguments: JSON.stringify({ item: "Rice" }) });
  reply = await handleUtterance(historyDb, "test-key", Buffer.from("fake-audio"), null, "new1-recent");
  assert.ok(reply.confirmation.includes("Rice 1 kg"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("Oil 1 litre"), reply.confirmation);

  configureMock("What was taken today", "statement", { name: "get_recent_entries", arguments: JSON.stringify({ today: true }) });
  reply = await handleUtterance(historyDb, "test-key", Buffer.from("fake-audio"), null, "new1-recent");
  assert.ok(reply.confirmation.includes("Rice 1 kg"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("Oil 1 litre"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("Sugar 1 kg"), reply.confirmation);

  configureMock("What did Ramesh take", "statement", { name: "get_recent_entries", arguments: JSON.stringify({ customer: "Ramesh" }) });
  reply = await handleUtterance(historyDb, "test-key", Buffer.from("fake-audio"), null, "new1-recent");
  assert.ok(reply.confirmation.includes("Ramesh"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("Sunita"), reply.confirmation);
  historyDb.close();
}
console.log("New item 1 history ok");

// New task item 2: item matching, suggestions, stock-in
{
  const matchDb = openDb(":memory:");
  seedIfEmpty(matchDb);
  addCreditEntry(matchDb, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  const entriesBefore = (matchDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
  configureMock("Coconut Oil 1 litre Ramesh ke khate mein, 300 rupaye", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Coconut Oil", qty: 1, unit: "litre" }],
      total_rupees: 300,
      paid_rupees: 0,
    }),
  });
  let reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-sale");
  assert.ok(reply.confirmation.includes("Did you mean Oil?"), reply.confirmation);
  assert.equal((matchDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, entriesBefore);
  assert.equal(getStock(matchDb, "Oil")[0]?.qty, 12);
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-sale");
  assert.ok(reply.confirmation.includes("Ramesh's khata"), reply.confirmation);
  assert.equal(getStock(matchDb, "Oil")[0]?.qty, 11);
  assert.equal(getUdhaarFor(matchDb, ["Ramesh"]).rows[0]?.balancePaise, 30000);

  configureMock("Tea Biscuit 1 kg Ramesh ke khate mein, 100 rupaye", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Tea Biscuit", qty: 1, unit: "kg" }],
      total_rupees: 100,
      paid_rupees: 0,
    }),
  });
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-no");
  assert.ok(reply.confirmation.includes("Did you mean Tea?"), reply.confirmation);
  configureMock("nahi", "chatter", null);
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-no");
  assert.ok(reply.confirmation.includes("Cancelled."), reply.confirmation);
  assert.equal(getStock(matchDb, "Tea")[0]?.qty, 10);
  assert.equal(getStock(matchDb, "Sugar")[0]?.qty, 15);

  // Stock-in asks before creating a similar product.
  configureMock("Coconut Oil 1 litre stock mein daalo", "stock_in", {
    name: "record_stock_in",
    arguments: JSON.stringify({ item: "Coconut Oil", qty: 1, unit: "litre" }),
  });
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-stock");
  assert.ok(reply.confirmation.includes("Did you mean Oil?"), reply.confirmation);
  assert.equal((matchDb.prepare("SELECT COUNT(*) AS n FROM items").get() as unknown as { n: number }).n, 6);
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-stock");
  assert.ok(reply.confirmation.includes("Oil"), reply.confirmation);
  assert.equal(getStock(matchDb, "Oil")[0]?.qty, 12);

  configureMock("Coconut Oil kitna bacha hai", "query_stock", {
    name: "get_stock",
    arguments: JSON.stringify({ item: "Coconut Oil" }),
  });
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-query");
  assert.ok(reply.confirmation.includes("Did you mean Oil?"), reply.confirmation);
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(matchDb, "test-key", Buffer.from("fake-audio"), null, "new2-query");
  assert.ok(reply.confirmation.includes("Oil") && reply.confirmation.includes("12 litre"), reply.confirmation);
  matchDb.close();

  // Saved in Hindi names and asked in English/Hinglish.
  const hindiDb = openDb(":memory:");
  seedIfEmpty(hindiDb);
  recordStockIn(hindiDb, { item: "मैगी", qty: 10, unit: "pack", unitPricePaise: 1400, rawUtterance: "10 मैगी" });
  addCreditEntry(hindiDb, { customer: "रमेश", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("Maggi ka packet Ramesh ko udhaar", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "Ramesh",
      items: [{ name: "Maggi ka packet", qty: 1, unit: "packet" }],
      total_rupees: 14,
      paid_rupees: 0,
    }),
  });
  reply = await handleUtterance(hindiDb, "test-key", Buffer.from("fake-audio"), null, "new2-hindi");
  assert.ok(reply.confirmation.includes("Did you mean मैगी?"), reply.confirmation);
  assert.equal(getStock(hindiDb, "मैगी")[0]?.qty, 10);
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(hindiDb, "test-key", Buffer.from("fake-audio"), null, "new2-hindi");
  assert.ok(reply.confirmation.includes("रमेश's khata"), reply.confirmation);
  assert.equal(getStock(hindiDb, "मैगी")[0]?.qty, 9);
  assert.equal(getUdhaarFor(hindiDb, ["रमेश"]).rows[0]?.balancePaise, 1400);
  hindiDb.close();
}
console.log("New item 2 item matching ok");

// New task item 3: correction with quantity/unit inside item name
{
  const corrDb = openDb(":memory:");
  seedIfEmpty(corrDb);
  addCreditEntry(corrDb, {
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    totalPaise: 11000,
    paidPaise: 0,
    rawUtterance: "seed",
  });
  configureMock("Ramesh ka rice 1 kg kar do", "correct", {
    name: "correct_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh", new_items: [{ name: "चावल 2 kg", qty: 1, unit: "kg" }] }),
  });
  const corrReply = await handleUtterance(corrDb, "test-key", Buffer.from("fake-audio"), null, "new3-correct");
  assert.ok(corrReply.confirmation.includes("₹55"), corrReply.confirmation);
  assert.equal(getStock(corrDb, "Rice")[0]?.qty, 24);
  const promptText = capturedChatBodies.at(-1)?.messages?.[0]?.content ?? "";
  assert.ok(promptText.includes("never contain a quantity or unit"), "prompt must tell model item names have no quantity/unit");
  corrDb.close();
}
console.log("New item 3 correction names ok");

// New task item 4: void_last_entry and no-op correction
{
  const voidDb = openDb(":memory:");
  seedIfEmpty(voidDb);
  addCreditEntry(voidDb, {
    customer: "Ramesh",
    items: [{ name: "Rice", qty: 2, unit: "kg" }],
    totalPaise: 11000,
    paidPaise: 0,
    rawUtterance: "seed",
  });
  const beforeEntries = (voidDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
  configureMock("Ramesh ka rice 2 kg karo", "correct", {
    name: "correct_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh", new_items: [{ name: "Rice", qty: 2, unit: "kg" }] }),
  });
  let reply = await handleUtterance(voidDb, "test-key", Buffer.from("fake-audio"), null, "new4-noop");
  assert.ok(reply.confirmation.includes("Nothing changed"), reply.confirmation);
  assert.equal((voidDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, beforeEntries);
  assert.equal(getStock(voidDb, "Rice")[0]?.qty, 23);

  configureMock("Ramesh ki last entry delete karo", "delete", {
    name: "void_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh" }),
  });
  reply = await handleUtterance(voidDb, "test-key", Buffer.from("fake-audio"), null, "new4-void");
  assert.ok(reply.confirmation.includes("Rice 2 kg") && reply.confirmation.includes("₹110"), reply.confirmation);
  assert.ok(reply.confirmation.includes("yes"), reply.confirmation);
  assert.equal(getStock(voidDb, "Rice")[0]?.qty, 23);
  assert.equal(getUdhaarFor(voidDb, ["Ramesh"]).rows[0]?.balancePaise, 11000);

  configureMock("nahi", "chatter", null);
  reply = await handleUtterance(voidDb, "test-key", Buffer.from("fake-audio"), null, "new4-void");
  assert.ok(reply.confirmation.includes("Cancelled."), reply.confirmation);
  assert.equal(getStock(voidDb, "Rice")[0]?.qty, 23);
  assert.equal(getUdhaarFor(voidDb, ["Ramesh"]).rows[0]?.balancePaise, 11000);

  configureMock("Ramesh ki last entry delete karo", "delete", {
    name: "void_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh" }),
  });
  await handleUtterance(voidDb, "test-key", Buffer.from("fake-audio"), null, "new4-void");
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(voidDb, "test-key", Buffer.from("fake-audio"), null, "new4-void");
  assert.ok(reply.confirmation.includes("void"), reply.confirmation);
  assert.equal((voidDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n, beforeEntries);
  const voidStatus = voidDb.prepare("SELECT status FROM entries ORDER BY id DESC LIMIT 1").get() as unknown as { status: string };
  assert.notEqual(voidStatus.status, "active");
  assert.equal(getUdhaarFor(voidDb, ["Ramesh"]).rows[0]?.balancePaise, 0);
  assert.equal(getStock(voidDb, "Rice")[0]?.qty, 25);
  voidDb.close();
}
console.log("New item 4 void and no-op ok");

// New task item 5: borrowed/payment direction and items-less udhaar
{
  const borrowDb = openDb(":memory:");
  seedIfEmpty(borrowDb);
  addCreditEntry(borrowDb, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("Ramesh ne 10 rupaye udhaar liya", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({ customer: "Ramesh", total_rupees: 10, paid_rupees: 0 }),
  });
  let reply = await handleUtterance(borrowDb, "test-key", Buffer.from("fake-audio"), null, "new5-borrow");
  assert.ok(reply.confirmation.includes("₹10"), reply.confirmation);
  assert.equal(getUdhaarFor(borrowDb, ["Ramesh"]).rows[0]?.balancePaise, 1000);
  assert.equal(getStock(borrowDb, "Flour")[0]?.qty, 20);

  configureMock("Ramesh ne 10 rupaye diye", "payment", {
    name: "record_payment",
    arguments: JSON.stringify({ customer: "Ramesh", amount_rupees: 10 }),
  });
  reply = await handleUtterance(borrowDb, "test-key", Buffer.from("fake-audio"), null, "new5-pay");
  assert.ok(reply.confirmation.includes("₹10"), reply.confirmation);
  assert.equal(getUdhaarFor(borrowDb, ["Ramesh"]).rows[0]?.balancePaise, 0);

  // Model picks payment for borrowed words: ask, do not write yet.
  addCreditEntry(borrowDb, { customer: "Ramesh", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed2" });
  configureMock("Ramesh ne 10 rupaye udhaar liye", "payment", {
    name: "record_payment",
    arguments: JSON.stringify({ customer: "Ramesh", amount_rupees: 10 }),
  });
  reply = await handleUtterance(borrowDb, "test-key", Buffer.from("fake-audio"), null, "new5-wrong");
  assert.ok(reply.confirmation.toLowerCase().includes("borrow") || reply.confirmation.includes("udhaar"), reply.confirmation);
  assert.equal(getUdhaarFor(borrowDb, ["Ramesh"]).rows[0]?.balancePaise, 10000);
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(borrowDb, "test-key", Buffer.from("fake-audio"), null, "new5-wrong");
  assert.ok(reply.confirmation.includes("₹10"), reply.confirmation);
  assert.equal(getUdhaarFor(borrowDb, ["Ramesh"]).rows[0]?.balancePaise, 11000);
  const latestKind = borrowDb.prepare("SELECT kind FROM entries ORDER BY id DESC LIMIT 1").get() as unknown as { kind: string };
  assert.equal(latestKind.kind, "credit");

  const promptText = capturedChatBodies.at(-1)?.messages?.[0]?.content ?? "";
  assert.ok(promptText.includes("उधार लिए") && promptText.includes("ଉଧାର ନେଲେ"), "prompt must have borrow direction in Hindi and Odia");
  assert.ok(promptText.includes("रुपये दिए") && promptText.includes("ଦେଲେ"), "prompt must have payment direction in Hindi and Odia");
  assert.ok(promptText.includes("borrowed") && promptText.includes("paid"), "prompt must have both directions in English");
  borrowDb.close();
}
console.log("New item 5 borrow direction ok");

// New task item 6: spoken translated text is returned
{
  const spokenDb = openDb(":memory:");
  seedIfEmpty(spokenDb);
  addCreditEntry(spokenDb, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  configureMock("रमेश के खाते में 1 किलो चीनी लिख दो, 45 रुपये", "credit", {
    name: "add_credit_entry",
    arguments: JSON.stringify({
      customer: "रमेश",
      items: [{ name: "Sugar", qty: 1, unit: "kg" }],
      total_rupees: 45,
      paid_rupees: 0,
    }),
  });
  mockTranslateText = "रमेश के खाते में ₹45 जोड़े गए। कुल बकाया ₹45।";
  let reply = await handleUtterance(spokenDb, "test-key", Buffer.from("fake-audio"), null, "new6-spoken");
  assert.equal(reply.spoken_text, "रमेश के खाते में ₹45 जोड़े गए। कुल बकाया ₹45।");
  mockTranslateText = "रमेश के खाते में ₹54 जोड़े गए। कुल बकाया ₹54।";
  reply = await handleUtterance(spokenDb, "test-key", Buffer.from("fake-audio"), null, "new6-mismatch");
  assert.equal(reply.spoken_text, reply.confirmation);
  mockTranslateText = null;
  spokenDb.close();
}
console.log("New item 6 spoken text ok");

// New task item 7: prompt supports one call per action
{
  const promptDb = openDb(":memory:");
  seedIfEmpty(promptDb);
  configureMock("hello", "chatter", null);
  await handleUtterance(promptDb, "test-key", Buffer.from("fake-audio"), null, "new7-prompt");
  const promptText = capturedChatBodies.at(-1)?.messages?.[0]?.content ?? "";
  assert.ok(!promptText.includes("call exactly one tool"), "prompt must not say call exactly one tool");
  assert.ok(promptText.includes("one tool per action"), "prompt must say one tool per action");
  promptDb.close();
}
console.log("New item 7 prompt tool order ok");

// New task item 8: overpaid balance wording
{
  const overDb = openDb(":memory:");
  seedIfEmpty(overDb);
  addCreditEntry(overDb, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "credit" });
  recordPayment(overDb, "Ramesh", 20000, "overpaid");
  configureMock("Ramesh ka kitna udhaar baki hai", "query_udhaar", {
    name: "get_udhaar",
    arguments: JSON.stringify({ customer: "Ramesh" }),
  });
  let reply = await handleUtterance(overDb, "test-key", Buffer.from("fake-audio"), null, "new8-over");
  assert.ok(reply.confirmation.includes("₹190 advance"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("₹-190") && !reply.confirmation.includes("-₹190"), reply.confirmation);
  configureMock("Ramesh ne 5 rupaye diye", "payment", {
    name: "record_payment",
    arguments: JSON.stringify({ customer: "Ramesh", amount_rupees: 5 }),
  });
  reply = await handleUtterance(overDb, "test-key", Buffer.from("fake-audio"), null, "new8-over");
  assert.ok(reply.confirmation.includes("₹195 advance"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("₹-195") && !reply.confirmation.includes("-₹195"), reply.confirmation);
  overDb.close();
}
console.log("New item 8 advance wording ok");

// Task 2 item 1: similar names never match silently; every pair is tested for sales and stock-in both ways.
{
  const pairs: [string, string][] = [
    ["चना", "चीनी"],
    ["चूना", "चीनी"],
    ["तिल", "तेल"],
    ["मूंग", "Maggi"],
    ["Dalia", "Dal"],
    ["Til", "Tel"],
    ["Chana", "Chini"],
  ];
  for (const [first, second] of pairs) {
    for (const [saved, query] of [
      [first, second],
      [second, first],
    ] as const) {
      const pairDb = openDb(":memory:");
      recordStockIn(pairDb, { item: saved, qty: 10, unit: "kg", unitPricePaise: 1000, rawUtterance: `seed ${saved}` });
      addCreditEntry(pairDb, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed customer" });
      const entryCount = () =>
        (pairDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;
      const itemCount = () =>
        (pairDb.prepare("SELECT COUNT(*) AS n FROM items").get() as unknown as { n: number }).n;
      const entriesBefore = entryCount();
      const savedQty = getStock(pairDb, saved)[0]?.qty;
      const saleSession = `t2-1-sale-${saved}-${query}`;
      configureMock(`Ramesh ke khate mein 1 kg ${query} likh do, 100 rupaye`, "credit", {
        name: "add_credit_entry",
        arguments: JSON.stringify({
          customer: "Ramesh",
          items: [{ name: query, qty: 1, unit: "kg" }],
          total_rupees: 100,
          paid_rupees: 0,
        }),
      });
      let reply = await handleUtterance(pairDb, "test-key", Buffer.from("fake-audio"), null, saleSession);
      assert.ok(
        reply.confirmation.includes(`Did you mean ${saved}?`),
        `${query} sale must ask about ${saved}: ${reply.confirmation}`,
      );
      assert.equal(entryCount(), entriesBefore, `${query} sale must not write silently`);
      assert.equal(getStock(pairDb, saved)[0]?.qty, savedQty, `${query} sale must not touch ${saved}`);
      configureMock("nahi", "chatter", null);
      reply = await handleUtterance(pairDb, "test-key", Buffer.from("fake-audio"), null, saleSession);
      assert.ok(reply.confirmation.includes("Cancelled."), `${query} sale cancel: ${reply.confirmation}`);
      assert.equal(itemCount(), 1);

      const stockSession = `t2-1-stock-${saved}-${query}`;
      configureMock(`${query} 1 kg stock mein daalo`, "stock_in", {
        name: "record_stock_in",
        arguments: JSON.stringify({ item: query, qty: 1, unit: "kg" }),
      });
      reply = await handleUtterance(pairDb, "test-key", Buffer.from("fake-audio"), null, stockSession);
      assert.ok(
        reply.confirmation.includes(`Did you mean ${saved}?`),
        `${query} stock-in must ask about ${saved}: ${reply.confirmation}`,
      );
      assert.equal(getStock(pairDb, saved)[0]?.qty, savedQty);
      configureMock("nahi", "chatter", null);
      reply = await handleUtterance(pairDb, "test-key", Buffer.from("fake-audio"), null, stockSession);
      assert.ok(
        reply.confirmation.includes(`Add ${query} as a new product?`),
        `${query} stock-in new product prompt: ${reply.confirmation}`,
      );
      configureMock("nahi", "chatter", null);
      reply = await handleUtterance(pairDb, "test-key", Buffer.from("fake-audio"), null, stockSession);
      assert.ok(reply.confirmation.includes("Cancelled."), `${query} stock-in cancel: ${reply.confirmation}`);
      assert.equal(itemCount(), 1, `${query} stock-in must not add silently`);
      assert.equal(getStock(pairDb, saved)[0]?.qty, savedQty);
      pairDb.close();
    }
  }
}
console.log("Task 2 item 1 similar pair checks ok");

// Task 2 item 2: stock-in similar name flow (suggest -> new product -> add/cancel) and explicit new product phrases.
{
  const specs: { item: string; suggestion: string; unit: string }[] = [
    { item: "Coconut Oil", suggestion: "Oil", unit: "litre" },
    { item: "Chana Dal", suggestion: "Dal", unit: "kg" },
    { item: "Basmati Rice", suggestion: "Rice", unit: "kg" },
    { item: "Dalia", suggestion: "Dal", unit: "kg" },
  ];
  for (const spec of specs) {
    // Yes uses the suggested catalog item.
    let db2 = openDb(":memory:");
    seedIfEmpty(db2);
    const suggestedQty = getStock(db2, spec.suggestion)[0]?.qty;
    let session = `t2-2-yes-${spec.item}`;
    configureMock(`${spec.item} 1 ${spec.unit} stock mein daalo`, "stock_in", {
      name: "record_stock_in",
      arguments: JSON.stringify({ item: spec.item, qty: 1, unit: spec.unit }),
    });
    let reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(`Did you mean ${spec.suggestion}?`), reply.confirmation);
    configureMock("haan", "chatter", null);
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(spec.suggestion), reply.confirmation);
    assert.equal(getStock(db2, spec.suggestion)[0]?.qty, (suggestedQty ?? 0) + 1);
    assert.equal(getStock(db2, spec.item).length, 0);
    db2.close();

    // No -> new product? -> no cancels.
    db2 = openDb(":memory:");
    seedIfEmpty(db2);
    session = `t2-2-cancel-${spec.item}`;
    configureMock(`${spec.item} 1 ${spec.unit} stock mein daalo`, "stock_in", {
      name: "record_stock_in",
      arguments: JSON.stringify({ item: spec.item, qty: 1, unit: spec.unit }),
    });
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(`Did you mean ${spec.suggestion}?`), reply.confirmation);
    configureMock("nahi", "chatter", null);
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(`Add ${spec.item} as a new product?`), reply.confirmation);
    configureMock("nahi", "chatter", null);
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes("Cancelled."), reply.confirmation);
    assert.equal((db2.prepare("SELECT COUNT(*) AS n FROM items").get() as unknown as { n: number }).n, 6);
    assert.equal(getStock(db2, spec.suggestion)[0]?.qty, suggestedQty);
    db2.close();

    // No -> new product? -> yes adds the new product.
    db2 = openDb(":memory:");
    seedIfEmpty(db2);
    session = `t2-2-add-${spec.item}`;
    configureMock(`${spec.item} 1 ${spec.unit} stock mein daalo`, "stock_in", {
      name: "record_stock_in",
      arguments: JSON.stringify({ item: spec.item, qty: 1, unit: spec.unit }),
    });
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(`Did you mean ${spec.suggestion}?`), reply.confirmation);
    configureMock("nahi", "chatter", null);
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(`Add ${spec.item} as a new product?`), reply.confirmation);
    configureMock("haan", "chatter", null);
    reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
    assert.ok(reply.confirmation.includes(spec.item), reply.confirmation);
    assert.equal((db2.prepare("SELECT COUNT(*) AS n FROM items").get() as unknown as { n: number }).n, 7);
    assert.equal(getStock(db2, spec.item)[0]?.qty, 1);
    assert.equal(getStock(db2, spec.suggestion)[0]?.qty, suggestedQty);
    db2.close();

    // Explicit new product / naya item skips the first suggestion question.
    for (const phrase of ["new product", "naya item"]) {
      db2 = openDb(":memory:");
      seedIfEmpty(db2);
      session = `t2-2-explicit-${phrase}-${spec.item}`;
      configureMock(`${phrase} ${spec.item} 1 ${spec.unit} stock mein daalo`, "stock_in", {
        name: "record_stock_in",
        arguments: JSON.stringify({ item: spec.item, qty: 1, unit: spec.unit }),
      });
      reply = await handleUtterance(db2, "test-key", Buffer.from("fake-audio"), null, session);
      assert.ok(!reply.confirmation.includes(`Did you mean ${spec.suggestion}?`), reply.confirmation);
      assert.ok(reply.confirmation.includes(spec.item), reply.confirmation);
      assert.equal((db2.prepare("SELECT COUNT(*) AS n FROM items").get() as unknown as { n: number }).n, 7);
      assert.equal(getStock(db2, spec.item)[0]?.qty, 1);
      db2.close();
    }
  }
}
console.log("Task 2 item 2 stock-in similar name flow ok");

// Task 2 item 3: borrow check uses the words about each customer, and covers Hindi, English and Odia took forms.
{
  const multiDb = openDb(":memory:");
  seedIfEmpty(multiDb);
  addCreditEntry(multiDb, { customer: "Sunita", items: [], totalPaise: 1000, paidPaise: 1000, rawUtterance: "seed" });
  addCreditEntry(multiDb, { customer: "Ramesh", items: [], totalPaise: 10000, paidPaise: 0, rawUtterance: "seed" });
  configureMockTools("Sunita ne 100 udhaar liya aur Ramesh ne 10 diye", "credit", [
    {
      name: "add_credit_entry",
      arguments: JSON.stringify({ customer: "Sunita", total_rupees: 100, paid_rupees: 0 }),
    },
    { name: "record_payment", arguments: JSON.stringify({ customer: "Ramesh", amount_rupees: 10 }) },
  ]);
  let reply = await handleUtterance(multiDb, "test-key", Buffer.from("fake-audio"), null, "t2-3-multi");
  assert.ok(reply.confirmation.includes("Sunita's khata"), reply.confirmation);
  assert.ok(reply.confirmation.includes("Ramesh paid ₹10"), reply.confirmation);
  assert.ok(
    !reply.confirmation.toLowerCase().includes("borrow") &&
      !reply.confirmation.includes("Did you mean") &&
      !reply.confirmation.includes("new customer"),
    reply.confirmation,
  );
  assert.equal(getUdhaarFor(multiDb, ["Sunita"]).rows[0]?.balancePaise, 10000);
  assert.equal(getUdhaarFor(multiDb, ["Ramesh"]).rows[0]?.balancePaise, 9000);
  multiDb.close();

  const tookForms = [
    "रमेश ने 10 रुपये उधार लिए",
    "रमेश ने 10 रुपये उधार लिया",
    "रमेश ने 10 रुपये उधार ले लिया",
    "Ramesh borrowed 10 rupees",
    "Ramesh took 10 rupees on credit",
    "ରମେଶ ୧୦ ଟଙ୍କା ଉଧାର ନେଇଛି",
    "ରମେଶ ୧୦ ଟଙ୍କା ଉଧାର ନେଇଛନ୍ତି",
    "ରମେଶ ୧୦ ଟଙ୍କା ଉଧାର ନେଲେ",
    "ରମେଶ ଉଧାର ୧୦ ଟଙ୍କା ନେଇଛି",
    "रमेश ने उधार का 10 रुपये लिया",
  ];
  for (let index = 0; index < tookForms.length; index += 1) {
    const formDb = openDb(":memory:");
    seedIfEmpty(formDb);
    addCreditEntry(formDb, { customer: "Ramesh", items: [], totalPaise: 1000, paidPaise: 0, rawUtterance: "seed" });
    configureMock(tookForms[index]!, "payment", {
      name: "record_payment",
      arguments: JSON.stringify({ customer: "Ramesh", amount_rupees: 10 }),
    });
    reply = await handleUtterance(formDb, "test-key", Buffer.from("fake-audio"), null, `t2-3-form-${index}`);
    assert.ok(
      reply.confirmation.toLowerCase().includes("borrowed") || reply.confirmation.includes("udhaar"),
      `${tookForms[index]}: ${reply.confirmation}`,
    );
    assert.equal(getUdhaarFor(formDb, ["Ramesh"]).rows[0]?.balancePaise, 1000, tookForms[index]);
    formDb.close();
  }
}
console.log("Task 2 item 3 per-customer borrow check ok");

// Task 2 item 4: ambiguous customer names for void_last_entry and get_recent_entries wait for a choice.
{
  const ambDb = openDb(":memory:");
  seedIfEmpty(ambDb);
  addCreditEntry(ambDb, {
    customer: "Ramesh Kumar",
    items: [{ name: "Sugar", qty: 1, unit: "kg" }],
    totalPaise: 4500,
    paidPaise: 0,
    rawUtterance: "kumar sugar",
  });
  addCreditEntry(ambDb, {
    customer: "Ramesh Sharma",
    items: [{ name: "Rice", qty: 1, unit: "kg" }],
    totalPaise: 5500,
    paidPaise: 0,
    rawUtterance: "sharma rice",
  });
  const entryCount = () =>
    (ambDb.prepare("SELECT COUNT(*) AS n FROM entries").get() as unknown as { n: number }).n;

  configureMock("Ramesh ne kya kya liya", "statement", {
    name: "get_recent_entries",
    arguments: JSON.stringify({ customer: "Ramesh" }),
  });
  let reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "t2-4-recent");
  assert.ok(
    reply.confirmation.includes("more than one customer") &&
      reply.confirmation.includes("Ramesh Kumar") &&
      reply.confirmation.includes("Ramesh Sharma"),
    reply.confirmation,
  );
  assert.ok(!reply.confirmation.includes("Sugar 1 kg") && !reply.confirmation.includes("Rice 1 kg"), reply.confirmation);
  configureMock("Ramesh Sharma", "chatter", null);
  reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "t2-4-recent");
  assert.ok(reply.confirmation.includes("Ramesh Sharma") && reply.confirmation.includes("Rice 1 kg"), reply.confirmation);
  assert.ok(!reply.confirmation.includes("Sugar 1 kg"), reply.confirmation);

  const beforeVoid = entryCount();
  configureMock("Ramesh ki last entry delete karo", "delete", {
    name: "void_last_entry",
    arguments: JSON.stringify({ customer: "Ramesh" }),
  });
  reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "t2-4-void");
  assert.ok(
    reply.confirmation.includes("more than one customer") &&
      reply.confirmation.includes("Ramesh Kumar") &&
      reply.confirmation.includes("Ramesh Sharma"),
    reply.confirmation,
  );
  assert.equal(entryCount(), beforeVoid);
  configureMock("Ramesh Sharma", "chatter", null);
  reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "t2-4-void");
  assert.ok(
    reply.confirmation.includes("Ramesh Sharma's last entry") &&
      reply.confirmation.includes("Rice 1 kg") &&
      reply.confirmation.includes("₹55") &&
      reply.confirmation.includes("Say yes to void"),
    reply.confirmation,
  );
  assert.equal(getUdhaarFor(ambDb, ["Ramesh Sharma"]).rows[0]?.balancePaise, 5500);
  configureMock("haan", "chatter", null);
  reply = await handleUtterance(ambDb, "test-key", Buffer.from("fake-audio"), null, "t2-4-void");
  assert.ok(reply.confirmation.includes("voided") && reply.confirmation.includes("Rice 1 kg"), reply.confirmation);
  assert.equal(getUdhaarFor(ambDb, ["Ramesh Sharma"]).rows[0]?.balancePaise, 0);
  assert.equal(getUdhaarFor(ambDb, ["Ramesh Kumar"]).rows[0]?.balancePaise, 4500);
  ambDb.close();
}
console.log("Task 2 item 4 ambiguous customer wait ok");

db.close();
console.log("agent check ok");
