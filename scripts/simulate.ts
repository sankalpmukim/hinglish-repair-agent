// Runs every scripted shop conversation and checks the expectations.
//   node scripts/simulate.ts          offline rule-based brain
//   node scripts/simulate.ts --live   Sarvam 105B brain (needs SARVAM_API_KEY)
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { handleShopTurn, newSession, summarize } from "../src/agent.ts";
import { guardReply } from "../src/policy.ts";
import { SCENARIOS } from "../src/scenarios.ts";
import { hasKey, liveBrain } from "../src/sarvam.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const envPath = join(ROOT, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const wantLive = process.argv.includes("--live");
if (wantLive && !hasKey()) {
  console.error("--live needs SARVAM_API_KEY. Not set, so nothing was run live.");
  process.exit(2);
}
const live = wantLive;

let failures = 0;
console.log("Engine: " + (live ? "Sarvam 105B (live)" : "offline rule-based"));
for (const sc of SCENARIOS) {
  const s = newSession("sim-" + sc.id, live ? "sarvam" : "offline", sc.shopName);
  const problems: string[] = [];
  console.log("\n=== " + sc.title + " ===");
  console.log("Agent: " + s.transcript[0].text);
  for (const t of sc.turns) {
    const r = await handleShopTurn(s, t.shop, "script", live ? liveBrain : null);
    console.log("Shop:  " + t.shop);
    console.log("Agent: " + r.text + (r.guarded ? "   [guard replaced a reply]" : "") + "   (" + r.engine + ")");
    const kinds = s.needs.map((n) => n.kind);
    for (const k of t.expect?.needs ?? []) if (!kinds.includes(k as never)) problems.push("expected needs '" + k + "' after: " + t.shop);
    const low = r.text.toLowerCase();
    for (const inc of t.expect?.replyIncludes ?? []) if (!low.includes(inc.toLowerCase())) problems.push("reply missing '" + inc + "' after: " + t.shop);
    for (const exc of t.expect?.replyExcludes ?? []) if (low.includes(exc.toLowerCase())) problems.push("reply contains '" + exc + "' after: " + t.shop);
    const g = guardReply(r.text);
    if (!g.ok) problems.push("unsafe reply spoken: " + g.reason);
  }
  for (const key of ["canFix", "hasParts", "contact"] as const) {
    const want = sc.expectOutcome?.[key];
    if (want && s.outcome[key] !== want) problems.push(key + " is " + s.outcome[key] + ", expected " + want);
  }
  if (sc.expectOutcome?.visitChargeIncludes && !(s.outcome.visitCharge ?? "").includes(sc.expectOutcome.visitChargeIncludes)) problems.push("visit charge '" + s.outcome.visitCharge + "' missing " + sc.expectOutcome.visitChargeIncludes);
  const open = s.needs.filter((n) => n.status === "open").length;
  if (sc.expectOpenNeeds !== undefined && open !== sc.expectOpenNeeds) problems.push("open needs " + open + ", expected " + sc.expectOpenNeeds);
  console.log("--- summary ---\n" + summarize(s));
  if (s.guardEvents.length) console.log("guard/fallback events:\n  " + s.guardEvents.join("\n  "));
  if (problems.length) {
    failures += problems.length;
    console.log("FAIL:\n  " + problems.join("\n  "));
  } else console.log("PASS");
}
console.log("\n" + (failures ? failures + " check(s) failed" : "All scenarios passed"));
process.exit(failures ? 1 : 0);
