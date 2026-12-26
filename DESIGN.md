# Dukaan-OS Design System — Voice Studio

Scope: the public landing page at `/` (Persuade) and the khata workspace at `/app` (Operate).
Approved comps: `docs/design-references/Home page.png` (landing) and `docs/design-references/Md to design .png` (workspace). Copy and behaviour come from `docs/plans/2026-12-26-voice-studio-detailed-plan.md`, product facts from `PRODUCT.md`, and the corrections in the last section of this file. Where a raw mockup and a correction disagree, the correction wins.

Source files owned by this system:

| File | Role |
|---|---|
| `public/styles/tokens.css` | `@font-face` declarations, `:root` tokens, minimal reset, selection, `:focus-visible`, `.sr-only`, reduced-motion handling. Never add component or page styles here. |
| `public/fonts/` | Self-hosted woff2 files and OFL license texts (`bricolage-grotesque*.woff2`, `geist*.woff2`, `geist-mono*.woff2`, `OFL-*.txt`). |
| `public/favicon.svg` | Flat ledger + four-bar voice mark, 32×32. |
| `public/styles/site.css` | Landing page only (owned by LandingPage). |
| `public/styles/app.css` | Workspace only (owned by AppWorkspace). |

Load order on every page: `<link rel="stylesheet" href="/styles/tokens.css">` first, then `site.css` on `/` or `app.css` on `/app`. Do not redefine a `--token` name in page CSS; derive local values (spacing steps, layout widths) from the contract below. Scripts live in `public/scripts/` and are not styled here.

## Direction contract

Five lines from the approved plan. Every layout, colour and motion choice must trace back to one of them.

- **Product.** Dukaan-OS is a voice khata and stock ledger for Indian kirana shopkeepers who speak Hindi, Hinglish or a regional language while serving customers.
- **Character.** Spoken, exact, a little warm.
- **World.** A shop after the shutter comes down: one warm ember lamp on the counter, the phone face up, a live voice signal moving against dark ink.
- **Moments.** One bright element: the real voice console. Hold to speak, the waveform moves, and the spoken line lands as a ledger row in the same panel. Everything around it stays quiet graphite.
- **Signature.** Every ledger row carries a small four-bar voice mark of the utterance that created it; the live row’s bars move while recording.

How the direction is applied:

- **Quiet chrome, one bright element.** The voice console (live on `/app`, a static preview labelled `Demo ledger` on `/`) is the only place colour and motion are spent. Navigation, buttons, tables and section shells stay on the warm graphite ramp with hairlines.
- **Off-white primary action.** The main action on both surfaces is an off-white fill (`--text`) with dark text, not an ember button. Ember (`--accent`) is reserved for the live voice signal, selection, focus ring and at most one key figure per view.
- **Banned everywhere:** hue gradients, gradient text, radial washes, blobs, glows, coloured shadows, neon or black 2px borders, glass/blur decoration, uppercase tracked labels, emoji or Unicode glyphs as icons, the decorative sparkle from the raw mockups, italic emphasis, looping or bouncy motion, dead controls.
- **Evidence over adjectives.** Numbers shown on either surface are the measured ones listed in `PRODUCT.md` and `DESIGN.md` or come from `/api/ledger`; nothing is hardcoded as a shop statistic.

## Colour

All values live in `tokens.css`. Names and values are a fixed contract.

| Token | Value | Role |
|---|---|---|
| `--bg` | `#0E0E0D` | Page ground on both surfaces |
| `--surface` | `#161615` | Panels, tables, voice console shell |
| `--surface-2` | `#1D1C1A` | Raised row, inputs, transcript/confirmation cards, table header |
| `--surface-3` | `#262420` | Hover, active row, pressed secondary, selected tab |
| `--line` | `rgba(237, 233, 224, 0.08)` | Default 1px hairline |
| `--line-strong` | `rgba(237, 233, 224, 0.14)` | Selected/raised hairline, secondary button border |
| `--text` | `#EDE9E0` | Primary text, off-white button fill, wordmark |
| `--text-2` | `#ADA69A` | Secondary text, labels and meta on panels and cards |
| `--text-3` | `#827B70` | Icons and marks; small meta only on `--bg` (see contrast rules) |
| `--accent` | `#FF7A1A` | Live waveform, live-row voice bars, selection, focus ring, one key figure |
| `--accent-ink` | `#1A0E05` | Text on an accent fill |
| `--success` | `#4CC38A` | Positive balance, paid, ready/live dot |
| `--negative` | `#E5484D` | Error text, short-stock and alert icons |
| `--warning` | `#E0A030` | Recording state, low-stock/caution text and icons |

Measured contrast (WCAG 2.x sRGB formula, computed 2026-12-26 from the token values; `text-3` is included for completeness):

| Foreground | on `--bg` | on `--surface` | on `--surface-2` | on `--surface-3` |
|---|---:|---:|---:|---:|
| `--text` | 15.94 | 14.95 | 14.05 | 12.79 |
| `--text-2` | 8.00 | 7.50 | 7.05 | 6.42 |
| `--text-3` | 4.61 | 4.33 | 4.07 | 3.70 |
| `--accent` | 7.40 | 6.94 | 6.53 | 5.94 |
| `--success` | 8.72 | 8.17 | 7.69 | 6.99 |
| `--negative` | 4.93 | 4.63 | 4.35 | 3.96 |
| `--warning` | 8.50 | 7.97 | 7.49 | 6.82 |

Additional pairs: `--accent-ink` on `--accent` = 7.26; `--bg` on `--text` (primary button) = 15.94; `--surface` on `--accent` = 6.94.

Usage rules that follow from the measurements:

- **Body and required text** uses `--text` or `--text-2`. `--text-2` clears 4.5:1 on every surface (minimum 6.42).
- **On `--surface` and above, labels, captions, table headers and timestamps use `--text-2`, not `--text-3`.** `--text-3` on `--bg` is 4.61:1 only; on `--surface` it is 4.33:1, below AA for normal text. `--text-3` is safe for icons, marks and dividers on any surface (≥ 3.70 non-text contrast) and for disabled or purely decorative text on `--bg`.
- **Errors and refusals:** keep the message on `--bg` or `--surface` where `--negative` clears 4.5, or set the wording in `--text` and carry the error with a `--negative` icon and a sentence-case label such as `Error`. On `--surface-2`/`--surface-3`, `--negative` is for icons and large text only. Never signal state by colour alone.
- **Positive/caution status** (`--success`, `--warning`) clears 4.5 on every surface and may be used for short text labels as well as dots and icons.
- **Accent discipline:** accent as text is safe on every surface (minimum 5.94), but it is limited to the live signal, the selected tab indicator, the focus ring, the selection colour and one key figure per view. There is no accent-filled primary button.
- **Depth:** surface steps and hairlines only. A soft neutral shadow (`0 16px 40px rgba(0, 0, 0, 0.35)` or quieter) is allowed only on a truly floating element such as the mobile menu panel; panels, cards, tables and rows are flat.
- **Borders:** 1px `--line` by default; `--line-strong` for raised/selected controls; never black 2px outlines. Active/hover rows use a surface step plus the existing hairline.
- Selection is cream-on-ember: `::selection { background: var(--accent); color: var(--accent-ink); }` (in `tokens.css`). Set `caret-color: var(--accent)` on inputs and selects in page CSS. No custom scrollbar styling is required.

## Typography

| Role | Family (token) | Self-hosted files | Weights | Used for |
|---|---|---|---|---|
| Display | Bricolage Grotesque (`--font-display`) | `bricolage-grotesque.woff2`, `bricolage-grotesque-ext.woff2` | 400–600 (opsz + wdth axes; `font-stretch: 75% 100%`) | Landing hero h1, section h2 and the hero statement only |
| Interface | Geist (`--font-sans`) | `geist.woff2`, `geist-ext.woff2` | 400–600, 600 rare | Navigation, body, buttons, labels, tables, workspace, wordmark |
| Data | Geist Mono (`--font-mono`) | `geist-mono.woff2`, `geist-mono-ext.woff2` | 400–500 | Money, quantities, timings, counts, table figures, timecodes, latency meta, keycaps |

- Faces are declared in `tokens.css` with `font-display: swap`; URLs are absolute `/fonts/…`. The `-ext` companions carry Latin Extended and the Indian rupee sign `₹` (U+20B9), which is not in the Latin subset. All six files are real woff2 (verified by magic bytes and size) with SIL OFL 1.1 license texts in `public/fonts/`.
- System fallback for Latin is `system-ui, -apple-system, "Segoe UI", sans-serif`. Devanagari, Tamil, Telugu, Bengali, Marathi, Gujarati, Kannada, Malayalam, Punjabi and Odia text falls back to system Noto families listed on `body` in `tokens.css`; never force regional-script samples into Bricolage or Geist with `font-family` only.
- Display usage pattern: `font-family: var(--font-display), var(--font-sans), "Noto Sans", system-ui, sans-serif;`. Interface inherits from `body`; data uses `font-family: var(--font-mono), ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; font-variant-numeric: tabular-nums;`.
- Never load a remote font, italic file or weight above 600. No `font-synthesis` tricks for emphasis; use colour or surface instead.

### Type scale

| Role | Desktop | Mobile | Line height | Family / weight | Notes |
|---|---|---|---|---|---|
| Hero h1 | 64px | 40px | 60px / 44px | Bricolage 400–500 | `letter-spacing: -0.03em` ≥ 56px, `-0.02em` at 40px; `text-wrap: balance`; max two lines on desktop |
| Section h2 | 32px | 26px | 38px / 32px | Bricolage 400–500 | Tracking 0 below 40px; `text-wrap: balance` |
| Hero subhead | 20px | 18px | 30px / 28px | Geist 400, `--text-2` | Max width 36rem |
| Lead / section intro | 18px | 17px | 28px | Geist 400, `--text-2` | Max 65–75ch measure |
| Card/panel title | 16px | 16px | 24px | Geist 500, `--text` | Sentence case; optional meta on the right |
| Body | 15px | 15px | 24px | Geist 400, `--text` | `text-wrap: pretty` on paragraphs |
| Secondary / small | 13px | 13px | 20px | Geist 400, `--text-2` | Captions, helper lines |
| Meta / label | 12px | 12px | 16px | Geist 500 or Geist Mono 400–500 | Labels, timecodes, timings; `--text-2` on panels |
| Table body | 14px | 14px | 20px | Geist 400 for names, Geist Mono 400 for figures | Row height 44px min; numbers right aligned |
| Stat figure | 30px | 28px | 1 | Geist Mono 500 | `tabular-nums`, `--text` |
| Wordmark | 17px | 17px | 1 | Geist 600 | Beside the 24px mark; tracking 0 |
| Button | 14–15px | 15px | 20px | Geist 500 | No uppercase |

Rules:

- Sentence case everywhere: headings, buttons, labels, table headers, chips. The raw mockups’ uppercase tracked labels become sentence case (for example `YOU SPOKE` → `You spoke` on the landing preview and `You said` in the workspace; `KHAATA CONFIRMED` → `Khata confirmed` on the landing preview and `Khata says` in the workspace; `PENDING UDHAAR` → `Pending udhaar`; `RECENT ENTRIES` → `Recent entries`). No `text-transform: uppercase` and no wide `letter-spacing`.
- Tracking is 0 below 16px. Only display sizes get negative tracking as listed above. No italic, no weight 700–900, no gradient or shimmer text.
- All money is formatted identically across a screen: `₹` prefix, whole rupees with no paise decimals unless a paise value is non-zero, consistent grouping (`₹12,480`, `₹180`), `tabular-nums`, right-aligned in tables. Signs (`+₹180`, `−₹30`) are rendered with a real minus sign and never rely on colour alone. Quantities show a number plus the unit (`2 kg`, `1 litre`); money and quantities use Geist Mono.
- Timings and latency meta are Geist Mono 12/16, for example `STT 460 ms · chat 301 ms · DB 12 ms · TTS 769 ms · add_credit_entry · hi-IN`.
- Keep `text-wrap: balance` on h1/h2 and `text-wrap: pretty` on paragraphs. Line height for any regional-script sample is at least 1.4 so matras are not clipped.
- Short headings, labels, buttons and chips take no terminal period and no exclamation mark. Only multi-sentence paragraphs carry punctuation.

## Spacing, layout and radii

Spacing is on a 4px grid: **4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96, 128**. There are no spacing tokens in `tokens.css`; `site.css` and `app.css` may define local spacing variables, but every margin, padding, gap and fixed control height uses a step above (a 2px nudge inside a small control is the only exception). No arbitrary values like 7, 11, 13 or 28 unless a measured comp value is a multiple of 4.

- **Breakpoints (mobile-first):** base = 360–767, `@media (min-width: 768px)` = tablet, `@media (min-width: 1100px)` = desktop workspace split, with an inner two-column table grid from `@media (min-width: 1200px)`. Capture and verify at 1440×900, 768×1024 and 390×844 (also check 360 for horizontal overflow).
- **Landing container:** max width 1280px; side padding 24px mobile, 32px tablet, 48px desktop. Sections 64px vertical padding on mobile, 96–128px desktop. Hero uses a 12-column grid: text spans 6 columns, the ledger preview spans 6 columns, vertically centred, and `min-height: calc(100dvh - 64px)` with no dead band. Below 1100px the preview moves after the actions.
- **Workspace:** max width 1440px. Desktop ≥ 1100px: grid `minmax(360px, 420px) minmax(0, 1fr)`, 20px gap, 24px page padding. Tablet 768–1099px and mobile: single column, voice console first, then summary and the stacked Udhaar khata, Stock and Recent entries sections (header links jump to each). Page padding is 16px on mobile. Header is 64px on landing, 56px on workspace desktop, 52px on workspace mobile. The Khata/Stock tables sit in two columns from 1200px, stacked below; Recent entries spans full width underneath.
- **Density:** panel padding 24px desktop / 20px mobile; card padding 16–20px; voice console cards (transcript, confirmation) 16px; compact controls 32–36px tall; table rows at least 44px; nav links 36px tall; primary and hero buttons 44–48px; the record button 56px.
- **Alignment:** icons occupy one fixed column (18px box with 8px gap to label); money and quantities share one right edge across all rows; labels start on one line. Groups are closer to their own items than to the next group (for example 8px under a table header, 24–32px between groups).

Radii use the token contract:

| Token | Value | Applied to |
|---|---|---|
| `--radius-row` | 8px | Table rows, list rows, small tags |
| `--radius-control` | 10px | Buttons, inputs, selects, tabs, compact keys |
| `--radius-card` | 14px | Stat cards, transcript/confirmation cards, feature preview blocks |
| `--radius-panel` | 18px | Voice console panel, table panels, hero preview panel |

Nested radius: inner radius = outer radius − padding between them, never below 4px (a 14px card with 6px padding holds 8px items). Panels that clip a flush table or header use `overflow: hidden` so corners come from the outer radius. Pills (`border-radius: 999px`) are allowed only for small chips such as `Voice khata` and `Demo ledger`, never for buttons, inputs, panels or cards.

## Icons, mark and imagery

**Mark** (inline SVG, no image file). Rounded ledger rectangle with four voice bars, 24×24 viewBox, `fill="none"`, `stroke="currentColor"`, `stroke-width="1.5"`, round caps and joins:

```html
<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
  <rect x="4" y="3" width="16" height="18" rx="3"/>
  <path d="M8 8v8M11 6v12M14 9v6M17 10v4"/>
</svg>
```

- The wordmark is the text `Dukaan-OS` in Geist 600 (17px), preceded by the mark in `--text`. Beside it sits the quiet `Voice khata` chip (sentence case, 12/16 Geist 500, `--surface-2` fill, 1px `--line`, `--text-2`, 24px tall, 4–6px radius or pill). The same chip appears in the landing header and the workspace header; nothing else repeats the logo.
- **Icons** are inline lucide-style SVGs, 18×18, stroke 1.5, round caps and joins, `fill="none"`, `stroke="currentColor"`, `aria-hidden="true"` and `focusable="false"`. They inherit the text role colour (`--text-2` by default, `--text` when next to primary text, `--accent` only for the live signal, `--negative`/`--warning` only when carrying that meaning). Fixed 8px gap to their label. Set: mic, square (stop), arrow-right, play, check, alert-triangle, rotate-ccw, package, wallet, users, languages, clock, github, menu, x. No icon fonts, no emoji, no Unicode glyphs, no sparkle.
- `public/favicon.svg`: 32×32 flat rounded tile in `--surface` with a `--line-strong` hairline, ledger rectangle in `--text`, four bars in `--accent`. No gradient, glow or filter.
- **Imagery:** none. No stock photos, generated images, 3D blobs, orbs, grids, holograms or glowing brains. The only hero visual is the ledger preview built in HTML/CSS on the landing page and the working console on `/app`; the three feature rows use small HTML previews (correction pair, stock bar with count left, multi-name answers). Data previews use plausible sample rows and stay labelled `Demo ledger` / `Synthetic demo` where they are not live API data.

## Motion

One easing curve and three durations, from `tokens.css`: `--ease: cubic-bezier(0.22, 1, 0.36, 1)`, `--dur-fast: 160ms`, `--dur-med: 240ms`, `--dur-slow: 400ms`.

| Use | Duration | Example |
|---|---|---|
| Hover, press, toggle feedback | 120–180ms (`--dur-fast`) | Button surface step, link colour, tab selection |
| Menus, popovers, row insert | 180–240ms (`--dur-med`) | Mobile menu fade + 8px rise, new ledger row settles |
| Entrance / layout change | 300–420ms (`--dur-slow`) | One authored hero load, success highlight fade |

- **One authored load:** on `/`, header, headline and preview fade and rise 8px with a 40–60ms stagger (at most six items, total under 500ms). On `/app`, no orchestrated entrance beyond a single short fade of the console if desired. Nothing else animates in from the sides, loops or floats.
- **Live waveform only when live:** the 40-bar waveform moves only while recording or playing back audio; idle bars are a static low baseline. Bars animate with `transform: scaleY()` (never height/width/top/left/margin), one accent colour for active amplitude, `--surface-3` or `--text-3` for passive bars. The landing preview waveform is static and non-animated. No pulsing ornaments, glows, shimmer or breathing dots anywhere; status dots are steady.
- **Interaction:** buttons and pressable rows may scale to 0.98 on `:active`; no hover-scale on cards, no bounce, no overshoot, no parallax, no scroll-jacking. Row highlight after a successful voice write is a surface step (`--surface-3`) fading back over about 1.2s; never a glowing outline.
- **Transitions name their properties:** `transition: background-color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease), transform var(--dur-fast) var(--ease)`. Never `transition: all`.
- **Reduced motion:** `tokens.css` clamps all animation and transition durations under `prefers-reduced-motion: reduce`. JavaScript must also check `matchMedia("(prefers-reduced-motion: reduce)")` and skip waveform animation, entrance stagger and animated row highlight (show the end state immediately). Smooth scrolling, if used for in-page jumps, resolves to `auto`.

## Components

Specs apply to both surfaces unless marked landing or workspace. Colours come only from tokens; hover shades are derived from tokens with `color-mix()` or opacity, never new hex values.

### Buttons and links

- **Primary button:** height 44px (hero/console) or 36px (header), padding 0 20px / 0 16px, radius `--radius-control`, gap 8px, Geist 500 14–15px. Fill `--text`, text and icons `--bg` (15.94:1). Hover darkens the fill one neutral step (`color-mix(in srgb, var(--text) 92%, var(--bg))`), active scale 0.98, disabled opacity 0.55 with `cursor: not-allowed`. It is not an accent fill.
- **Secondary button:** same sizes, fill `--surface-2`, 1px `--line-strong` border, text `--text`; hover `--surface-3`; active scale 0.98. Works on dark backgrounds without a heavy outline.
- **Quiet/text link:** `--text-2`, hover `--text`, underline with `text-underline-offset: 3px` where the link sits inside prose. Nav links are 36px-tall quiet text links; the current section uses `--text` and a 2px underline or short rule (not a coloured pill).
- **Icon button** (menu, close, GitHub): 36×36 desktop / 44×44 touch on mobile, radius `--radius-control`, `--text-2` icon, hover `--surface-2` and `--text`. Each has an accessible name; the GitHub link uses the github icon and `aria-label="Dukaan-OS on GitHub"` opening https://github.com/BrajamohanDas-afk/dukaan-os.
- All interactive elements inherit the 2px `--accent` focus outline with 2px offset from `tokens.css`; never set `outline: none` without an equivalent replacement.

### Chips and status

- **Chip** (`Voice khata`, `Demo ledger`, `Synthetic demo`): 24px tall, padding 0 10px, radius 999px allowed here only, fill `--surface-2`, border 1px `--line`, text 12/16 Geist 500 `--text-2`. No uppercase, no glow, no icon unless the chip needs one.
- **Status** (`Ready`, `Listening`, `Thinking`, `Done`, `Live`): 6px dot + sentence-case text, 12/16; dot uses `--success` for ready/live/done, `--warning` for recording, `--accent` only while audio is actually moving, `--text-3` for idle. On workspace surfaces the label may use `--success`/`--warning` (both clear 4.5) or stay `--text-2`. `Live` in the workspace header is a dot plus quiet text, not a filled pill. State text also exists as text in the DOM for assistive tech.

### Panels, cards and stat groups

- **Panel:** fill `--surface`, 1px `--line`, radius `--radius-panel`, padding 24 desktop / 20 mobile, no shadow. Panel header = 16/24 Geist 500 `--text` title, optional right-side meta (`--text-2`, 12/16 Geist Mono or Geist). Table panels clip their flush header row with `overflow: hidden`.
- **Nested card** (transcript, confirmation, feature preview): fill `--surface-2`, 1px `--line`, radius `--radius-card`, padding 16. No nested cards beyond one level.
- **Stat group (workspace summary):** three compact stat blocks in one row on desktop (stacked or 3-up as width allows on mobile): label 12–13px `--text-2`, figure 28–32px Geist Mono 500 `--text` with `tabular-nums`, and one supporting line 12–13px `--text-2`. Labels are sentence case: `Pending udhaar`, `Customers`, `Entries today`. No sparklines, mini bars, icons, or trend chips. Values come from `/api/ledger` `summary` (`pending_paise`, `customers_count` / `pending_customers_count`, `entries_today`, `pending_change_today_paise`, `last_entry_at`); the change line names its comparison (`today`, `last entry 2m ago`). No hardcoded figures.
- **Empty states:** designed copy and next step inside the same panel, `--text-2`, for example `No khata yet. Speak a sale to add the first customer.`, `No stock items.`, `No entries yet.` Loading uses quiet text (`Loading khata…`) or static neutral blocks without shimmer; errors use the inline error pattern below, never an alert dialog.

### Tables and rows

- Real `<table>` with `<caption>` (visible title or `.sr-only`), `scope="col"` headers, 12–13px sentence-case header labels in `--text-2` on `--surface-2`, Geist 500; body 14/20. Header row 40–44px, body rows at least 44px, 12–16px inline padding, 1px `--line` row dividers, no zebra striping and no vertical grid lines. Row hover steps to `--surface-2`; an active/selected row uses `--surface-3`; keyboard focus stays visible on any focusable row control.
- Text columns left-aligned; money and quantity columns right-aligned and set in Geist Mono with `tabular-nums`. Units sit beside their quantity, not floating at the far edge.
- **Workspace tables:** `Udhaar khata` (Customer, Pending) with helper line from `pending_customers_count`/`customers_count`; `Stock` (Item, Qty, Unit, Price) with `qty ≤ 3` marked by a quiet `Low` text/icon in `--warning`, not a glowing badge; `Recent entries` (voice mark, Customer, Type, Amount, Paid, Time and note) built from `/api/ledger` entries (`note`, `items`, `reverses_entry_id`, `reversed_amount_paise`). Types are plain sentence-case text (`Credit sale`, `Payment`, `Correction`, `Cash sale`), not pills.
- **Corrected rows:** the original row stays readable in `--text-2` with a quiet `Corrected` label (`--warning` or `--text-2`) and is never hidden; the replacement row is normal `--text` and shows a linked note when reversal data exists (`reverses_entry_id`, `reversed_amount_paise`). Never rely on strike-through or colour alone.
- **Voice mark cell:** the 24×24-style four-bar mark rendered at 16–18px. Inactive rows use `--text-3`; the newest live row uses `--accent` and its bars move only while recording.
- Wide tables on mobile must not lose semantics: wrap them in a horizontally scrollable region with an accessible name and `tabindex="0"`, or hide non-essential columns with responsive CSS; do not turn rows into unrelated divs.

### Workspace voice console

Left column on desktop; first block on mobile. Panel `--surface`, radius 18, 1px `--line`, padding 24.

1. **Header row:** `Voice khata` (16/24 Geist 500) + state text with dot (`Ready`, `Listening`, `Thinking`, `Done`). A hairline separates it from the body where the comp shows one.
2. **Record control:** full-width 56px primary off-white button with mic icon and text `Hold to speak`; while held it reads `Release to send`. Thinking disables it (aria-busy / disabled) and shows `Thinking…` on the state row. Keyboard: Space/Enter keydown starts, keyup stops; pointercancel/leave releases safely. `aria-pressed` reflects recording.
3. **Waveform:** 40 bars in a 96px-tall area, 3px wide with 4px gaps and rounded ends, low static baseline when idle, live amplitude in `--accent` only while recording or speaking. Timecodes `0:00` / `0:04` in Geist Mono 12/16 `--text-2` sit below the bars (decorative for assistive tech; the duration is available in text).
4. **Transcript card** (`--surface-2`, 14 radius): label `You said` (12/16 `--text-2`), text 15/24 `--text`; placeholder `Hold the button and speak.` in `--text-2`. Sample utterance: `Ramesh ke khate mein 2 kilo aata, 180 rupaye`.
5. **Confirmation card:** label `Khata says`; confirmation text 15/24 `--text`, built from the server response; when `audio_base64` is present, a compact secondary button with play icon labelled `Play audio` and an accessible state while playing. On the landing preview the same copy appears with a static, non-interactive chip (play icon + `Play audio` text in a `<span>`), never a button or link (see corrections).
6. **Timing meta:** Geist Mono 12/16 `--text-2` on `--surface` (7.50:1), for example `STT 460 ms · chat 301 ms · DB 12 ms · TTS 769 ms · add_credit_entry · hi-IN`; wraps on mobile.
7. **Inline error:** alert-triangle icon in `--negative` + message in `--text` naming the problem and recovery (for example the microphone was blocked: `Microphone access is blocked. Allow the mic in the browser and try again.`), inside a `role="alert"` region. No toast-only errors, no colour-only errors.
8. **States:** idle → permission pending (`Allow microphone to start.`) → recording (`Listening`, pressed control, moving bars) → processing (`Thinking`, control disabled) → success (transcript, confirmation, timings, refreshed ledger, new row highlighted) → duplicate (`Already recorded` quiet note) → no-tool fallback (transcript and spoken reply, no ledger change) → error (message + recovery). Transcript, confirmation and status live in `aria-live="polite"` regions.

### Navigation, selects and tabs

- **Landing header (64px):** mark + `Dukaan-OS` + `Voice khata` chip on the left; centre links `Product`, `How it works`, `Languages`, `Evidence`, `Roadmap`; right quiet `Workspace` link → `/app` and primary small button `Try the live khata` → `/app`. Every anchor resolves to a real section id on the page (`#product`, `#how-it-works`, `#languages`, `#evidence`, `#roadmap`, `#faq` where linked). No chevron or arrow is decorative-only; the arrow-right icon on the CTA is optional. On mobile the links collapse into one 44px menu button with `aria-expanded`/`aria-controls`; the panel is full-width, lists the same links plus Workspace and the CTA, closes on Escape or link activation, returns focus to the toggle, and traps nothing else (it is a disclosure, not a modal).
- **Workspace header (56px desktop / 52px mobile):** mark + `Dukaan-OS` + `Voice khata` chip; nav `Home` → `/`, `Ledger` → `#khata`, `Stock` → `#stock`, `History` → `#entries` (in-page jumps), then the language `<select>` labelled `Language`, the `Live` status dot + text, and the GitHub icon link to https://github.com/BrajamohanDas-afk/dukaan-os replacing the mockup’s profile icon. No dead profile menu.
- **Language select:** native `<select>` styled with `--surface-2`, 1px `--line`, radius `--radius-control`, 36px tall (40px touch), 14px Geist, `--text`; chevron icon in `--text-2`. Options are the existing 12 values with `Auto (Hindi/Hinglish)` first; persist to `localStorage` key `dukaan.lang`; never restyle the native dropdown list beyond `color-scheme: dark`.
- **Mobile workspace:** below 1100px the Khata, Stock and Recent entries sections stack under the summary in that order, with the header `Ledger`, `Stock` and `History` links jumping to each section. Tables keep real table semantics and scroll horizontally inside their own regions; no tablist is used.
- **Skip link:** first focusable element on both pages, visually hidden until focused, then a primary-style control at 16px inset linking to `#main`. `main` has `id="main"` and `tabindex="-1"`.
- **Footer (landing):** `Dukaan-OS · Built for Sarvam Year-End Hackathon` with links `Product`, `How it works`, `Evidence`, `Roadmap`, `GitHub` and the credit line `Design process: Impeccable + unslop by @heydamir (CC BY 4.0)` linking to https://x.com/heydamir.

### Landing page composition (approved order)

Use the plan’s section order and copy; this is the quick contract so no extra sections are invented:

1. Header (above) — 64px.
2. Hero (6/6 split): left eyebrow chip `Voice khata for kirana shops` with the four-bar mark (sentence case, approved landing-hero exception — see corrections), h1 `Your shop speaks. Your khata keeps up.`, approved subhead, primary `Try the live khata` → `/app`, secondary `See how it works` → `#how-it-works`, proof line `Synthetic 33-case eval: 33/33 tool calls · 21/22 exact write fields · p50 1.7 s` in Geist Mono 12/16 `--text-2`; right preview panel.
3. Proof strip: `33 / 33` tool calls correct · `21 / 22` write-field exact match · `1.7 s` median voice-to-confirmation · `11` response languages; caption `Measured on the repository's 33-case synthetic eval (2026-12-26).` Hairline separators, mono figures, 4-up desktop / 2×2 mobile.
4. Problem (`#product`): heading `The khata waits for a free hand.`, body from the plan, three points, and a ledger excerpt with the voice mark.
5. How it works (`#how-it-works`): `Three steps, one spoken line` — `Speak`, `Decide`, `Answer`, pipeline line `speech → tool call → SQLite → spoken confirmation` in mono.
6. Feature rows (three asymmetric, alternating): corrections, stock guard, multi-name/multi-item queries, each with a small HTML preview and at most one 18px line icon.
7. Languages (`#languages`): `Speak Hindi. Get Hindi back.` (or `Answers in the language you used`), the 11 language names as quiet text, no flags, no pills with flags.
8. Evidence (`#evidence`): table of the four measured results (`33 / 33`, `21 / 22`, p50 `1718 ms`, p95 `3071 ms`), the limitations paragraph, link to `docs/eval-report.md` on GitHub.
9. Trust and privacy: four quiet rows (key on server, SQLite source of truth, no audio saved, every correction linked).
10. Roadmap (`#roadmap`): the six items from the plan, two columns, honest `Not in this build.` line.
11. FAQ (`#faq`): six questions and answers from the plan.
12. Final CTA and footer: display line `Speak the next sale.` (the chosen one of the plan’s two options), primary `Open the workspace` → `/app`, secondary `Read the code` → GitHub, then the footer.

No extra sections, badges, testimonials, logo walls, pricing, newsletter forms or decorative dividers. The hero preview is the only large visual on the page.

### Landing hero preview (static, “Demo ledger”)

- Panel: `--surface`, radius 18, 1px `--line`, padding 24 desktop / 20 mobile. Plain panel on the `--bg` ground; no radial tint, glow or blob behind it.
- Title row: `Live khata` (16/24 Geist 500) on the left, `Demo ledger` chip on the right.
- Record strip: mic icon + `Hold to speak` in a `--surface-2` strip with 1px `--line`, radius 10, 44px tall, `--text-2` text — rendered as non-focusable decorative markup (`div`/`span`), not a `<button>`, and visually secondary so it does not invite a click.
- Static waveform (dark bars, ember active bars) with `0:00` and `0:04` in Geist Mono; no animation.
- `You spoke` card: `Ramesh ke khate mein 2 kilo aata, 180 rupaye`.
- `Khata confirmed` card: confirmation line `Added ₹180 credit for Ramesh Kumar · 2 kg Flour`, then a static `Play audio` chip — play icon + `Play audio` text in a `<span>` with a quiet `--surface` fill, 1px `--line` border and `--radius-row` (as in the comp). It is not a button or link and has no hover or focus state; audio playback exists only in `/app`.
- `Demo ledger entry` row: voice mark, `Ramesh Kumar`, `Credit sale`, `+₹180`, `2 kg Flour`, `2s ago`. Values are sample content, labelled by the `Demo ledger` chip, and never presented as live stats.
- The entire preview may be one link to `/app` (with an accessible name such as `Open the live khata workspace`); if it is, do not nest any other interactive element inside it. No other dead controls, no fake hover states, no `cursor: pointer` on static pieces.

## Accessibility

- **Structure:** one `<h1>` per page, logical heading order, `<header>`, `<nav aria-label="…">`, `<main id="main">`, `<section aria-labelledby>`, `<footer>`; skip link first in tab order. `lang="en"` on `<html>`; mark regional-language samples with their own `lang` where practical (`hi-Latn` for Hinglish, `hi` for Devanagari, etc.).
- **Keyboard:** every control is reachable and operable without a pointer. Hold-to-talk supports Space/Enter keydown/keyup and exposes `aria-pressed`; mobile menu closes on Escape and restores focus; in-page nav anchors move focus to the target section (`tabindex="-1"` on targets) and respect reduced motion.
- **Focus:** global `:focus-visible` is a 2px `--accent` outline with 2px offset (in `tokens.css`); contrast on every surface is ≥ 5.94:1. Never remove it. Pointer-initiated focus does not show the ring, keyboard focus always does.
- **Live regions:** transcript, confirmation and status changes are announced politely; errors use `role="alert"`. Avoid duplicate announcements from both a live region and a pressed-state change where not needed.
- **Colour independence:** every state has a text label and/or icon (Ready, Listening, Thinking, Done, Live, Corrected, Low, Error). Active nav items use surface + weight + an indicator, not only colour.
- **Contrast:** follow the rules under Colour; verify text with the measured table before shipping. Body text ≥ 4.5:1, large text (≥ 24px, or ≥ 18.66px bold — not used here) ≥ 3:1, non-text controls/focus ≥ 3:1. The reserved `--text-3` rule for panels is mandatory: small labels on panels use `--text-2`.
- **Touch and reflow:** touch targets at least 44×44 on mobile (visual buttons may be 36–40px with hit-area padding); no horizontal page overflow at 360px width; layout remains usable at 200% text zoom on desktop; body measure 65–75 characters.
- **Motion:** respect `prefers-reduced-motion` in CSS (handled in `tokens.css`) and in JS (no waveform animation, no stagger, no smooth scrolling).
- **Audio and voice:** the mic is requested only after a user action; playback has a visible control and label where it exists (`/app`); confirmation text is always shown in addition to audio so deaf and hard-of-hearing users get the result.
- **Forms/selects:** the language select has a persistent visible or `.sr-only` label; errors name the problem and the recovery step in text.

## Approved corrections vs raw mockups

These override the raw comps wherever they differ. All eight shared corrections are repeated here so no agent has to guess, followed by the consistency edits derived from them.

1. **No “100% database accuracy”.** The hero proof line is `Synthetic 33-case eval: 33/33 tool calls · 21/22 exact write fields · p50 1.7 s`. Real measured numbers only: **33/33** tool calls, **21/22** exact write fields, p50 **1.7 s** (1718 ms), p95 **3.071 s** (3071 ms), **11** response languages. The evidence section lists all five. No accuracy percentage appears anywhere.
2. **Real API data only.** `/app` renders whatever `/api/ledger` returns; no hardcoded stats or fake counts in markup. The UI needs designed loading, empty and error states. Demo data comes from `npm run seed:demo`, and demo/sample values are labelled. The landing page is static and makes no live API calls.
3. **Extended `/api/ledger` contract.** Entries expose `note`, `items: [{ name, qty, unit }]`, `reverses_entry_id`, `reversed_amount_paise`; the payload includes `summary: { pending_paise, customers_count, pending_customers_count, entries_today, pending_change_today_paise, last_entry_at }`. The workspace uses these fields for item detail, correction links and the three summary stats.
4. **Landing preview is inert; navigation is real.** The hero preview is labelled `Demo ledger` and contains no interactive controls: the `Hold to speak` strip and waveform are decorative markup, and the `Play audio` chip is a static `<span>` (play icon + text, as in the raw mockup) with no button semantics, hover or focus state. The whole preview is one link to `/app`. `Try the live khata` → `/app`; `Workspace` → `/app`; `See how it works` → `#how-it-works`. The workspace header has `Home` → `/`, in-page jumps `Ledger` / `Stock` / `History` (targets `#khata`, `#stock`, `#entries`), and the mockup’s profile icon is replaced by a GitHub link to https://github.com/BrajamohanDas-afk/dukaan-os. No fake dead buttons or placeholder links anywhere.
5. **`Voice khata` chip in both headers.** Replace `Voice Studio` in the raw mockups with `Voice khata`; it appears beside the wordmark on `/` and `/app` and nowhere else.
6. **Sparkle removed.** The decorative sparkle in the bottom-right corner of both mockups is deleted; do not replace it with another ornament.
7. **Hero subhead and fonts.** Use exactly: “Dukaan-OS takes a spoken sale, payment or stock line in Hindi, Hinglish or a regional language, writes it to the khata, and answers out loud in the same language.” Do not mention SQLite in the hero subhead; SQLite is named in technical, trust and evidence sections. Bricolage Grotesque (display), Geist (interface) and Geist Mono (data) are self-hosted from `/fonts/`; the raw mockup’s default-looking sans is replaced by these faces.
8. **No dead links.** Every navigation link, CTA and footer link resolves to a real route, an existing anchor on the same page, or the GitHub repository (`https://github.com/BrajamohanDas-afk/dukaan-os`; eval report at `https://github.com/BrajamohanDas-afk/dukaan-os/blob/main/docs/eval-report.md`).

Consistency edits also required when following the comps:

- **Sentence case replaces uppercase tracked labels.** Raw labels such as `VOICE KHATA FOR KIRANA SHOPS`, `YOU SPOKE`, `KHAATA CONFIRMED`, `DEMO LEDGER ENTRY`, `PENDING UDHAAR`, `CUSTOMERS`, `ENTRIES TODAY`, `UDHAAR KHATA`, `STOCK`, `RECENT ENTRIES` become sentence-case UI text. On the landing preview that is `Voice khata for kirana shops` (eyebrow chip), `You spoke`, `Khata confirmed`, `Demo ledger entry`; in the workspace it is `You said`, `Khata says`, `Pending udhaar`, `Customers`, `Entries today`, `Udhaar khata`, `Stock`, `Recent entries`. In general, no all-caps label survives except natural acronyms (`STT`, `TTS`, `DB` in timing meta, `SQLite`, `GitHub`). **Approved exception:** the landing hero keeps the eyebrow chip `Voice khata for kirana shops` with the four-bar mark above the h1, in sentence case, because Main’s landing brief pins it as part of the comp; it replaces the raw uppercase `VOICE KHATA FOR KIRANA SHOPS` pill. Do not add kickers to any other section or to the workspace.
- **Spelling:** use `khata` throughout (`KHAATA` in the raw mockup is a typo); `Dukaan-OS` always has the hyphen; `udhaar` is lowercase.
- **Buttons match the contract:** the mockup’s green `Live` pill becomes a steady dot + quiet `Live` text; `Ready` becomes a dot + sentence-case text; table type values are plain text, not pills; the workspace stat blocks keep their numbers but drop uppercase labels.
- **Copy stays inside the plan:** the four proof figures, the three feature rows, the language list (no flags), the limitations paragraph, roadmap and FAQ answers are taken from the plan and `PRODUCT.md`. Do not add customers, ratings, testimonials, pricing, savings percentages or new claims.
- **No copy from the raw mockup that the plan corrects:** the real `Play audio` button lives on `/app` only; on the landing preview it is a static chip inside the single preview link. SQLite can appear in the How it works step 3, Evidence, Trust and FAQ, not in the hero subhead.

## Credits and licenses

- **Design direction and process:** **unslop** by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed **CC BY 4.0** — https://heydamir.design/unslop. This adaptation keeps the credit line in the landing footer: `Design process: Impeccable + unslop by @heydamir (CC BY 4.0)`.
- **Product truth and craft-floor structure:** **impeccable** by Paul Bakaus, Apache License 2.0.
- **Fonts:** Bricolage Grotesque, Geist and Geist Mono, each under the SIL Open Font License 1.1. License texts ship in `public/fonts/OFL-BricolageGrotesque.txt`, `public/fonts/OFL-Geist.txt` and `public/fonts/OFL-GeistMono.txt`. The woff2 files are the Latin and Latin Extended subsets served by Google Fonts (including `₹`, U+20B9, in the `-ext` files).

## Accepted Impeccable detector notes

Reviewed and retained after the finish-gate detector run; these are deliberate, not missed findings:

- **Overused-font warning for Geist** — retained per the approved comp (`docs/design-references/Md to design .png`); Geist stays the interface face alongside Bricolage Grotesque and Geist Mono.
- **Nested console cards** — the transcript and confirmation cards stay nested inside the voice console panel to match the approved workspace comp.
- **Landing hero eyebrow** — the hero eyebrow chip stays per the approved comp, set as a sentence-case label (`Voice khata for kirana shops`).
