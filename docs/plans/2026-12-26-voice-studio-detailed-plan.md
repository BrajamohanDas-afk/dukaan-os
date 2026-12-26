# Dukaan-OS Voice Studio Redesign — Detailed Plan

Date: 2026-12-26
Status: awaiting approval, no UI code changed
Direction: Voice Studio (dark, voice-first) from `docs/design-references/ref-elevenlabs.png`
Process: pbakaus/impeccable + heydamir/unslop

## 1. Goal

Redesign the whole Dukaan-OS web surface into a premium, voice-first product site and workspace while preserving the working Node backend and every existing feature.

Success criteria:
- `/` is a complete product site: hero, proof, problem, how it works, features, evidence, trust, roadmap, FAQ, final CTA, footer.
- `/app` is the redesigned khata workspace: voice console on the left, khata and stock on the right, all existing actions working.
- No new runtime dependencies; plain HTML/CSS/JS, Node 24, SQLite.
- Existing endpoints keep their contract: `GET /api/health`, `GET /api/ledger`, `POST /api/voice?language=...`.
- Mobile layouts at 360, tablet at 768, desktop at 1440.
- Impeccable finish checks pass: first-viewport capture, detector, contrast, focus, states, reduced motion.
- unslop checklist passes: no emoji icons, no purple/glow slop, one accent, one type system, spacing on the 4px grid, no invented claims.

## 2. Skills and gates

### Impeccable (pbakaus/impeccable, Apache-2.0)
- `init` → `PRODUCT.md` (product truth, no visuals).
- `new-work` → replacement visual world, verify with rendered pages.
- `craft-floor` → contrast, depth, spacing, type, motion, states, copy, coverage.
- Finish gate → capture desktop/mobile with `impeccable first-viewport`, run `impeccable detect --json` once after edits, fix mechanical findings, then record the final verdict.

### unslop (heydamir/unslop, CC-BY-4.0, credit kept in README)
- Audit current screen against `references/signs.md`.
- Set direction in five lines and stop for approval.
- Build in nine passes, in this order: spacing → color → icons → copy → type → layout → details → visuals → motion.
- Final checklist against the audit list.

## 3. Current page audit

Screenshot: `docs/design-references/current-dukaan.png`.

Found:
- Template look: unnamed system font, two equal white boxes with 1px black borders, no product world.
- Type: uppercase tracked labels (`VOICE`, `UDHAAR KHATA`, `STOCK`), weak hierarchy, default table typography.
- Surfaces: pure white + black outline, no tinted neutral ramp, no accent, no depth system.
- Components: pill badge `Voice khata · live`, full-width black button, large empty dashed panel, equal card sizes.
- Copy: no promise on screen; `Hold the button, speak, then release.` is a manual, not a headline.
- Visuals: no hero, no product preview, no proof, no CTA.
- Motion: no listening/thinking/success states.
- Missing craft floor: no icon set, no responsive layout plan, no focus system.

Keep: backend, `/api/voice`, `/api/ledger`, language selector values, live tables, real eval numbers and limitations.

## 4. Direction (for approval)

**Product.** Dukaan-OS is a voice khata and stock ledger for Indian kirana shopkeepers who speak Hindi, Hinglish or a regional language while serving customers.

**Character.** spoken, exact, a little warm.

**World.** A shop after the shutter comes down: one warm ember lamp on the counter, the phone face up, a live voice signal moving against dark ink.

**Moments.** One bright element: the real voice console. Hold to speak, the waveform moves, and the spoken line lands as a ledger row in the same panel. Everything around it stays quiet graphite.

**Signature.** Every ledger row carries a small four-bar voice mark of the utterance that created it; the live row’s bars move while recording.

Reference: `docs/design-references/ref-elevenlabs.png` for scale, calm, one hero moment, and restrained chrome. Not copied: its light theme, custom brand assets, or marketing claims.

## 5. Design system

### 5.1 Color tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#0E0E0D` | page ground |
| `--surface` | `#161615` | panels, tables |
| `--surface-2` | `#1D1C1A` | raised row, inputs |
| `--surface-3` | `#262420` | active row, hover |
| `--line` | `rgba(237,233,224,0.08)` | hairlines |
| `--line-strong` | `rgba(237,233,224,0.14)` | focus/selected hairline |
| `--text` | `#EDE9E0` | primary text, off-white button fill |
| `--text-2` | `#ADA69A` | secondary text |
| `--text-3` | `#827B70` | meta, captions, muted icons |
| `--accent` | `#FF7A1A` | live signal, selection, one key figure |
| `--accent-ink` | `#1A0E05` | text on accent |
| `--success` | `#4CC38A` | positive balance, paid |
| `--negative` | `#E5484D` | errors, short stock |
| `--warning` | `#E0A030` | recording state, caution |

Rules:
- Primary action on dark: `--text` fill with dark text. Accent is reserved for the live signal, selection, and one figure per view.
- No hue gradients, gradient text, colored glows, radial washes or neon borders.
- Depth from surface steps and hairlines only; soft neutral shadow only for floating panels if needed.
- Verify text contrast: body ≥ 4.5:1, large text ≥ 3:1, accent text on dark ≥ 4.5:1.

### 5.2 Typography

- Display: **Bricolage Grotesque** (weights 400, 500) for landing h1/h2 and hero statement only.
- Interface: **Geist** (400, 500, 600 rare) for nav, body, buttons, tables, workspace.
- Data: **Geist Mono** (400, 500) for money, timings, counts and utterance metadata.
- Self-host woff2 files in `public/fonts/`; `font-display: swap`; system fallback stack. Indic script text falls back to system Noto families.
- Scale: hero 64/60 desktop → 40/44 mobile; section h2 32/38 → 26/32; subhead 18/28; body 15/24; small 13/20; meta 12/16.
- Letter spacing: 0 below 16px; `-0.02em` from 40px, `-0.03em` from 56px.
- Headings sentence case, balanced with `text-wrap: balance`; body `text-wrap: pretty`; no italics; no weights above 600.

### 5.3 Layout and spacing

- 4px grid: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128.
- Container max width 1280px; page side padding 24px mobile, 32px tablet, 48px desktop.
- Landing sections: 96–128px vertical padding desktop, 64px mobile; hero uses `min-height: calc(100dvh - 64px)` without a dead band.
- Workspace cap 1440px; header 56px; left voice column 380–420px; right content fluid; 24px page padding.
- Radii: button/input 10px; row 8px; card 14px; panel 18px; nested inner = outer − padding, min 4. Pills only for small status chips, not everything.
- Borders: 1px `--line`; no black 2px borders.

### 5.4 Icons

- Inline SVG lucide-style set, 18px, 1.5 stroke, one per action; no emoji anywhere in UI.
- Icons use text role color, not decorative color.
- Icons needed: mic, square/stop, arrow-right, play, check, alert-triangle, rotate-ccw, package, wallet, users, languages, clock, github, menu, x.

### 5.5 Motion

- Curve: `cubic-bezier(0.22, 1, 0.36, 1)`.
- Durations: hover/press 120–180ms; menus 180ms; entrances 300–420ms; row add 240ms; stagger 40ms for up to 6 items.
- One authored hero load: header + headline + console fade/rise 8px with small stagger.
- Live waveform only while recording or speaking; idle bars static.
- Press scale 0.98 on buttons; no hover-scale on cards; no bounce; honor `prefers-reduced-motion: reduce`.

### 5.6 Accessibility

- Skip link; landmark elements; buttons with visible text labels.
- Focus-visible: 2px `--accent` outline with 2px offset; never removed.
- Hold-to-talk supports pointer and keyboard (Space/Enter keydown starts, keyup stops); has `aria-pressed` and live status text.
- Transcript, confirmation and errors in `aria-live="polite"` regions.
- Tables with ordered semantics; mobile tabs use real tab roles.
- Color is never the only signal: text labels and icons accompany status.
- Mic permission errors explain the problem and recovery in text.

## 6. Routes and file plan

| Route / file | Purpose |
|---|---|
| `public/index.html` | New landing page |
| `public/app.html` | New workspace |
| `src/server.ts` | Map `/` → `index.html`, `/app` → `app.html`; keep API unchanged; add font woff2 content type |
| `public/styles/tokens.css` | Tokens, reset, focus, fonts, utilities |
| `public/styles/site.css` | Landing page |
| `public/styles/app.css` | Workspace |
| `public/scripts/voice-console.js` | Shared recorder (16 kHz WAV), analyser waveform, `/api/voice` call, audio playback, states |
| `public/scripts/site.js` | Mobile nav, anchor tracking, landing console init |
| `public/scripts/app.js` | Ledger fetch/render, tabs, summary totals, states |
| `public/fonts/` | Bricolage Grotesque, Geist, Geist Mono woff2 |
| `public/favicon.svg` | Flat wordmark glyph |
| `PRODUCT.md` | Impeccable product truth |
| `DESIGN.md` | Visual system and decision record |
| `README.md` | Update screenshots and run instructions; unslop credit |

No API changes; no database changes; no new npm dependencies.

## 7. Landing page specification

### 7.0 Navigation (64px)
- Left: wordmark `Dukaan-OS` with flat mark (ledger + voice bars, single color).
- Center links: Product, How it works, Languages, Evidence, Roadmap.
- Right: quiet `Workspace` link and primary small button `Try the live khata` → `/app`.
- Mobile: single menu button opening a full-width panel.

### 7.1 Hero
Layout: 12-column grid; left 6 columns text, right 6 columns live console panel; vertically centered; above the fold on 1440x900. Background spans full width in `--bg` with a faint warm radial tint at top-right only if it reads as neutral (no blob).

Copy:
- H1: `Your shop speaks. Your khata keeps up.`
- Subhead: `Dukaan-OS takes a spoken sale, payment or stock line in Hindi, Hinglish or a regional language, writes it to the khata, and answers out loud in the same language.`
- Primary button: `Try the live khata` → focuses the mic button in the hero console / opens `/app` if unavailable.
- Secondary link: `See how it works` → `#how-it-works`.
- Small proof line: `Synthetic 33-case eval: 33/33 tool calls · p50 1.7 s`.

Right console panel (real, working):
- Panel title row: `Live khata` + `Demo ledger` label.
- Recording button: `Hold to speak` with mic icon; states: idle, listening (`Release to send`), thinking, error.
- Waveform: 32 bars, live via AnalyserNode while recording; static low bars in idle.
- Transcript block with sample placeholder `Ramesh ke khate mein 2 kilo aata, 180 rupaye`.
- Confirmation line + timings in Geist Mono.
- Mini ledger preview below: Ramesh ₹180, Flour 18 kg, Oil 11 litre, one recent entry with four-bar voice mark; labelled `Synthetic demo`.
- Uses a separate in-memory/demo state? To avoid writing the landing demo into the real shop DB, the landing console must call `/api/voice` only if acceptable. Design decision: keep landing console as a visual preview with sample playback? The brief says real demo. Recommendation: hero console is a live demo that writes to the real local ledger (same as app); label rows `Demo` and provide a reset instruction in README, or run on the same data. Alternative: landing hero panel shows static product preview with `Open workspace` CTA, and `/app` has the live console. Decide: visual preview on landing (static, authored with plausible data) + primary CTA to `/app`; avoids accidental writes and mic permission on the marketing page. Add a compact "Try a line" card that deep-links to `/app` with a sample? `app.html` can accept `?say=...`? That would need new JS feature. Keep simple: hero visual is a high-fidelity authored preview of the console (labelled `Product preview`); the real live console is in `/app`. This also matches unslop "show the product" without duplicating live logic.
- Hero preview is built in HTML/CSS, not an image; it shows a sample ledger row, transcript and waveform so it stays crisp and responsive.

### 7.2 Proof strip
Four items in one row on desktop; 2x2 on mobile; hairline separators; mono figures:
- `33 / 33` tool calls correct
- `21 / 22` exact write fields
- `1.7 s` median voice-to-confirmation
- `11` response languages
Caption: `Measured on the repository's 33-case synthetic eval (2026-12-26).`

### 7.3 Problem section
Heading: `The khata waits for a free hand.`
Body: `A kirana counter does not pause. One hand packs atta, the other takes a payment, a customer asks for credit, and the notebook waits. Typing into an app from a counter is slow and easy to skip.`
Three concrete points, not equal cards: `One line, one entry`, `Spoken answer, not a screen glance`, `Every correction leaves a trace`.
Right side: a ruled ledger strip visual showing a handwritten-style line? Use CSS rows, no fake handwriting. Keep it simple: a ledger excerpt with `Ramesh · ₹180` and a small four-bar voice mark.

### 7.4 How it works
`#how-it-works`; heading `Three steps, one spoken line`.
Ordered 3-step sequence (numbers carry meaning here):
1. `Speak` — `Hold the button and say the sale in your own words.`
2. `Decide` — `The app maps the line to one narrow ledger tool: sale, payment, correction, stock or query.`
3. `Answer` — `SQLite updates, the row appears, and the confirmation comes back as audio.`
A pipeline line below in mono: `speech → tool call → SQLite → spoken confirmation`, with actual timing labels from the latest run.

### 7.5 Feature blocks (asymmetric, three rows alternating)
Row 1 `Corrections that keep the old row`: `Say “nahi, 180 nahi 150”. The old entry stays marked corrected, the new row points back to it, and stock is restored and re-applied.`
Row 2 `Stock that refuses a short sale`: `Add stock by voice or adjust for damage. A sale larger than stock is refused with the exact quantity left.`
Row 3 `One question, many names`: `“Ramesh aur Sunita ka kitna udhaar baki hai?” returns both balances and the total. Same for multiple items.`
Each row has a small HTML preview: corrected entry pair, stock bar with left count, multi-name response lines. Line icons at 18px, no emoji.

### 7.6 Languages
Heading `Speak Hindi. Get Hindi back.` (or `Answers in the language you used`).
Copy: `The reply language follows the transcript script and Hinglish words. Short answers like “haan” or “nahi” keep the current language. You can also set it yourself.`
Language list as quiet text chips (not pills): Hindi, English, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia. No flags.

### 7.7 Evidence
Heading `What the eval shows`.
Table:
| Measure | Result |
| Tool accuracy | 33 / 33 |
| Write-field exact match | 21 / 22 |
| p50 latency | 1718 ms |
| p95 latency | 3071 ms |
Limitations paragraph: `One Bengali eval case returns the customer name in Latin script, so the app asks to confirm a new customer as a safe fallback. Bulk clear-all-stock is not supported. One store per SQLite file. Audio is sent to Sarvam for processing and is not stored by the app.`
Link: `Read the full report` → GitHub `docs/eval-report.md`.

### 7.8 Trust and privacy
Four quiet rows:
- `Key stays on the server` — browser talks to the local Node server; no key in client code.
- `SQLite is the source of truth` — balances and confirmations come from database rows.
- `No audio saved` — recordings are processed and discarded.
- `Every correction is linked` — old rows are marked corrected and point to the replacement.

### 7.9 Roadmap
Heading `What comes after the counter demo`.
Two-column list: `Billing and receipts`, `Suppliers and purchases`, `Daily summaries and best sellers`, `WhatsApp reminders`, `Staff roles`, `Multi-store`. Pure text, no cards.
Honest line: `Not in this build. The current scope is a single-store voice khata.`

### 7.10 FAQ
Questions:
1. `Does Dukaan-OS need internet?` — `Yes. Speech, model and voice calls run on Sarvam; the khata stays in local SQLite.`
2. `Which languages does it answer in?` — list 11; input detection supports Hindi, English, Tamil, Telugu, Bengali, Marathi and more.
3. `Is my audio stored?` — `No. Audio is sent for processing and not written to disk by this app.`
4. `Can I clear all stock in one line?` — `Not yet. Adjust one item at a time; bulk clear is on the roadmap.`
5. `Can two people use the same shop?` — `Not yet. Single-store, single-user prototype.`
6. `Where is the code?` — link to GitHub repo and setup steps in README.

### 7.11 Final CTA and footer
- Large line: `Give the notebook a rest.` or `Speak the next sale.` (pick one; no exclamation).
- Primary button `Open the workspace` → `/app`; secondary `Read the code` → GitHub.
- Footer: `Dukaan-OS · Built for Sarvam Year-End Hackathon` · links Product, How it works, Evidence, Roadmap, GitHub · `Design process: Impeccable + unslop by @heydamir (CC BY 4.0)`.

## 8. App workspace (`/app`) specification

### 8.1 Header (56px)
- Wordmark + `Voice khata` secondary label.
- Right: status dot + `Live` text (no pill), language selector (same 12 options; styled dark select), link `Home` → `/`.
- Mobile: wordmark, language select compact, menu for Home.

### 8.2 Layout
Desktop ≥ 1100px: grid `minmax(360px, 420px) minmax(0, 1fr)`, gap 20, page padding 24, max width 1440.
Tablet 760–1099: single column, voice first, then tabs.
Mobile ≤ 759: single column; header 52px; voice console first; segmented tabs Khata / Stock / Entries; padding 16.

### 8.3 Left: voice console
Panel `--surface` radius 18px border hairline; padding 24px.
- Header row: `Voice khata` (16/500) + small state text (`Ready`, `Listening`, `Thinking`, `Done`).
- Record button: large 56px height, full width, off-white fill dark text, mic icon + `Hold to speak`; pressed state `Release to send`; disabled while thinking.
- Waveform: 40 bars in a 96px tall area; idle low baseline; live amplitude while recording; one accent color for active bars.
- Transcript card: `--surface-2` radius 14px; label `You said`; text 15/24; placeholder `Hold the button and speak.`
- Confirmation card: label `Khata says`; number and line; shows audio replay button if `audio_base64` present; plays automatically (user gesture initiated recording, so allowed).
- Meta row in Geist Mono 12px: `STT 460 ms · chat 301 ms · DB 12 ms · TTS 769 ms · add_credit_entry · hi-IN`.
- Error message inline with alert icon and recovery text.

States:
- Idle: button ready, placeholder text.
- Permission pending: `Allow microphone to start.`
- Recording: button pressed, waveform moving, state `Listening`.
- Processing: button disabled, subtle progress line, state `Thinking`.
- Success: transcript, confirmation, timing, ledger refresh, entry row highlight for 1.2s.
- Duplicate: confirmation plus quiet `Already recorded` note.
- Fallback/no tool: transcript shown, confirmation from server, no ledger change.
- Error: mic denied, network error, empty audio; clear next step.

### 8.4 Right: khata
Summary row: three compact stats (not cards with charts): `Pending udhaar` total in mono, `Customers` count, `Entries today` count. Data from `/api/ledger`.
Then a 2-column grid at ≥ 1200px:
- **Khata** table: Customer, Pending (right, mono). Sorted by pending desc; customer names from DB. Empty state: `No khata yet. Speak a sale to add the first customer.`
- **Stock** table: Item, Qty (right), Unit, Price (right). Low stock row (qty ≤ 3) shows quiet warning text; empty state: `No stock items.`
Below full width:
- **Recent entries** table: Voice mark (4 bars), Customer, Type (credit/payment/correction, plain text or quiet tag), Amount, Paid, Status. Corrected rows: original muted with `corrected` text; reversal rows show linked note if data allows. Empty state: `No entries yet.`

### 8.5 Reuse of existing logic
- New `voice-console.js` factors the WAV encoder, AudioContext capture, analyser waveform, `/api/voice` fetch, timings render, audio playback; both pages use it if needed (landing uses static preview).
- Existing `refresh()` logic moves to `app.js` with safe DOM rendering (`textContent` instead of raw interpolation where possible). Keep polling 2.5s and localStorage `dukaan.lang`; keep option values exactly.
- No change to API response fields; handle `duplicate` flag if present; use `tool.name`, `language_code`, `timings`.

## 9. Build order

1. Approval of this plan, direction, tokens, fonts, route split, and copy.
2. Write `PRODUCT.md`, `DESIGN.md`, direction contract; download/self-host fonts; create `tokens.css`.
3. Build landing `/` skeleton with nav, hero (static preview), proof, problem, how it works.
4. Build remaining landing sections: features, languages, evidence, trust, roadmap, FAQ, final CTA, footer.
5. Build `/app` shell + voice console using shared recorder + tables; wire to existing API.
6. Update `src/server.ts` for `/app` and `.woff2`; verify current endpoints still work.
7. unslop nine passes across both pages; fix spacing, color, icons, copy, type, layout, details, visuals, motion.
8. Impeccable verification: capture 1440x900 and 390x844 screenshots; run `first-viewport` and `detect --json`; keyboard/focus/contrast checks; reduced-motion check; fix and recapture.
9. Update README screenshots and credit; local commit; no push until approved.

## 10. Verification checklist

- `npm run typecheck`, `npm run check` pass.
- `/api/health` 200; `/api/ledger` returns data; `/api/voice` works from `/app` with real mic and with a WAV upload test.
- `/` loads 200; all anchor links resolve; mobile menu opens/closes with Escape; no console errors.
- `/app` loads 200; recording flow works; tables update; language select persists.
- 1440×900, 768×1024, 390×844 screenshots with no overflow.
- Contrast checks: text/surface ≥ 4.5:1; large text ≥ 3:1; accent on dark ≥ 4.5:1.
- Focus visible on links, buttons, select, tabs; keyboard hold-to-talk works.
- `prefers-reduced-motion` disables entrance and waveform animation.
- No emoji icons, no gradient text, no glow, no uppercase tracked labels, no invented claims.
- Unslopped checklist clean; Impeccable finish verdict recorded.

## 11. Open decisions for you

1. Approve the direction and token system (dark warm graphite, ember accent; Bricolage Grotesque + Geist + Geist Mono).
2. Confirm route split: `/` landing + `/app` workspace. Alternative: single page with landing sections and workspace inline.
3. Confirm hero behavior: static product preview in landing hero with CTA to `/app` (recommended), or a live mic console on the landing page (writes to the same DB).
4. Confirm copy language: English UI with Hindi/Hinglish sample utterances (recommended; matches current app and test cases).
5. Confirm whether to re-record the demo video after the redesign or keep the existing Drive link for now.
