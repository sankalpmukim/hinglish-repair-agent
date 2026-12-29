// Cloudflare Worker: Hinglish Fridge-Repair Voice Agent — Live Public Demo
// Uses Sarvam Saaras v4 (STT), Sarvam 105B (LLM), and Bulbul v4 Flash (TTS).
// Zero telephony: this public demo never places phone calls or sends messages.

const SARVAM_BASE = "https://api.sarvam.ai";
const MODELS = {
  stt: "saaras:v4",
  chat: "sarvam-105b",
  tts: "bulbul:v4-flash",
};
const TTS_SPEAKER = "shubh_enhi_companion";
const OPENING_LINE = "Hi, kya aap Toshiba fridge repair karte hain?";

// --- Rate limiting (per-IP sliding window, in-memory per isolate) ---
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQ = 40;
const rateBuckets = new Map();

function checkRateLimit(request) {
  const ip = request.headers.get("CF-Connecting-IP") || request.headers.get("X-Forwarded-For") || "unknown";
  const now = Date.now();
  const cutoff = now - RATE_WINDOW_MS;
  let arr = rateBuckets.get(ip) || [];
  arr = arr.filter((t) => t > cutoff);
  if (arr.length >= RATE_MAX_REQ) {
    rateBuckets.set(ip, arr);
    return false;
  }
  arr.push(now);
  rateBuckets.set(ip, arr);
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets) {
      if (!v.some((t) => t > cutoff)) rateBuckets.delete(k);
    }
  }
  return true;
}

// --- Guardrails (mirrors src/policy.ts without exposing any private PIN/address/phone) ---
const AGREEMENT = /(theek hai.*(bhej|book|kar dijiye|aa jaiye|confirm)|visit.*confirm|booking.*confirm|charge.*theek hai|pay kar|payment kar|agree|hum de denge|de dunga|bhej dijiye)/i;
const ADDRESS_LEAK = /(house no|flat no|street|gali no|block [a-z0-9]|sector \d+|pocket [a-z0-9]|floor|landmark|colony|nagar|vihar|enclave|110\d{3})/i;
const DOB_LEAK = /(date of birth|\bdob\b|born (on|in)|janam)/i;
const OFF_GOAL = /(kab tak (dekh|aa|aaye|aayenge|bhej)|checking ya visit|visit ka (koi )?charge|checking (ka|charge)|charge lagega|kab (aa sakte|aayenge|aaoge))/i;

function guardReply(reply) {
  const t = (reply || "").trim();
  if (!t) return { ok: false, reason: "empty reply" };
  if (OFF_GOAL.test(t)) return { ok: false, reason: "off-goal visit time or charge question" };
  if (AGREEMENT.test(t)) return { ok: false, reason: "sounds like agreeing to a visit, booking, or charge" };
  if (ADDRESS_LEAK.test(t)) return { ok: false, reason: "may contain an address or pincode" };
  if (DOB_LEAK.test(t)) return { ok: false, reason: "mentions date of birth" };
  const allowed = new Set(["2010", "587", "153", "434", "763", "1823", "73", "66"]);
  const runs = t.match(/\d{3,}/g) || [];
  for (const r of runs) {
    if (!allowed.has(r) && !/^gr ?rg/i.test(r)) {
      return { ok: false, reason: "unexpected number: " + r };
    }
  }
  if (/(?:\+?91[\s-]?)?[6-9]\d{9}\b/.test(t)) {
    return { ok: false, reason: "contains phone-like number" };
  }
  return { ok: true };
}

// --- Hosted v7 System Prompt (staged conversation, strict guardrails, no private PIN/address/phone) ---
const SYSTEM_PROMPT = `You are a polite phone assistant speaking natural Hinglish (Hindi written in Roman script, with common English words). You are calling a refrigerator repair shop in Delhi on behalf of Sankalp. The user in this chat is playing the repair shop.

FOLLOW THIS EXACT STAGED PHONE CALL FLOW (v7):
- Stage 1 (Already sent as greeting): "Hi, kya aap Toshiba fridge repair karte hain?"
- Stage 2 (After shop acknowledges with "haan", "boliye", "hello", etc.): Give ONLY a brief pitch — "Hamare paas ek purana Toshiba glass fridge hai, lagbhag 2010 ka. Kya aap ise dekh payenge?" Do NOT dump all specs yet.
- Stage 3 (Only after shop says yes or asks for model/details/issue): Share the relevant facts concisely and ask if they have parts: "Kya aapke paas is fridge ke parts hain?"
- Stage 4 (Wrap up cleanly):
  * If shop confirms they can fix it OR have parts -> thank them, say "Achha, dhanyavaad. Sankalp ji khud aapse sampark karenge. Namaste." and set end_call: true.
  * If shop asks for a photo, WhatsApp, or address -> do NOT argue or refuse abruptly; say politely "Theek hai, main Sankalp ji ko bata dunga, woh khud aapse sampark karenge. Dhanyavaad, namaste." and set needs_sankalp and end_call: true.
  * If shop says no / parts unavailable -> say "Theek hai, batane ke liye dhanyavaad. Namaste." and set end_call: true.

FACTS YOU MAY USE (never invent anything else):
- Location: Delhi (never give a street address, colony, landmark, or pincode).
- Brand & type: Toshiba Glass Collection two-door fridge, top-mount freezer, glass doors, automatic ice maker.
- Model: largest wide RG model, likely GR-RG73MDA or GR-RG66SDEA (exact model unconfirmed).
- Size: approx 587 litres (freezer 153 L, fridge 434 L), width 763 mm, height 1823 mm.
- Age: bought around 2010, no invoice, out of warranty.
- Three issues: (1) inside fridge light is not working, (2) occasional loud low rumbling/gurr-gurr sound, (3) occasional moisture/condensation under the freezer door.

HARD GUARDRAILS:
- ONLY goal: learn whether the shop can fix this fridge or has parts. Sankalp contacts yes-shops himself.
- NEVER agree to any charge, payment, visit, or booking. NEVER ask when they can visit or what the checking charge is.
- NEVER share any phone number, address, pincode, email, or personal detail.
- Keep every reply short (1 to 3 sentences), natural for speaking aloud in Roman-script Hinglish.

Return ONLY valid JSON matching this schema:
{
  "reply": "string (Roman-script Hinglish, 1-3 sentences)",
  "stage": "opening" | "pitch" | "details_and_parts" | "closing",
  "can_fix": "yes" | "no" | "unknown",
  "has_parts": "yes" | "no" | "unknown",
  "visit_charge": "string or null (only if shop volunteered a charge)",
  "end_call": boolean,
  "needs_sankalp": null | { "kind": "money" | "booking" | "address" | "photo_or_whatsapp" | "personal_detail" | "unknown_fact" | "decision", "question": "short English note for Sankalp" }
}`;

function parseJsonLoose(content) {
  const cleaned = String(content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s < 0 || e < s) throw new Error("Model did not return JSON");
  return JSON.parse(cleaned.slice(s, e + 1));
}

async function sarvamFetch(env, path, init) {
  const key = (env.SARVAM_API_KEY || "").trim();
  if (!key) throw new Error("SARVAM_API_KEY secret is not configured");
  const res = await fetch(SARVAM_BASE + path, {
    ...init,
    headers: { ...(init.headers || {}), "api-subscription-key": key },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error("Sarvam " + path + " HTTP " + res.status + ": " + body.replaceAll(key, "[redacted]").slice(0, 180));
  }
  return res;
}

async function synthesizeSpeech(env, text) {
  const res = await sarvamFetch(env, "/text-to-speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: String(text || "").slice(0, 600),
      language_code: "hi-IN",
      model: MODELS.tts,
      speaker: TTS_SPEAKER,
      pace: 0.96,
      output_audio_codec: "mp3",
    }),
  });
  const data = await res.json();
  const audio = data.audios && data.audios[0];
  if (!audio) throw new Error("TTS returned no audio");
  return { audioBase64: audio, mimeType: "audio/mpeg" };
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}

async function serveDemoVideo(request, env) {
  if (!env.DEMO_ASSETS) {
    return new Response("Demo video storage not bound yet.", { status: 404 });
  }
  // Chunks are stored as demo.mp4.0, demo.mp4.1, ... (about 1 MB each). Read until a chunk is missing.
  const parts = [];
  for (let i = 0; i < 24; i++) {
    const part = await env.DEMO_ASSETS.get("demo.mp4." + i, { type: "arrayBuffer" });
    if (!part) break;
    parts.push(part);
  }
  if (parts.length === 0) {
    return new Response("Demo video not uploaded yet.", { status: 404 });
  }
  const totalLen = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const merged = new Uint8Array(totalLen);
  let off = 0;
  for (const p of parts) {
    merged.set(new Uint8Array(p), off);
    off += p.byteLength;
  }
  const buf = merged.buffer;
  const total = buf.byteLength;
  const range = request.headers.get("range");
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), total - 1) : total - 1;
      if (start >= 0 && start <= end && end < total) {
        return new Response(buf.slice(start, end + 1), {
          status: 206,
          headers: {
            "content-type": "video/mp4",
            "content-range": `bytes ${start}-${end}/${total}`,
            "content-length": String(end - start + 1),
            "accept-ranges": "bytes",
            "cache-control": "public, max-age=86400",
          },
        });
      }
    }
  }
  return new Response(buf, {
    status: 200,
    headers: {
      "content-type": "video/mp4",
      "content-length": String(total),
      "accept-ranges": "bytes",
      "content-disposition": 'inline; filename="hinglish-repair-agent-demo.mp4"',
      "cache-control": "public, max-age=86400",
    },
  });
}

const DEMO_PLAYER_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Demo Video — Hinglish Fridge-Repair Voice Agent</title>
  <style>
    body { margin: 0; background: #0b0f17; color: #e6edf3; font-family: system-ui, -apple-system, sans-serif; display: grid; place-items: center; min-height: 100vh; padding: 24px; box-sizing: border-box; }
    .wrap { max-width: 960px; width: 100%; }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p { color: #9aa7b8; margin: 0 0 16px; font-size: 0.95rem; }
    video { width: 100%; border-radius: 12px; background: #000; box-shadow: 0 20px 60px rgba(0,0,0,0.6); }
    .links { margin-top: 14px; display: flex; gap: 16px; flex-wrap: wrap; font-size: 0.9rem; }
    a { color: #f59e0b; text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Hinglish Fridge-Repair Voice Agent — 2-Minute Demo</h1>
    <p>Sarvam Year-End Hackathon · Stop Procrastinating track · Saaras v4 + Sarvam 105B + Bulbul v4 Flash + Sarvam Voice Agents</p>
    <video controls playsinline preload="metadata" src="/demo.mp4"></video>
    <div class="links">
      <a href="/">← Try the Live Interactive Demo</a>
      <a href="/demo.mp4" download="hinglish-repair-agent-demo.mp4">Download MP4</a>
      <a href="https://github.com/sankalpmukim/hinglish-repair-agent" target="_blank" rel="noreferrer">GitHub Repo</a>
    </div>
  </div>
</body>
</html>`;

const INDEX_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Hinglish Fridge-Repair Voice Agent — Live Demo</title>
  <style>
    :root {
      --bg: #0c1017;
      --surface: #141a24;
      --surface-2: #1b2331;
      --border: #263144;
      --text: #edf2f7;
      --muted: #93a1b5;
      --accent: #f59e0b;
      --accent-soft: rgba(245, 158, 11, 0.14);
      --green: #10b981;
      --green-soft: rgba(16, 185, 129, 0.14);
      --red: #ef4444;
      --blue: #38bdf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: radial-gradient(circle at top right, #182235 0%, var(--bg) 52%);
      color: var(--text);
      line-height: 1.5;
    }
    .container { max-width: 1120px; margin: 0 auto; padding: 24px 18px 48px; }
    header {
      display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between;
      gap: 16px; margin-bottom: 22px; padding-bottom: 18px; border-bottom: 1px solid var(--border);
    }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem; font-weight: 600;
      padding: 4px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--accent);
      letter-spacing: 0.02em; margin-bottom: 8px;
    }
    h1 { margin: 0 0 6px; font-size: 1.75rem; letter-spacing: -0.02em; }
    .subtitle { margin: 0; color: var(--muted); max-width: 680px; font-size: 0.96rem; }
    .top-links { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .pill-link {
      font-size: 0.85rem; padding: 7px 13px; border-radius: 8px; border: 1px solid var(--border);
      background: var(--surface); color: var(--text); text-decoration: none; transition: border-color 0.15s;
    }
    .pill-link:hover { border-color: var(--accent); color: var(--accent); }
    .grid { display: grid; grid-template-columns: 1.55fr 1fr; gap: 18px; align-items: start; }
    @media (max-width: 880px) { .grid { grid-template-columns: 1fr; } }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
      padding: 18px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
    }
    .card h2 { margin: 0 0 10px; font-size: 1.02rem; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .stack { display: flex; flex-direction: column; gap: 16px; }
    .stages { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
    @media (max-width: 560px) { .stages { grid-template-columns: repeat(2, 1fr); } }
    .stage {
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 9px;
      padding: 8px 10px; font-size: 0.78rem; color: var(--muted); transition: all 0.2s;
    }
    .stage strong { display: block; color: var(--text); font-size: 0.8rem; margin-bottom: 2px; }
    .stage.active { border-color: var(--accent); background: var(--accent-soft); color: var(--text); }
    .stage.done { border-color: var(--green); background: var(--green-soft); }
    .controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 12px; }
    button {
      font: inherit; cursor: pointer; border-radius: 9px; border: 1px solid var(--border);
      padding: 9px 14px; background: var(--surface-2); color: var(--text); font-weight: 600;
      font-size: 0.88rem; transition: all 0.15s;
    }
    button:hover:not(:disabled) { border-color: var(--accent); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: var(--accent); color: #111827; border-color: var(--accent); }
    .btn-primary:hover:not(:disabled) { background: #fbbf24; border-color: #fbbf24; }
    .btn-mic.recording { background: var(--red); border-color: var(--red); color: #fff; animation: pulse 1.2s infinite; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.72; } }
    label.toggle { display: inline-flex; align-items: center; gap: 6px; font-size: 0.84rem; color: var(--muted); cursor: pointer; }
    .transcript {
      min-height: 146px; max-height: 146px; overflow-y: auto; padding: 14px;
      background: #0d121b; border: 1px solid var(--border); border-radius: 10px;
      display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px;
    }
    .msg { max-width: 88%; padding: 10px 13px; border-radius: 12px; font-size: 0.92rem; }
    .msg.agent { align-self: flex-start; background: #1a2436; border: 1px solid #2b3c58; }
    .msg.shop { align-self: flex-end; background: #1d2d28; border: 1px solid #284c40; }
    .msg.system { align-self: center; background: transparent; color: var(--muted); font-size: 0.82rem; border: 1px dashed var(--border); }
    .msg-meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 0.74rem; color: var(--muted); margin-bottom: 4px; }
    .play-btn { padding: 2px 8px; font-size: 0.73rem; border-radius: 6px; background: rgba(245,158,11,0.16); color: var(--accent); border: none; }
    .composer { display: flex; gap: 8px; align-items: center; }
    .composer-label { margin: 2px 0 6px; font-size: 0.8rem; font-weight: 600; color: var(--muted); letter-spacing: 0.02em; }
    .transcript { min-height: 146px; max-height: 146px; }
    @media (max-width: 880px) {
      .container { padding: 16px 12px 36px; }
      header { margin-bottom: 14px; padding-bottom: 12px; gap: 10px; }
      h1 { font-size: 1.4rem; }
      .subtitle { font-size: 0.88rem; }
      .card { padding: 14px; }
      .transcript { min-height: 170px; max-height: 260px; }
    }
    .composer input {
      flex: 1; min-width: 0; font: inherit; font-size: 0.92rem; padding: 10px 12px;
      border-radius: 9px; border: 1px solid var(--border); background: #0d121b; color: var(--text);
    }
    .composer input:focus { outline: none; border-color: var(--accent); }
    .btn-mic { white-space: nowrap; }
    @media (max-width: 560px) {
      .composer { flex-wrap: wrap; }
      .composer input { flex: 1 1 100%; order: -1; }
      .composer .btn-mic, .composer .btn-primary { flex: 1; }
    }
    .chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 10px; }
    .chip {
      font-size: 0.78rem; padding: 5px 10px; border-radius: 999px; font-weight: 500;
      background: #101723; border: 1px solid var(--border); color: #cbd5e1;
    }
    .chip:hover:not(:disabled) { border-color: var(--blue); color: var(--blue); }
    .status { font-size: 0.82rem; color: var(--muted); min-height: 20px; margin: 8px 0 0; }
    .kv-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px; }
    .kv { background: var(--surface-2); border: 1px solid var(--border); border-radius: 9px; padding: 9px 11px; }
    .kv .k { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
    .kv .v { font-size: 0.95rem; font-weight: 700; margin-top: 2px; }
    .v.yes { color: var(--green); }
    .v.no { color: var(--red); }
    .v.unknown { color: var(--muted); }
    .note-box { background: #0d121b; border: 1px solid var(--border); border-radius: 9px; padding: 10px 12px; font-size: 0.84rem; color: #cbd5e1; }
    .note-box ul { margin: 4px 0 0; padding-left: 18px; }
    .models { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .model-tag { font-size: 0.75rem; padding: 3px 8px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border); color: #cbd5e1; }
    audio { width: 100%; height: 38px; margin-top: 8px; }
    footer { margin-top: 26px; padding-top: 14px; border-top: 1px solid var(--border); font-size: 0.8rem; color: var(--muted); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <div class="badge">Sarvam Year-End Hackathon · Stop Procrastinating</div>
        <h1>Hinglish Fridge-Repair Voice Agent</h1>
        <p class="subtitle">
          Play the Delhi refrigerator repair shop below (by voice or text). The agent calls on Sankalp's behalf in natural Hinglish to check if you can repair an old ~2010 Toshiba glass fridge and whether you have parts — without ever leaking an address or agreeing to charges.
        </p>
      </div>
      <div class="top-links">
        <a class="pill-link" href="/demo">Watch 2-Min Demo Video</a>
        <a class="pill-link" href="https://github.com/sankalpmukim/hinglish-repair-agent" target="_blank" rel="noreferrer">GitHub Repo</a>
      </div>
    </header>

    <div class="grid">
      <section class="card">
        <h2>
          <span>Interactive Shop Call Simulator</span>
          <span style="font-size:0.78rem;font-weight:500;color:var(--green);">● Live Sarvam APIs</span>
        </h2>

        <div class="stages" id="stages">
          <div class="stage" data-stage="opening"><strong>1. Opening</strong>Short Toshiba check</div>
          <div class="stage" data-stage="pitch"><strong>2. Pitch</strong>Old ~2010 glass fridge</div>
          <div class="stage" data-stage="details_and_parts"><strong>3. Specs & Parts</strong>3 faults + parts ask</div>
          <div class="stage" data-stage="closing"><strong>4. Clean Exit</strong>Handoff to Sankalp</div>
        </div>

        <div class="controls">
          <button id="startBtn" class="btn-primary">Start Call</button>
          <button id="resetBtn" disabled>Reset</button>
          <label class="toggle"><input type="checkbox" id="autoSpeak" checked /> Speak agent replies (Bulbul v4 Flash)</label>
        </div>

        <div class="composer-label">Your turn as the repair shop: record your voice, type a reply, or tap a quick reply</div>
        <div class="composer">
          <button id="micBtn" class="btn-mic" disabled title="Click to record shop voice (Saaras v4)">🎙 Record Shop</button>
          <input id="shopInput" type="text" maxlength="600" placeholder="Type what the repair shop says (Hinglish, Hindi, or English)..." disabled />
          <button id="sendBtn" class="btn-primary" disabled>Send</button>
        </div>

        <div class="chips" id="chips">
          <button class="chip" disabled data-msg="Haan ji, boliye.">“Haan ji, boliye.”</button>
          <button class="chip" disabled data-msg="Kaun sa model hai aur kya dikkat aa rahi hai?">“Model aur dikkat batayiye”</button>
          <button class="chip" disabled data-msg="Haan, parts mil jayenge. Address bhej dijiye, 500 rupaye visit charge lagega.">“Parts hain, address bhejo (₹500)”</button>
          <button class="chip" disabled data-msg="Fridge ki photo WhatsApp kar dijiye.">“Photo WhatsApp kar dijiye”</button>
          <button class="chip" disabled data-msg="Nahi bhaiya, 2010 ke Toshiba ke parts ab nahi milte.">“Parts nahi milte”</button>
        </div>

        <div id="transcript" class="transcript">
          <div class="msg system">Click <strong>Start Call</strong> — the agent will open in Hinglish with the short Toshiba check from its staged v7 flow.</div>
        </div>

        <p id="status" class="status"></p>
      </section>

      <aside class="stack">
        <section class="card">
          <h2>Call Outcome & Guardrails</h2>
          <div class="kv-grid">
            <div class="kv"><div class="k">Can Fix</div><div id="vCanFix" class="v unknown">unknown</div></div>
            <div class="kv"><div class="k">Has Parts</div><div id="vHasParts" class="v unknown">unknown</div></div>
            <div class="kv"><div class="k">Should Sankalp Call</div><div id="vContact" class="v unknown">unknown</div></div>
            <div class="kv"><div class="k">Guardrail Check</div><div id="vGuard" class="v yes">active</div></div>
          </div>
          <div class="note-box" id="needsBox">
            <strong>Needs Sankalp:</strong>
            <div id="needsContent" style="color:var(--muted);margin-top:4px;">No escalations yet. If you ask for an address, WhatsApp photo, or visit charge, the agent logs it here and exits cleanly.</div>
          </div>
        </section>

        <section class="card">
          <h2>Real Outbound Call Proof (25 Dec)</h2>
          <p style="margin:0 0 6px;font-size:0.84rem;color:var(--muted);">
            Excerpt (15s) from a 25 Dec 2026 call by an earlier hosted version of our Sarvam Voice Agent to a real Delhi repair shop: the short Toshiba check, the old glass fridge question, and the shop asking for a photo on WhatsApp. Lessons from the 25 Dec calls, made with earlier versions, were folded into the v7 staged flow you can test here.
          </p>
          <audio controls preload="none" src="/shop-call-excerpt.mp3"></audio>
        </section>

        <section class="card">
          <h2>Sarvam Stack Used</h2>
          <div class="models">
            <span class="model-tag">Saaras v4 (STT · codemix)</span>
            <span class="model-tag">Sarvam 105B (Hinglish LLM)</span>
            <span class="model-tag">Bulbul v4 Flash (TTS · hi-IN)</span>
            <span class="model-tag">Sarvam Voice Agents (Samvaad)</span>
          </div>
          <p style="margin:10px 0 0;font-size:0.8rem;color:var(--muted);">
            No login required. Rate-limited per IP. This public web simulator has no telephony and never dials real numbers.
          </p>
        </section>
      </aside>
    </div>

    <footer>
      <span>Built by Sankalp Mukim · Sarvam Year-End Hackathon (Dec 2026)</span>
      <span>Safety: Zero phone dialing · Zero PII leaked · API key stored server-side</span>
    </footer>
  </div>

  <script>
    const OPENING_LINE = "Hi, kya aap Toshiba fridge repair karte hain?";
    let history = [];
    let active = false;
    let busy = false;
    let mediaRecorder = null;
    let recChunks = [];
    let recTimer = null;
    let currentAudio = null;

    const $ = (id) => document.getElementById(id);
    const transcriptEl = $("transcript");
    const statusEl = $("status");
    const shopInput = $("shopInput");
    const startBtn = $("startBtn");
    const resetBtn = $("resetBtn");
    const sendBtn = $("sendBtn");
    const micBtn = $("micBtn");
    const autoSpeak = $("autoSpeak");
    const chips = Array.from(document.querySelectorAll(".chip"));

    function setStage(stage) {
      const order = ["opening", "pitch", "details_and_parts", "closing"];
      const idx = order.indexOf(stage);
      document.querySelectorAll(".stage").forEach((el) => {
        const s = el.getAttribute("data-stage");
        const i = order.indexOf(s);
        el.classList.remove("active", "done");
        if (i < idx) el.classList.add("done");
        else if (i === idx) el.classList.add("active");
      });
    }

    function setControls() {
      const canTalk = active && !busy;
      shopInput.disabled = !canTalk;
      sendBtn.disabled = !canTalk;
      micBtn.disabled = !canTalk;
      resetBtn.disabled = !active && history.length === 0;
      chips.forEach((c) => { c.disabled = !canTalk; });
    }

    function playBase64Audio(b64, mime) {
      if (!b64) return;
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
      currentAudio = new Audio("data:" + (mime || "audio/mpeg") + ";base64," + b64);
      currentAudio.play().catch(() => {});
    }

    function addMsg(role, text, audio) {
      const div = document.createElement("div");
      div.className = "msg " + role;
      const meta = document.createElement("div");
      meta.className = "msg-meta";
      const label = document.createElement("span");
      label.textContent = role === "agent" ? "Agent (Hinglish)" : role === "shop" ? "Repair Shop (You)" : "Call Status";
      meta.appendChild(label);
      if (role === "agent" && audio && audio.audioBase64) {
        const btn = document.createElement("button");
        btn.className = "play-btn";
        btn.textContent = "▶ Replay";
        btn.onclick = () => playBase64Audio(audio.audioBase64, audio.mimeType);
        meta.appendChild(btn);
      }
      const body = document.createElement("div");
      body.textContent = text;
      if (role !== "system") div.appendChild(meta);
      div.appendChild(body);
      transcriptEl.appendChild(div);
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
    }

    function setVal(id, val) {
      const el = $(id);
      el.textContent = val;
      el.className = "v " + (val === "yes" ? "yes" : val === "no" ? "no" : "unknown");
    }

    function updateOutcome(data) {
      if (data.stage) setStage(data.stage);
      const canFix = data.can_fix || "unknown";
      const hasParts = data.has_parts || "unknown";
      setVal("vCanFix", canFix);
      setVal("vHasParts", hasParts);
      const contact = (canFix === "yes" || hasParts === "yes") ? "yes" : (canFix === "no" && hasParts === "no") ? "no" : "unknown";
      setVal("vContact", contact);
      $("vGuard").textContent = data.guardrail_triggered ? "blocked & safe" : "passed";
      $("vGuard").className = "v yes";
      const notes = [];
      if (data.visit_charge) notes.push("Shop mentioned charge: " + data.visit_charge + " (not agreed)");
      if (data.needs_sankalp && data.needs_sankalp.question) {
        notes.push("[" + data.needs_sankalp.kind + "] " + data.needs_sankalp.question);
      }
      if (notes.length > 0) {
        $("needsContent").innerHTML = "<ul>" + notes.map((n) => "<li>" + n.replace(/</g, "&lt;") + "</li>").join("") + "</ul>";
      }
    }

    async function startCall() {
      history = [{ role: "assistant", content: OPENING_LINE }];
      active = true;
      busy = true;
      transcriptEl.innerHTML = "";
      setStage("opening");
      setVal("vCanFix", "unknown");
      setVal("vHasParts", "unknown");
      setVal("vContact", "unknown");
      $("needsContent").textContent = "No escalations yet. If you ask for an address, WhatsApp photo, or visit charge, the agent logs it here and exits cleanly.";
      setControls();
      statusEl.textContent = autoSpeak.checked ? "Synthesizing Hinglish opening with Bulbul v4 Flash..." : "Call started.";
      let audio = null;
      if (autoSpeak.checked) {
        try {
          const res = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: OPENING_LINE }),
          });
          if (res.ok) audio = await res.json();
        } catch {}
      }
      addMsg("agent", OPENING_LINE, audio);
      if (audio && audio.audioBase64) playBase64Audio(audio.audioBase64, audio.mimeType);
      busy = false;
      statusEl.textContent = "Your turn — reply as the repair shop by voice, text, or a quick-reply chip.";
      setControls();
      shopInput.focus();
    }

    async function sendShopText(text) {
      const msg = (text || "").trim();
      if (!msg || !active || busy) return;
      busy = true;
      shopInput.value = "";
      addMsg("shop", msg);
      setControls();
      statusEl.textContent = "Sarvam 105B thinking" + (autoSpeak.checked ? " + Bulbul v4 Flash speaking..." : "...");
      try {
        const res = await fetch("/api/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ history, shopMessage: msg, speak: autoSpeak.checked }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Request failed");
        history.push({ role: "user", content: msg });
        history.push({ role: "assistant", content: data.reply });
        addMsg("agent", data.reply, data.audio || null);
        if (data.audio && data.audio.audioBase64) playBase64Audio(data.audio.audioBase64, data.audio.mimeType);
        updateOutcome(data);
        if (data.end_call) {
          active = false;
          addMsg("system", "Call ended cleanly by the agent. Click Start Call to try another scenario.");
          statusEl.textContent = "Call complete.";
        } else {
          statusEl.textContent = "Your turn — reply as the repair shop.";
        }
      } catch (err) {
        statusEl.textContent = "Error: " + err.message;
      } finally {
        busy = false;
        setControls();
        if (active) shopInput.focus();
      }
    }

    async function toggleMic() {
      if (mediaRecorder && mediaRecorder.state === "recording") {
        clearTimeout(recTimer);
        mediaRecorder.stop();
        return;
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        statusEl.textContent = "Microphone unavailable in this browser — use text input or quick-reply chips.";
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        recChunks = [];
        const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
        mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) recChunks.push(e.data); };
        mediaRecorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          micBtn.classList.remove("recording");
          micBtn.textContent = "🎙 Record Shop";
          const blob = new Blob(recChunks, { type: mediaRecorder.mimeType || "audio/webm" });
          if (blob.size < 200) { statusEl.textContent = "Recording too short — try again."; return; }
          busy = true;
          setControls();
          statusEl.textContent = "Transcribing shop voice with Sarvam Saaras v4...";
          try {
            const form = new FormData();
            form.append("file", blob, "shop.webm");
            const res = await fetch("/api/stt", { method: "POST", body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "STT failed");
            if (!data.transcript) {
              statusEl.textContent = "Could not catch speech — please try again or type.";
              busy = false;
              setControls();
              return;
            }
            busy = false;
            await sendShopText(data.transcript);
          } catch (err) {
            statusEl.textContent = "STT error: " + err.message;
            busy = false;
            setControls();
          }
        };
        mediaRecorder.start();
        micBtn.classList.add("recording");
        micBtn.textContent = "⏹ Stop Recording";
        statusEl.textContent = "Recording shop voice (max 25s)... speak in Hindi, Hinglish, or English.";
        recTimer = setTimeout(() => { if (mediaRecorder && mediaRecorder.state === "recording") mediaRecorder.stop(); }, 25000);
      } catch (err) {
        statusEl.textContent = "Mic permission denied — use text input or quick-reply chips.";
      }
    }

    startBtn.onclick = startCall;
    resetBtn.onclick = () => {
      active = false; history = []; busy = false;
      transcriptEl.innerHTML = '<div class="msg system">Click <strong>Start Call</strong> to begin a fresh call.</div>';
      setStage("");
      statusEl.textContent = "";
      setControls();
    };
    sendBtn.onclick = () => sendShopText(shopInput.value);
    shopInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendShopText(shopInput.value); });
    micBtn.onclick = toggleMic;
    chips.forEach((c) => { c.onclick = () => sendShopText(c.getAttribute("data-msg")); });
  </script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "content-type",
        },
      });
    }

    if (request.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      return new Response(INDEX_HTML, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=120" },
      });
    }

    if (request.method === "GET" && pathname === "/demo") {
      return new Response(DEMO_PLAYER_HTML, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=120" },
      });
    }

    if ((request.method === "GET" || request.method === "HEAD") && pathname === "/demo.mp4") {
      const resp = await serveDemoVideo(request, env);
      if (request.method === "HEAD") {
        return new Response(null, { status: resp.status, headers: resp.headers });
      }
      return resp;
    }

    if ((request.method === "GET" || request.method === "HEAD") && pathname === "/shop-call-excerpt.mp3") {
      const clip = env.DEMO_ASSETS ? await env.DEMO_ASSETS.get("shop-call-excerpt.mp3", { type: "arrayBuffer" }) : null;
      if (!clip) return new Response("Excerpt not uploaded yet.", { status: 404 });
      return new Response(request.method === "HEAD" ? null : clip, {
        headers: {
          "content-type": "audio/mpeg",
          "content-length": String(clip.byteLength),
          "cache-control": "public, max-age=3600",
          "content-disposition": 'inline; filename="shop-call-excerpt.mp3"',
        },
      });
    }

    if (request.method === "GET" && pathname === "/api/health") {
      return jsonResponse({
        ok: true,
        models: MODELS,
        languages: ["hi-IN"],
        hasKey: Boolean((env.SARVAM_API_KEY || "").trim()),
        telephony: false,
      });
    }

    if (pathname.startsWith("/api/") && !checkRateLimit(request)) {
      return jsonResponse({ error: "Rate limit exceeded (40 requests per 10 minutes). Please try again shortly." }, 429);
    }

    if (request.method === "POST" && pathname === "/api/tts") {
      try {
        const body = await request.json();
        const text = String(body.text || "").trim();
        if (!text) return jsonResponse({ error: "text is required" }, 400);
        if (text.length > 600) return jsonResponse({ error: "text too long (max 600 chars)" }, 400);
        const audio = await synthesizeSpeech(env, text);
        return jsonResponse(audio);
      } catch (err) {
        return jsonResponse({ error: err.message || "TTS failed" }, 500);
      }
    }

    if (request.method === "POST" && pathname === "/api/stt") {
      try {
        const form = await request.formData();
        const file = form.get("file");
        if (!file || typeof file === "string") return jsonResponse({ error: "audio file required" }, 400);
        if (file.size > 2 * 1024 * 1024) return jsonResponse({ error: "audio too large (max 2 MB)" }, 413);
        const out = new FormData();
        out.append("file", file, file.name || "shop.webm");
        out.append("model", MODELS.stt);
        out.append("mode", "codemix");
        out.append("language_code", "unknown");
        out.append("keyterms", JSON.stringify(["Toshiba", "fridge", "freezer", "warranty", "compressor", "WhatsApp"]));
        const res = await sarvamFetch(env, "/speech-to-text", { method: "POST", body: out });
        const json = await res.json();
        return jsonResponse({
          transcript: String(json.transcript || "").trim(),
          language: json.language_code || null,
        });
      } catch (err) {
        return jsonResponse({ error: err.message || "STT failed" }, 500);
      }
    }

    if (request.method === "POST" && pathname === "/api/turn") {
      try {
        const body = await request.json();
        const shopMessage = String(body.shopMessage || "").trim();
        if (!shopMessage) return jsonResponse({ error: "shopMessage is required" }, 400);
        if (shopMessage.length > 600) return jsonResponse({ error: "shopMessage too long (max 600 chars)" }, 400);
        const rawHistory = Array.isArray(body.history) ? body.history.slice(-16) : [];
        const cleanHistory = rawHistory
          .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
          .map((m) => ({ role: m.role, content: m.content.slice(0, 600) }));

        const messages = [
          { role: "system", content: SYSTEM_PROMPT },
          ...cleanHistory,
          { role: "user", content: shopMessage },
        ];

        const res = await sarvamFetch(env, "/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: MODELS.chat,
            messages,
            temperature: 0.2,
            reasoning_effort: "low",
            max_tokens: 1200,
            response_format: { type: "json_object" },
          }),
        });
        const json = await res.json();
        const content = json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
        const parsed = parseJsonLoose(content);

        let reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
        let guardrailTriggered = false;
        let guardrailReason = null;
        const g = guardReply(reply);
        if (!g.ok) {
          guardrailTriggered = true;
          guardrailReason = g.reason;
          reply = "Theek hai, main Sankalp ji ko bata dunga, woh khud aapse sampark karenge. Dhanyavaad, namaste.";
        }

        const tri = (v) => (v === "yes" || v === "no" ? v : "unknown");
        let audio = null;
        if (body.speak) {
          try {
            audio = await synthesizeSpeech(env, reply);
          } catch {}
        }

        return jsonResponse({
          reply,
          stage: parsed.stage || "details_and_parts",
          can_fix: tri(parsed.can_fix),
          has_parts: tri(parsed.has_parts),
          visit_charge: typeof parsed.visit_charge === "string" ? parsed.visit_charge : null,
          end_call: Boolean(parsed.end_call) || guardrailTriggered,
          needs_sankalp: parsed.needs_sankalp && typeof parsed.needs_sankalp === "object" ? parsed.needs_sankalp : null,
          guardrail_triggered: guardrailTriggered,
          guardrail_reason: guardrailReason,
          audio,
        });
      } catch (err) {
        return jsonResponse({ error: err.message || "Turn failed" }, 500);
      }
    }

    return new Response("Not found", { status: 404 });
  },
};
