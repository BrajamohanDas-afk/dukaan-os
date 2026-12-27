# Architecture decisions and hackathon plan

Project: **Dukaan-OS**, a voice-first inventory and udhaar ledger for kirana stores.
Event: Sarvam Year-End Hackathon 2026 (Dec 25 → 12:00 AM IST Dec 30), **Open Initiative** track.
Status: Day 1, Dec 25 2026.

Naming rule for this repo: docs and UI call the dependencies "Sarvam products" or by function (speech-to-text, chat completions, text-to-speech, decisions API, embeddings, translation). Exact request identifiers live only in API request payloads, where they are technically required.

---

## ADR-001: Build Dukaan-OS, not Bhasha-Guard

Bhasha-Guard (a real-time scam call screener) was the other candidate. Rejected because its core premise cannot be built within the event: Android gives third-party apps no caller audio, so any "live call" demo would be a simulation wearing a phone UI. Dukaan-OS can be demonstrated end to end with a mic and a laptop speaker on day 1, uses Sarvam products in three meaningful places, and its split screen (voice left, ledger right) reads instantly in a video.

Consequence: less timely than scam detection; compensate with a working product and a measured evaluation table.

## ADR-002: Pipeline roles and parameters

| Stage | Sarvam capability | Call shape | Key parameters | Why |
|---|---|---|---|---|
| Ear | speech-to-text | realtime WebSocket (`/speech-to-text-realtime/ws`); REST `POST /speech-to-text` for short clips | `language_code=auto`, `stream_type=fast`, `mode=codemix`, `encoding=linear16`, `sample_rate=16000`, `silence_duration_ms=400`, `keyterms=[SKU and customer names]` | auto language detection covers Hinglish, Tamil and Telugu; code-mix keeps English words in English for the parser; keyterms bias recognition toward shop vocabulary |
| Brain | chat completions with tool calling | `POST /v2/chat/completions` | `tools`, `tool_choice="auto"`, `parallel_tool_calls=false`, `max_tokens=400`, `temperature=0.2`, conversational variant (reasoning off) | reasoning on by default adds latency and cost to a voice loop; 32K context holds the last ~8 turns; OpenAI-style tool calls |
| Voice | text-to-speech | `POST /text-to-speech/stream` | language of the last utterance, per-language speaker persona, mp3 output | streamed audio starts in under 250 ms; cheap per 1,000 characters |
| Router (optional) | decisions API | `POST /v2/systemone`, one `choice` question | options: `new_credit`, `payment`, `query_udhaar`, `query_stock`, `correction`, `chatter`, `unclear` | calibrated probabilities; lets queries skip the chat model |
| Matching (optional) | embeddings | embeddings endpoint | cosine similarity for customer-name and SKU aliases | "Ramesh"/"Rameshwar", "aata"/"atta"/"gehun ka atta" |
| Slip (optional) | translation | translation API | udhaar reminder text into the customer's language | bilingual reminder |

Audio plumbing constraints from the API docs: realtime frames must stay at or under 500 ms, so send 100 ms chunks (3,200 bytes at 16 kHz mono linear16); `mode` affects finals only; default end-of-turn silence is 1000 ms, shorten it; the Odia language code differs between realtime STT (`or-IN`) and TTS (`od-IN`).

Cost per voice entry is roughly ₹0.001 (a fraction of a minute of STT) + ₹0.015 (chat, about 1,100 tokens) + ₹0.10–0.20 (TTS). Hackathon credits cover the event many times over.

## ADR-003: Data model (SQLite, integer paise, append-only ledger)

`node:sqlite`, file `data/dukaan.db`, WAL mode, foreign keys on. All money is stored as integer paise; no floats in the database.

- `customers(id, name, name_norm UNIQUE, created_at)`
- `items(id, name, name_norm UNIQUE, unit, price_paise, stock_qty REAL)`
- `entries(id, customer_id, kind CHECK IN ('credit','payment','cash_sale'), amount_paise, paid_paise, note, raw_utterance, status CHECK IN ('active','corrected'), created_at)`
- `entry_items(id, entry_id → entries ON DELETE CASCADE, item_id → items, qty REAL, unit, unit_price_paise)`

Rules:

- Customer balance = SUM(credit amounts) − SUM(payment amounts) over `status='active'` entries.
- Corrections never delete history: the old entry becomes `corrected`, the corrected row is inserted.
- An entry and its stock decrement commit in one transaction.
- Schema lives in `src/db.ts` and runs on every start (`CREATE TABLE IF NOT EXISTS`).

## ADR-004: The server speaks every number, never the LLM

The chat model picks the tool and supplies arguments. After the tool runs, the confirmation text is built from database values (new entry amount, new balance). The model may phrase the sentence, but the server checks every number in the spoken text against database truth and falls back to a deterministic template if they differ. A model-invented balance would destroy trust in the product.

## ADR-005: Tools are narrow, validated, one per turn

Exposed to the chat model (`parallel_tool_calls=false`):

- `add_credit_entry(customer, items[{name, qty, unit}], total_paise, paid_paise, note)`
- `record_payment(customer, amount_paise)`
- `correct_last_entry(customer?, new_items?, new_total_paise?, new_paid_paise?)`
- `get_udhaar(customer?)` → per-customer balances, grand total, top debtor
- `get_stock(item?)` → quantities and prices
- `ask_clarification(question)` → spoken question when customer, item or amount is ambiguous

Server-side guards (not left to the model):

- Parse and validate arguments; reject unknown fields.
- Unknown customer or item goes to `ask_clarification`; never auto-create a customer from a guess.
- No free-form SQL exposed to the model.
- Dedupe: an identical `(customer, items, amount)` within 10 s is ignored (voice double-trigger guard).
- Amounts are integer paise; the server normalises rupee input; the LLM does no arithmetic.

## ADR-006: Runtime and deployment

- Node 24 and npm. TypeScript runs directly via Node type stripping; `npm run typecheck` verifies.
- `src/server.ts` uses `node:http`; `src/db.ts` uses `node:sqlite` (DatabaseSync). No runtime dependencies.
- The API key stays in `.env` on the server. The mic is captured with Web Audio, resampled to 16 kHz mono Int16, and sent over a WebSocket to the server, which talks to Sarvam so the key never reaches the browser.
- The SQLite file persists across restarts. Final "live link": deploy the server with a volume, or submit the local run plus a demo video (the rubric accepts either).

## ADR-007: Demo scope, honesty, evaluation

- **Push-to-talk** is the primary control (hold, speak, release, final transcript runs the pipeline). Server VAD (`silence_duration_ms=400`) is the optional hands-free mode. A hall loudspeaker will wreck auto-VAD, so the demo does not depend on it.
- Languages: Hindi/Hinglish primary; one Tamil and one Telugu utterance as proof of coverage.
- No Android app and no telephony claim. The README states the scope.
- **Eval set**: about 30 labelled utterances covering Hindi/Hinglish/Tamil/Telugu, noisy mic, corrections ("180 nahi 150"), queries, payments, and ambiguity (two customers with similar names). Report field-level exact match for `{customer, items/qty, total, paid, kind}` and p50/p95 latency from release of the button to database commit and first audio.
- **Demo video (90 s)**: credit sale with spoken database total → udhaar query → payment → correction turn → Tamil utterance → eval and latency table.
- Data stays local in SQLite. Balances are a bookkeeping aid, not accounting or tax advice.

## ADR-008: Hackathon scoring and leaderboard (decoded from live data)

`GET https://www.sarvam.ai/year-end-hackathon/api/board` on Dec 25, 13:20 IST: **6,427** registered rows, **145** with points, **93** with a stage, top score **97** (two people).

Observed point values (verified against rows):

| Component | Rule | Max today |
|---|---|---|
| Stage | `started` = 10, `building` = 30 (`shipped` not yet observed on any row) | 30 |
| Sarvam products ticked in the update form | 1st–3rd ×10, each extra ×5: 3=30, 4=35, 5=40, 6=45, 7=50, 9=60, 11=70 | 70 |
| Social posts | +4 each, cap 5 (leaders have 3 posts = 12) | 20 |
| Active days | +5 per day so far | 5 |
| Feedback form | +10 once (site text; no board field yet, `cp/xp/qp` are 0 for everyone) | 10 |

Today's arithmetic with `building` (30) + 5 posts (20) + day (5) = 55 fixed:

- 3 products → **85** (rank 3)
- 4 products → **90** (rank 3)
- 5 products → **95** (rank 3)
- **6 products → 100 (rank 1, sole leader)**

Caveats:

- The leaderboard is **10%** of the final score; **90% is judge review** of the submission, and the board reranks all week as others add points.
- Tick only Sarvam products the repo actually calls. The two 97-point rows have 11 products ticked, which looks unverifiable in a day-1 repo.
- Submission needs a public GitHub repo. The update form needs the Luma-registered email, repo URL, at least one product ticked, and a stage. Reviews take about 3 h and do not run 12 AM–8 AM IST. Final submission instructions come from Discord before Dec 30; the site form is only for leaderboard points.

## File layout

```
README.md
docs/DECISIONS.md
package.json, package-lock.json, tsconfig.json, .env.example, .gitignore
src/db.ts          schema + ledgerSnapshot()
src/server.ts      node:http: /, /api/health, /api/ledger
scripts/smoke.ts   Sarvam TTS -> STT -> chat tool call -> TTS, prints latency
public/index.html  split-screen shell: voice panel + ledger/stock tables
data/              SQLite file (gitignored)
```

## ADR-009: Speech-to-text keyterms (audit C12)

Checked Sarvam docs on 2026-12-28: `saaras:v4` supports `keyterms` on the REST speech-to-text API (`multipart/form-data`, JSON-encoded array in one `keyterms` field), up to 50 distinct terms and 64 characters each; older `keyterm`/`hotwords` fields are deprecated. Implementation: `handleUtterance` reads up to 50 distinct item and customer names from SQLite and sends them as the `keyterms` form field on every REST transcription request. Keyterms bias recognition; they do not guarantee a transcript. See docs.sarvam.ai keyterm prompting guide.
