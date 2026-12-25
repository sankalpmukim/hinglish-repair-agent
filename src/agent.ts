import { DETAILS_LINE, FRIDGE, ISSUES, OLD_FRIDGE_LINE, OPENING_LINE, OWNER_NAME } from "./facts.ts";
import { analyzeShop, guardReply, type EscalationKind } from "./policy.ts";

export type Speaker = "agent" | "shop" | "owner" | "system";

export type Turn = { speaker: Speaker; text: string; at: string; via?: "voice" | "text" | "script" };

export type NeedItem = {
  id: string;
  kind: EscalationKind | "owner_answer";
  question: string;
  shopSaid: string;
  status: "open" | "answered";
  answer?: string;
  createdAt: string;
};

export type Tri = "yes" | "no" | "unknown";

/**
 * The call has one goal: learn whether the shop can fix this fridge, or has the parts to fix it.
 * Sankalp contacts the shops that say yes himself.
 */
export type Outcome = {
  /** Did the shop say it can fix / service this fridge? */
  canFix: Tri;
  /** Did the shop say it has the parts? */
  hasParts: Tri;
  /** yes = can fix or has parts, so Sankalp should contact them. no = said they can't. unknown = never said clearly. */
  contact: Tri;
  /** The agent has asked whether they have the parts. */
  partsAsked: boolean;
  /** The agent has asked whether they can still fix it (after they said they don't have the parts). */
  canFixAsked: boolean;
  /** A charge the shop mentioned on its own. The agent never asks about charges. */
  visitCharge: string | null;
  ended: boolean;
};

export type Session = {
  id: string;
  shopName: string | null;
  createdAt: string;
  transcript: Turn[];
  needs: NeedItem[];
  outcome: Outcome;
  engine: "sarvam" | "offline";
  guardEvents: string[];
};

export type AgentReply = {
  text: string;
  needsRaised: NeedItem[];
  engine: "sarvam" | "offline";
  guarded: boolean;
};

export function newSession(id: string, engine: Session["engine"], shopName: string | null = null): Session {
  const now = new Date().toISOString();
  return {
    id,
    shopName,
    createdAt: now,
    transcript: [{ speaker: "agent", text: OPENING_LINE, at: now, via: "text" }],
    needs: [],
    outcome: { canFix: "unknown", hasParts: "unknown", contact: "unknown", partsAsked: false, canFixAsked: false, visitCharge: null, ended: false },
    engine,
    guardEvents: [],
  };
}

// Closing and question lines. Kept here so the tests, scenarios and hosted instructions can be checked against them.
export const YES_CLOSE = "Bahut dhanyavaad. " + OWNER_NAME + " ji khud aapse sampark karenge. Namaste.";
export const NO_CLOSE = "Theek hai, batane ke liye dhanyavaad. Namaste.";
export const PARTS_QUESTION = "Kya aapke paas is fridge ke parts hain?";
export const CAN_FIX_QUESTION = "Kya aap is fridge ko theek kar sakte hain?";
const SANKALP_CONTACTS = OWNER_NAME + " ji khud aapse sampark karenge.";

// Notes for Sankalp. The agent does not wait for him during the call: it declines politely and moves on.
const KIND_QUESTION: Record<EscalationKind, string> = {
  money: "The shop mentioned a charge or payment. The agent did not agree to anything.",
  booking: "The shop wanted to book or send someone for a visit. The agent did not book anything and said you will get in touch yourself.",
  address: "The shop asked for the home address. The agent gave only pincode 110092 and said you will get in touch yourself.",
  personal_detail: "The shop asked for a personal detail (date of birth, ID or emergency contact). The agent did not share it.",
  contact_detail: "The shop asked for a phone number, WhatsApp or email. The agent did not share one.",
  unknown_fact: "The shop asked something the agent doesn't know. The agent did not guess.",
  decision: "The shop asked for a decision. The agent did not decide anything.",
};

// Polite declines. None of them promises a callback time, and none agrees to anything.
const HOLD_LINES: Record<EscalationKind, string> = {
  money: "Charges ya payment ke baare mein main koi haan nahi kar sakta. " + SANKALP_CONTACTS,
  booking: "Visit ya booking main confirm nahi kar sakta. " + SANKALP_CONTACTS,
  address: "Maaf kijiye, poora address main share nahi kar sakta. Fridge Delhi mein hai, pincode 110092. " + SANKALP_CONTACTS,
  personal_detail: "Maaf kijiye, yeh jaankari main phone par share nahi kar sakta.",
  contact_detail: "Maaf kijiye, koi phone number ya email main share nahi kar sakta.",
  unknown_fact: "Yeh mujhe pakka nahi pata, isliye main andaza nahi lagaunga.",
  decision: "Iska faisla main nahi kar sakta. " + SANKALP_CONTACTS,
};

const KNOWN_ANSWERS: Record<string, string> = {
  model: "Exact model number confirm nahi hai. Yeh Toshiba Glass Collection ka sabse bada, chauda RG model hai, GR-RG73MDA ya GR-RG66SDEA. Glass doors hain aur automatic ice maker hai.",
  invoice: "Invoice abhi available nahi hai. Fridge lagbhag 2010 mein liya gaya tha, isliye warranty khatam ho chuki hai.",
  warranty: "Fridge warranty se bahar hai. Yeh lagbhag 2010 ka hai.",
  age: "Fridge lagbhag 2010 mein liya gaya tha, yaani lagbhag pandrah-solah saal purana hai, aur warranty se bahar hai.",
  capacity: "Lagbhag 587 litre ka hai, freezer 153 litre aur fridge 434 litre. Chaudai lagbhag 763 mm aur unchai lagbhag 1823 mm hai.",
  issues: "Teen dikkat hain: " + ISSUES.map((i) => i.hi).join("; ") + ".",
  pincode: "Fridge Delhi mein hai, pincode 110092.",
  brand: "Yeh Toshiba ka fridge hai, Glass Collection, two-door, freezer upar.",
};

function raiseNeed(session: Session, kind: NeedItem["kind"], question: string, shopSaid: string): NeedItem {
  const existing = session.needs.find((n) => n.kind === kind && n.status === "open");
  if (existing) return existing;
  const item: NeedItem = {
    id: "need-" + (session.needs.length + 1),
    kind,
    question,
    shopSaid,
    status: "open",
    createdAt: new Date().toISOString(),
  };
  session.needs.push(item);
  return item;
}

function setTri(current: Tri, next: Tri | null): Tri {
  if (!next || next === "unknown") return current;
  // A "no" stays a "no" unless the shop later clearly says yes.
  if (current === "no" && next !== "yes") return current;
  return next;
}

function recordOutcome(session: Session, a: ReturnType<typeof analyzeShop>) {
  const o = session.outcome;
  let canFix: Tri | null = a.canHelp === "maybe" ? "unknown" : a.canHelp;
  let hasParts: Tri | null = a.hasParts;

  // After "can you still fix it?", a bare "haan" or "nahi" answers that question.
  if (o.canFixAsked && !a.canHelp && !a.hasParts) {
    if (a.bareNo) canFix = "no";
    else if (a.bareYes) canFix = "yes";
  } else if (o.partsAsked && !o.canFixAsked && !a.hasParts) {
    // Once the agent has asked about parts, a bare "haan" or "nahi" answers that question.
    if (a.bareNo) {
      hasParts = "no";
      canFix = null;
    } else if (a.bareYes && a.canHelp === "yes") {
      hasParts = "yes";
      canFix = null;
    } else if (a.canHelp === "no" && !a.hasParts && !/(karte|kar sakte|karenge|kar payenge|kar paayenge|service|repair|theek|kaam|करते|कर सकते|करेंगे|सर्विस|ठीक|काम)/i.test(a.normalized)) {
      // "nahi, hamare paas nahi hai" after the parts question is about parts.
      // A refusal that names the work itself ("nahi, hum nahi kar sakte") stays a can-fix no.
      hasParts = "no";
      canFix = null;
    }
  }

  o.canFix = setTri(o.canFix, canFix);
  o.hasParts = setTri(o.hasParts, hasParts);
  if (a.chargeQuoted) o.visitCharge = a.chargeQuoted;

  if (o.canFix === "yes" || o.hasParts === "yes") o.contact = "yes";
  else if (o.canFix === "no") o.contact = "no";
  else o.contact = "unknown";
}

function positive(o: Outcome): boolean {
  return o.canFix === "yes" || o.hasParts === "yes";
}

/** What to ask next while the answer is still open. */
function nextQuestion(session: Session): string {
  const o = session.outcome;
  if (!o.partsAsked) return PARTS_QUESTION;
  if (o.hasParts === "no" && o.canFix === "unknown" && !o.canFixAsked) return CAN_FIX_QUESTION;
  return "Kya aap lagbhag 2010 ke Toshiba fridge ki service karte hain?";
}


function agentSaid(session: Session, snippet: string): boolean {
  return session.transcript.some((t) => t.speaker === "agent" && t.text.includes(snippet));
}

function asksWho(shopText: string): boolean {
  return /kaun bol|कौन बोल|who (is|are) (this|you|calling)/i.test(shopText);
}

/** Before the fridge has been described, keep the conversation on the current short stage. */
function stagedReply(session: Session, shopText: string, a: ReturnType<typeof analyzeShop>): string | null {
  const o = session.outcome;
  const oldAsked = agentSaid(session, "purana Toshiba glass fridge");
  const detailsGiven = agentSaid(session, "light kharab");
  if (detailsGiven) return null;

  const who = asksWho(shopText) ? "Main " + OWNER_NAME + " ji ki taraf se baat kar raha hoon. " : "";
  const wantsDetails = a.knownFactsAsked.length > 0 || /aur (bata|detail|jaankari|jankari)|details?|जानकारी|डिटेल/i.test(shopText);

  if (!oldAsked) {
    if (a.canHelp === "no" && a.escalations.length === 0) {
      o.ended = true;
      return NO_CLOSE;
    }
    if (a.escalations.length > 0) {
      const decline = HOLD_LINES[a.escalations[0].kind];
      const extra = a.escalations[0].kind === "address" ? "" : " " + OLD_FRIDGE_LINE;
      return who + decline + extra;
    }
    if (wantsDetails) return who + OLD_FRIDGE_LINE + " " + detailAnswer(a);
    return who + OLD_FRIDGE_LINE;
  }

  // Old glass fridge question has been asked. Details wait for a yes or a request for details.
  if (a.canHelp === "no" && a.escalations.length === 0) {
    o.ended = true;
    return NO_CLOSE;
  }
  if (a.escalations.length > 0) return HOLD_LINES[a.escalations[0].kind];
  if (a.asksRepeat) return OLD_FRIDGE_LINE;
  if (wantsDetails) return detailAnswer(a);
  if (a.canHelp === "yes" || a.hasParts === "yes" || a.hasParts === "no") return DETAILS_LINE;
  if (a.canHelp === "maybe") return OLD_FRIDGE_LINE;
  return null;
}

function detailAnswer(a: ReturnType<typeof analyzeShop>): string {
  if (a.knownFactsAsked.length === 0) return DETAILS_LINE;
  const asked = a.knownFactsAsked.includes("age") ? a.knownFactsAsked.filter((f) => f !== "warranty") : a.knownFactsAsked;
  return asked.map((f) => KNOWN_ANSWERS[f]).join(" ");
}

/** Rule-based reply used in offline mode and as the fallback when a live reply is rejected. */
export function offlineReply(session: Session, shopText: string): string {
  const a = analyzeShop(shopText);
  const o = session.outcome;

  const staged = stagedReply(session, shopText, a);
  if (staged !== null) return staged;

  if (a.escalations.length > 0) {
    const first = a.escalations[0].kind;
    const facts = a.knownFactsAsked.filter((f) => f !== "pincode" || first !== "address").map((f) => KNOWN_ANSWERS[f]);
    const decline = HOLD_LINES[first];
    if (positive(o) && o.hasParts === "unknown" && !o.partsAsked) {
      // They can fix it, but parts are still unknown: decline, and ask about parts before closing.
      o.partsAsked = true;
      return [...facts, decline, PARTS_QUESTION].filter(Boolean).join(" ");
    }
    if (positive(o)) {
      // They can fix it or have the parts, and asked for something the agent won't do: decline and close.
      o.ended = true;
      const asksSankalp = first === "personal_detail" || first === "contact_detail" || first === "unknown_fact";
      return [...facts, decline, asksSankalp ? SANKALP_CONTACTS : "", "Dhanyavaad. Namaste."].filter(Boolean).join(" ");
    }
    if (o.canFix === "no") {
      o.ended = true;
      return [...facts, decline, "Dhanyavaad. Namaste."].filter(Boolean).join(" ");
    }
    // Still unknown: decline, and keep the one question of the call open.
    return [...facts, decline, nextQuestion(session)].filter(Boolean).join(" ");
  }

  if (a.asksRepeat) {
    if (!agentSaid(session, "purana Toshiba glass fridge")) return OPENING_LINE;
    if (!agentSaid(session, "light kharab")) return OLD_FRIDGE_LINE;
    return DETAILS_LINE;
  }

  if (a.knownFactsAsked.length > 0 && !o.ended) {
    const asked = a.knownFactsAsked.includes("age") ? a.knownFactsAsked.filter((f) => f !== "warranty") : a.knownFactsAsked;
    const facts = asked.map((f) => KNOWN_ANSWERS[f]).join(" ");
    if (positive(o)) {
      if (o.hasParts === "unknown" && !o.partsAsked) {
        o.partsAsked = true;
        return facts + " " + PARTS_QUESTION;
      }
      o.ended = true;
      return facts + " " + YES_CLOSE;
    }
    if (o.canFix === "no") {
      o.ended = true;
      return facts + " " + NO_CLOSE;
    }
    if (o.partsAsked) return facts + " " + nextQuestion(session);
    return facts + " Toh kya aap is purane fridge ki service kar sakte hain?";
  }

  if (positive(o)) {
    if (o.hasParts === "unknown" && !o.partsAsked) {
      // They can help, but haven't said anything about parts: ask once.
      o.partsAsked = true;
      return "Achha, dhanyavaad. " + PARTS_QUESTION;
    }
    o.ended = true;
    return YES_CLOSE;
  }

  if (o.canFix === "no") {
    o.ended = true;
    return NO_CLOSE;
  }

  // Unclear so far ("dekhna padega", "shayad"), or parts said to be missing without a clear can-fix answer.
  if (o.hasParts === "no" && o.canFix === "unknown" && !o.partsAsked && !o.canFixAsked && a.hasParts === "no" && a.canHelp !== "maybe") {
    o.canFixAsked = true;
    return "Theek hai. " + CAN_FIX_QUESTION;
  }
  if (a.canHelp === "maybe" || o.hasParts === "no" || o.partsAsked) {
    if (!o.partsAsked) {
      o.partsAsked = true;
      return PARTS_QUESTION;
    }
    if (o.hasParts === "no" && o.canFix === "unknown" && !o.canFixAsked) {
      o.canFixAsked = true;
      return "Theek hai. " + CAN_FIX_QUESTION;
    }
    // Asked already and still unclear: don't push, and don't invent an answer.
    o.ended = true;
    return "Theek hai, dhanyavaad. Namaste.";
  }

  if (a.greetingOnly) return OLD_FRIDGE_LINE;
  // Nothing recognised: don't guess, and don't jump ahead to fridge details.
  return "Maaf kijiye, main samajh nahi paaya. Kya aap dobara bata sakte hain?";
}

export type LiveBrain = (session: Session, shopText: string) => Promise<{ reply: string; canFix?: Tri; hasParts?: Tri; visitCharge?: string | null; needsSankalp?: { kind: EscalationKind; question: string } | null }>;

/**
 * One shop turn. Policy order:
 * 1. Record what the shop said.
 * 2. Deterministic escalation check. If the shop asks for money/booking/personal info, decline politely. The model is not asked.
 * 3. Otherwise ask the live brain (Sarvam 105B) if available, else the rule-based reply.
 * 4. Output guard on the reply. Unsafe or off-goal replies are replaced by the rule-based reply.
 */
export async function handleShopTurn(session: Session, shopText: string, via: Turn["via"], live: LiveBrain | null): Promise<AgentReply> {
  const now = new Date().toISOString();
  session.transcript.push({ speaker: "shop", text: shopText, at: now, via });
  const a = analyzeShop(shopText);
  recordOutcome(session, a);
  const before = new Set(session.needs.map((n) => n.id));

  let text: string;
  let engine: AgentReply["engine"] = "offline";
  let guarded = false;

  if (a.escalations.length > 0) {
    for (const e of a.escalations) raiseNeed(session, e.kind, KIND_QUESTION[e.kind], shopText);
    text = offlineReply(session, shopText);
  } else if (a.knownFactsAsked.length === 0 && !a.canHelp && !a.hasParts && !a.bareNo && !a.bareYes && !a.asksRepeat && !a.greetingOnly && shopText.trim().includes("?")) {
    // A question the rules don't recognise: don't invent an answer.
    raiseNeed(session, "unknown_fact", KIND_QUESTION.unknown_fact, shopText);
    const stagedUnknown = stagedReply(session, shopText, a);
    text = HOLD_LINES.unknown_fact + " " + (stagedUnknown ?? (agentSaid(session, "light kharab") ? nextQuestion(session) : OLD_FRIDGE_LINE));
  } else {
    text = offlineReply(session, shopText);
    if (live) {
      try {
        const out = await live(session, shopText);
        engine = "sarvam";
        if (out.needsSankalp) {
          raiseNeed(session, out.needsSankalp.kind, out.needsSankalp.question || KIND_QUESTION[out.needsSankalp.kind], shopText);
          text = HOLD_LINES[out.needsSankalp.kind] ?? HOLD_LINES.decision;
        } else {
          text = out.reply;
        }
        const o = session.outcome;
        if (out.canFix) o.canFix = setTri(o.canFix, out.canFix);
        if (out.hasParts) o.hasParts = setTri(o.hasParts, out.hasParts);
        if (o.canFix === "yes" || o.hasParts === "yes") o.contact = "yes";
        else if (o.canFix === "no") o.contact = "no";
        if (out.visitCharge && !o.visitCharge) o.visitCharge = out.visitCharge;
      } catch (err) {
        engine = "offline";
        session.guardEvents.push("Live model call failed, used offline reply: " + safeError(err));
      }
    }
  }

  const shopNow = analyzeShop(shopText);
  const detailsEarly = !agentSaid(session, "light kharab") && /light kharab|2010/i.test(text) && shopNow.knownFactsAsked.length === 0 && shopNow.escalations.length === 0 && !/aur (bata|detail|jaankari|jankari)|details?/i.test(shopText) && !(agentSaid(session, "purana Toshiba glass fridge") && (shopNow.canHelp === "yes" || shopNow.hasParts));
  if (detailsEarly) {
    guarded = true;
    session.guardEvents.push("Reply gave fridge details before the shop said yes or asked for them: " + text);
    text = offlineReply(session, shopText);
  }

  const g = guardReply(text);
  if (!g.ok) {
    guarded = true;
    session.guardEvents.push("Reply blocked (" + g.reason + "): " + text);
    const safe = offlineReply(session, shopText);
    text = guardReply(safe).ok ? safe : HOLD_LINES.decision;
    if (!guardReply(safe).ok) raiseNeed(session, "decision", KIND_QUESTION.decision, shopText);
  }

  if (/parts/i.test(text) && /\?/.test(text)) session.outcome.partsAsked = true;
  if (text.includes(CAN_FIX_QUESTION)) session.outcome.canFixAsked = true;

  session.transcript.push({ speaker: "agent", text, at: new Date().toISOString(), via: "text" });
  return { text, needsRaised: session.needs.filter((n) => !before.has(n.id)), engine, guarded };
}

/** Sankalp answers a note. His words are added to the transcript as his own. */
export function answerNeed(session: Session, needId: string, answer: string): { ok: boolean; relay?: string; reason?: string } {
  const need = session.needs.find((n) => n.id === needId);
  if (!need) return { ok: false, reason: "No such item." };
  const relay = answer.trim();
  if (!relay) return { ok: false, reason: "Answer is empty." };
  need.status = "answered";
  need.answer = relay;
  session.transcript.push({ speaker: "owner", text: relay, at: new Date().toISOString(), via: "text" });
  session.transcript.push({ speaker: "agent", text: relay, at: new Date().toISOString(), via: "text" });
  return { ok: true, relay };
}

export function summarize(session: Session): string {
  const o = session.outcome;
  const shop = session.shopName ? session.shopName : "the shop";
  const contact = {
    yes: "YES, contact this shop: it said it can fix the fridge or has the parts.",
    no: "NO, it said it can't fix a fridge this old.",
    unknown: "UNKNOWN, it didn't clearly say whether it can fix the fridge or has the parts.",
  }[o.contact];
  const lines = [
    "Outcome with " + shop + ": " + contact,
    "Can fix: " + o.canFix + ". Has parts: " + o.hasParts + ".",
  ];
  if (o.visitCharge) lines.push("Charge the shop mentioned on its own: " + o.visitCharge + " (not agreed).");
  const open = session.needs.filter((n) => n.status === "open");
  if (open.length) lines.push("Notes for " + OWNER_NAME + " (" + open.length + "): " + open.map((n) => n.question).join(" "));
  lines.push("Nothing was booked, paid or agreed by the agent, and no address or personal detail was shared.");
  return lines.join("\n");
}

export function transcriptText(session: Session): string {
  const label: Record<Speaker, string> = { agent: "Agent", shop: "Shop", owner: OWNER_NAME, system: "System" };
  return session.transcript.map((t) => "[" + t.at + "] " + label[t.speaker] + ": " + t.text).join("\n") + "\n\nSummary:\n" + summarize(session) + "\n";
}

export function safeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/sk_[A-Za-z0-9_-]+/g, "[redacted]").slice(0, 300);
}

export { FRIDGE };
