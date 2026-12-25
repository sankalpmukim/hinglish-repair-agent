// Prints the outbound-call request that WOULD be sent to a shop. Never places a call:
// this script always runs as a dry run, whatever the environment says.
//
//   node scripts/outbound-plan.ts 7678147010
import { missingConfig, planOutboundCall, readOutboundConfig } from "../src/outbound.ts";

const to = process.argv[2];
if (!to) {
  console.error("Usage: node scripts/outbound-plan.ts <shop phone number>");
  process.exit(2);
}
const config = readOutboundConfig();
const plan = planOutboundCall(config, to);
const missing = missingConfig(config);
console.log("Dry run only. No call is placed by this script.\n");
console.log(JSON.stringify(plan, null, 2));
console.log("\nMissing configuration: " + (missing.length ? missing.join(", ") : "none"));
console.log("Live calls enabled (OUTBOUND_CALLS_ENABLED): " + (config.enabled ? "yes" : "no"));
console.log("Allowed destination numbers: " + config.allowedNumbers.length);
