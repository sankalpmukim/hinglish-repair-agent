import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeShop, guardReply } from "../src/policy.ts";
import { answerNeed, handleShopTurn, newSession, summarize, transcriptText } from "../src/agent.ts";
import { OPENING_LINE } from "../src/facts.ts";

test("opening introduces the call, the three issues and asks about an old fridge", () => {
  assert.match(OPENING_LINE, /Sankalp ji ki taraf se/);
  assert.match(OPENING_LINE, /light kharab/);
  assert.match(OPENING_LINE, /awaaz/);
  assert.match(OPENING_LINE, /nami/);
  assert.match(OPENING_LINE, /2010/);
  assert.match(OPENING_LINE, /110092/);
  assert.equal(guardReply(OPENING_LINE).ok, true);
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

test("charge request raises needs Sankalp and does not agree", async () => {
  const s = newSession("t1", "offline");
  const r = await handleShopTurn(s, "Haan, hum kar denge. Visit charge 350 lagega.", "text", null);
  assert.equal(s.needs.length, 1);
  assert.equal(s.needs[0].kind, "money");
  assert.match(r.text, /poochh kar/);
  assert.equal(s.outcome.visitCharge, "₹350");
  assert.equal(s.outcome.canHelp, "yes");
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
  assert.equal(s.outcome.canHelp, "no");
  assert.match(summarize(s), /said no/);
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
