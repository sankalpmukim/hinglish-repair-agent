# Hinglish fridge-repair voice agent

Sarvam Year-End Hackathon, **Stop Procrastinating** track: "Build an agent that gets everyday tasks done for you."

A local web app where a person plays a refrigerator repair shop (by voice or by typing), and an agent answers in spoken Hinglish on behalf of Sankalp about his Toshiba fridge. It explains the fridge and its three problems, asks whether the shop can service a fridge from around 2010 that is out of warranty, notes what the shop says, and stops to ask Sankalp whenever the shop wants money, a booking, or a personal detail.

**This app cannot place phone calls, send messages, or contact any shop.** It has no telephony. The shop side is always a person at the keyboard or microphone, or a scripted conversation.

## Setup

Needs Node 22.6 or newer (developed on Node 24). No runtime dependencies.

```bash
git clone https://github.com/sankalpmukim/hinglish-repair-agent.git
cd hinglish-repair-agent
npm install          # only dev tools: typescript and @types/node
npm start            # http://127.0.0.1:8787
```

Open http://127.0.0.1:8787 in a browser.

### Sarvam key (optional)

Without a key the app runs in **offline mode**: replies come from a rule-based Hinglish brain, text input and scripted conversations work, and the microphone button is disabled.

With a key, live Sarvam calls turn on automatically:

```bash
cp .env.example .env
# put the key in .env as SARVAM_API_KEY=...   (or: export SARVAM_API_KEY=...)
npm start
```

The key is read on the server only, sent only in the `api-subscription-key` header, and never logged or sent to the browser. `.env` is gitignored.

## Using it

- **Start conversation**: the agent opens in Hinglish, saying it is calling on behalf of Sankalp, describing the Toshiba fridge and the three problems, and asking if the shop services a fridge this old.
- **Type** what the shop says and press Send. This is text-only mode and works with or without a key.
- **Record shop**: click to record, click again to stop (max 30 seconds, the limit of the Saaras REST API). Needs a key and a microphone.
- **Needs Sankalp** panel: each open question for Sankalp. He can type an answer and press Relay; it is added to the transcript as his words and spoken.
- **Outcome summary**: whether the shop can help, any charge quoted, availability mentioned, and open questions.
- **Download transcript**: plain-text transcript plus summary. Every session is also saved under `data/sessions/` as `.json` and `.txt`.
- **Scripted shop conversations**: six canned shop dialogues that run end to end with one click.
- **Repair leads**: the list of shops found online, shown for reference only. There are no call buttons.

## Commands

```bash
npm test               # unit tests for policy, escalation, guard, summary
npm run simulate       # run all scripted conversations offline and check expectations
npm run simulate:live  # same, with Sarvam 105B answering (needs SARVAM_API_KEY)
npm run typecheck
```

## Sarvam products used

| Product | Model | Endpoint | Use |
| --- | --- | --- | --- |
| Saaras speech to text | `saaras:v4` | `POST https://api.sarvam.ai/speech-to-text` (multipart, `mode=codemix`, keyterms) | Turns the shop's recorded voice into text |
| Sarvam 105B | `sarvam-105b` | `POST https://api.sarvam.ai/v1/chat/completions` (JSON response) | Writes the agent's Hinglish reply and reports outcome fields |
| Bulbul text to speech | `bulbul:v4-flash` | `POST https://api.sarvam.ai/text-to-speech` (speaker `shubh_enhi_companion`, `hi-IN`, WAV) | Speaks the agent's replies |

Calls use plain `fetch`, not the SDK. If a live call fails, the turn falls back to the offline reply and the failure is recorded on the session.

## How a turn is handled

1. The shop's words are recorded (typed, transcribed by Saaras, or scripted).
2. A **deterministic policy check** (`src/policy.ts`) looks for charges or payment, booking or visit requests, address requests, personal details (date of birth, ID, emergency contact) and contact details (phone, WhatsApp, email). If any match, the agent gives a holding reply ("Main Sankalp ji se poochh kar bataunga"), raises a **Needs Sankalp** item, and the language model is not asked.
3. Otherwise, if a key is set, Sarvam 105B writes the reply from a system prompt with the allowed fridge facts and the same rules. Without a key, the rule-based brain answers known questions (model, age, warranty, invoice, capacity, problems, pincode).
4. An **output guard** checks every reply before it is spoken. A reply that sounds like agreeing to a visit, booking, charge or payment, that mentions an address, or that contains a phone number or other unexpected number, is replaced by the safe rule-based reply.
5. A question the rules don't recognise and that isn't a known fact becomes a Needs Sankalp item rather than a guessed answer (offline mode).
6. The outcome (can help: yes / no / maybe, charge quoted, availability) and the transcript are updated and saved.

## Safety rules

- Never agrees to money, a paid visit, a charge, or a booking. These become a question for Sankalp.
- Never shares date of birth, home address, ID, or emergency contact. The pincode 110092 is the only location it gives. No street address is stored in the project.
- Does not invent facts it doesn't have.
- Places no calls and contacts no one. The leads list is display only.
- The key is never printed or written into the project.

Known limits: the policy check is keyword-based, so unusual phrasing from a shop may not be caught by step 2; the output guard in step 4 is the backstop, and it is also pattern-based. When Sankalp relays an answer, his words are spoken as written, because that is his own decision. Voice turns are push-to-talk, not full-duplex.

## Fridge facts the agent may use

Toshiba Glass Collection, two-door, freezer on top, largest/wider RG model, either GR-RG73MDA or GR-RG66SDEA (exact model not confirmed). About 587 litres (freezer 153 L, refrigerator 434 L), about 763 mm wide and 1823 mm tall, glass doors, automatic ice maker. Bought around 2010, no invoice, out of warranty. Delhi, pincode 110092.

Problems: the inside light is broken; sometimes a loud low-pitched whirring noise; sometimes moisture or dew at the bottom of the freezer door.

Background: on 25 Dec 2026 the referred shop said it had nothing for a fridge this old, so the key question is whether a shop can service a fridge this old.

## Outbound phone calls (planned, disabled)

The app still cannot place a call from its UI. `src/outbound.ts` adds the smallest adapter for Sarvam Voice Agents **Instant Outbound**, and it is a dry run unless every safety gate is opened.

Documented request ([Create outbound call](https://docs.sarvam.ai/api-reference/instant-outbound/create)):

```
POST https://apps.sarvam.ai/api/outbounds/v1/orgs/{org_id}/workspaces/{workspace_id}/outbounds
X-API-Key: <workspace API key>
Content-Type: application/json

{
  "app_config": {
    "app_id": "<hosted agent id>",
    "app_version": 1,
    "connection_config": { "connection_id": "<connection id>", "agent_phone_number": "+91..." }
  },
  "user_config": { "user_phone_number": "+91..." }
}
```

The response is `{ "attempt_id": "..." }`. `webhook_config` is optional: if you pass a URL, Sarvam posts the outcome (`connected`, `no_answer`, `busy`, `failed`, plus the transcript) after the attempt ends ([webhook payload](https://docs.sarvam.ai/api-reference/instant-outbound/webhook-payload)). A public webhook is not required to place the call. Without one, the outcome can be read later from the analytics API (`GET https://apps.sarvam.ai/api/analytics/v1/{org_id}/{workspace_id}/{app_id}/attempts`, then the transcript by `interaction_id`).

**Architecture gap.** Instant Outbound tells a voice agent hosted on Sarvam (`app_id`) to dial. Sarvam runs speech recognition, the model and speech synthesis for that call. The phone audio never reaches this app's `handleShopTurn`, so the deterministic policy and output guard here do not run on a phone call. To keep the limits (never agree to a charge or booking, never share the address or personal details, pincode 110092 only), the same rules have to be written into the hosted agent's instructions, and checked with Sarvam's agent tests, before any real call. The adapter sends no `agent_variables`, so it attaches no fridge, address or personal data to the call.

A rented Sarvam number needs no provider credentials ([Rent from Sarvam](https://docs.sarvam.ai/voice-agents/deploy/telephony/rent-from-sarvam)). The connection shows up as "Sarvam Vobiz". Its `connection_id` has to be copied from the dashboard; the docs do not show where.

Preview the request without calling anyone:

```bash
npm run outbound:plan -- 7678147010
```

A live request is sent only when all of these are true: `OUTBOUND_CALLS_ENABLED=true`, the caller passes `confirm: true`, the destination is listed in `OUTBOUND_ALLOWED_NUMBERS`, and the key plus `SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, `SARVAM_AGENT_APP_ID`, `SARVAM_AGENT_APP_VERSION`, `SARVAM_CONNECTION_ID` and `SARVAM_AGENT_PHONE_NUMBER` are set. Nothing in the web app calls this path. See `.env.example`.
