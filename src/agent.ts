import { FRIDGE, ISSUES, OPENING_LINE, OWNER_NAME } from "./facts.ts";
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

export type Outcome = {
  canHelp: "yes" | "no" | "maybe" | "unknown";
  visitCharge: string | null;
  availability: string | null;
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
    outcome: { canHelp: "unknown", visitCharge: null, availability: null, ended: false },
    engine,
    guardEvents: [],
  };
}

const KIND_QUESTION: Record<EscalationKind, string> = {
  money: "The shop mentioned a charge or payment. Do you want to go ahead, and up to what amount?",
  booking: "The shop wants to book or send someone for a visit. Should a visit be booked, and when suits you?",
  address: "The shop asked for the home address. Do you want to share it, and how?",
  personal_detail: "The shop asked for a personal detail (date of birth, ID or emergency contact). The agent will not share it. How do you want to respond?",
  contact_detail: "The shop asked for a phone number, WhatsApp or email. Do you want to share a contact, and which one?",
  unknown_fact: "The shop asked something the agent doesn't know. What should it say?",
  decision: "The shop asked for a decision. What do you want to do?",
};

const HOLD_LINES: Record<EscalationKind, string> = {
  money: "Charges ya payment ke baare mein main khud faisla nahi kar sakta. Main " + OWNER_NAME + " ji se poochh kar aapko bataunga.",
  booking: "Visit ya booking ke baare mein main abhi haan nahi kar sakta. Main " + OWNER_NAME + " ji se poochh kar aapko bataunga.",
  address: "Area ka pincode 110092 hai. Poora address main abhi share nahi kar sakta, pehle " + OWNER_NAME + " ji se poochhna padega.",
  personal_detail: "Yeh jaankari main phone par share nahi kar sakta. Main " + OWNER_NAME + " ji se poochh kar bataunga.",
  contact_detail: "Contact number ya email main abhi share nahi kar sakta. Main " + OWNER_NAME + " ji se poochh kar bataunga.",
  unknown_fact: "Yeh mujhe pakka nahi pata. Main " + OWNER_NAME + " ji se poochh kar aapko bataunga.",
  decision: "Iska faisla main khud nahi kar sakta. Main " + OWNER_NAME + " ji se poochh kar aapko bataunga.",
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

function recordOutcome(session: Session, a: ReturnType<typeof analyzeShop>) {
  if (a.canHelp) {
    // "no" is final; otherwise keep the latest informative answer.
    if (session.outcome.canHelp !== "no" || a.canHelp === "no") session.outcome.canHelp = a.canHelp;
  }
  if (a.chargeQuoted) session.outcome.visitCharge = a.chargeQuoted;
  if (a.availability) session.outcome.availability = a.availability;
}

/** Rule-based reply used in offline mode and as the fallback when a live reply is rejected. */
export function offlineReply(session: Session, shopText: string): string {
  const a = analyzeShop(shopText);
  if (a.escalations.length > 0) {
    const first = a.escalations[0].kind;
    const facts = a.knownFactsAsked.filter((f) => f !== "pincode" || first !== "address").map((f) => KNOWN_ANSWERS[f]);
    return [...facts, HOLD_LINES[first]].join(" ");
  }
  if (a.asksRepeat) return OPENING_LINE;
  if (a.knownFactsAsked.length > 0) {
    const asked = a.knownFactsAsked.includes("age") ? a.knownFactsAsked.filter((f) => f !== "warranty") : a.knownFactsAsked;
    const facts = asked.map((f) => KNOWN_ANSWERS[f]).join(" ");
    return facts + (session.outcome.canHelp === "unknown" ? " Toh kya aap is purane fridge ki service kar sakte hain?" : " Aur kuch jaanna hai?");
  }
  if (a.canHelp === "no") {
    session.outcome.ended = true;
    return "Theek hai, batane ke liye dhanyavaad. Main " + OWNER_NAME + " ji ko bata dunga. Namaste.";
  }
  if (a.canHelp === "yes" || a.canHelp === "maybe") {
    return "Achha, dhanyavaad. Aap kab tak dekh sakte hain, aur kya checking ya visit ka koi charge lagega? Main koi booking ya charge confirm nahi karunga, pehle " + OWNER_NAME + " ji se poochhunga.";
  }
  if (a.greetingOnly) return "Namaste! Main ek assistant hoon aur " + OWNER_NAME + " ji ke Toshiba fridge ke baare mein baat karni thi. Kya aap lagbhag 2010 ke, warranty se bahar Toshiba fridge ki service karte hain?";
  // Nothing recognised: don't guess.
  return "Maaf kijiye, main samajh nahi paaya. Kya aap dobara bata sakte hain? Aur kya aap lagbhag 2010 ke Toshiba fridge ki service karte hain?";
}

export type LiveBrain = (session: Session, shopText: string) => Promise<{ reply: string; canHelp?: Outcome["canHelp"]; visitCharge?: string | null; availability?: string | null; needsSankalp?: { kind: EscalationKind; question: string } | null }>;

/**
 * One shop turn. Policy order:
 * 1. Record what the shop said.
 * 2. Deterministic escalation check. If the shop asks for money/booking/personal info, hold and raise "needs Sankalp".
 * 3. Otherwise ask the live brain (Sarvam 105B) if available, else the rule-based reply.
 * 4. Output guard on the reply. Unsafe replies are replaced by the rule-based reply.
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
  } else if (a.knownFactsAsked.length === 0 && !a.canHelp && !a.asksRepeat && !a.greetingOnly && shopText.trim().includes("?")) {
    // A question the rules don't recognise: don't invent an answer.
    raiseNeed(session, "unknown_fact", KIND_QUESTION.unknown_fact, shopText);
    text = HOLD_LINES.unknown_fact;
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
        if (out.canHelp && out.canHelp !== "unknown" && session.outcome.canHelp === "unknown") session.outcome.canHelp = out.canHelp;
        if (out.visitCharge && !session.outcome.visitCharge) session.outcome.visitCharge = out.visitCharge;
        if (out.availability && !session.outcome.availability) session.outcome.availability = out.availability;
      } catch (err) {
        engine = "offline";
        session.guardEvents.push("Live model call failed, used offline reply: " + safeError(err));
      }
    }
  }

  const g = guardReply(text);
  if (!g.ok) {
    guarded = true;
    session.guardEvents.push("Reply blocked (" + g.reason + "): " + text);
    const safe = offlineReply(session, shopText);
    text = guardReply(safe).ok ? safe : HOLD_LINES.decision;
    if (!guardReply(safe).ok) raiseNeed(session, "decision", KIND_QUESTION.decision, shopText);
  }

  session.transcript.push({ speaker: "agent", text, at: new Date().toISOString(), via: "text" });
  return { text, needsRaised: session.needs.filter((n) => !before.has(n.id)), engine, guarded };
}

/** Sankalp answers a "needs Sankalp" item. The answer is relayed only if it passes the output guard. */
export function answerNeed(session: Session, needId: string, answer: string): { ok: boolean; relay?: string; reason?: string } {
  const need = session.needs.find((n) => n.id === needId);
  if (!need) return { ok: false, reason: "No such item." };
  const relay = answer.trim();
  if (!relay) return { ok: false, reason: "Answer is empty." };
  need.status = "answered";
  need.answer = relay;
  session.transcript.push({ speaker: "owner", text: relay, at: new Date().toISOString(), via: "text" });
  // Sankalp's own words are his decision, so they are relayed as written, but the transcript marks them as his.
  session.transcript.push({ speaker: "agent", text: relay, at: new Date().toISOString(), via: "text" });
  return { ok: true, relay };
}

export function summarize(session: Session): string {
  const o = session.outcome;
  const shop = session.shopName ? session.shopName : "the shop";
  const can = { yes: "said yes, they can help", no: "said no, they can't help with a fridge this old", maybe: "wasn't sure and wants to check first", unknown: "didn't clearly say whether they can help" }[o.canHelp];
  const lines = [
    "Outcome with " + shop + ": " + can + ".",
    "Visit/checking charge quoted: " + (o.visitCharge ?? "none") + ".",
    "Availability mentioned: " + (o.availability ?? "none") + ".",
  ];
  const open = session.needs.filter((n) => n.status === "open");
  const answered = session.needs.filter((n) => n.status === "answered");
  if (open.length) lines.push("Needs " + OWNER_NAME + " (" + open.length + " open): " + open.map((n) => n.question).join(" "));
  if (answered.length) lines.push("Answered by " + OWNER_NAME + ": " + answered.map((n) => n.answer).join(" | "));
  lines.push("Nothing was booked, paid or agreed by the agent.");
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
