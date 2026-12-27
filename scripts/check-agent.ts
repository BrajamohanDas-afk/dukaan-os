import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import { addCreditEntry, findCustomerByName, getStock, openDb, recordStockIn, seedIfEmpty } from "../src/db.ts";
import { handleUtterance, isPlausiblePersonName, type VoiceResult } from "../src/agent.ts";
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

db.close();
console.log("agent check ok");
