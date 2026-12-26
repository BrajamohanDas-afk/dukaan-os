# Dukaan-OS Website Redesign — Plan v1

Date: 2026-12-26
Status: proposal, waiting on direction pick
Scope: full public site + app workspace redesign, keeping every existing backend endpoint and voice feature working.

## Skills and prompts taken from aiuxplayground.com

- Skills
  - `/skills/landing-page-design` — one offer/audience/CTA, hero proof, section order, typography and radius rules
  - `/skills/redesign-existing-projects` — audit-first upgrade without rewriting the stack
  - `/skills/frontend-design` — committed aesthetic direction, no generic AI defaults
  - `/skills/design-taste-frontend` — anti-slop pre-flight, audit-first on redesigns
  - `/skills/better-ui`, `/skills/better-layout`, `/skills/better-typography`, `/skills/better-colors`
- Prompts
  - `/prompts/unslop-my-ui` — inventory of generic tells, what to keep, new direction
  - `/prompts/polish-frontend-ui` — concrete polish plan
  - `/prompts/add-taste-to-my-design` — design read, variance/motion/density dials, signature element
  - `/prompts/design-apple-style-ui` — pointer/spring/feedback interaction rules
  - `/prompts/build-a-brand-kit` — brand platform, palette, type, visual world
  - `/prompts/create-design-md` — DESIGN.md for the build agents

## Audit of current Dukaan-OS page

Screenshot: `docs/design-references/current-dukaan.png`

- No brand: default-looking sans type, black 1px borders, no logo mark, no palette, no visual hierarchy.
- No story: page opens straight into a two-box form; a first-time visitor cannot tell what Dukaan-OS is or why it exists.
- No marketing surface: no hero, proof, how-it-works, languages, evidence, FAQ, roadmap, or footer.
- Functional but plain app shell: equal bordered panels, placeholder text, unstyled tables, no empty states beyond one line, no mobile layout, no motion or state feedback beyond text.
- The one strong idea is hidden: the voice-first khata. Nothing on the page dramatises speaking a sale and seeing the ledger update.
- Keep: vanilla Node/HTML/CSS/JS, all `/api/*` endpoints, the working voice loop, language selector, live tables, 33-case evidence.

## Reference screenshots

All saved in `docs/design-references/`.

| File | Site | What it contributes |
|---|---|---|
| `ref-khatabook.png` | khatabook.com | Indian kirana/udhaar credibility: merchant-first language, trust, local category |
| `ref-razorpay.png` | razorpay.com | Indian fintech premium: clear product nav, bold value prop, logo proof strip |
| `ref-elevenlabs.png` | elevenlabs.io | Voice-first product storytelling: oversized headline, orb/waveform as hero visual |
| `ref-linear.png` | linear.app | Dark product craft: tight type, restrained accent, product mock inside hero |
| `ref-stripe.png` | stripe.com | Editorial product page: asymmetric hero, proof band, confident scale |

## Three directions

### A. "Hisaab, Spoken" — Indian paper-and-ink trust (recommended)

Reading: landing + app for Indian kirana owners and hackathon reviewers, with a warm trust-first language, leaning toward editorial Indian fintech.

- References: Khatabook (trust), Razorpay (clarity), Stripe (editorial proof layout).
- Palette: paper `#F5F1E8` / deeper warm neutral `#EAE3D5`, ink `#17140F`, muted ink `#5F584D`, border `#D8D0C0`, primary accent terracotta `#C24A22`, success `#2E6B4F`, warning `#B88A1E`. No purple.
- Type: `Anek Latin` + `Anek Devanagari` for display and body (one family, both scripts), `Geist Mono` for numbers/timings. Weight cap 600.
- Signature: a ruled **khata page** live panel where each spoken line lands as a ledger entry, with a voice pulse bar above it.
- Hero: split editorial page — left headline "Apni dukaan ka khata, ab bol kar." (or English equivalent for the site, with Hindi sample lines), CTA "Try the live khata"; right is the actual working voice console (not a fake mock).
- Motion: restrained; ink line draw-in, spring-driven record button, entry rows enter with a short rise; no bounce everywhere.
- Feels: trustworthy, Indian, human, not an AI startup landing template.

### B. "Voice Studio" — dark instrument-grade AI

Reading: premium AI product for tech judges and early adopters, with a dark studio language, leaning toward Linear/ElevenLabs.

- References: Linear, ElevenLabs.
- Palette: ink `#0B0C0E`, surface `#14161A`, line `#242830`, bone `#F2F0EA`, muted `#9AA0A6`, single accent saffron `#FF7A1A` or coral `#FF5C4D`, success `#57B894`.
- Type: `Instrument Serif` for display, `Geist` for UI, `Geist Mono` for timings. Or `Geist` alone if a single family is preferred.
- Signature: animated voice waveform/orb that reacts to the live recording state and resolves into a transcript card.
- Hero: centered or left-aligned large statement, live console below the fold line, proof metrics strip.
- Motion: high (springs, waveform, staggered load), but one hero moment only.
- Feels: sharp, modern, demo-video friendly; less warm for a kirana audience.

### C. "Ledger, Rebuilt" — crisp light editorial product site

Reading: SaaS product site for evaluators, with a clean editorial language, leaning toward Stripe and Razorpay.

- References: Stripe, Razorpay, Khatabook colour cues.
- Palette: white `#FFFFFF`, ivory `#FBFAF7`, ink `#101828`, slate `#475467`, line `#E4E7EC`, accent blue `#2F5BFF`, supporting green `#12B76A`.
- Type: `Geist` or `Manrope` for everything, `Geist Mono` for data.
- Signature: interactive demo card in the hero with the split-screen app visible behind a "live" indicator; sticky sub-nav that points to sections.
- Hero: bold stacked headline, two CTAs, proof band with 33/33 tool calls and p50 latency.
- Motion: medium; scroll reveals, tabbed "How it works".
- Feels: safe, premium, but closer to a standard fintech site unless the demo is excellent.

## Recommendation

**A (Hisaab, Spoken)**, with Linear's product-craft discipline in the app workspace and ElevenLabs' waveform idea as the one signature motion. It is the only direction that sounds like it was designed for a kirana owner and still looks premium to a technical judge.

## Full site structure (whatever direction wins)

### `/` landing page

1. Top nav: wordmark, Product, How it works, Languages, Evidence, Roadmap, CTA "Try live khata".
2. Hero: outcome headline + one-line subhead + primary CTA + secondary "Watch demo"; live voice console as the hero visual.
3. Proof strip: 33/33 tool calls, 21/22 exact fields, p50 1.7 s, 10 languages.
4. Problem: "The khata is in a notebook, the phone is in the other hand."
5. How it works: 3 steps (speak → model calls tool → ledger updates + spoken confirmation).
6. Live demo section: the working mic console, sample lines, language selector.
7. Feature blocks (asymmetric, not three equal cards): corrections/reversals, stock in/out, multi-name queries, confirmations, languages, idempotency.
8. Evidence: eval table + honest limits.
9. Trust and privacy: server-side key, SQLite local source of truth, what is not built yet.
10. FAQ and roadmap (the cut features from `docs/plans/2026-12-25-hackathon-scope-design.md`).
11. Final CTA + footer.

### `/app` workspace

- Same backend; redesigned shell.
- Header: wordmark, language selector, live status, link back to site.
- Left column: voice console — large record control with clear recording state, waveform, transcript, confirmation, timings.
- Right column: khata summary, udhaar list, stock table, recent entries; tabbed on mobile.
- States: idle, recording, thinking, error, empty, success; keyboard focus and reduced-motion support.
- Keep polling `/api/ledger`, `POST /api/voice`, and `?language=` exactly as they are.

## Delivery phases

1. Lock direction (this message) → design tokens + `DESIGN.md` + font loading.
2. Build landing `/` against existing endpoints.
3. Build `/app` workspace with the same design system.
4. Responsive pass (360, 768, 1440), accessibility pass (focus, contrast, labels, reduced motion).
5. Screenshot review at desktop and mobile; fix polish gaps; update README with new screenshots.

## Decisions needed

1. Pick A, B, or C (or name the blend, e.g. A with B's waveform).
2. Keep this as one page, or split `/` landing + `/app` workspace? Recommendation: split.
3. English-first site copy or bilingual English + Hindi hero lines? Recommendation: English UI with Hindi sample sentences.
