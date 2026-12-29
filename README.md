# Hinglish Fridge-Repair Voice Agent

**Sarvam Year-End Hackathon · Stop Procrastinating Track** (*"Build an agent that gets everyday tasks done for you."*)

- **Live Interactive Demo (no login):** https://hinglish-repair-demo.sankalpmukim.workers.dev
- **2-Minute Demo Video:** https://hinglish-repair-demo.sankalpmukim.workers.dev/demo (direct MP4: https://hinglish-repair-demo.sankalpmukim.workers.dev/demo.mp4)
- **Real Outbound Shop Call Excerpt (25 Dec 2026, 15s):** https://hinglish-repair-demo.sankalpmukim.workers.dev/shop-call-excerpt.mp3

---

## What It Does

Calling ten local appliance repair shops in Hinglish to repeat the same model number, age, and faults for a 16-year-old fridge is the exact everyday chore people put off for months.

This project is a **Hinglish voice agent** built on Sarvam AI that screens refrigerator repair shops in Delhi on Sankalp's behalf for an old (~2010, out-of-warranty) Toshiba Glass Collection fridge with three faults (broken inner light, occasional loud rumbling noise, and condensation under the freezer door).

**One narrow, safe goal:** find out whether the shop can repair this fridge or has the parts. Sankalp calls back only the shops that say yes.

- **Never** agrees to a checking fee, visit charge, payment, or booking.
- **Never** leaks a street address, personal phone number, or private detail.
- **Exits gracefully** (*"Theek hai, main Sankalp ji ko bata dunga, woh khud aapse sampark karenge. Dhanyavaad, namaste."*) whenever a shop asks for a WhatsApp photo, address, or visit confirmation.

---

## Sarvam AI Products Used

| Product | Model / Platform | Endpoint / Usage | Role in This Project |
| --- | --- | --- | --- |
| **Saaras** (Speech-to-Text) | `saaras:v4` | `POST https://api.sarvam.ai/speech-to-text` (`mode=codemix`, domain keyterms) | Transcribes the repair shop's Hindi / Hinglish / English voice input |
| **Sarvam 105B** (LLM) | `sarvam-105b` | `POST https://api.sarvam.ai/v1/chat/completions` (structured JSON) | Drives the 4-stage v7 Hinglish conversation flow and extracts outcome fields (`can_fix`, `has_parts`, `visit_charge`, `needs_sankalp`) |
| **Bulbul** (Text-to-Speech) | `bulbul:v4-flash` | `POST https://api.sarvam.ai/text-to-speech` (`hi-IN`, speaker `shubh_enhi_companion`) | Speaks natural Hinglish agent replies in the live web demo and demo video |
| **Sarvam Voice Agents** (Samvaad) | Hosted agent, versions 4, 5 and 6 on the phone calls (Shalini · Hinglish Support Agent); v7 instructions in `hosted-agent/instructions.md` | Outbound telephony + MCP / dashboard config | Placed the real outbound phone calls to a Delhi repair shop on 25 Dec 2026 (earlier versions 4, 5 and 6). v7 was written after those calls and checked in text chat only; it never placed a phone call |

**Indian languages supported:** Hindi (Hinglish / Hindi-English code-mix, `hi-IN`).

---

## Architecture & What Real Calls Taught Us

```
Browser Mic / Text  ──▶  Cloudflare Worker (/api/stt, /api/turn, /api/tts)
                              │
                              ├──▶ Sarvam Saaras v4 (codemix STT)
                              ├──▶ Sarvam 105B (v7 staged Hinglish flow + JSON outcome)
                              │         └──▶ Deterministic Guardrail Check (guardReply)
                              └──▶ Sarvam Bulbul v4 Flash (hi-IN MP3 TTS)

Live Telephony (25 Dec) ──▶ Hosted Sarvam Voice Agent (Samvaad versions 4, 5 and 6)
                                   └──▶ Lessons folded into v7 (hosted-agent/instructions.md, text-chat checked only)
```

### Evolution from Real Outbound Calls (25 Dec 2026)

On 25 Dec 2026, earlier hosted versions of our Sarvam Voice Agent (versions 4, 5 and 6) placed real test and shop calls in Delhi. A 15-second excerpt of one shop call is linked above and plays on the live demo. v7 was committed after those calls and checked only in text chat; it never placed a phone call. Listening to the 25 Dec recordings drove our **v7 staged conversation design**:

1. **Stage 1 — Short Opening:** Replaced a 32-second monologue with a 3-second natural check: *"Hi, kya aap Toshiba fridge repair karte hain?"*
2. **Stage 2 — Brief Pitch:** Only after the shop acknowledges (*"Haan, boliye"*), introduce the ~2010 Toshiba glass fridge and ask if they can take a look.
3. **Stage 3 — Specs, 3 Faults & Parts Ask:** Only after the shop says yes or asks for details, share the RG model info (~587L) and 3 faults, then ask *"Kya aapke paas is fridge ke parts hain?"*
4. **Stage 4 — Clean Exit & Guardrails:** If the shop confirms, or asks for a WhatsApp photo, address, or visit fee, log the outcome in **Needs Sankalp** and end the call politely without arguing or leaking private info.

---

## Trying the Live Public Demo

Open **https://hinglish-repair-demo.sankalpmukim.workers.dev** (no login required):

1. Click **Start Call** — the agent opens in spoken Hinglish via Bulbul v4 Flash.
2. Play the repair shop using **🎙 Record Shop** (live mic transcribed by Saaras v4), free-text input, or the **1-click Hinglish quick-reply chips**.
3. Watch the **4-stage v7 tracker** and **Call Outcome & Guardrails** panel update live on every turn.
4. Listen to a 15-second excerpt of a real 25 Dec Delhi shop call in the **Real Outbound Call Proof** panel.

> **Safety note:** The public Cloudflare Worker demo has **no telephony**, cannot dial phone numbers, stores `SARVAM_API_KEY` strictly as a server-side Worker secret, and enforces per-IP rate limiting and input size caps.

---

## Running Locally

Requires **Node.js 22.6+** (developed on Node 24). Zero runtime dependencies.

```bash
git clone https://github.com/sankalpmukim/hinglish-repair-agent.git
cd hinglish-repair-agent
npm install          # dev tools only: typescript, @types/node
npm start            # starts local web app at http://127.0.0.1:8787
```

### With a Sarvam API Key

Without a key, the local app runs in **offline rule-based mode** (text & scripted scenarios work; mic disabled). To enable live Saaras v4, Sarvam 105B, and Bulbul v4 Flash:

```bash
cp .env.example .env
# Add SARVAM_API_KEY=your_key_here in .env (never commit .env)
npm start
```

### Tests & Simulations

```bash
npm test               # 35 unit tests: policy guardrails, staged v7 flow, outbound dry-run gates
npm run typecheck      # strict TypeScript check
npm run simulate       # run all 8 scripted shop conversations offline
npm run simulate:live  # same, powered by Sarvam 105B (requires SARVAM_API_KEY)
```

### Deploying the Public Cloudflare Worker Demo

The standalone public demo lives in `cloudflare-demo/worker.js`:

- Deploy `cloudflare-demo/worker.js` as an ES Module Worker on Cloudflare Workers.
- Bind `SARVAM_API_KEY` as an encrypted Worker secret (never in client code or git).
- Optionally bind a KV namespace named `DEMO_ASSETS` to serve `/demo.mp4` (keys `demo.mp4.0`, `demo.mp4.1`, … in order, about 1 MB each) and `/shop-call-excerpt.mp3` (key `shop-call-excerpt.mp3`).

---

## Repository Layout

- `cloudflare-demo/worker.js` — Live public Cloudflare Worker demo (UI + `/api/stt`, `/api/turn`, `/api/tts`, `/api/health`, `/demo`, `/demo.mp4`, `/shop-call-excerpt.mp3`).
- `hosted-agent/instructions.md` — Hosted Sarvam Voice Agents (Samvaad) v7 greeting and instructions.
- `src/sarvam.ts` — Thin client for Saaras v4, Sarvam 105B, and Bulbul v4 Flash.
- `src/agent.ts`, `src/policy.ts`, `src/facts.ts` — Staged conversation engine, deterministic `guardReply` safety checks, and fridge facts.
- `src/outbound.ts`, `scripts/outbound-plan.ts` — Dry-run-by-default Sarvam Instant Outbound adapter (disabled unless explicitly configured and allow-listed).
- `test/` — 35 unit tests covering guardrails, staged flow, and outbound safety gates.
