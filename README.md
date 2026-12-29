# Dukaan-OS

Voice-first inventory and udhaar (credit) ledger for kirana stores.

A shopkeeper speaks while packing a bag: *"Ramesh ke khate mein 2 kilo aata aur 1 litre tel likh do, 180 rupaye"*. The entry lands in the ledger, stock drops, the customer's balance updates, and the shopkeeper hears the confirmation in their language. Mistakes are fixed by voice ("180 nahi 150") without deleting history. No typing, no screen.

Built for the **Sarvam Year-End Hackathon 2026**, **Open Initiative** track.

**Live:** [dukaan-os-dun.vercel.app](https://dukaan-os-dun.vercel.app) · [Open the voice khata workspace](https://dukaan-os-dun.vercel.app/app) · [Render API health](https://dukaan-os.onrender.com/api/health)

This is an open demo built for the Sarvam Year-End Hackathon 2026. There is no login. Open the link and try it with the sample data. Everyone shares the same sample shop, so please don't enter real customer details. The data resets when the free server restarts, and the first load can take about a minute. Voice use is limited to protect the API credits.

**Demo video:** [Watch the demo](https://drive.google.com/file/d/1xzjfd7nwQfRAPOpO5N1IMoUdk8VykYDR/view)

## Sarvam products used

| Product | Model in code | What it does here |
|---|---|---|
| Saaras | `saaras:v4` | Turns the shopkeeper's speech into text |
| Sarvam Prism | `sarvam-prism` | Decides what kind of request it is |
| Sarvam 105B | `sarvam-105b-conversations` | Picks the right action and fills in the details |
| Mayura | `mayura:v1` | Translates the reply |
| Bulbul | `bulbul:v4-flash` (Hindi, English), `bulbul:v3` (other languages) | Speaks the reply |

## Features

- **Hold-to-talk voice loop**: browser mic -> server `/api/voice` -> speech-to-text -> tool call -> spoken confirmation with transcript, timings and audio playback.
- **Credit and cash sales**: `add_credit_entry` records items, total and cash paid now; partial payments leave the remainder on udhaar. When no price is spoken, the catalog prices the items server-side.
- **Repayments and udhaar queries**: `record_payment`, per-customer udhaar, total pending udhaar with the highest balance, customer ledger with recent entries.
- **Multi-customer and multi-item questions**: ask for several customers' udhaar or several items' stock in one utterance; the answer lists each and the combined total.
- **Stock queries, stock-in and adjustments**: check one item or all stock, add stock (including new products), adjust stock with a reason and a negative-stock guard.
- **Append-only corrections**: correct the last sale or payment by voice (`100 nahi 80` fixes the payment amount); the old entry is marked `corrected`, the replacement is linked through `reverses_entry_id`, and sale stock is restored then re-deducted.
- **Response language selector**: the UI picker sends an explicit output language, while Auto follows the detected transcript language and keeps the last resolved language for short follow-ups.
- **New-customer confirmation**: a sale or payment for an unknown customer becomes a spoken yes/no question; nothing is written until confirmed.
- **Unknown-product refusal**: sales never auto-create catalog items; the confirmation tells the shopkeeper to add stock first.
- **Follow-up context**: the latest active entry is passed to the model so "in that also add 1 kg rice" lands on the same customer instead of asking for a new one.
- **Customer-name guard**: sentence-like or catalog-item customer strings are rejected, and the same customer matches across scripts (Devanagari, Tamil, Telugu, Bengali, Kannada, Malayalam, Gujarati, Odia, Gurmukhi, Latin).
- **Daily summary**: today's entries, udhaar added and cash received.
- **Multilingual confirmations (11 response languages)**: the detected transcript language selects the translation and voice-output language (Hindi, English, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia), with an English fallback.
- **Decisions-API intent gate and idempotency**: chatter is skipped, summary requests are answered directly, other intents go to chat tool calling, and duplicate submissions are matched by recording ID, not by a 10-second window.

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
| UI | Plain HTML/CSS/JS in `public/`: `/` landing (`index.html`) and `/app` workspace (`app.html`), browser mic capture, no build step |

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
| `add_credit_entry` | optional `customer`, `items[{name, qty, unit}]`, optional `total_rupees`, `paid_rupees`, `paid_in_full` | Sale on khata or walk-in cash sale; omit `items` for borrowed money; deducts stock and writes a stock movement. Amounts are in rupees (max 2 decimals); the server converts to paise |
| `record_payment` | `customer`, `amount_rupees` | Repayment towards a customer's udhaar; zero is refused |
| `correct_last_entry` | optional `customer`, `new_total_rupees`, `new_paid_rupees`, `new_amount_rupees`, `new_items`, `remove_items` | Append-only correction of the latest active entry; `new_items` merges by item, `remove_items` removes/swaps |
| `void_last_entry` | optional `customer` | Void the latest active entry after confirmation; keeps the row as history and restores stock |
| `get_udhaar` | optional `customer` or `customers[]` | One customer's balance, or total pending with top balances; overpaid balances read as advance; first names match saved full names |
| `get_customer_ledger` | `customer` or `customers[]` | Customer balance and up to 3 active entries with items, amounts and day |
| `get_recent_entries` | optional `customer`, `item`, `today` | Recent active sales entries, optionally filtered by customer, item or today |
| `get_stock` | optional `item` or `items[]` | One item's stock and price, or all items |
| `record_stock_in` | `item`, `qty`, `unit`, optional `price_unit`, `unit_price_rupees` | Add stock; creates a new product in kg/litre/piece; prices >50% change ask yes/no |
| `adjust_stock` | `item`, `delta_qty`, optional `unit`, `reason` | Adjust stock (negative delta reduces); rejects negative stock and zero deltas |
| `set_item_price` | `item`, `unit_price_rupees` | Change the selling price per unit without touching stock |
| `clear_stock` | `reason` | Set every item's quantity to 0 after a spoken confirmation |
| `get_daily_summary` | none | Today's entry count, udhaar added and cash received |

## Data model and money

SQLite tables (created on server start and on `openDb`):

- `customers(id, name, name_norm UNIQUE, created_at)`
- `items(id, name, name_norm UNIQUE, unit, price_paise, stock_qty)`
- `entries(id, customer_id, kind, amount_paise, paid_paise, note, raw_utterance, status, reverses_entry_id, created_at)` where `kind` is `credit | payment | cash_sale` and `status` is `active | corrected`
- `entry_items(id, entry_id, item_id, qty, unit, unit_price_paise)`
- `stock_movements(id, item_id, delta_qty, reason, created_at)`

All money is stored as integer **paise** (1 rupee = 100 paise); no floating-point rupees. Model tool arguments are rupees with at most two decimals and are converted on the server. Quantities are real numbers in the item's unit. Customer balance is `SUM(amount_paise - paid_paise)` for active credit entries minus `SUM(amount_paise)` for active payment entries; cash sales contribute nothing, and totals/pending figures count positive balances only under Indian time (UTC+5:30). Corrections mark the original row `corrected`, insert a replacement linked with `reverses_entry_id`, adjust stock by the net item difference and write stock movements; sales likewise write stock movements and store the item's unit price in `entry_items`. Schema changes are applied when the database is opened, including the correction link column and stock-movement table for existing files. Legacy item names in Devanagari resolve through the item alias map.

Seeded catalog: Flour (kg), Oil (litre), Sugar (kg), Tea (pack), Dal (kg), Rice (kg).

## Run

```bash
npm install
cp .env.example .env     # set SARVAM_API_KEY, optional DUKAAN_DAILY_VOICE_LIMIT
npm run dev              # http://localhost:3000 (landing and /app workspace)
npm run check            # database + ledger + agent + server assertions
npm run eval             # 40-case synthetic-voice evaluation
npm run smoke            # one spoken entry through handleUtterance
npm run typecheck
npm run seed:demo        # load demo khata data; clears existing rows in the target DB
```

`npm run eval -- --write` also writes `docs/eval-report.md`. The server and scripts load `.env` when present; never commit it.

## Web surface

Two static pages served by `src/server.ts`, with no build step and an unchanged API (`GET /api/health`, `GET /api/ledger`, `POST /api/voice?language=...`):

- `/` (`public/index.html`) — the landing page: hero with a labelled `Demo ledger` preview, measured proof strip, problem, how it works, feature blocks for corrections, the stock guard and multi-name questions, languages, evidence, trust, roadmap and FAQ. The page is static and makes no live API calls.
- `/app` (`public/app.html`) — the voice khata workspace: a sticky hold-to-talk console (waveform, transcript, confirmation, timings, `Play audio` and three sample lines), a pending-udhaar summary band, `Udhaar khata` with a relative balance bar per customer, `Stock`, and `Recent entries` as a voice-marked list. Every figure comes from `/api/ledger`; the page refreshes from it and writes through `POST /api/voice`. Layout: one column below 1024px, console left from 1024px, and from 1280px a compact single-screen board (`Khata | summary + Stock | Recent entries`) where all rows fit one desktop viewport without scrolling.

A fresh database file is seeded only with the six catalog items. `npm run seed:demo` loads 14 customers, 6 stock items and 8 entries today into the configured database (`data/dukaan.db`, or `DUKAAN_DB_PATH` if set). **It clears every table first**, so do not run it against data you want to keep.

## Live deployment

- **Frontend (Vercel):** `https://dukaan-os-dun.vercel.app` serves the static `public/` pages from Vercel's CDN.
- **Backend (Render):** `https://dukaan-os.onrender.com` runs `src/server.ts` with SQLite in Singapore (`render.yaml`), health check `/api/health`.
- **API proxy:** `vercel.json` rewrites `/api/*` to the Render backend, so `/app` and the voice console work from the Vercel URL.
- **Required Render env:** `SARVAM_API_KEY`; optional `DUKAAN_DAILY_VOICE_LIMIT` (default 200).
- **Free plan note:** Render free sleeps after 15 minutes idle and resets `data/dukaan.db` on restart/redeploy/spin-down, so the hosted workspace reseeds demo data. Local runs or a paid persistent disk keep real ledger data.

Screenshots from the final build:

| Landing desktop (1440×900) | Landing mobile (390×844) |
|---|---|
| ![Landing page, desktop](docs/screenshots/landing-desktop.png) | ![Landing page, mobile](docs/screenshots/landing-mobile.png) |

| Workspace desktop (1440×900) | Workspace mobile (390×844) |
|---|---|
| ![Voice khata workspace, desktop](docs/screenshots/workspace-desktop.png) | ![Voice khata workspace, mobile](docs/screenshots/workspace-mobile.png) |

Landing/workspace design process: Impeccable + unslop by @heydamir (CC BY 4.0).

## Evaluation

Recorded synthetic-voice run (2026-12-26, commit `6b1f738`): **tool accuracy 33/33**, **write-field exact match 21/22**, latency **p50 1718 ms, p95 3071 ms**. Full generated report: [`docs/eval-report.md`](docs/eval-report.md). The test set has since grown to 40 cases. These numbers are from the 33-case run.

| # | lang | text | expected tool | got tool | fields ok | ms |
|---:|---|---|---|---|---|---:|
| 1 | hi-IN | रमेश के खाते में 2 किलो आटा लिख दो, 84 रुपये | add_credit_entry | add_credit_entry | ok | 2096 |
| 2 | hi-IN | सुनीता के खाते में 1 लीटर तेल लिख दो | add_credit_entry | add_credit_entry | ok | 1718 |
| 3 | hi-IN | रमेश के खाते में 2 किलो आटा, 84 रुपये, 50 र… | add_credit_entry | add_credit_entry | ok | 1999 |
| 4 | hi-IN | रमेश का कितना उधार बाकी है? | get_udhaar | get_udhaar | — | 1354 |
| 5 | hi-IN | आज का हिसाब बताओ | get_daily_summary | get_daily_summary | — | 1596 |
| 6 | en-IN | Add 2 kg Sugar to Ramesh's khata for 90 rup… | add_credit_entry | add_credit_entry | ok | 939 |
| 7 | en-IN | Ramesh's last entry total is wrong. Set the… | correct_last_entry | correct_last_entry | ok | 1029 |
| 8 | en-IN | Sunita's last payment is wrong. Set the pay… | correct_last_entry | correct_last_entry | ok | 883 |
| 9 | en-IN | Add 24 bottles of Cold Coffee to stock at 3… | record_stock_in | record_stock_in | — | 1048 |
| 10 | en-IN | Add 2 kilos of Maggi to Ramesh's khata for … | add_credit_entry | add_credit_entry | ok | 1164 |
| 11 | en-IN | Good morning, how are you today? | none | none | — | 975 |
| 12 | ta-IN | ரமேஷ் கணக்கில் 2 கிலோ Sugar போடுங்கள், 90 ர… | add_credit_entry | add_credit_entry | ok | 2286 |
| 13 | ta-IN | சுனிதா கணக்கில் 1 லிட்டர் Oil போடுங்கள். | add_credit_entry | add_credit_entry | ok | 2547 |
| 14 | ta-IN | மொத்த udhaar எவ்வளவு? | get_udhaar | get_udhaar | — | 1553 |
| 15 | ta-IN | ரமேஷ் 50 ரூபாய் udhaar payment செய்தார். | record_payment | record_payment | ok | 2022 |
| 16 | ta-IN | Sugar stock எவ்வளவு உள்ளது? | get_stock | get_stock | — | 1480 |
| 17 | te-IN | రమేష్ ఖాతాలో 2 కిలో Rice వేయండి, 110 రూపాయల… | add_credit_entry | add_credit_entry | ok | 3071 |
| 18 | te-IN | సునీత customer ledger చూపించండి. | get_customer_ledger | get_customer_ledger | — | 1693 |
| 19 | te-IN | Stock లో 10 కిలో Flour చేర్చండి, ఒక కిలో 42… | record_stock_in | record_stock_in | — | 2699 |
| 20 | te-IN | Sugar stock నుండి 2 కిలో తగ్గించండి, పాడైంద… | adjust_stock | adjust_stock | — | 1875 |
| 21 | te-IN | మొత్తం stock చూపించండి. | get_stock | get_stock | — | 3197 |
| 22 | bn-IN | রমেশের খাতায় 2 কেজি Flour লিখুন, 84 টাকা। | add_credit_entry | add_credit_entry | ok | 2359 |
| 23 | bn-IN | সুনিতার খাতায় 1 কেজি Sugar লিখুন। | add_credit_entry | add_credit_entry | fail: confirmation | 2149 |
| 24 | bn-IN | রমেশের খাতায় 2 কেজি Flour এবং 1 লিটার Oil … | add_credit_entry | add_credit_entry | ok | 2562 |
| 25 | bn-IN | আজকের হিসাব বলুন। | get_daily_summary | get_daily_summary | — | 1968 |
| 26 | bn-IN | রমেশ udhaar হিসেবে 50 টাকা payment করেছেন। | record_payment | record_payment | ok | 2332 |
| 27 | mr-IN | रमेशच्या खात्यात 2 किलो Sugar लिहा, 90 रुपय… | add_credit_entry | add_credit_entry | ok | 1652 |
| 28 | mr-IN | सुनीताच्या खात्यात 1 लिटर Oil लिहा. | add_credit_entry | add_credit_entry | ok | 1819 |
| 29 | mr-IN | निखिलच्या खात्यात 1 किलो Sugar लिहा, 45 रुप… | add_credit_entry | add_credit_entry | ok | 1790 |
| 30 | mr-IN | रमेशचा किती udhaar बाकी आहे? | get_udhaar | get_udhaar | — | 1395 |
| 31 | hi-IN | रमेश और सुनीता का कितना उधार बाकी है? | get_udhaar | get_udhaar | ok | 1716 |
| 32 | hi-IN | आटा और तेल कितना बचा है? | get_stock | get_stock | ok | 1470 |
| 33 | hi-IN | नहीं, रमेश ने 100 नहीं 80 रुपये दिए थे। | correct_last_entry | correct_last_entry | ok | 1511 |

One write-field failure remains: #23 (Bengali, credit without price) resolves the customer field but returns the new-customer confirmation instead of the ₹45 priced confirmation. See the Failures section in [`docs/eval-report.md`](docs/eval-report.md).

`npm run eval` runs 40 labelled utterances in six languages (Hindi, English, Tamil, Telugu, Bengali, Marathi) through the full voice handler. Each case resets shared conversation state, uses a fresh in-memory SQLite database, renders the input utterance with text-to-speech, and checks the chosen tool, rupee write fields (`customer`, `total_rupees`, `paid_rupees`, `amount_rupees`, correction amounts, resolved `items` and multi-name lists), stock changes, latest entry rows/items, correction balance and specific confirmations, then reports tool accuracy, write-field exact match and p50/p95 latency.

Audio is synthetic speech from the same text-to-speech helper, not recorded shop audio; see Limits.

## Limits

- **Synthetic-voice evaluation**: input audio is clean text-to-speech output, so accuracy and latency do not capture microphone noise, accents or real shop acoustics.
- **Single shop**: one SQLite ledger file, one language-independent catalog; no shops, staff or roles.
- **Deployment**: live at `https://dukaan-os-dun.vercel.app` (Vercel static frontend) with API on `https://dukaan-os.onrender.com` (Render free web service, configured in `render.yaml` and proxied by `vercel.json`). Data is saved in `data/dukaan.db` (override with `DUKAAN_DB_PATH`); on Render free the filesystem is ephemeral and resets on restart/spin-down, and there is no sync or multi-device backup.
- **No login (open demo)**: there is no authentication, so anyone with the link shares the same sample shop and can read and write it. It is not ready for real shop data. Voice requests are limited in memory to protect Sarvam API credits: 6 per minute and 40 per day per session, 20 per minute and 100 per day per client IP (using the first `x-forwarded-for` address), and 200 per day across everyone by default (`DUKAAN_DAILY_VOICE_LIMIT` can change the total). Uploads are capped at 1 MB and recordings at 20 seconds; limits reset on restart.
- **Network failures**: Sarvam calls time out; speech-to-text and intent retry once, and voice output failure returns HTTP 200 with the text and `audio_failed: true` instead of failing the write. Chat errors still return HTTP 500 with a plain message logged on the server; there is no offline queue.
- **Bookkeeping aid**: balances are a memory aid for the shopkeeper, not accounting or tax advice.
- **Test tooling**: assertion scripts `scripts/check.ts`, `scripts/check-agent.ts`, `scripts/check-server.ts`, `scripts/check-web.ts` (run by `npm run check`), plus the eval script.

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
src/server.ts        node:http server: static pages + /api/health, /api/ledger, /api/voice
public/index.html    / landing page: product story, static demo ledger, evidence, FAQ
public/app.html      /app workspace: voice console, summary band, khata bars, stock, entries list
public/styles/       tokens.css, site.css, app.css; public/scripts/ workspace and console JS
public/fonts/        self-hosted woff2 files and OFL license texts
scripts/check.ts     database + ledger self-check
scripts/eval.ts      40-case synthetic-voice evaluation
scripts/check-server.ts  voice limits, upload guards and error checks against a spawned server
scripts/seed-demo.ts demo khata data for the workspace (clears existing rows)
scripts/smoke.ts     live end-to-end probe
docs/DECISIONS.md    architecture decisions
docs/design-references/  approved mockups and reference captures
docs/screenshots/    final landing and workspace captures
docs/plans/          hackathon scope decision and roadmap source
data/                SQLite file (gitignored)
```
