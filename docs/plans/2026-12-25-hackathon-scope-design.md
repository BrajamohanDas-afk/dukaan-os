# Hackathon scope design (Dec 25, 2026)

Decision doc for the Sarvam Year-End Hackathon (Open Initiative track, ends 12:00 AM IST Dec 30).
Full product vision lives in `docs/dukaan-os-product-plan.md`; this file records what we build before the deadline and what stays on the roadmap.

## Current state (Dec 25, 20:48 IST)

- Score: 89 pts, rank 343 of 6,427 registered. `started 10 + 3 products 30 + day 5 + README 5 + quality 19 + 5 posts 20`.
- Working: hold-to-talk -> STT -> chat tool call -> SQLite -> spoken English confirmation; credit sale, payment, udhaar query, stock query, catalog pricing, legacy item resolution.
- Not yet: live link, demo video, non-English confirmations, corrections, confirmations for unknown customer/product, idempotency, stock-in, daily summary, decisions-API intent router, eval table, deployed app.

## How the top rows reach ~200 on day 1

Top 10 rows on Dec 25 (209 / 209 / 208 / 207 / 205 / 204 / 202 / 200 / 198 / 197) all share one template:

| Component | Top rows | Us today | Gap |
|---|---:|---:|---:|
| Stage: building | 30 | 10 | +20 |
| Products ticked (10 products = 30 + 7x5) | 60-65 | 30 (3) | +30-35 |
| Build day | 5 | 5 | 0 |
| Languages x10 + live + demo + README | 45 | 5 | +40 |
| Quality review | 37-44 | 19 | +18-25 |
| 5 posts | 20 | 20 | 0 |
| Feedback form | 0 | 0 | same |
| **Total** | **197-209** | **89** | **+108-120** |

They did not do anything we cannot: they shipped a working page, deployed a link, recorded a demo, handled 10 languages, got a good quality review on day 1, and added posts. The 10-products tick is questionable for us: we only tick products the repo actually calls (currently 3, going to 5: speech-to-text, chat tool calling, text-to-speech, decisions API, translation).

Honest target with this scope, submitted in one update Dec 26 by 20:00 IST:
`building 30 + products 40 (5) + days 10 + streak 0 + xp 45 (10 languages + live + demo + README) + quality ~35 + posts 40 + feedback 10 = ~210`.

## Keep: build before Dec 30

Ordered; each item earns its place in judge rubric (works / Sarvam depth / usefulness / originality / polish) or leaderboard points.

| # | Item | Est. | Score / why |
|---|---|---:|---|
| 1 | Corrections: `reverse_ledger_entry`; old row -> `corrected`, reversal linked, stock restored; voice "180 nahi 150" | 0.5 d | trust + demo beat |
| 2 | Confirm before creating unknown customer or product; aliases resolve first | 0.5 d | no silent wrong ledger |
| 3 | Idempotency: identical utterance within 10 s is ignored | 0.25 d | voice double-fire safety |
| 4 | Stock-in and stock adjustment (reason required) via voice; negative-stock guard | 0.5 d | real shop task; usefulness |
| 5 | Language-aware TTS: STT detected language -> translate confirmation -> Sarvam text-to-speech in that language (hi, en, ta, te, bn, gu, kn, ml, mr, pa) | 0.75 d | +2/language up to 20 pts; adds Translate (4th product); genuine multilingual demo |
| 6 | Daily summary + customer ledger query ("aaj ka hisaab", "Ramesh ka poora hisaab", due list) | 0.25 d | Phase 3 slice; usefulness |
| 7 | Decisions API intent router (`choice`: new_credit / payment / query_udhaar / query_stock / stock_in / correction / summary / chatter) | 0.5 d | 5th product; queries skip the chat model |
| 8 | Eval: 30 labelled utterances, field accuracy + p50/p95 latency table | 0.5 d | quality score lever |
| 9 | Deploy live link, 90 s demo video, README final (setup, architecture, eval, limits, roadmap), final submission | 0.5 d | building 30, live 10, demo 10, shipped 50 |
| 10 | Feedback form with registered email | 2 min | +10 |

Skipped for this scope: embeddings matching (alias map covers the demo), product/customer CRUD dashboards (voice covers it), backup restore test (one README paragraph instead).

## Cut: do not touch before Dec 30 (roadmap)

Move to README "Roadmap / Later" section after submission; from `docs/dukaan-os-product-plan.md`:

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
- Invoice OCR (Document AI), barcode scanning
- Staff accounts, roles/permissions (RBAC), shift management
- Multi-shop support, `shops`/`users`/`memberships` tables, `shop_id` migrations
- Advanced backup/export, other retail verticals

**Cross-cutting (deferred)**
- Migrations runner, table indexes, audit-log table (entries + raw_utterance are the audit trail for now)
- Unit conversions (kg <-> g, paav, dozen); phone numbers/alias UI; overdue dates, credit limits, reminders
- Product/customer management dashboards beyond read-only tables
- Automated test framework (keep `scripts/check.ts` + eval script only)

## Schedule (remaining ~3 working days)

| Day | Deliver | Submit |
|---|---|---|
| Dec 25 (tonight) | feedback form (+10); corrections, confirmations, idempotency, stock-in, negative guard, daily summary locally | feedback form |
| Dec 26 | multilingual TTS (10 languages), decisions-API intent router, eval script + table, deploy, demo video, README | update form by 20:00 IST: building 30, products 40 (5), live, demo, 10 languages; 5 posts + links |
| Dec 27 | quality pass on update form feedback; dashboard ledger detail if time; fix edge cases from eval | update form; 5 posts + links |
| Dec 28 | freeze features; final README + video polish; final submission per Discord instructions | final submission; shipped stage update; 5 posts + links |
| Dec 29 | buffer; verify live link, repo public, links; submit before 20:00 IST; deadline 12:00 AM Dec 30 IST | 5 posts + links; final update |

## Risks / guardrails

- Score depends on reviewers verifying products tick now. Tick only products the code calls: currently speech-to-text, chat tool calling, text-to-speech; add the decisions API and translation when each is wired and tested. Embeddings/Token Factory and other products stay unticked until the code calls them.
- Live link + demo video are needed for `building` and 30+10+10 points; without deploy by Dec 26 evening, record and upload the demo clip instead.
- Final judge review is 90% of the result: a smaller working product with measured eval beats a broad half-working one.
- No pushes to GitHub without explicit permission from the owner.
