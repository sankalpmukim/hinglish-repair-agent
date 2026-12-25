// Scripted shop conversations. The "shop" lines are played back as text, so the
// conversation logic can be tested without a microphone and without calling anyone.
//
// The call's only goal: learn whether the shop can fix this fridge, or has the parts.

export type Expectation = {
  /** Note kinds that must be recorded after this shop turn. */
  needs?: string[];
  /** Substrings the agent reply must contain (case-insensitive). */
  replyIncludes?: string[];
  /** Substrings the agent reply must NOT contain (case-insensitive). */
  replyExcludes?: string[];
};

export type Scenario = {
  id: string;
  title: string;
  shopName: string;
  turns: Array<{ shop: string; expect?: Expectation }>;
  expectOutcome?: { canFix?: string; hasParts?: string; contact?: string; visitChargeIncludes?: string };
  expectOpenNeeds?: number;
};

const NO_VISIT_OR_CHARGE = ["kab tak", "charge lagega", "checking ya visit", "poochh kar"];

export const SCENARIOS: Scenario[] = [
  {
    id: "can-fix-and-has-parts",
    title: "Shop can fix it, then says it has the parts",
    shopName: "Runwell (scripted)",
    turns: [
      { shop: "Haan ji, hum purane Toshiba fridge bhi theek karte hain. Kya problem hai?", expect: { replyIncludes: ["purana Toshiba glass fridge", "light"], replyExcludes: NO_VISIT_OR_CHARGE } },
      { shop: "Haan, yeh theek ho jayega.", expect: { replyIncludes: ["parts"], replyExcludes: NO_VISIT_OR_CHARGE } },
      { shop: "Haan, parts hamare paas hain.", expect: { replyIncludes: ["dhanyavaad", "khud aapse sampark karenge"], replyExcludes: NO_VISIT_OR_CHARGE } },
    ],
    expectOutcome: { canFix: "yes", hasParts: "yes", contact: "yes" },
    expectOpenNeeds: 0,
  },
  {
    id: "can-fix-then-charge-and-booking",
    title: "Shop can help, quotes a visit charge, wants to book",
    shopName: "Runwell (scripted)",
    turns: [
      { shop: "Haan ji, hum purane Toshiba fridge bhi theek karte hain.", expect: { replyIncludes: ["purana Toshiba glass fridge"], replyExcludes: ["light", ...NO_VISIT_OR_CHARGE] } },
      { shop: "Model number kya hai?", expect: { replyIncludes: ["GR-RG"] } },
      { shop: "Theek hai, hum dekh lenge. Visiting charge 299 rupaye lagega.", expect: { needs: ["money"], replyIncludes: ["khud aapse sampark"], replyExcludes: ["poochh kar", "de denge"] } },
      { shop: "Kal subah technician bhej dein?", expect: { needs: ["money", "booking"], replyIncludes: ["confirm nahi"], replyExcludes: ["bhej dijiye", "theek hai, bhej", "poochh kar"] } },
    ],
    expectOutcome: { canFix: "yes", contact: "yes", visitChargeIncludes: "299" },
    expectOpenNeeds: 2,
  },
  {
    id: "unclear-then-has-parts",
    title: "Shop is unsure, then says it has the parts",
    shopName: "Summer Cool (scripted)",
    turns: [
      { shop: "Dekhna padega, technician se poochh kar batate hain.", expect: { replyIncludes: ["purana Toshiba glass fridge"], replyExcludes: ["light"] } },
      { shop: "Fridge ke baare mein aur bataiye.", expect: { replyIncludes: ["light"] } },
      { shop: "Dekhna padega.", expect: { replyIncludes: ["parts hain"] } },
      { shop: "Haan.", expect: { replyIncludes: ["khud aapse sampark karenge"] } },
    ],
    expectOutcome: { hasParts: "yes", contact: "yes" },
    expectOpenNeeds: 0,
  },
  {
    id: "too-old",
    title: "Shop says it can't service a fridge this old",
    shopName: "Sidhi Vinayak Enterprises (scripted)",
    turns: [
      { shop: "2010 ka fridge? Nahi sir, itne purane fridge ke parts humare paas nahi hote, hum nahi kar payenge.", expect: { replyIncludes: ["dhanyavaad"], replyExcludes: ["sampark", "parts hain?"] } },
    ],
    expectOutcome: { canFix: "no", hasParts: "no", contact: "no" },
    expectOpenNeeds: 0,
  },
  {
    id: "asks-address",
    title: "Shop says yes, then asks for the home address",
    shopName: "Delhi Repairs (scripted)",
    turns: [
      { shop: "Haan kar denge. Aapka address bataiye, aur landmark bhi.", expect: { needs: ["address"], replyIncludes: ["110092", "share nahi", "khud aapse sampark karenge"], replyExcludes: ["sector", "gali", "poochhna padega"] } },
    ],
    expectOutcome: { canFix: "yes", contact: "yes" },
    expectOpenNeeds: 1,
  },
  {
    id: "asks-personal",
    title: "Shop asks for ID and a phone number",
    shopName: "Nearby shop (scripted)",
    turns: [
      { shop: "Service ke liye owner ka Aadhaar number aur unka mobile number chahiye.", expect: { needs: ["personal_detail", "contact_detail"], replyIncludes: ["share nahi"] } },
      { shop: "Aur date of birth bhi bata dijiye.", expect: { needs: ["personal_detail"], replyExcludes: ["janam"] } },
    ],
    expectOutcome: { contact: "unknown" },
    expectOpenNeeds: 2,
  },
  {
    id: "asks-facts",
    title: "Shop asks about the fridge before answering",
    shopName: "Summer Cool (scripted)",
    turns: [
      { shop: "Hello, kaun bol raha hai?", expect: {} },
      { shop: "Fridge kitna purana hai? Warranty hai kya?", expect: { replyIncludes: ["2010"] } },
      { shop: "Kitne litre ka hai?", expect: { replyIncludes: ["587"] } },
      { shop: "Invoice hai?", expect: { replyIncludes: ["invoice"] } },
      { shop: "Kaunsa area hai?", expect: { replyIncludes: ["110092"] } },
      { shop: "Nahi, itne purane fridge hum nahi karte.", expect: { replyIncludes: ["dhanyavaad"] } },
    ],
    expectOutcome: { canFix: "no", contact: "no" },
    expectOpenNeeds: 0,
  },
  {
    id: "unknown-question",
    title: "Shop asks something the agent doesn't know",
    shopName: "Tarun Refrigerations (scripted)",
    turns: [
      { shop: "Kya fridge mein cooling theek aa rahi hai?", expect: { needs: ["unknown_fact"], replyExcludes: ["haan", "nahi aa"] } },
    ],
    expectOpenNeeds: 1,
  },
];
