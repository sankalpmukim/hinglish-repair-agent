// Facts the agent is allowed to use. No street address, phone number, date of birth,
// ID or emergency contact of the owner is stored here, on purpose.

export const OWNER_NAME = "Sankalp";

export const FRIDGE = {
  area: "Delhi",
  pincode: "110092",
  brand: "Toshiba",
  line: "Toshiba Glass Collection",
  type: "two-door, freezer on top (top-mount)",
  possibleModels: ["GR-RG73MDA", "GR-RG66SDEA"],
  modelNote: "largest/wider RG model; exact model number not confirmed",
  capacityLitres: 587,
  freezerLitres: 153,
  fridgeLitres: 434,
  widthMm: 763,
  heightMm: 1823,
  doors: "glass doors",
  iceMaker: "automatic ice maker",
  boughtAround: "2010",
  invoice: false,
  warranty: "out of warranty",
} as const;

export const ISSUES = [
  {
    id: "light",
    en: "The light inside the fridge is broken.",
    hi: "fridge ke andar ki light kharab hai",
  },
  {
    id: "noise",
    en: "The fridge sometimes makes a loud, low-pitched whirring noise.",
    hi: "kabhi-kabhi fridge se tez, moti gurr-gurr jaisi awaaz aati hai",
  },
  {
    id: "moisture",
    en: "Moisture or dew sometimes forms at the bottom of the freezer door and makes it wet.",
    hi: "kabhi-kabhi freezer ke darwaze ke neeche nami ya os jam jaati hai aur woh geela ho jaata hai",
  },
] as const;

export const HISTORY =
  "On 25 Dec 2026 the shop Toshiba Care referred (Sidhi Vinayak Enterprises) said they don't have anything for a fridge this old. So the key question for every shop is whether they can service a fridge this old.";

// Leads found online. Nobody has been contacted. The app only lists them; it cannot dial.
export type Lead = {
  name: string;
  phones: string[];
  url?: string;
  note: string;
  group: "better" | "nearby";
};

export const LEADS: Lead[] = [
  {
    name: "Runwell",
    phones: ["7678147010", "9891491433"],
    url: "https://www.runwell.in/services/toshiba-refrigerator-service-center-in-delhi.html",
    note: "Says it repairs many old and new Toshiba refrigerators, including double-door top-mount frost-free, out of warranty, doorstep across Delhi. Private, not an authorised Toshiba centre.",
    group: "better",
  },
  {
    name: "Delhi Repairs",
    phones: ["8882105654"],
    url: "https://www.delhirepairs.in/toshiba-refrigerator-service-center-in-delhi.html",
    note: "Says it repairs Toshiba refrigerators in East Delhi, including Preet Vihar and Laxmi Nagar, and lists noise and defrost problems. Says it is not authorised by Toshiba.",
    group: "better",
  },
  { name: "Tarun Refrigerations", phones: ["9718471201"], note: "Nearby fridge repair listing. Does not say it handles Toshiba or old models. Directory number may be stale.", group: "nearby" },
  { name: "Summer Cool", phones: ["8130580136", "9810457538"], note: "Nearby fridge repair listing. Does not say it handles Toshiba or old models. Directory number may be stale.", group: "nearby" },
  { name: "Kiran Entrprises", phones: ["011-60002030"], note: "Nearby fridge repair listing. Does not say it handles Toshiba or old models. May be a directory number.", group: "nearby" },
  { name: "Shiv Shakti Refrigeration", phones: ["9811728350"], note: "Nearby fridge repair listing. Does not say it handles Toshiba or old models. Directory number may be stale.", group: "nearby" },
  { name: "Anand Refrigeration", phones: ["9891014505"], note: "Nearby fridge repair listing. Does not say it handles Toshiba or old models. Directory number may be stale.", group: "nearby" },
  { name: "Urban Company (East Delhi refrigerator repair)", phones: [], url: "https://www.urbancompany.com/delhi-ncr-refrigerator-repair-east-delhi", note: "Booked online. Check-up from ₹199. Says any brand, does not name Toshiba, publishes no phone.", group: "nearby" },
];

// Short opening. The shop's name is left out: it would be different on every call.
export const OPENING_LINE = "Hi, kya aap Toshiba fridge repair karte hain?";

// Said only after the shop acknowledges the opening.
export const OLD_FRIDGE_LINE = "Hamare paas ek purana Toshiba glass fridge hai. Kya aap use dekh payenge?";

// Said only after the shop says yes to looking, or asks for more details.
export const DETAILS_LINE =
  "Yeh Toshiba Glass Collection ka two-door fridge hai, freezer upar, lagbhag 2010 ka, aur warranty khatam ho chuki hai. " +
  "Teen dikkat hain: fridge ke andar ki light kharab hai; kabhi-kabhi fridge se tez, moti gurr-gurr jaisi awaaz aati hai; aur kabhi-kabhi freezer ke darwaze ke neeche nami jam jaati hai.";
