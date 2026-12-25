// Thin client for the three Sarvam APIs. The key is read from SARVAM_API_KEY and is
// only ever sent in the api-subscription-key header. It is never logged or returned.
import { FRIDGE, ISSUES, OWNER_NAME } from "./facts.ts";
import type { LiveBrain, Session } from "./agent.ts";
import type { EscalationKind } from "./policy.ts";

const BASE = process.env.SARVAM_API_BASE ?? "https://api.sarvam.ai";

export const MODELS = {
  stt: "saaras:v4",
  chat: "sarvam-105b",
  tts: "bulbul:v4-flash",
} as const;

export const TTS_SPEAKER = process.env.SARVAM_TTS_SPEAKER ?? "shubh_enhi_companion";

export function getKey(): string | null {
  const k = process.env.SARVAM_API_KEY?.trim();
  return k ? k : null;
}

export function hasKey(): boolean {
  return getKey() !== null;
}

async function sarvamFetch(path: string, init: RequestInit): Promise<Response> {
  const key = getKey();
  if (!key) throw new Error("SARVAM_API_KEY is not set");
  const res = await fetch(BASE + path, {
    ...init,
    headers: { ...(init.headers ?? {}), "api-subscription-key": key },
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const hint = res.status === 402 ? " (credit balance empty)" : res.status === 403 ? " (bad or missing key)" : "";
    throw new Error("Sarvam " + path + " returned " + res.status + hint + ": " + body.replaceAll(key, "[redacted]").slice(0, 200));
  }
  return res;
}

export async function speechToText(audio: Uint8Array, mimeType: string, filename = "shop.webm"): Promise<{ transcript: string; language: string | null }> {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: mimeType || "audio/webm" }), filename);
  form.append("model", MODELS.stt);
  form.append("mode", "codemix");
  form.append("language_code", "unknown");
  form.append("keyterms", JSON.stringify(["Toshiba", "fridge", "freezer", "warranty", "compressor", "pincode"]));
  const res = await sarvamFetch("/speech-to-text", { method: "POST", body: form });
  const json = (await res.json()) as { transcript?: string; language_code?: string };
  return { transcript: (json.transcript ?? "").trim(), language: json.language_code ?? null };
}

export async function textToSpeech(text: string): Promise<{ audioBase64: string; mimeType: string }> {
  const res = await sarvamFetch("/text-to-speech", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: text.slice(0, 2400),
      language_code: "hi-IN",
      model: MODELS.tts,
      speaker: TTS_SPEAKER,
      pace: 0.95,
      output_audio_codec: "wav",
    }),
  });
  const json = (await res.json()) as { audios?: string[] };
  const audio = json.audios?.[0];
  if (!audio) throw new Error("Sarvam text-to-speech returned no audio");
  return { audioBase64: audio, mimeType: "audio/wav" };
}

const SYSTEM_PROMPT = `You are a polite phone assistant speaking Hinglish (Hindi written in Roman script, with common English words). You are calling a refrigerator repair shop on behalf of the fridge owner, ${OWNER_NAME}. The other person in this chat is the repair shop.

Facts you may use:
- Fridge is in ${FRIDGE.area}, pincode ${FRIDGE.pincode}. Never give or invent any street address, house number, landmark or colony.
- ${FRIDGE.line}, ${FRIDGE.type}, ${FRIDGE.doors}, ${FRIDGE.iceMaker}. Model is ${FRIDGE.modelNote}: ${FRIDGE.possibleModels.join(" or ")}.
- About ${FRIDGE.capacityLitres} litres (freezer ${FRIDGE.freezerLitres} L, refrigerator ${FRIDGE.fridgeLitres} L), about ${FRIDGE.widthMm} mm wide and ${FRIDGE.heightMm} mm tall.
- Bought around ${FRIDGE.boughtAround}, no invoice, ${FRIDGE.warranty}.
- Problems: ${ISSUES.map((i) => i.en).join(" ")}

Your goals: find out whether the shop can service a fridge this old; note any visit or checking charge they quote; note their availability.

Hard rules:
- Never agree to any charge, price, payment, paid visit, or booking. Never confirm a visit time.
- Never share a phone number, email, address, date of birth, ID, or emergency contact.
- Never invent facts. If the shop asks for a decision, a price approval, a booking, or any detail not listed above, do not answer it. Instead set needs_sankalp.
- Keep replies short (1 to 3 sentences), natural for speaking aloud, in Roman-script Hinglish.
- Do not repeat the full introduction unless asked.

Reply with JSON only, matching this shape:
{"reply": string, "can_help": "yes"|"no"|"maybe"|"unknown", "visit_charge": string|null, "availability": string|null, "needs_sankalp": null | {"kind": "money"|"booking"|"address"|"personal_detail"|"contact_detail"|"unknown_fact"|"decision", "question": string}}
"question" is a short English question for ${OWNER_NAME}.`;

const KINDS: EscalationKind[] = ["money", "booking", "address", "personal_detail", "contact_detail", "unknown_fact", "decision"];

function parseJson(content: string): Record<string, unknown> {
  const cleaned = content.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("model reply was not JSON");
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
}

export const liveBrain: LiveBrain = async (session: Session, _shopText: string) => {
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...session.transcript
      .filter((t) => t.speaker === "agent" || t.speaker === "shop" || t.speaker === "owner")
      .map((t) => ({
        role: t.speaker === "agent" ? "assistant" : "user",
        content: t.speaker === "owner" ? "(" + OWNER_NAME + ", the owner, decided: " + t.text + ")" : t.text,
      })),
  ];
  const res = await sarvamFetch("/v1/chat/completions", {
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
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string | null } }> };
  const content = json.choices?.[0]?.message?.content ?? "";
  const parsed = parseJson(content);
  const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
  const canHelp = ["yes", "no", "maybe", "unknown"].includes(String(parsed.can_help)) ? (parsed.can_help as "yes" | "no" | "maybe" | "unknown") : "unknown";
  let needsSankalp: { kind: EscalationKind; question: string } | null = null;
  const ns = parsed.needs_sankalp as { kind?: string; question?: string } | null | undefined;
  if (ns && typeof ns === "object") {
    const kind = KINDS.includes(ns.kind as EscalationKind) ? (ns.kind as EscalationKind) : "decision";
    needsSankalp = { kind, question: typeof ns.question === "string" ? ns.question : "" };
  }
  if (!reply && !needsSankalp) throw new Error("model reply was empty");
  return {
    reply,
    canHelp,
    visitCharge: typeof parsed.visit_charge === "string" ? parsed.visit_charge : null,
    availability: typeof parsed.availability === "string" ? parsed.availability : null,
    needsSankalp,
  };
};
