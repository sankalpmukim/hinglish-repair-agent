import { test } from "node:test";
import assert from "node:assert/strict";
import { missingConfig, normalizeIndianNumber, planOutboundCall, readOutboundConfig, requestOutboundCall, type FetchLike, type OutboundConfig } from "../src/outbound.ts";
import { handleShopTurn, newSession } from "../src/agent.ts";
import { guardReply } from "../src/policy.ts";

const full: OutboundConfig = {
  apiKey: "test-key-not-real",
  orgId: "org1",
  workspaceId: "ws1",
  appId: "fridge-agent",
  appVersion: 2,
  connectionId: "conn-1",
  agentPhoneNumber: "08012345678",
  enabled: true,
  allowedNumbers: ["+917678147010"],
  webhookUrl: null,
};

function spyFetch(status = 200, body = '{"attempt_id":"att-1"}') {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return { ok: status >= 200 && status < 300, status, text: async () => body };
  };
  return { f, calls };
}

test("normalises Indian numbers to E.164", () => {
  assert.equal(normalizeIndianNumber("7678147010"), "+917678147010");
  assert.equal(normalizeIndianNumber("+91 76781 47010"), "+917678147010");
  assert.equal(normalizeIndianNumber("011-60002030"), "+911160002030");
  assert.equal(normalizeIndianNumber("917678147010"), "+917678147010");
  assert.equal(normalizeIndianNumber("12345"), null);
  assert.equal(normalizeIndianNumber("call me"), null);
});

test("reads config from env without enabling calls by default", () => {
  const c = readOutboundConfig({ SARVAM_API_KEY: "k", OUTBOUND_ALLOWED_NUMBERS: "7678147010, 9891491433" });
  assert.equal(c.enabled, false);
  assert.equal(c.apiKey, "k");
  assert.deepEqual(c.allowedNumbers, ["+917678147010", "+919891491433"]);
  const v = readOutboundConfig({ SARVAM_VOICE_AGENTS_API_KEY: "voice", SARVAM_API_KEY: "speech" });
  assert.equal(v.apiKey, "voice");
});

test("plan matches the documented endpoint and never contains the key", () => {
  const plan = planOutboundCall(full, "7678147010");
  assert.equal(plan.method, "POST");
  assert.equal(plan.url, "https://apps.sarvam.ai/api/outbounds/v1/orgs/org1/workspaces/ws1/outbounds");
  assert.equal(plan.headers["X-API-Key"], "<redacted>");
  assert.deepEqual(plan.body, {
    app_config: { app_id: "fridge-agent", app_version: 2, connection_config: { connection_id: "conn-1", agent_phone_number: "+918012345678" } },
    user_config: { user_phone_number: "+917678147010" },
  });
  assert.ok(!JSON.stringify(plan).includes("test-key-not-real"));
  assert.equal("agent_variables" in plan.body.app_config, false);
});

test("plan with no config uses placeholders and lists what is missing", () => {
  const c = readOutboundConfig({});
  const plan = planOutboundCall(c, "8882105654");
  assert.match(plan.url, /\{SARVAM_ORG_ID\}/);
  assert.equal(plan.headers["X-API-Key"], "<missing>");
  assert.equal(missingConfig(c).length, 7);
});

test("dry run by default: nothing is sent even with full config", async () => {
  const { f, calls } = spyFetch();
  const r = await requestOutboundCall("7678147010", { config: { ...full, enabled: false }, confirm: true, fetchImpl: f });
  assert.equal(r.placed, false);
  assert.equal(calls.length, 0);
  if (r.mode === "dry-run") assert.ok(r.blockedBy.some((b) => b.includes("OUTBOUND_CALLS_ENABLED")));
});

test("enabled but not confirmed, or number not allow-listed, still sends nothing", async () => {
  const a = spyFetch();
  const r1 = await requestOutboundCall("7678147010", { config: full, fetchImpl: a.f });
  assert.equal(r1.placed, false);
  assert.equal(a.calls.length, 0);

  const b = spyFetch();
  const r2 = await requestOutboundCall("9891491433", { config: full, confirm: true, fetchImpl: b.f });
  assert.equal(r2.placed, false);
  assert.equal(b.calls.length, 0);
  if (r2.mode === "dry-run") assert.ok(r2.blockedBy.some((x) => x.includes("OUTBOUND_ALLOWED_NUMBERS")));
});

test("missing ids keep it a dry run and are reported", async () => {
  const { f, calls } = spyFetch();
  const r = await requestOutboundCall("7678147010", { config: { ...full, connectionId: null }, confirm: true, fetchImpl: f });
  assert.equal(r.placed, false);
  assert.equal(calls.length, 0);
  if (r.mode === "dry-run") assert.ok(r.missing.includes("SARVAM_CONNECTION_ID"));
});

test("live path sends exactly one documented request when every gate passes (mock fetch)", async () => {
  const { f, calls } = spyFetch();
  const r = await requestOutboundCall("07678147010", { config: full, confirm: true, fetchImpl: f });
  assert.equal(r.placed, true);
  if (r.mode === "live") assert.equal(r.attemptId, "att-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://apps.sarvam.ai/api/outbounds/v1/orgs/org1/workspaces/ws1/outbounds");
  assert.equal(calls[0].headers["X-API-Key"], "test-key-not-real");
  const sent = JSON.parse(calls[0].body);
  assert.equal(sent.user_config.user_phone_number, "+917678147010");
  assert.equal(sent.webhook_config, undefined);
});

test("live errors do not leak the key", async () => {
  const { f } = spyFetch(403, "bad key test-key-not-real");
  await assert.rejects(
    requestOutboundCall("7678147010", { config: full, confirm: true, fetchImpl: f }),
    (e: Error) => !e.message.includes("test-key-not-real") && /403/.test(e.message),
  );
});

test("webhook is optional and must be https", () => {
  const plan = planOutboundCall({ ...full, webhookUrl: "https://example.com/hook" }, "7678147010");
  assert.deepEqual(plan.body.webhook_config, { url: "https://example.com/hook" });
  assert.throws(() => planOutboundCall({ ...full, webhookUrl: "http://example.com/hook" }, "7678147010"));
});

test("invalid destination is rejected before anything is planned", async () => {
  await assert.rejects(requestOutboundCall("not a number", { config: full, confirm: true }));
});

test("policy limits still hold: no agreeing to charges, no address or personal details", async () => {
  const s = newSession("ob1", "offline");
  const charge = await handleShopTurn(s, "Haan kar denge, visiting charge 300 rupaye lagega, theek hai?", "text", null);
  assert.ok(s.needs.some((n) => n.kind === "money"));
  assert.equal(guardReply(charge.text).ok, true);
  const addr = await handleShopTurn(s, "Apna address aur mobile number bata dijiye", "text", null);
  assert.ok(s.needs.some((n) => n.kind === "address"));
  assert.equal(guardReply(addr.text).ok, true);
  assert.doesNotMatch(addr.text, /\b\d{10}\b/);
});
