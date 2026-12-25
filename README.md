# Dukaan-OS

Voice-first inventory and udhaar (credit) ledger for kirana stores.

A shopkeeper speaks while packing a bag: *"Ramesh ke khate mein 2 kilo aata aur 1 litre tel likh do, 180 rupaye"*. The entry lands in the ledger, stock drops, the customer's balance updates, and the shopkeeper hears the confirmation in their language. No typing, no screen.

Built for the **Sarvam Year-End Hackathon 2026**, **Open Initiative** track. The app runs on three Sarvam APIs: live speech-to-text, chat completions with tool calling, and streamed text-to-speech.

## Stack

| Layer | Choice |
|---|---|
| Ear | Sarvam speech-to-text: realtime-capable, auto language detection, code-mix mode |
| Brain | Sarvam chat completions with tool calling (conversational variant) |
| Voice | Sarvam text-to-speech, streamed |
| Router (optional) | Sarvam decisions API for intent before the chat turn |
| Data | SQLite (`node:sqlite`), money stored as integer paise, append-only ledger |
| Runtime | Node 24 + TypeScript, npm, no runtime dependencies |

Rationale, schema, tool contracts and hackathon scoring notes: [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Run

```bash
npm install
cp .env.example .env     # add SARVAM_API_KEY (https://indus.sarvam.ai/key-management)
npm run dev              # http://localhost:3000
npm run smoke            # one spoken entry through Sarvam STT -> chat tools -> Sarvam TTS
npm run typecheck
```

## Layout

```
src/db.ts        SQLite schema + ledger snapshot
src/server.ts    node:http server: static UI + /api/health, /api/ledger
scripts/smoke.ts end-to-end API smoke test (needs key)
public/          split-screen UI: voice panel left, ledger and stock right
docs/DECISIONS.md architecture decisions + hackathon plan
data/            SQLite file (gitignored)
```
