import assert from "node:assert/strict";
import test from "node:test";
import type { StudioDb } from "../db";
import { readDeviceCommand } from "../devices-policy";
import type { TrendsInboxAccess } from "./inbox-service";
import { trendsProcessingLocations, type ProcessingPlanInput } from "./processing-policy";
import { createTrendsProcessingHandlers } from "./processing-route-handlers";

const id = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const key = "03ac0352-c927-4f10-908c-1e87f4d3fa32";
const source = { recordId: id, recordVersion: 3, evidenceVersion: "a".repeat(64), archived: false, pending: false, reference: true };
const route = { deviceId: id, kind: "device_codex" as const, model: null };
const plan: ProcessingPlanInput = {
  expectedVersion: 2, post: true, source, routes: [{ ...route, deviceLabel: "My Mac", readiness: "mac_offline" }], intent: null,
};
const command = { expectedVersion: 2, requestId: key, confirmRights: true, route, evidence: {
  type: "saved_transcript", recordId: id, recordVersion: 3, evidenceVersion: source.evidenceVersion,
} };

function handlers(options: { enabled?: boolean; member?: boolean; impersonating?: boolean; plan?: ProcessingPlanInput; error?: string } = {}) {
  const calls: Array<{ name: string; args: unknown }> = [];
  const call: StudioDb["call"] = async <T>(name: string, args?: Record<string, unknown>) => {
    calls.push({ name, args });
    if (options.error) throw { code: options.error };
    return (name.endsWith("_plan") ? options.plan ?? plan : { recordId: id }) as T;
  };
  const ctx: TrendsInboxAccess = {
    access: { app: "substo", locationId: "loc-a", userId: "owner", locationName: "Location A", role: "ADMIN" },
    enabled: true, available: true, member: options.member ?? true, isAdmin: true, settingsVersion: 1,
  };
  return { calls, ...createTrendsProcessingHandlers({
    db: { call }, getAccess: async () => ctx, isImpersonating: async () => options.impersonating ?? false,
    enabled: location => location === "loc-a" && options.enabled === true,
  }) };
}

function request(body: unknown, origin = "https://substo.com") {
  return new Request("https://substo.com/api/studio/trends/processing", { method: "POST",
    headers: { origin, host: "substo.com", "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("the processing switch is additive, exact, scoped and off by default", () => {
  const env = { STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: "loc-a, loc-b" };
  assert.deepEqual([...trendsProcessingLocations(env)], []);
  assert.deepEqual([...trendsProcessingLocations({ ...env, STUDIO_TRENDS_PROCESSING_ENABLED: "true" })], []);
  assert.deepEqual([...trendsProcessingLocations({ STUDIO_TRENDS_PROCESSING_ENABLED: "1" })], []);
  assert.deepEqual([...trendsProcessingLocations({ ...env, STUDIO_TRENDS_PROCESSING_ENABLED: "1" })], ["loc-a", "loc-b"]);
});

test("preview discloses rights, pinned offline Mac, funding and alternatives via a read only", async () => {
  const api = handlers({ enabled: true });
  const result = await api.get("loc-a", id);
  assert.equal(result.headers.get("cache-control"), "no-store");
  const { actions } = await result.json();
  assert.equal(actions.linkedMedia.allowed, false);
  assert.equal(actions.importLink.allowed, true);
  assert.equal(actions.summarizeTranscript.allowed, true);
  assert.equal(actions.summarizeTranscript.paidApi, false);
  assert.equal(actions.summarizeTranscript.funding, "personal_subscription");
  assert.equal(actions.summarizeTranscript.rights, "authorized_transcript");
  assert.deepEqual(actions.summarizeTranscript.routes, plan.routes);
  assert.deepEqual(actions.summarizeTranscript.evidenceModes, ["saved_transcript"]);
  assert.equal(actions.authorizedUpload.route, "requester_paired_mac_local_transcription");
  assert.equal(actions.knowledgeReview.explicit, true);
  assert.deepEqual(api.calls, [{ name: "studio_trends_processing_plan",
    args: { p_app: "substo", p_location_id: "loc-a", p_user: "owner", p_contender_id: id } }]);
});

test("no Mac leaves link import, paste and local upload available", async () => {
  const api = handlers({ enabled: true, plan: { ...plan, routes: [], source: null } });
  const { actions } = await (await api.get("loc-a", id)).json();
  assert.equal(actions.importLink.allowed, true);
  assert.deepEqual(actions.summarizeTranscript.evidenceModes, ["paste_transcript"]);
  assert.equal(actions.summarizeTranscript.reason, "mac_route_unavailable");
  assert.equal(actions.authorizedUpload.funding, "local");
});

test("disabled, unauthorized and impersonating sessions cannot reach processing SQL", async () => {
  const off = handlers();
  assert.deepEqual(await (await off.get("loc-a", id)).json(), { enabled: false });
  assert.equal((await off.post(request(command), "loc-a", id)).status, 403);
  const imp = handlers({ enabled: true, impersonating: true });
  assert.equal((await imp.get("loc-a", id)).status, 403);
  const member = handlers({ enabled: true, member: false });
  assert.equal((await member.post(request(command), "loc-a", id)).status, 403);
  assert.deepEqual([...off.calls, ...imp.calls, ...member.calls], []);
});

test("confirmation needs verified Origin, explicit rights and only supported route and evidence", async () => {
  const api = handlers({ enabled: true });
  assert.equal((await api.post(request(command, "https://wrong.test"), "loc-a", id)).status, 403);
  for (const body of [
    { ...command, confirmRights: false },
    { ...command, leaseId: id },
    { ...command, userId: "teammate" },
    { ...command, route: { ...route, kind: "openai_key" } },
    { ...command, evidence: { type: "cloud_browser", leaseId: id } },
    { ...command, evidence: { type: "paste_transcript", recordId: id, recordVersion: null, transcript: "Text" } },
  ]) assert.equal((await api.post(request(body), "loc-a", id)).status, 400);
  assert.deepEqual(api.calls, []);
  assert.equal((await api.post(request(command), "loc-a", id)).status, 200);
  assert.deepEqual(api.calls, [{ name: "studio_trends_confirm_processing", args: {
    p_app: "substo", p_location_id: "loc-a", p_user: "owner", p_contender_id: id,
    p_expected_version: 2, p_request_id: key, p_record_id: id, p_record_version: 3, p_evidence_version: source.evidenceVersion,
    p_transcript: null, p_device_id: id, p_route_kind: "device_codex", p_model: null, p_confirm_rights: true,
  } }]);
});

test("server conflicts stay typed and omit SQL details", async () => {
  const api = handlers({ enabled: true, error: "TP003" });
  const response = await api.post(request(command), "loc-a", id);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).reason, "route_changed");
});

test("the companion cannot supply the server's processing switch", () => {
  const identity = { workerId: "test-mac", trendsProcessingAllowed: true };
  assert.equal(readDeviceCommand("claim_scheduled", {
    ...identity, resourceMode: "normal", limit: 1, leaseSeconds: 30, summaryReady: true,
  }).trendsProcessingAllowed, undefined);
  assert.equal(readDeviceCommand("extend", {
    ...identity, jobId: id, leaseToken: key, leaseSeconds: 30,
  }).trendsProcessingAllowed, undefined);
});
