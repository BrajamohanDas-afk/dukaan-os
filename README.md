# Dukaan-OS

Voice-first inventory and udhaar (credit) ledger for kirana stores.

A shopkeeper speaks while packing a bag: *"Ramesh ke khate mein 2 kilo aata aur 1 litre tel likh do, 180 rupaye"*. The entry lands in the ledger, stock drops, the customer's balance updates, and the shopkeeper hears the confirmation in their language. Mistakes are fixed by voice ("180 nahi 150") without deleting history. No typing, no screen.

Built for the **Sarvam Year-End Hackathon 2026**, **Open Initiative** track.

## Features

- **Hold-to-talk voice loop**: browser mic -> server `/api/voice` -> speech-to-text -> tool call -> spoken confirmation with transcript, timings and audio playback.
- **Credit and cash sales**: `add_credit_entry` records items, total and cash paid now; partial payments leave the remainder on udhaar. When no price is spoken, the catalog prices the items server-side.
- **Repayments and udhaar queries**: `record_payment`, per-customer udhaar, total pending udhaar with the highest balance, customer ledger with recent entries.
- **Stock queries, stock-in and adjustments**: check one item or all stock, add stock (including new products), adjust stock with a reason and a negative-stock guard.
- **Append-only corrections**: correct the last sale or payment by voice; the old entry is marked `corrected`, the replacement is linked through `reverses_entry_id`, and sale stock is restored then re-deducted.
- **New-customer confirmation**: a sale or payment for an unknown customer becomes a spoken yes/no question; nothing is written until confirmed.
- **Unknown-product refusal**: sales never auto-create catalog items; the confirmation tells the shopkeeper to add stock first.
- **Daily summary**: today's entries, udhaar added and cash received.
- **Multilingual confirmations**: the detected transcript language selects the translation and voice-output language (Hindi, English, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia), with an English fallback.
- **Decisions-API intent gate and idempotency**: chatter is skipped, summary requests are answered directly, other intents go to chat tool calling, and duplicate write utterances within 10 seconds are suppressed.

## Stack

| Layer | Choice |
|---|---|
| Runtime | Node.js 24, npm, TypeScript (strict), no runtime dependencies |
| Data | SQLite via `node:sqlite`, local file `data/dukaan.db`, integer paise for money |
| Speech in | Sarvam speech-to-text (code-mix mode, auto language detection) |
| Routing | Sarvam decisions API (intent choice gate) |
| Reasoning + tools | Sarvam chat completions with tool calling |
| Translation | Sarvam translation |
| Speech out | Sarvam voice output (per-language voice, WAV audio returned as base64) |
| UI | Single-page HTML/JS in `public/index.html` with browser mic capture |

## Architecture

```mermaid
flowchart LR
  Mic["Browser mic (hold to talk)"] -->|"POST /api/voice"| Server["Node server (src/server.ts)"]
  Server --> STT["Sarvam speech-to-text"]
  STT --> Intent["Sarvam decisions API intent gate"]
  Intent -->|chatter| Skip["No tool, fallback confirmation"]
  Intent -->|summary| Summary["Daily summary tool"]
  Intent -->|other intents| Chat["Sarvam chat completions (tool calling)"]
  Chat --> Tools["Server tool validation + guards"]
  Summary --> DB[("SQLite: ledger, stock, movements")]
  Tools --> DB
  DB --> Confirm["Confirmation template built from DB values"]
  Skip --> Confirm
  Confirm --> Translate["Sarvam translation (target language)"]
  Translate --> TTS["Sarvam voice output"]
  TTS -->|"audio_base64"| Play["Browser playback"]
```

The chat model only chooses a tool and supplies arguments; every confirmation is built by the server from database values, never from model-invented numbers. Unknown customers prompt for confirmation, write tools are guarded server-side (validation, stock guards, idempotency), and corrections never delete rows.

## Tools

| Tool | Arguments | Purpose |
|---|---|---|
| `add_credit_entry` | `customer`, `items[{name, qty, unit}]`, optional `total_paise`, `paid_paise` | Sale on khata or cash sale; deducts stock |
| `record_payment` | `customer`, `amount_paise` | Repayment towards a customer's udhaar |
| `correct_last_entry` | optional `customer`, `new_total_paise`, `new_paid_paise`, `new_amount_paise`, `new_items` | Append-only correction of the latest active entry |
| `get_udhaar` | optional `customer` | One customer's balance, or total pending with top balances |
| `get_customer_ledger` | `customer` | Customer balance and recent entries |
| `get_stock` | optional `item` | One item's stock and price, or all items |
| `record_stock_in` | `item`, `qty`, `unit`, optional `unit_price_paise` | Add stock; creates a new product when missing |
| `adjust_stock` | `item`, `delta_qty`, `reason` | Adjust stock (negative delta reduces); rejects negative stock |
| `get_daily_summary` | none | Today's entry count, udhaar added and cash received |

## Data model and money

SQLite tables (created on server start and on `openDb`):

- `customers(id, name, name_norm UNIQUE, created_at)`
- `items(id, name, name_norm UNIQUE, unit, price_paise, stock_qty)`
- `entries(id, customer_id, kind, amount_paise, paid_paise, note, raw_utterance, status, reverses_entry_id, created_at)` where `kind` is `credit | payment | cash_sale` and `status` is `active | corrected`
- `entry_items(id, entry_id, item_id, qty, unit, unit_price_paise)`
- `stock_movements(id, item_id, delta_qty, reason, created_at)`

All money is stored as integer **paise** (₹1 = 100 paise); no floating-point rupees. Quantities are real numbers in the item's unit. Customer balance is `SUM(amount_paise - paid_paise)` for active credit entries minus `SUM(amount_paise)` for active payment entries; cash sales contribute nothing. Corrections mark the original row `corrected`, insert a replacement linked with `reverses_entry_id`, restore stock for sale corrections and re-deduct for the new items. Schema changes are applied when the database is opened, including the correction link column and stock-movement table for existing files. Legacy item names in Devanagari resolve through the item alias map.

Seeded catalog: Flour (kg), Oil (litre), Sugar (kg), Tea (pack), Dal (kg), Rice (kg).

## Run

```bash
npm install
cp .env.example .env     # set SARVAM_API_KEY from https://indus.sarvam.ai/key-management
npm run dev              # http://localhost:3000
npm run check            # database + ledger assertions
npm run eval             # 30-case synthetic-voice evaluation
npm run smoke            # one spoken entry through the live pipeline
npm run typecheck
```

`npm run eval -- --write` also writes `docs/eval-report.md`. The server and scripts load `.env` when present; never commit it.

## Evaluation

Latest synthetic-voice run (2026-12-26): **tool accuracy 30/30**, **write-field exact match 20/21**, latency **p50 1969 ms, p95 2748 ms**. Full generated report: [`docs/eval-report.md`](docs/eval-report.md).

| # | lang | text | expected tool | got tool | fields ok | ms |
|---:|---|---|---|---|---|---:|
| 1 | hi-IN | रमेश के खाते में 2 किलो आटा लिख दो, 84 रुपये | add_credit_entry | add_credit_entry | ok | 2080 |
| 2 | hi-IN | सुनीता के खाते में 1 लीटर तेल लिख दो | add_credit_entry | add_credit_entry | ok | 1845 |
| 3 | hi-IN | रमेश के खाते में 2 किलो आटा, 84 रुपये, 50 र… | add_credit_entry | add_credit_entry | ok | 1977 |
| 4 | hi-IN | रमेश का कितना उधार बाकी है? | get_udhaar | get_udhaar | — | 1448 |
| 5 | hi-IN | आज का हिसाब बताओ | get_daily_summary | get_daily_summary | — | 1705 |
| 6 | en-IN | Add 2 kg Sugar to Ramesh's khata for 90 rup… | add_credit_entry | add_credit_entry | ok | 1010 |
| 7 | en-IN | Ramesh's last entry total is wrong. Set the… | correct_last_entry | correct_last_entry | ok | 1130 |
| 8 | en-IN | Sunita's last payment is wrong. Set the pay… | correct_last_entry | correct_last_entry | ok | 904 |
| 9 | en-IN | Add 24 bottles of Cold Coffee to stock at 3… | record_stock_in | record_stock_in | — | 1076 |
| 10 | en-IN | Add 2 kilos of Maggi to Ramesh's khata for … | add_credit_entry | add_credit_entry | ok | 1581 |
| 11 | en-IN | Good morning, how are you today? | none | none | — | 643 |
| 12 | ta-IN | ரமேஷ் கணக்கில் 2 கிலோ Sugar போடுங்கள், 90 ர… | add_credit_entry | add_credit_entry | ok | 2444 |
| 13 | ta-IN | சுனிதா கணக்கில் 1 லிட்டர் Oil போடுங்கள். | add_credit_entry | add_credit_entry | ok | 2412 |
| 14 | ta-IN | மொத்த udhaar எவ்வளவு? | get_udhaar | get_udhaar | — | 1414 |
| 15 | ta-IN | ரமேஷ் 50 ரூபாய் udhaar payment செய்தார். | record_payment | record_payment | ok | 1961 |
| 16 | ta-IN | Sugar stock எவ்வளவு உள்ளது? | get_stock | get_stock | — | 1516 |
| 17 | te-IN | రమేష్ ఖాతాలో 2 కిలో Rice వేయండి, 110 రూపాయల… | add_credit_entry | add_credit_entry | ok | 2657 |
| 18 | te-IN | సునీత customer ledger చూపించండి. | get_customer_ledger | get_customer_ledger | — | 1681 |
| 19 | te-IN | Stock లో 10 కిలో Flour చేర్చండి, ఒక కిలో 42… | record_stock_in | record_stock_in | — | 2748 |
| 20 | te-IN | Sugar stock నుండి 2 కిలో తగ్గించండి, పాడైంద… | adjust_stock | adjust_stock | — | 1969 |
| 21 | te-IN | మొత్తం stock చూపించండి. | get_stock | get_stock | — | 3049 |
| 22 | bn-IN | রমেশের খাতায় 2 কেজি Flour লিখুন, 84 টাকা। | add_credit_entry | add_credit_entry | ok | 2480 |
| 23 | bn-IN | সুনিতার খাতায় 1 কেজি Sugar লিখুন। | add_credit_entry | add_credit_entry | fail: customer, confirmation | 2332 |
| 24 | bn-IN | রমেশের খাতায় 2 কেজি Flour এবং 1 লিটার Oil … | add_credit_entry | add_credit_entry | ok | 2495 |
| 25 | bn-IN | আজকের হিসাব বলুন। | get_daily_summary | get_daily_summary | — | 2226 |
| 26 | bn-IN | রমেশ udhaar হিসেবে 50 টাকা payment করেছেন। | record_payment | record_payment | ok | 2523 |
| 27 | mr-IN | रमेशच्या खात्यात 2 किलो Sugar लिहा, 90 रुपय… | add_credit_entry | add_credit_entry | ok | 2206 |
| 28 | mr-IN | सुनीताच्या खात्यात 1 लिटर Oil लिहा. | add_credit_entry | add_credit_entry | ok | 2396 |
| 29 | mr-IN | निखिलच्या खात्यात 1 किलो Sugar लिहा, 45 रुप… | add_credit_entry | add_credit_entry | ok | 2735 |
| 30 | mr-IN | रमेशचा किती udhaar बाकी आहे? | get_udhaar | get_udhaar | — | 1800 |

One write-field failure remains: #23 emitted Latin `Sunita` for the Bengali utterance while the fixture seeds the Bengali-script customer `সুনিতা`, so the app treats it as a new customer; the app's customer key/phonetic lookup does not yet bridge Bengali script and Latin spelling. See the Failures section in [`docs/eval-report.md`](docs/eval-report.md).

`npm run eval` runs 30 labelled utterances in six languages (Hindi, English, Tamil, Telugu, Bengali, Marathi) through the full voice handler. Each case uses a fresh in-memory SQLite database, renders the input utterance with text-to-speech, and checks the chosen tool, write fields (`customer`, `total_paise`, `paid_paise`, `amount_paise`, resolved `items`), correction balance and specific confirmations, then reports tool accuracy, write-field exact match and p50/p95 latency.

Audio is synthetic speech from the same text-to-speech helper, not recorded shop audio; see Limits.

## Limits

- **Synthetic-voice evaluation**: input audio is clean text-to-speech output, so accuracy and latency do not capture microphone noise, accents or real shop acoustics.
- **Single shop**: one local ledger file, one language-independent catalog; no shops, staff or roles.
- **Local SQLite**: data lives in `data/dukaan.db` on the machine running the server; no sync, backup or multi-device access.
- **No authentication**: the server has no login or per-user permissions; run it on a trusted network or put access control in front of it.
- **Network failures**: upstream API errors propagate and the server returns HTTP 500; there is no offline queue or retry.
- **Bookkeeping aid**: balances are a memory aid for the shopkeeper, not accounting or tax advice.
- **Test tooling**: no automated test framework beyond `scripts/check.ts` and the eval script.

## Roadmap / Later

Cut from the hackathon scope and tracked for after submission (source: [`docs/dukaan-os-product-plan.md`](docs/dukaan-os-product-plan.md)):

**Phase 2 - complete shop operations**
- Itemized sales and billing, discounts, split payments, payment modes
- Printable / shareable receipts, sales returns
- Supplier records, purchases, purchase history, supplier balances, purchase returns
- Cash register closing, daily cash summaries beyond the voice daily summary
- Sales/purchase period tables and filters

**Phase 3 - useful intelligence (beyond daily summary + due list)**
- Weekly/monthly summaries and comparisons
- Best-selling / slow-moving products
- Gross profit estimates (needs purchase cost data)
- Restock suggestions, unusual transaction detection
- Natural-language questions beyond the shipped tool set

**Phase 4 - integrations and scale**
- WhatsApp Business API (reminders, receipts, statements; needs approval + consent/opt-out)
- Invoice OCR, barcode scanning
- Staff accounts, roles/permissions (RBAC), shift management
- Multi-shop support (`shops`, `users`, `memberships` tables, `shop_id` migrations)
- Advanced backup/export, other retail verticals

**Cross-cutting (deferred)**
- Migrations runner, table indexes, audit-log table (`entries` + `raw_utterance` are the audit trail for now)
- Unit conversions (kg <-> g, paav, dozen); phone numbers/alias UI; overdue dates, credit limits, reminders
- Product/customer management dashboards beyond read-only tables
- Automated test framework (keep `scripts/check.ts` and the eval script only)

See [`docs/plans/2026-12-25-hackathon-scope-design.md`](docs/plans/2026-12-25-hackathon-scope-design.md) for the scope decision and [`docs/DECISIONS.md`](docs/DECISIONS.md) for architecture rationale.

## Layout

```
src/db.ts            SQLite schema, ledger/stock writes, queries and corrections
src/voice.ts         intent classification, translation and multilingual voice-output helpers
src/agent.ts         voice loop: speech-to-text -> intent gate -> chat tool calling -> confirmation -> speech
src/server.ts        node:http server: static UI + /api/health, /api/ledger, /api/voice
public/index.html    split-screen UI: hold-to-talk panel left, ledger and stock tables right
scripts/check.ts     database + ledger self-check
scripts/eval.ts      30-case synthetic-voice evaluation
scripts/smoke.ts     live end-to-end probe
docs/DECISIONS.md    architecture decisions
docs/plans/          hackathon scope decision and roadmap source
data/                SQLite file (gitignored)
```
