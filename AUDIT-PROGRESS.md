# Audit progress

Branch: `fix/audit` (from `9555343`)

Roles played sequentially because no subagent tool was available: owner edits, separate reviewer pass (extra Hinglish/Indian-language inputs), then a ponytail-review pass before each wave commit.

| ID | Status | Test | Note |
| --- | --- | --- | --- |
| A1 | verified | `wave A ledger fixes ok` (check.ts), `A1 price change confirmation ok` (check-agent.ts) | `price_unit` added; mass price defaults per kg, volume per litre, count per spoken unit; new products stored in kg/litre/piece; >50% existing-price change asks yes/no. Old Masala unit expectation updated to canonical `piece`. |
| A2 | verified | `wave A ledger fixes ok`, `A2 first name and ambiguity ok` | Exact > prefix word match across scripts > phonetic. Multiple names asks and writes nothing; explicit "new customer" bypasses prefix via `newCustomer`. Query resolves prefix and reports ambiguity. |
| A3 | verified | `A3 audio failure text ok` | TTS failure returns text, empty `audio_base64`, `audio_failed: true`; page shows "Saved, but audio could not be played." for writes. |
| A4 | verified | `wave A ledger fixes ok`, `A4 item correction tool ok` | `new_items` merges named items; `remove_items` removes/swaps; total adjusted by catalog delta; `total_required` when not above zero. Old guard test expectations updated to `total_required`/`paid_exceeds_total`. |
| A5 | verified | `wave A ledger fixes ok` (spawns `seed-demo --if-empty`) | `isPristineDb` checks customers, entries, movements and catalog values; fresh empty DB seeds. |
| A6 | verified | `strict confirmation pending sale ok`, `A6 natural yes/no ok`, classify assertions | Fillers accepted in main scripts; leading yes/no + other words keeps pending and asks again; both asks again; new command drops pending and says so. Old `haan add karo`/`haan jod do` expectations updated to yes. |
| B1 | verified | Browser check with Chromium fake mic (500 ms hold after Listening) | Captured 24,620 bytes = 0.768 s of 16 kHz mono WAV (>= 400 ms). Buffer 1024, 200 ms tail wait, Listening only after first audio callback. |
| B2 | verified | `server check ok` | Per-session lockout kept; overall wrong-PIN counter delays wrong replies after 10 failures regardless of changing `x-session-id`; correct PIN on a fresh session still 200; overall daily voice cap via `DUKAAN_DAILY_VOICE_LIMIT`. |
| B3 | verified | `B3 recording idempotency ok` | Repeats detected by `x-recording-id`/recordingId, not content. Same ID twice writes once with `duplicate: true`; two IDs for same sale write twice. Web sends UUID per recording. |
| B4 | verified | `B4 part-paid message ok`, `wave A ledger fixes ok` | Correction says paid amount exceeds new total and asks how much was paid. |
| B5 | verified | `wave B ledger fixes ok` | `unitPricePaise: 0` leaves existing price unchanged. |
| B6 | verified | `wave A ledger fixes ok` | Phonetic-only write throws `customer_phonetic`, reply asks existing vs new customer; direct cross-script spelling still matches. |
| B7 | verified | `B7 shop names ok`, `isPlausiblePersonName ok` | Allows `Chai wala`, `Sharma-ji`, `Flat 302 aunty`; refuses bare/only-item-word names (`Sugar`, `rice tea`) and sentences. |
| B8 | verified | `wave B ledger fixes ok` | Shared positive-balance-only totals and active-only entry counts; `ledgerSnapshot` entries_today expectation updated from 8 to 7 because corrected original excluded. |
| B9 | verified | `wave B ledger fixes ok` | IST day bounds in `ledgerSnapshot` and `getDailySummary`; 2 am IST entry counts for that IST day, 23:30 IST previous day does not. |
| B10 | verified | `B10 multiple tool calls ok` | Tool calls run in order and confirmations join; when a later call needs a question, earlier save is reported and said to be saved, question waits. |
| B11 | verified | `B11 chatter confidence ok` | `CHATTER_SKIP_CONFIDENCE = 0.8`; low-confidence chatter goes to chat model, high-confidence skips. |
| B12 | verified | `strict confirmation pending sale ok` | Replacing a waiting action appends "The previous waiting request was not saved." |
| B13 | verified | `B13 Marathi language ok`, `resolveResponseLanguage ok` | Devanagari + detected `mr-IN` speaks Marathi; explicit requested language still wins. |
| B14 | verified | `B14 timeouts and retry policy ok` | `AbortSignal.timeout` on every Sarvam fetch; STT and intent retry once; chat/TTS/translate do not retry; no retry after DB write. |
| B15 | verified | `server check ok` asserts /app notice; README updated | Workspace and README say hosted demo resets on restart; hosting plan unchanged. |
| B16 | verified | `B16 rupee amounts ok`; all check-agent mocks and eval parser updated | Tool schemas take `*_rupees` (number, max 2 decimals) and server converts to paise; >2 decimals rejected with plain message; DB still stores paise. |
| C1 | verified | `wave B ledger fixes ok` | Fractions: `2 aadha kilo`=1 kg, `0.5 aadha dozen`/`0.5 dozen`=6 pieces, `dedh litre`=1.5 L, `1.5 dedh kilo`=1.5 kg. |
| C2 | verified | `wave B ledger fixes ok` | Bengali `ময়দা` alias removed; other aliases reviewed. |
| C3 | verified | `wave B ledger fixes ok` | `recordPayment` refuses zero (`zero_payment`), agent says amount must be more than zero. |
| C4 | verified | `wave B ledger fixes ok` | Sales and corrections write `stock_movements`; `entry_items.unit_price_paise` stored for sales and corrections. |
| C5 | verified | `wave B ledger fixes ok` | Empty customer key falls back to plain `name_norm`; second Urdu-name entry reuses the same customer. |
| C6 | verified | `C6 translated number check ok` | Numbers normalized across Indian digit scripts; translated text with changed numbers falls back to English TTS; Indian digits matching accepted. |
| C7 | verified | `npm run typecheck`; eval script updated (not executed by rule) | Cases 9/19/20 now check stock item/qty/unit/price; state reset each case; 5 cases added (A1, A2, A4, A6 natural yes, cash sale no price) = 38; script not run per instructions. |
| C8 | verified | `npm run typecheck` (smoke not run by rule) | `scripts/smoke.ts` now calls `handleUtterance` with TTS-rendered audio and prints transcript/tool/reply/ledger. |
| C9 | verified | `server check ok` (413); server/client code review | Oversized upload returns 413 with plain message; Sarvam errors logged server-side and browser receives plain message; client shows server messages for 413/429/voice_failed. Live Sarvam failure not triggered by rule. |
| C10 | verified | grep/README/landing check | Removed "No authentication", fixed bulk-clear claims on landing (clear exists with confirmation), updated SQLite hosted wording, labeled recorded eval date `2026-12-26` and commit `6b1f738`, noted audit eval changes not rerun. |
| C11 | verified | `npm run check` includes `scripts/check-server.ts`; `server check ok`; lock pinned | `check-server.ts` covers PIN startup, auth, delay, daily cap, 413, reset notice; `.github/workflows/check.yml`; `typescript` 7.1.2 and `@types/node` 26.6.12 pinned; no licence chosen. |
| C12 | verified | `C12 keyterms ok`; docs/DECISIONS.md ADR-009 | Checked Sarvam docs: REST `saaras:v4` supports `keyterms` (JSON array, max 50, <=64 chars each). Every STT call sends item and customer names. |

Reviewer retest after wave C: full `npm run check` and `npm run typecheck` green; re-ran Wave A/B scenarios through test suite; no failures found.

Ponytail review notes: removed dead content-idempotency helpers, removed an unused test variable, no runtime dependencies added, no new abstractions beyond existing db/agent helpers.
