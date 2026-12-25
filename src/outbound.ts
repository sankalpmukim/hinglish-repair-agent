// Outbound-call adapter for Sarvam Voice Agents "Instant Outbound".
//
// Documented call path (checked 25 Dec 2026):
//   POST https://apps.sarvam.ai/api/outbounds/v1/orgs/{org_id}/workspaces/{workspace_id}/outbounds
//   Header: X-API-Key: <workspace API key>
//   Body: app_config { app_id, app_version, connection_config { connection_id, agent_phone_number } },
//         user_config { user_phone_number }, webhook_config? { url, metadata? }
//   Response: { attempt_id }
//   https://docs.sarvam.ai/api-reference/instant-outbound/create
//
// Important: this endpoint asks a Sarvam-HOSTED voice agent (app_id + app_version) to call
// user_phone_number. Sarvam runs the speech-in / model / speech-out loop on its side.
// It does not stream the phone audio into this app's handleShopTurn loop. So the
// deterministic policy in policy.ts does not run on a phone call unless the same rules
// are rebuilt inside the hosted agent (instructions, and optionally an API tool).
//
// Safety: dry run by default. Nothing is sent unless ALL of these hold:
//   1. OUTBOUND_CALLS_ENABLED=true
//   2. the caller passes confirm: true
//   3. the destination is on OUTBOUND_ALLOWED_NUMBERS
//   4. every required id and the API key are present
// The request never carries agent_variables, so no fridge, address or personal data
// is attached to the call by this adapter.

export const OUTBOUND_BASE = "https://apps.sarvam.ai/api/outbounds";

export type OutboundConfig = {
  apiKey: string | null;
  orgId: string | null;
  workspaceId: string | null;
  appId: string | null;
  appVersion: number | null;
  connectionId: string | null;
  agentPhoneNumber: string | null;
  enabled: boolean;
  allowedNumbers: string[];
  webhookUrl: string | null;
};

export type OutboundRequestBody = {
  app_config: {
    app_id: string;
    app_version: number;
    connection_config: { connection_id: string; agent_phone_number: string };
  };
  user_config: { user_phone_number: string };
  webhook_config?: { url: string };
};

export type PlannedCall = {
  method: "POST";
  url: string;
  headers: { "Content-Type": "application/json"; "X-API-Key": "<redacted>" | "<missing>" };
  body: OutboundRequestBody;
};

export type OutboundResult =
  | { mode: "dry-run"; placed: false; plan: PlannedCall; missing: string[]; blockedBy: string[] }
  | { mode: "live"; placed: true; attemptId: string; plan: PlannedCall };

const clean = (v: string | undefined) => {
  const t = v?.trim();
  return t ? t : null;
};

/** Reads configuration from env. Never returns or logs the key anywhere except apiKey, which callers must not print. */
export function readOutboundConfig(env: NodeJS.ProcessEnv = process.env): OutboundConfig {
  const version = clean(env.SARVAM_AGENT_APP_VERSION);
  const versionNum = version && /^\d+$/.test(version) ? Number(version) : null;
  return {
    apiKey: clean(env.SARVAM_VOICE_AGENTS_API_KEY) ?? clean(env.SARVAM_API_KEY),
    orgId: clean(env.SARVAM_ORG_ID),
    workspaceId: clean(env.SARVAM_WORKSPACE_ID),
    appId: clean(env.SARVAM_AGENT_APP_ID),
    appVersion: versionNum && versionNum >= 1 ? versionNum : null,
    connectionId: clean(env.SARVAM_CONNECTION_ID),
    agentPhoneNumber: clean(env.SARVAM_AGENT_PHONE_NUMBER),
    enabled: /^(1|true|yes)$/i.test(env.OUTBOUND_CALLS_ENABLED?.trim() ?? ""),
    allowedNumbers: (env.OUTBOUND_ALLOWED_NUMBERS ?? "")
      .split(",")
      .map((n) => normalizeIndianNumber(n))
      .filter((n): n is string => n !== null),
    webhookUrl: clean(env.OUTBOUND_WEBHOOK_URL),
  };
}

/**
 * Normalises an Indian phone number to E.164 (+91XXXXXXXXXX).
 * Accepts 10 digits, 0 + 10 digits, 91 + 10 digits, +91 + 10 digits, and landlines
 * written with an STD code (for example 011-60002030). Returns null if it can't.
 */
export function normalizeIndianNumber(raw: string): string | null {
  let d = raw.replace(/[\s\-().]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (!/^\d+$/.test(d)) return null;
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length !== 10) return null;
  return "+91" + d;
}

export function missingConfig(c: OutboundConfig): string[] {
  const missing: string[] = [];
  if (!c.apiKey) missing.push("SARVAM_VOICE_AGENTS_API_KEY (or SARVAM_API_KEY)");
  if (!c.orgId) missing.push("SARVAM_ORG_ID");
  if (!c.workspaceId) missing.push("SARVAM_WORKSPACE_ID");
  if (!c.appId) missing.push("SARVAM_AGENT_APP_ID");
  if (!c.appVersion) missing.push("SARVAM_AGENT_APP_VERSION");
  if (!c.connectionId) missing.push("SARVAM_CONNECTION_ID");
  if (!c.agentPhoneNumber) missing.push("SARVAM_AGENT_PHONE_NUMBER");
  else if (!normalizeIndianNumber(c.agentPhoneNumber)) missing.push("SARVAM_AGENT_PHONE_NUMBER (not a valid Indian number)");
  return missing;
}

const PLACEHOLDER = {
  org: "{SARVAM_ORG_ID}",
  ws: "{SARVAM_WORKSPACE_ID}",
  app: "{SARVAM_AGENT_APP_ID}",
  conn: "{SARVAM_CONNECTION_ID}",
  from: "{SARVAM_AGENT_PHONE_NUMBER}",
};

/** Builds the request that would be sent. The key is never put in the returned plan. */
export function planOutboundCall(c: OutboundConfig, toNumber: string): PlannedCall {
  const to = normalizeIndianNumber(toNumber);
  if (!to) throw new Error("Destination is not a valid Indian phone number.");
  const from = c.agentPhoneNumber ? normalizeIndianNumber(c.agentPhoneNumber) : null;
  const body: OutboundRequestBody = {
    app_config: {
      app_id: c.appId ?? PLACEHOLDER.app,
      app_version: c.appVersion ?? 1,
      connection_config: {
        connection_id: c.connectionId ?? PLACEHOLDER.conn,
        agent_phone_number: from ?? PLACEHOLDER.from,
      },
    },
    user_config: { user_phone_number: to },
  };
  if (c.webhookUrl) {
    if (!/^https:\/\//i.test(c.webhookUrl)) throw new Error("OUTBOUND_WEBHOOK_URL must be an https URL.");
    body.webhook_config = { url: c.webhookUrl };
  }
  const seg = (v: string | null, ph: string) => encodeURIComponent(v ?? ph).replace(/%7B/g, "{").replace(/%7D/g, "}");
  return {
    method: "POST",
    url: OUTBOUND_BASE + "/v1/orgs/" + seg(c.orgId, PLACEHOLDER.org) + "/workspaces/" + seg(c.workspaceId, PLACEHOLDER.ws) + "/outbounds",
    headers: { "Content-Type": "application/json", "X-API-Key": c.apiKey ? "<redacted>" : "<missing>" },
    body,
  };
}

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * Plans a call and, only when every safety gate passes, sends it.
 * Default is a dry run: it returns the plan and the list of reasons a live call is blocked.
 */
export async function requestOutboundCall(
  toNumber: string,
  opts: { confirm?: boolean; config?: OutboundConfig; fetchImpl?: FetchLike } = {},
): Promise<OutboundResult> {
  const c = opts.config ?? readOutboundConfig();
  const plan = planOutboundCall(c, toNumber);
  const to = plan.body.user_config.user_phone_number;
  const missing = missingConfig(c);
  const blockedBy: string[] = [];
  if (!c.enabled) blockedBy.push("OUTBOUND_CALLS_ENABLED is not true");
  if (opts.confirm !== true) blockedBy.push("confirm was not passed");
  if (!c.allowedNumbers.includes(to)) blockedBy.push("destination is not on OUTBOUND_ALLOWED_NUMBERS");

  if (missing.length > 0 || blockedBy.length > 0) return { mode: "dry-run", placed: false, plan, missing, blockedBy };

  const doFetch = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  const res = await doFetch(plan.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": c.apiKey as string },
    body: JSON.stringify(plan.body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text().catch(() => "");
  const safe = text.replaceAll(c.apiKey as string, "[redacted]").slice(0, 300);
  if (!res.ok) throw new Error("Sarvam outbound call returned " + res.status + ": " + safe);
  let attemptId = "";
  try {
    attemptId = String((JSON.parse(text) as { attempt_id?: unknown }).attempt_id ?? "");
  } catch {
    attemptId = "";
  }
  if (!attemptId) throw new Error("Sarvam outbound call returned no attempt_id: " + safe);
  return { mode: "live", placed: true, attemptId, plan };
}
