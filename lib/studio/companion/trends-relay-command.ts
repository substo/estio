/**
 * Studio Trends phase 5 (subtask 3): the `trends-relay` command.
 *
 *   trends-relay --lease <lease id>   Lets the gateway's Trends listener use this Mac's network for one active relay lease. The lease is
 *                                     opened by the account that owns the grant, in Studio. This command asks the server for a 60-second
 *                                     token for that lease, connects the relay client, and keeps the lease alive. It stops, at once, when
 *                                     the server stops or refuses the lease, the lease expires, the Mac sleeps or its clock jumps, or
 *                                     Ctrl+C. A stopped lease never resumes: a fresh lease and a fresh command are needed.
 *
 * It reports no usage: the gateway sees every byte and reports it. It never opens a lease, never extends one, never retries a denial.
 */
import { createLeaseRunner, type LeaseApi, type LeaseRun, type LeaseRunnerDeps } from "./trends-browser-lease";
import type { RelayTokenOutcome } from "./trends-browser-api";
import { createTrendsRelayClient, type RelayEnd } from "./trends-relay";

export interface TrendsRelayApi extends LeaseApi { relayToken(leaseId: string): Promise<RelayTokenOutcome> }

/** The one gateway domain both apps use (the Android app pins the same suffix). Substo Macs reach the gateway on it too. */
export const TRUSTED_GATEWAY_SUFFIXES = ["estio.co"] as const;

/**
 * The gateway socket must be `wss` with no credentials, query or fragment, end in `/v1/trends-device`, and sit on the app's own host, a
 * subdomain of it, or the shared gateway domain. A local app (tests) may use `ws` on loopback only. Null when it is acceptable.
 */
export function relayEndpointIssue(appOrigin: string, gatewayUrl: string): string | null {
  let app: URL; let gateway: URL;
  try { app = new URL(appOrigin); gateway = new URL(gatewayUrl); } catch { return "invalid_gateway_url"; }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(app.hostname);
  if (gateway.protocol !== (loopback ? "ws:" : "wss:")) return "invalid_gateway_url";
  if (gateway.username || gateway.password || gateway.search || gateway.hash || !gateway.pathname.endsWith("/v1/trends-device")) return "invalid_gateway_url";
  const host = gateway.hostname;
  const within = (suffix: string) => host === suffix || host.endsWith(`.${suffix}`);
  return within(app.hostname) || (!loopback && TRUSTED_GATEWAY_SUFFIXES.some(within)) ? null : "gateway_host_mismatch";
}

export type TrendsRelayRun =
  | { ok: true; end: RelayEnd }
  | { ok: false; reason: string };

export async function runTrendsRelay(deps: {
  api: TrendsRelayApi;
  appOrigin: string;
  leaseId: string;
  signal?: AbortSignal;
  runner?: ReturnType<typeof createLeaseRunner>;
  runnerDeps?: Partial<LeaseRunnerDeps>;
  print?: (line: string) => void;
}): Promise<TrendsRelayRun> {
  const print = deps.print ?? (line => console.log(line));
  const token = await deps.api.relayToken(deps.leaseId);
  if (token.kind === "unreachable") { print("Could not reach Studio. The relay was not started."); return { ok: false, reason: "unreachable" }; }
  if (token.kind === "denied") { print(`Studio refused this relay (${token.reason}). Nothing was started.`); return { ok: false, reason: token.reason }; }
  const endpointIssue = relayEndpointIssue(deps.appOrigin, token.gatewayUrl);
  if (endpointIssue) { print("The relay address Studio returned is not trusted. Nothing was started."); return { ok: false, reason: endpointIssue }; }
  let client: ReturnType<typeof createTrendsRelayClient>;
  try { client = createTrendsRelayClient({ endpoint: token.gatewayUrl, token: token.token, platform: token.platform, destinations: token.destinations }); }
  catch { print("This lease has no destination this Mac may reach. Nothing was started."); return { ok: false, reason: "no_destination_in_common" }; }
  const runner = deps.runner ?? createLeaseRunner({ api: deps.api, ...(deps.runnerDeps ?? {}) });
  print("Relay is on for this lease. Studio uses this Mac's network for the platform you approved, and nothing else. Press Ctrl+C to stop.");
  const run: LeaseRun<RelayEnd> = await runner.run({ id: deps.leaseId, expiresAt: token.leaseExpiresAt, profileId: null }, ({ signal }) => client.run(signal), deps.signal);
  if (!run.ok) { print(`Relay stopped (${run.reason}).`); return { ok: false, reason: run.reason }; }
  print(`Relay ended (${run.value.reason}).`);
  return { ok: true, end: run.value };
}
