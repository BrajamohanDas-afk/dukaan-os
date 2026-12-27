# Audit progress

Branch: `fix/audit` (from `9555343`)

Roles played sequentially (no subagent tool): owner edits, separate reviewer pass, then `ponytail-review` pass before each commit.

| ID | Status | Test | Note |
| --- | --- | --- | --- |
| A1 | verified | `wave A ledger fixes ok` (check.ts), `A1 price change confirmation ok` (check-agent.ts) | `price_unit` added; mass default kg, volume default litre, count default spoken unit; canonical kg/litre/piece; >50% price change asks yes/no. Updated old Masala expectation from `pack` to canonical `piece`. |
| A2 | verified | `wave A ledger fixes ok`, `A2 first name and ambiguity ok` | Exact > prefix words across scripts > phonetic. Multiple asks names; phonetic write asks (B6); explicit "new customer" bypasses prefix via `newCustomer`. Queries resolve prefix and report ambiguity. |
| A3 | verified | `A3 audio failure text ok` | TTS failure returns 200 with text, `audio_base64: ""`, `audio_failed: true`; page shows text and "Saved, but audio could not be played." for write tools. |
| A4 | verified | `wave A ledger fixes ok`, `A4 item correction tool ok` | `new_items` merges by item; `remove_items` removes/swaps; total adjusted by catalog delta; `total_required` message. Updated old guard tests for total_required/paid_exceeds_total. |
| A5 | verified | `wave A ledger fixes ok` (spawns `seed-demo --if-empty`) | `isPristineDb` checks customers, entries, stock movements, and catalog equality; fresh empty DB allowed. |
| A6 | verified | `strict confirmation pending sale ok`, `A6 natural yes/no ok`, classify assertions | Fillers allow natural yes/no in main scripts; leading yes/no with other words keeps pending and asks again; both asks again; new command drops pending. Updated old check-agent expectations for "haan add karo" and "haan jod do" to yes. |
| B1 | todo | todo | short mic replies |
| B2 | todo | todo | overall PIN limit / daily voice cap |
| B3 | todo | todo | recording-id idempotency |
| B4 | verified | `B4 part-paid message ok` (check-agent), `wave A ledger fixes ok` | part-paid correction says paid exceeds new total and asks how much was paid (done with A4). |
| B5 | todo | todo | zero price = no price |
| B6 | verified | `wave A ledger fixes ok` | phonetic-only write throws `customer_phonetic`, reply asks existing vs new customer; cross-script direct match still works. |
| B7 | todo | todo | allow shop names |
| B8 | todo | todo | shared balance/today calc |
| B9 | todo | todo | IST day boundary |
| B10 | todo | todo | two tool calls |
| B11 | todo | todo | chatter confidence gate |
| B12 | todo | todo | dropped pending notice |
| B13 | todo | todo | Marathi vs Hindi |
| B14 | todo | todo | Sarvam timeouts/retry |
| B15 | todo | todo | demo reset notice |
| B16 | todo | todo | rupee amounts in tools |
| C1 | todo | todo | spoken fractions |
| C2 | todo | todo | Bengali maida alias |
| C3 | todo | todo | zero payment |
| C4 | todo | todo | sale stock movements + unit price |
| C5 | todo | todo | Urdu customer key |
| C6 | todo | todo | translated number check |
| C7 | todo | todo | eval field checks |
| C8 | todo | todo | smoke calls handleUtterance |
| C9 | todo | todo | 413 + plain Sarvam errors |
| C10 | todo | todo | stale claims docs/landing |
| C11 | todo | todo | server checks, CI, pinned deps |
| C12 | todo | todo | STT expected words docs |
