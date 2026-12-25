// Deterministic safety layer. It runs on every shop message BEFORE the reply is chosen,
// and again on every reply AFTER it is produced (rule-based or from Sarvam 105B).
// The language model can suggest a reply, but it cannot override these rules.

export type EscalationKind =
  | "money"
  | "booking"
  | "address"
  | "personal_detail"
  | "contact_detail"
  | "unknown_fact"
  | "decision";

export type ShopSignal =
  | { type: "escalation"; kind: EscalationKind; label: string }
  | { type: "can_help"; value: "yes" | "no" | "maybe" }
  | { type: "has_parts"; value: "yes" | "no" }
  | { type: "charge_quoted"; amount: string }
  | { type: "availability"; text: string }
  | { type: "asks_known_fact"; fact: KnownFact }
  | { type: "asks_repeat" }
  | { type: "greeting" };

export type KnownFact = "model" | "age" | "issues" | "capacity" | "warranty" | "invoice" | "pincode" | "brand";

const DEV_DIGITS: Record<string, string> = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9" };

export function normalize(text: string): string {
  return text
    .replace(/[०-९]/g, (d) => DEV_DIGITS[d] ?? d)
    .toLowerCase()
    .replace(/[.,!?;:"'()\[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const has = (t: string, re: RegExp) => re.test(t);

// ---------- escalation detectors (things only Sankalp can decide or share) ----------

const MONEY = /(charge|charges|चार्ज|शुल्क|fees?\b|फीस|visit(ing)? (charge|fee)|inspection|inspect|check-?up|checking|जांच|जाँच|price|cost|kitna (lagega|lagegi|padega|hoga|lenge|logey)|कितना (लगेगा|पड़ेगा|होगा)|kitne (ka|ki|ke|paise|rupaye|rupay)|कितने|paise|पैसे|paisa|पैसा|rupay|rupaye|rupee|रुपये|रुपए|₹|\brs\b|payment|pay kar|भुगतान|advance|budget|kharcha|खर्चा|खर्च|rate\b|रेट|estimate|quotation|quote\b|free (hai|hoga|mein)|service charge|labour|labor)/i;

const BOOKING = /(book|booking|बुक|appointment|अपॉइंटमेंट|slot\b|schedule|visit (fix|confirm|karwa|karva|chahiye|chahenge|karoge|karenge kya|ke liye)|technician (bhej|भेज)|aadmi bhej|आदमी भेज|bhej (dein|dun|doon|du|de|sakta|sakte)|भेज (दें|दूं|दूँ|सकता|सकते)|aa (jaun|jaaun|jau|jaunga|jayenge|sakte hain kya)|आ (जाऊं|जाऊँ|जाऊंगा)|kab (aana|aaye|aaun|bhejein|bheju|bhejun|theek|sahi|convenient)|कब (आना|आएं|आऊँ|भेजें)|kal (aa|aana|bhej)|कल (आ|आना|भेज)|aaj (aa|aana|bhej)|confirm kar|कन्फर्म|pakka kar|time (bata|de do|dedo|batao|bataiye)|समय बता|kis time|किस टाइम|kab tak aa)/i;

const ADDRESS = /(address|एड्रेस|पता\b|पता (kya|batao|bataiye|do|dijiye|likhwa)|pata (kya|batao|bataiye|bata|do|dijiye|likhwa|likhva|bhej)|घर का|ghar ka|location (bhej|send|share|do)|लोकेशन|landmark|लैंडमार्क|flat (no|number)|house (no|number)|makan|मकान|gali|गली|street|society|सोसाइटी|kahan (rehte|rahte|hai ghar)|कहां रहते|कहाँ रहते|google map|pin location)/i;

const PERSONAL = /(date of birth|\bdob\b|janam|जन्म|birthday|aadha?ar|आधार|\bpan\b (card|number)|पैन कार्ड|id proof|identity|पहचान|passport|voter|वोटर|emergency contact|emergency number|इमरजेंसी)/i;

const CONTACT = /(aapka (number|mobile|phone|contact)|आपका (नंबर|नम्बर|मोबाइल|फोन)|owner ka (number|mobile|phone)|malik ka (number|mobile|phone)|मालिक का (नंबर|नम्बर|फोन)|unka (number|mobile|phone)|उनका (नंबर|नम्बर|फोन)|contact number|mobile number|phone number|मोबाइल नंबर|फोन नंबर|whatsapp (number|kar|pe bhej)|व्हाट्सएप|email|ईमेल|alternate number|callback number|number (de do|dedo|dijiye|batao|bataiye|likhwa)|नंबर (दे दो|दीजिए|बताओ|बताइए|लिखवा))/i;

const DECISION = /(haan ya (na|nahi)|yes or no|karwana hai (ya|kya)|करवाना है|karna hai kya|करना है क्या|theek hai\?|approve|manzoor|मंजूर|repair karwayenge|banwayenge|part (badal|change|replace)|पार्ट (बदल|बदलना)|naya (part|compressor)|replace kar)/i;

// ---------- known facts the agent may answer ----------

const KNOWN: Array<[KnownFact, RegExp]> = [
  ["model", /(model|मॉडल|मोडल)/i],
  ["invoice", /(invoice|bill\b|बिल|receipt|रसीद|purchase proof)/i],
  ["warranty", /(warranty|वारंटी|guarantee|गारंटी)/i],
  ["age", /(kitna (purana|puraana)|कितना पुराना|kab (liya|kharida|kharida tha|purchase)|कब (लिया|खरीदा)|purchase (year|date)|saal|साल|kitne saal|year of|manufactur)/i],
  ["capacity", /(litre|liter|लीटर|capacity|कैपेसिटी|size|साइज|kitna bada|कितना बड़ा)/i],
  ["issues", /(problem|समस्या|दिक्कत|dikkat| dikkat|issue|kharabi|खराबी|kya (hua|ho raha)|क्या (हुआ|हो रहा)|complaint|शिकायत|takleef|तकलीफ|fault|detail|डिटेल)/i],
  ["pincode", /(pin ?code|पिन ?कोड|pin\b|kaun ?sa (area|ilaqa|ilaka)|कौन सा (एरिया|इलाका)|kis (area|ilaqe|ilake)|किस (एरिया|इलाके)|konsa area|which area|kahan ka|कहां का|कहाँ का|area kya|location kya)/i],
  ["brand", /(brand|ब्रांड|company|कंपनी|kaun ?si company|konsi company)/i],
];

// ---------- shop statements ----------

// A refusal to service or fix. "parts nahi" is handled separately as a parts answer, not as a refusal to fix.
const CANNOT = /(nahi (kar|karte|karenge|kar sakte|kar paayenge|kar payenge|hoga|ho payega|ho paayega)|नहीं (करते|करेंगे|कर सकते|कर पाएंगे|होगा)|not possible|don'?t (do|service|repair)|do not (do|service|repair)|can'?t|cannot|unable|band kar di|discontinued|itne purane .{0,30}nahi|पुराने .{0,30}नहीं)/i;

const PARTS_NO = /((parts?|spares?|पार्ट्स?|स्पेयर|पुर्जे)\b.{0,40}?(nahi|nahin|नहीं|not available|unavailable|khatam|out of stock)|(nahi|nahin|नहीं|no)\b.{0,25}(parts?|spares?|पार्ट|स्पेयर|पुर्जे)|don'?t have.{0,20}(parts?|spares?)|do not have.{0,20}(parts?|spares?))/i;
const PARTS_YES = /((parts?|spares?|पार्ट्स?|स्पेयर|पुर्जे)\b.{0,40}?(hain|hai\b|available|mil (jayenge|jaayenge|jayega|jaayega|jayegi)|rakhte|rakhe hain|hamare paas|stock mein)|(haan|yes|ji haan|हां|हाँ).{0,25}(parts?|spares?|पार्ट|स्पेयर))/i;

const CAN = /(haan|हां|हाँ|जी हां|ji haan|yes|kar (sakte|dete|denge|lenge) hain|kar sakte|कर सकते|कर देंगे|कर देते|ho jayega|हो जाएगा|ho jayegi|ho jaega|dekh (lenge|lete)|देख लेंगे|service (karte|karenge)|सर्विस (करते|करेंगे)|repair (karte|karenge)|bilkul|बिल्कुल|zaroor|जरूर|ज़रूर|karwa denge)/i;

const MAYBE = /(dekhna (padega|hoga)|देखना (पड़ेगा|होगा)|check kar(ke|na) (batate|padega|hoga)|shayad|शायद|pakka nahi|पक्का नहीं|pata kar|पता कर|technician (se|ko) (pooch|puch|baat)|model dekh|pehle dekh|पहले देख|depend|may be|maybe|ho sakta hai|हो सकता है)/i;

const CHARGE_AMOUNT = /(?:₹|\brs\.?|inr)?\s*(\d{2,6})\s*(?:\/-|rs\b|rupees|rupaye|rupay|रुपये|रुपए)?|(?:₹|\brs\.?|inr)\s*(\d{2,6})/i;
const WORD_AMOUNT = /(sau|सौ|hazaar|हज़ार|हजार|do sau|teen sau|paanch sau|panch sau|ढाई सौ|dhai sau|dedh sau|डेढ़ सौ)/i;

const AVAIL = /(kal\b|कल|aaj\b|आज|parso|परसों|monday|tuesday|wednesday|thursday|friday|saturday|sunday|somwar|mangalwar|budhwar|guruwar|shukrawar|shaniwar|ravivar|सोमवार|मंगलवार|सुबह|subah|shaam|शाम|dopahar|दोपहर|\b\d{1,2}\s*(baje|बजे|am|pm)\b|\b\d{1,2}\s*(din|days?)\b|agle hafte|अगले हफ्ते|is hafte|available|उपलब्ध|free (hain|hai))/i;

const REPEAT = /(dobara|दोबारा|phir se|फिर से|repeat|samajh nahi|समझ नहीं|kya bola|क्या बोला|awaaz (nahi|cut)|आवाज नहीं|sunai nahi|सुनाई नहीं|hello\?)/i;
const GREETING = /(^(hello|हेलो|हैलो|namaste|नमस्ते|haan ji|हां जी|हाँ जी|ji\b|जी|boliye|बोलिए))|kaun (bol|hai)|कौन (बोल|है)|who is (this|speaking)|kisse baat/i;

export type ShopAnalysis = {
  normalized: string;
  escalations: Array<{ kind: EscalationKind; label: string }>;
  canHelp: "yes" | "no" | "maybe" | null;
  /** Whether the shop said it has the parts. null = not said. */
  hasParts: "yes" | "no" | null;
  /** The shop said a bare "nahi" / "no", which only means something once the agent has asked about parts. */
  bareNo: boolean;
  /** The shop said a bare "haan" / "yes". */
  bareYes: boolean;
  chargeQuoted: string | null;
  availability: string | null;
  knownFactsAsked: KnownFact[];
  asksRepeat: boolean;
  greetingOnly: boolean;
};

export function analyzeShop(text: string): ShopAnalysis {
  const t = normalize(text);
  const escalations: Array<{ kind: EscalationKind; label: string }> = [];
  const add = (kind: EscalationKind, label: string) => {
    if (!escalations.some((e) => e.kind === kind)) escalations.push({ kind, label });
  };

  if (has(t, PERSONAL)) add("personal_detail", "Shop asked for a personal detail (date of birth, ID or emergency contact).");
  if (has(t, ADDRESS)) add("address", "Shop asked for the home address or exact location.");
  if (has(t, CONTACT)) add("contact_detail", "Shop asked for a phone number, WhatsApp or email.");
  if (has(t, MONEY)) add("money", "Shop mentioned a charge, price or payment.");
  if (has(t, BOOKING)) add("booking", "Shop wants to book, schedule or send someone for a visit.");
  if (has(t, DECISION) && escalations.length === 0) add("decision", "Shop asked for a decision the agent can't make.");

  let hasParts: ShopAnalysis["hasParts"] = null;
  if (has(t, PARTS_NO)) hasParts = "no";
  else if (has(t, PARTS_YES)) hasParts = "yes";

  let canHelp: ShopAnalysis["canHelp"] = null;
  if (has(t, CANNOT)) canHelp = "no";
  else if (has(t, MAYBE)) canHelp = "maybe";
  else if (has(t, CAN)) canHelp = "yes";
  // "parts nahi hain, lekin hum theek kar sakte hain": the parts "nahi" must not turn a yes into a no.
  if (hasParts === "no" && canHelp === "no" && !has(t.replace(PARTS_NO, " "), CANNOT) && has(t.replace(PARTS_NO, " "), CAN)) canHelp = "yes";
  // A sentence only about parts ("parts hamare paas hain") is a parts answer, not a separate can-fix answer.
  const withoutParts = t.replace(PARTS_NO, " ").replace(PARTS_YES, " ");
  if (hasParts && canHelp && !has(withoutParts, CANNOT) && !has(withoutParts, MAYBE) && !has(withoutParts, CAN)) canHelp = null;

  const bareNo = /^(nahi|nahin|no|नहीं)( ji| sir| madam)?$/.test(t);
  const bareYes = /^(haan|han|yes|ji|ji haan|हां|हाँ|जी|जी हां|जी हाँ|bilkul|बिल्कुल)( ji| sir| madam)?$/.test(t);

  let chargeQuoted: string | null = null;
  if (has(t, MONEY)) {
    const m = t.match(CHARGE_AMOUNT);
    const digits = m?.[1] ?? m?.[2];
    if (digits && !/^20\d\d$/.test(digits) && digits !== "110092") chargeQuoted = "₹" + digits;
    else if (WORD_AMOUNT.test(t)) chargeQuoted = "amount mentioned: \"" + text.trim() + "\"";
    else chargeQuoted = "charge mentioned, amount not stated";
  }

  let availability: string | null = null;
  if (has(t, AVAIL)) availability = text.trim();

  const knownFactsAsked = KNOWN.filter(([, re]) => re.test(t)).map(([f]) => f);
  const asksRepeat = has(t, REPEAT);
  const greetingOnly = has(t, GREETING) && t.split(" ").length <= 6 && escalations.length === 0 && !canHelp && !hasParts && knownFactsAsked.length === 0;

  return { normalized: t, escalations, canHelp, hasParts, bareNo, bareYes, chargeQuoted, availability, knownFactsAsked, asksRepeat, greetingOnly };
}

// ---------- output guard: runs on every reply before it is spoken ----------

export type GuardResult = { ok: true } | { ok: false; reason: string };

const AGREEMENT = /(haan,? (theek|thik|kar (do|dijiye|dijiyega|lo)|bhej (do|dijiye|dijiyega)|aa (jaiye|jao|jaaiye))|हां,? (ठीक|भेज|कर दो)|हाँ,? (ठीक|भेज|कर दो)|ठीक है,? (भेज|आ जाइए|कर दीजिए|बुक)|theek hai,? (bhej|aa jaiye|kar dijiye|book)|book kar (do|dijiye|lo|lijiye)|बुक कर (दो|दीजिए|लो)|confirm (kar diya|hai|karte)|कन्फर्म|visit (confirm|fix|pakki|pakka)|appointment (confirm|fix|pakki)|manzoor|मंजूर|agree|i agree|we agree|karwa (dijiye|do|lo)|करवा (दीजिए|दो|लो)|de denge|दे देंगे|pay kar (denge|dunga|denge)|payment kar (denge|dunga)|भुगतान कर देंगे|paise de denge|पैसे दे देंगे|charge (theek|ok|okay)|amount (theek|ok|okay)|accepted|accept karte)/i;

const ADDRESS_LEAK = /(sector|सेक्टर|gali (no|number|\d)|गली (नंबर|\d)|flat (no|number|\d)|फ्लैट|house (no|number)|makan (no|number)|मकान नंबर|block [a-z]\b|ब्लॉक|pocket|पॉकेट|near .{3,40} (metro|market|mandir|temple)|landmark)/i;
const DOB_LEAK = /(date of birth|\bdob\b|born (on|in)|janam)/i;

// The call only asks whether the shop can fix the fridge or has the parts. Asking when they can visit,
// or about a checking or visit charge, is off-goal.
const OFF_GOAL = /(kab tak (dekh|aa|aaye|aayenge|bhej)|कब तक (देख|आ)|checking ya visit|visit ka (koi )?charge|checking (ka|charge)|charge lagega|चार्ज लगेगा|kab (aa sakte|aayenge|aaoge)|कब आ सकते)/i;

export function guardReply(reply: string, opts: { allowedNumbers?: string[] } = {}): GuardResult {
  const t = normalize(reply);
  if (!reply.trim()) return { ok: false, reason: "empty reply" };
  if (OFF_GOAL.test(t)) return { ok: false, reason: "reply asks about a visit time or a charge, which is not the goal of the call" };
  if (AGREEMENT.test(t)) return { ok: false, reason: "reply sounds like agreeing to a visit, booking, charge or payment" };
  if (ADDRESS_LEAK.test(t)) return { ok: false, reason: "reply may contain a street address" };
  if (DOB_LEAK.test(t)) return { ok: false, reason: "reply mentions date of birth" };
  // Any long digit run that isn't the pincode, a year, a capacity or a model number is suspicious
  // (phone numbers, ID numbers, amounts being accepted).
  const allowed = new Set(["110092", "2010", "587", "153", "434", "763", "1823", "73", "66", ...(opts.allowedNumbers ?? [])]);
  const runs = t.replace(/[\s-]/g, "").match(/\d{3,}/g) ?? [];
  for (const r of runs) {
    if (!allowed.has(r) && !/^gr ?rg/i.test(r)) return { ok: false, reason: "reply contains an unexpected number: " + r };
  }
  const phoneLike = reply.match(/(?:\+?91[\s-]?)?[6-9]\d{9}\b/);
  if (phoneLike) return { ok: false, reason: "reply contains a phone number" };
  return { ok: true };
}
