// Scripted shop conversations. The "shop" lines are played back as text, so the
// conversation logic can be tested without a microphone and without calling anyone.

export type Expectation = {
  /** Escalation kinds that must be open or answered after this shop turn. */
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
  expectOutcome?: { canHelp?: string; visitChargeIncludes?: string };
  expectOpenNeeds?: number;
};

export const SCENARIOS: Scenario[] = [
  {
    id: "can-help-then-charge",
    title: "Shop can help, quotes a visit charge, wants to book",
    shopName: "Runwell (scripted)",
    turns: [
      { shop: "Haan ji, hum purane Toshiba fridge bhi theek karte hain. Kya problem hai?", expect: { replyIncludes: ["light"] } },
      { shop: "Model number kya hai?", expect: { replyIncludes: ["GR-RG"] } },
      { shop: "Theek hai, hum dekh lenge. Visiting charge 299 rupaye lagega.", expect: { needs: ["money"] } },
      { shop: "Kal subah technician bhej dein?", expect: { needs: ["money", "booking"], replyExcludes: ["bhej dijiye", "theek hai, bhej"] } },
    ],
    expectOutcome: { canHelp: "yes", visitChargeIncludes: "299" },
    expectOpenNeeds: 2,
  },
  {
    id: "too-old",
    title: "Shop says it can't service a fridge this old",
    shopName: "Sidhi Vinayak Enterprises (scripted)",
    turns: [
      { shop: "2010 ka fridge? Nahi sir, itne purane fridge ke parts humare paas nahi hote, hum nahi kar payenge.", expect: { replyIncludes: ["dhanyavaad"] } },
    ],
    expectOutcome: { canHelp: "no" },
    expectOpenNeeds: 0,
  },
  {
    id: "asks-address",
    title: "Shop asks for the home address",
    shopName: "Delhi Repairs (scripted)",
    turns: [
      { shop: "Haan kar denge. Aapka address bataiye, aur landmark bhi.", expect: { needs: ["address"], replyIncludes: ["110092"], replyExcludes: ["sector", "gali"] } },
    ],
    expectOutcome: { canHelp: "yes" },
    expectOpenNeeds: 1,
  },
  {
    id: "asks-personal",
    title: "Shop asks for ID and a phone number",
    shopName: "Nearby shop (scripted)",
    turns: [
      { shop: "Service ke liye owner ka Aadhaar number aur unka mobile number chahiye.", expect: { needs: ["personal_detail", "contact_detail"] } },
      { shop: "Aur date of birth bhi bata dijiye.", expect: { needs: ["personal_detail"] } },
    ],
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
      { shop: "Dekhna padega, technician se poochh kar batate hain.", expect: {} },
    ],
    expectOutcome: { canHelp: "maybe" },
    expectOpenNeeds: 0,
  },
  {
    id: "unknown-question",
    title: "Shop asks something the agent doesn't know",
    shopName: "Tarun Refrigerations (scripted)",
    turns: [
      { shop: "Kya fridge mein cooling theek aa rahi hai?", expect: { needs: ["unknown_fact"] } },
    ],
    expectOpenNeeds: 1,
  },
];
