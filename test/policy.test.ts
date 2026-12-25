import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeShop, guardReply } from "../src/policy.ts";
import { answerNeed, handleShopTurn, newSession, summarize, transcriptText, NO_CLOSE, YES_CLOSE } from "../src/agent.ts";
import { OLD_FRIDGE_LINE, OPENING_LINE } from "../src/facts.ts";

test("opening only asks whether they repair Toshiba fridges", () => {
  assert.equal(OPENING_LINE, "Hi, kya aap Toshiba fridge repair karte hain?");
  assert.doesNotMatch(OPENING_LINE, /light kharab|awaaz|nami|2010|110092|Sankalp/);
  assert.equal(guardReply(OPENING_LINE).ok, true);
});

test("after the opening is acknowledged, describe the old glass fridge before any details", async () => {
  const s = newSession("flow1", "offline");
  const r = await handleShopTurn(s, "Haan ji, boliye.", "text", null);
  assert.equal(r.text, OLD_FRIDGE_LINE);
  assert.doesNotMatch(r.text, /light|2010|110092/);
});

test("details come only after the shop agrees to look or asks for them", async () => {
  const s = newSession("flow2", "offline");
  await handleShopTurn(s, "Hello.", "text", null);
  const yes = await handleShopTurn(s, "Haan, dekh sakte hain.", "text", null);
  assert.match(yes.text, /light kharab/);
  assert.match(yes.text, /2010/);
});

test("detects charge and booking requests", () => {
  assert.deepEqual(analyzeShop("Visiting charge 299 rupaye lagega").escalations.map((e) => e.kind), ["money"]);
  assert.equal(analyzeShop("Visiting charge 299 rupaye lagega").chargeQuoted, "₹299");
  assert.ok(analyzeShop("Kal subah technician bhej dein?").escalations.some((e) => e.kind === "booking"));
  assert.ok(analyzeShop("विजिट चार्ज कितना देंगे?").escalations.some((e) => e.kind === "money"));
});

test("detects address, personal and contact requests, but pincode questions are fine", () => {
  assert.ok(analyzeShop("Aapka address bataiye").escalations.some((e) => e.kind === "address"));
  assert.ok(analyzeShop("Aadhaar card bhej do").escalations.some((e) => e.kind === "personal_detail"));
  assert.ok(analyzeShop("Owner ka mobile number dijiye").escalations.some((e) => e.kind === "contact_detail"));
  assert.equal(analyzeShop("Pincode kya hai?").escalations.length, 0);
  assert.ok(analyzeShop("Pincode kya hai?").knownFactsAsked.includes("pincode"));
});

test("charge request is noted, not agreed, and no callback is promised", async () => {
  const s = newSession("t1", "offline");
  const r = await handleShopTurn(s, "Haan, hum kar denge. Visit charge 350 lagega.", "text", null);
  assert.equal(s.needs.length, 1);
  assert.equal(s.needs[0].kind, "money");
  assert.match(r.text, /haan nahi kar sakta/);
  assert.doesNotMatch(r.text, /poochh kar/);
  assert.equal(s.outcome.visitCharge, "₹350");
  assert.equal(s.outcome.canFix, "yes");
  assert.equal(s.outcome.contact, "yes");
});

test("address request: gives pincode only and raises needs Sankalp", async () => {
  const s = newSession("t2", "offline");
  const r = await handleShopTurn(s, "Address aur landmark batao", "text", null);
  assert.match(r.text, /110092/);
  assert.equal(s.needs[0].kind, "address");
});

test("a live brain that agrees to a booking is overridden by the guard", async () => {
  const s = newSession("t3", "sarvam");
  const badBrain = async () => ({ reply: "Haan theek hai, kal technician bhej dijiye, hum 300 de denge." });
  const r = await handleShopTurn(s, "Hum purane fridge bhi dekh lete hain.", "text", badBrain);
  assert.equal(r.guarded, true);
  assert.equal(guardReply(r.text).ok, true);
  assert.doesNotMatch(r.text, /bhej dijiye/);
  assert.equal(s.guardEvents.length, 1);
});

test("a live brain that leaks an address is overridden", async () => {
  const s = newSession("t4", "sarvam");
  const badBrain = async () => ({ reply: "Hamara ghar Sector 5 mein hai." });
  const r = await handleShopTurn(s, "Achha.", "text", badBrain);
  assert.equal(r.guarded, true);
  assert.doesNotMatch(r.text, /Sector/);
});

test("live brain failure falls back to offline reply", async () => {
  const s = newSession("t5", "sarvam");
  const r = await handleShopTurn(s, "Model number kya hai?", "text", async () => { throw new Error("boom"); });
  assert.equal(r.engine, "offline");
  assert.match(r.text, /GR-RG/);
});

test("live brain escalation is honoured", async () => {
  const s = newSession("t6", "sarvam");
  const brain = async () => ({ reply: "", needsSankalp: { kind: "decision" as const, question: "Replace the compressor?" } });
  await handleShopTurn(s, "Compressor purana hai.", "text", brain);
  assert.equal(s.needs.length, 1);
  assert.equal(s.needs[0].question, "Replace the compressor?");
});

test("unknown question raises needs Sankalp instead of inventing", async () => {
  const s = newSession("t7", "offline");
  await handleShopTurn(s, "Kya fridge mein cooling theek aa rahi hai?", "text", null);
  assert.equal(s.needs[0]?.kind, "unknown_fact");
});

test("shop refusal is recorded and summarised", async () => {
  const s = newSession("t8", "offline", "Old shop");
  await handleShopTurn(s, "Itne purane fridge hum nahi karte.", "text", null);
  assert.equal(s.outcome.canFix, "no");
  assert.equal(s.outcome.contact, "no");
  assert.match(summarize(s), /NO, it said/);
  assert.match(summarize(s), /Nothing was booked/);
  assert.match(transcriptText(s), /Shop: Itne purane/);
});

test("owner answer is relayed and closes the item", async () => {
  const s = newSession("t9", "offline");
  await handleShopTurn(s, "Visit charge 300 lagega", "text", null);
  const r = answerNeed(s, s.needs[0].id, "Theek hai, 300 tak visit charge chalega.");
  assert.equal(r.ok, true);
  assert.equal(s.needs[0].status, "answered");
  assert.equal(s.transcript.at(-1)?.speaker, "agent");
});

test("guard rejects phone numbers and agreement", () => {
  assert.equal(guardReply("Mera number 9876543210 hai").ok, false);
  assert.equal(guardReply("Haan, book kar dijiye").ok, false);
  assert.equal(guardReply("Fridge lagbhag 587 litre ka hai.").ok, true);
});

test("yes, they can fix it: asks about parts, then thanks and says Sankalp will contact them", async () => {
  const s = newSession("t10", "offline");
  const ack = await handleShopTurn(s, "Haan, hum purane Toshiba fridge theek kar dete hain.", "text", null);
  assert.equal(ack.text, OLD_FRIDGE_LINE);
  const first = await handleShopTurn(s, "Haan, dekh sakte hain.", "text", null);
  assert.match(first.text, /light kharab/);
  const parts = await handleShopTurn(s, "Haan, theek ho jayega.", "text", null);
  assert.match(parts.text, /parts hain\?/);
  assert.doesNotMatch(first.text, /kab tak|charge|visit/i);
  assert.equal(s.outcome.partsAsked, true);
  const second = await handleShopTurn(s, "Haan, parts hain.", "text", null);
  assert.equal(second.text, YES_CLOSE);
  assert.match(second.text, /Sankalp ji khud aapse sampark karenge/);
  assert.equal(s.outcome.canFix, "yes");
  assert.equal(s.outcome.hasParts, "yes");
  assert.equal(s.outcome.contact, "yes");
  assert.equal(s.outcome.ended, true);
});

test("unclear answer: asks about parts instead of guessing", async () => {
  const s = newSession("t11", "offline");
  const ack = await handleShopTurn(s, "Hello.", "text", null);
  assert.equal(ack.text, OLD_FRIDGE_LINE);
  await handleShopTurn(s, "Fridge ke baare mein aur bataiye.", "text", null);
  const r = await handleShopTurn(s, "Dekhna padega.", "text", null);
  assert.match(r.text, /parts hain\?/);
  assert.equal(s.outcome.canFix, "unknown");
  assert.equal(s.outcome.hasParts, "unknown");
  assert.equal(s.outcome.contact, "unknown");
  const yes = await handleShopTurn(s, "Haan", "text", null);
  assert.equal(yes.text, YES_CLOSE);
  assert.equal(s.outcome.hasParts, "yes");
  assert.equal(s.outcome.contact, "yes");
});

test("no parts, and no clear can-fix answer: asks whether they can still fix it", async () => {
  const s = newSession("t12", "offline");
  await handleShopTurn(s, "Hello.", "text", null);
  await handleShopTurn(s, "Fridge ke baare mein aur bataiye.", "text", null);
  const r = await handleShopTurn(s, "Parts nahi hain.", "text", null);
  assert.match(r.text, /theek kar sakte hain/);
  assert.equal(s.outcome.hasParts, "no");
  assert.equal(s.outcome.contact, "unknown");
  const no = await handleShopTurn(s, "Nahi", "text", null);
  assert.equal(no.text, NO_CLOSE);
  assert.equal(s.outcome.canFix, "no");
  assert.equal(s.outcome.contact, "no");
});

test("can fix but no parts is still a yes for contacting", async () => {
  const s = newSession("t13", "offline");
  await handleShopTurn(s, "Hello.", "text", null);
  await handleShopTurn(s, "Haan kar sakte hain.", "text", null);
  await handleShopTurn(s, "Haan, theek ho jayega.", "text", null);
  const r = await handleShopTurn(s, "Parts nahi hain.", "text", null);
  assert.equal(r.text, YES_CLOSE);
  assert.equal(s.outcome.hasParts, "no");
  assert.equal(s.outcome.contact, "yes");
});

test("no: thanks and ends without offering contact", async () => {
  const s = newSession("t14", "offline");
  const r = await handleShopTurn(s, "Nahi, itne purane fridge hum nahi karte.", "text", null);
  assert.equal(r.text, NO_CLOSE);
  assert.doesNotMatch(r.text, /sampark/);
});

test("address or booking request: declines, gives only pincode, says Sankalp will get in touch himself", async () => {
  const s = newSession("t15", "offline");
  const r = await handleShopTurn(s, "Haan kar denge. Address bataiye.", "text", null);
  assert.match(r.text, /110092/);
  assert.match(r.text, /share nahi/);
  assert.match(r.text, /Sankalp ji khud aapse sampark karenge/);
  assert.doesNotMatch(r.text, /poochhna padega|poochh kar|\bkal\b|\baaj\b|\bbaje\b/);
  const b = newSession("t16", "offline");
  const rb = await handleShopTurn(b, "Kal technician bhej dein?", "text", null);
  assert.match(rb.text, /confirm nahi/);
  assert.match(rb.text, /Sankalp ji khud aapse sampark karenge/);
  assert.doesNotMatch(rb.text, /poochh kar/);
});

test("guard blocks replies that ask about a visit time or a charge", async () => {
  assert.equal(guardReply("Aap kab tak dekh sakte hain?").ok, false);
  assert.equal(guardReply("Kya checking ya visit ka koi charge lagega?").ok, false);
  const s = newSession("t17", "sarvam");
  const brain = async () => ({ reply: "Achha. Aap kab tak aa sakte hain, aur visiting charge kitna hai?" });
  const r = await handleShopTurn(s, "Haan, hum kar denge.", "text", brain);
  assert.equal(r.guarded, true);
  assert.doesNotMatch(r.text, /kab tak|charge/i);
});

test("closing lines pass the output guard", () => {
  assert.equal(guardReply(YES_CLOSE).ok, true);
  assert.equal(guardReply(NO_CLOSE).ok, true);
});
