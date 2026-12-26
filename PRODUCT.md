# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** Indian kirana (neighbourhood grocery) shopkeepers working the counter, often with one hand packing stock or taking a payment while serving a customer. They speak Hindi, Hinglish or a regional language, and today the udhaar khata waits for a free hand.
- **Secondary:** hackathon judges and developers who run the repository locally and check the voice loop, ledger behaviour and measured evidence.

## Product Purpose

Dukaan-OS is a voice-first khata (udhaar ledger) and stock ledger for Indian kirana shops. The shopkeeper holds a button and speaks a sale, payment, correction, stock line or question in their own words. Dukaan-OS maps the utterance to one narrow ledger tool, writes the result to SQLite, and answers out loud in the same language. A companion workspace shows the khata, stock and recent entries so records can be inspected and corrected.

Success means the khata stays accurate while the shopkeeper keeps both hands on the counter, and every spoken number matches a real database row.

## Positioning

The voice loop is built around a ledger, not a chat transcript. The language layer only chooses a tool and supplies arguments; the server validates them, applies stock and balance rules, and builds every confirmation from database values. History is append-only: a correction marks the old entry `corrected` and links the replacement, restoring and re-applying stock instead of deleting rows. Unknown customers are confirmed by voice before anything is written, unknown products are never auto-created by a sale, and a sale larger than available stock is refused with the quantity left.

## Operating Context

- A kirana counter during business hours: a phone or laptop on the counter, the browser microphone open, customers waiting, Hindi/Hinglish speech mixed with English product words.
- The shopkeeper speaks a short line, reads or hears the confirmation, and only looks at the screen when checking or correcting a record.
- The browser talks only to the local Node server. `POST /api/voice?language=...` sends audio to Sarvam for speech-to-text, intent gating, tool-calling chat, translation and voice output; the API key stays in `.env` on the server.
- Internet is required for the Sarvam calls; the ledger itself stays in local SQLite. The app does not write audio to disk.
- Demo and evaluation run on synthetic speech; real shop acoustics are not yet measured.

## Capabilities and Constraints

### Shipped capabilities

- **Voice loop:** hold-to-talk capture in the browser (16 kHz mono WAV) → `POST /api/voice` → transcript, tool call, database write or query, confirmation text, optional audio reply, timings and metadata.
- **Ledger tools (one per turn):** `add_credit_entry` (credit or cash sale, items, total, partial payment; shortfall stays on udhaar), `record_payment`, `correct_last_entry`, `get_udhaar`, `get_customer_ledger`, `get_stock`, `record_stock_in`, `adjust_stock`, `get_daily_summary`, plus a spoken clarification path.
- **Corrections:** the last active sale or payment can be corrected by voice; the old row becomes `corrected`, the replacement carries `reverses_entry_id`, and sale stock is restored and re-deducted.
- **Guards:** new-customer confirmation before a write; unknown products are refused for sales; negative stock is refused; identical write utterances within 10 seconds are suppressed as duplicates.
- **Languages:** replies in 11 languages — Hindi, English, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi and Odia — with an English fallback. The language picker sends an explicit output language or follows the detected transcript (Auto) and keeps the last resolved language for short follow-ups.
- **Workspace data:** `GET /api/ledger` feeds the khata, stock and recent entries, plus a `summary` object (`pending_paise`, `customers_count`, `pending_customers_count`, `entries_today`, `pending_change_today_paise`, `last_entry_at`). Entries expose `note`, `items: [{ name, qty, unit }]`, `reverses_entry_id` and `reversed_amount_paise` for correction links and item detail.
- **Storage:** SQLite through `node:sqlite` in `data/dukaan.db`; money is stored as integer paise (₹1 = 100 paise); quantities are real numbers in the item's unit. Seeded catalog: Flour (kg), Oil (litre), Sugar (kg), Tea (pack), Dal (kg), Rice (kg).
- **Endpoints:** `GET /api/health`, `GET /api/ledger`, `POST /api/voice?language=...`; static pages `/` (landing) and `/app` (workspace).

### Constraints

- Node.js 24 and npm only. No Bun. TypeScript strict on the server; plain HTML, CSS and JavaScript in the browser; no frontend framework, no build step, no external network assets, and no new npm runtime dependencies.
- Keep the existing API contracts above; the workspace renders whatever `/api/ledger` returns and must show a designed empty state when data is absent.
- One store per SQLite file; single user; no authentication or roles. Run locally on a trusted machine or put access control in front.
- Metadata rule: code, docs and UI name **Sarvam** only as the platform and refer to capabilities by function (speech-to-text, speech output, chat/tool calling, decisions API, translation). Individual model names and version numbers are never written anywhere.
- UI language is English with Hindi/Hinglish sample utterances. Product copy may not invent accuracy, speed, customer or usage claims.
- The landing page is static: it makes no live API calls and shows a non-interactive sample ledger preview labelled **Demo ledger**. Plausible demo records for screenshots come from the `seed:demo` script and are never presented as real shop data.
- Output carries no diagnostic data beyond the existing voice response (transcript, tool, language, timings, audio); audio is processed by Sarvam and discarded.
- The current scope was frozen for the Sarvam Year-End Hackathon 2026 (Open Initiative track); later-phase items live in the roadmap and are not claims about this build.

### Non-goals (current build)

- Billing, receipts, discounts, split payments, payment modes, sales returns, GST/tax reporting or accounting advice.
- Supplier records, purchases, purchase history, purchase returns or cash-register closing.
- Analytics: weekly/monthly comparisons, best sellers, slow movers, profit estimates, restock suggestions, unusual-transaction detection.
- WhatsApp reminders or statements, invoice OCR, barcode scanning.
- Staff accounts, roles or permissions, shift management, multi-shop support, cross-device sync, backup/export.
- Offline queueing or retries; unit conversions; phone numbers or customer aliases; overdue dates and credit limits; customer/product management dashboards beyond read-only tables.
- Android app, telephony or hands-free voice activity detection as a primary mode (hold-to-talk is the primary control).
- Moving raw model IDs or any model name into docs, UI or code.

## Brand Commitments

- Product name: **Dukaan-OS** (hyphen, capital OS). Built for the **Sarvam Year-End Hackathon 2026**, Open Initiative track.
- Product label used beside the wordmark on both landing and workspace: **Voice khata**.
- Voice: plain, specific, shop-floor language; English interface, Hindi/Hinglish sample utterances; no hype or unverifiable claims.
- Repository: https://github.com/BrajamohanDas-afk/dukaan-os

## Evidence on Hand

- **Synthetic evaluation, 2026-12-26** (`docs/eval-report.md`, generated 2026-12-26T14:12:06.620Z):
  - Tool accuracy: **33 / 33**
  - Write-field exact match: **21 / 22**
  - Latency: **p50 1718 ms (1.7 s)**, **p95 3071 ms**
  - 33 labelled utterances across six input languages: Hindi, English, Tamil, Telugu, Bengali, Marathi
  - 11 response languages supported
- **Known failure:** case #23, Bengali credit without a spoken price. The right tool is chosen, but the reply asks to confirm a new customer instead of returning the ₹45 priced confirmation. Documented in the report's Failures section.
- **Limits of the evidence:** the 33 inputs are clean synthetic text-to-speech audio rendered by the pipeline, not recorded shop speech. The run does not measure microphone noise, accents or shop acoustics.
- **Demo data:** `npm run seed:demo` loads plausible shop records for walkthroughs and screenshots; the landing preview is sample content labelled Demo ledger. Neither is a claim about real shops.
- **No customer testimonials, logos, usage counts, pricing or benchmarks exist.** None may be invented.

## Product Principles

1. **Voice-first, not voice-only:** the shopkeeper can speak any core operation, and the workspace still shows the records for inspection and correction.
2. **The database is the source of truth:** confirmations, balances and totals are built from stored rows, never from model-invented numbers.
3. **Correctness before convenience:** validate amounts, stock and names; confirm uncertain customers; refuse impossible writes with a recoverable spoken message.
4. **Never silently rewrite history:** corrections are append-only links, and every entry keeps its source utterance.
5. **Speak the shopkeeper's language:** understand Hindi, Hinglish and regional languages, and answer out loud in the same language.
6. **Quiet honesty:** publish only measured numbers, show limits beside claims, and keep demo data labelled.

## Accessibility & Inclusion

- The web interface must be operable by keyboard and touch: hold-to-talk responds to pointer and to Space/Enter, with a visible label, `aria-pressed` and a live status text.
- Focus is always visible; status, transcript, confirmation and error messages are announced in live regions; colour is never the only signal for state.
- Motion respects `prefers-reduced-motion`. Tables use real table semantics; on mobile, the Udhaar khata, Stock and Recent entries sections stack under the console and the header links jump to each section.
- The interface supports 11 Indian and English response languages. Text in Indic scripts falls back to system Noto families, and body copy avoids text so small that Devanagari matras or Tamil/Telugu marks clip.
- Primary device target: a phone browser at the counter (390 px wide); tablet and desktop are supported for review and larger workspaces.
