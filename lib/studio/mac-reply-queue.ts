import "server-only";
import Redis from "ioredis";
import { studioDb } from "./studio-db";
import type { ReplyRealm } from "@/lib/conversations/reply-rules";
import { macEnabled, macOffer } from "./mac-reply-access";
import { macInput, macPrompt, macResult, macTarget, type MacStatus, type MacTarget } from "./mac-reply-policy";

// Studio owns durable request IDs and single-use device leases. The job holds references only.
// The server reconstructs the disclosed fields at claim. The output lives only until the original deadline.
let redis: Redis | undefined;
function temporary() {
  if (!redis) {
    redis = new Redis({
      host: process.env.REDIS_HOST || "127.0.0.1",
      port: Number(process.env.REDIS_PORT || 6379),
      connectTimeout: 1000,
      commandTimeout: 1500,
      maxRetriesPerRequest: 0,
      lazyConnect: true,
    });
    redis.on("error", () => {}); // Never log a draft or command arguments.
  }
  return redis;
}
type Job = {
  id: string;
  device_id: string;
  payload: { app: ReplyRealm; target: MacTarget; token: string; requestId: string; expiresAt: string; consent: true };
  status: string;
  attempts: number;
  lease_expires_at: string | null;
  lease_token: string;
};
const failed: MacStatus = { status: "failed" };
const cacheKey = (id: string) => "studio:reply-preview:" + id;
async function current(job: Job) {
  const { app, token, expiresAt, consent, target } = job.payload;
  if (!consent || !macEnabled(app) || !(Date.parse(expiresAt) > Date.now())) return null;
  const offer = await macOffer(app, macTarget.parse(target), job.payload.requestId);
  return offer?.token === token && offer.device.deviceId === job.device_id ? offer : null;
}

const queue = (app: ReplyRealm, action: string, data: Record<string, unknown>) =>
  studioDb.call<Job | null>("studio_mac_reply", { p_app: app, p_action: action, p_data: data });

async function invalidate(job: Job) {
  await queue(job.payload.app, "invalidate", { id: job.id, token: job.payload.token });
  await temporary()
    .del(cacheKey(job.id))
    .catch(() => {});
}

export async function macRequest(
  app: ReplyRealm,
  target: MacTarget,
  requestId: string,
  action: "start" | "read" | "cancel",
  token?: string,
): Promise<MacStatus> {
  const values: Record<string, unknown> = { target, requestId };
  if (action === "start") {
    const offer = await macOffer(app, target, requestId);
    if (!offer || offer.token !== token) return failed;
    await temporary().ping();
    Object.assign(values, { deviceId: offer.device.deviceId, token, consent: true });
  }
  const job = await queue(app, action, values);
  if (!job) return action === "read" ? { status: "unknown" } : failed;
  if (job.status === "cancelled") {
    if (action === "cancel")
      await temporary()
        .del(cacheKey(job.id))
        .catch(() => {});
    return { status: "cancelled" };
  }
  if (job.status === "failed" || (token && token !== job.payload.token)) return failed;
  if (!(await current(job)) || (job.lease_expires_at && Date.parse(job.lease_expires_at) <= Date.now())) {
    await invalidate(job);
    return job.attempts ? { status: "unknown" } : failed;
  }
  if (job.status === "queued" || job.status === "running") return { status: job.status };
  if (job.status !== "succeeded") return failed;
  const reply = await temporary().get(cacheKey(job.id));
  const checked = reply && (await queue(app, "read", values));
  return checked && checked.status === "succeeded" ? { status: "completed", reply: reply! } : { status: "unknown" };
}

export async function claimMacReply(hash: string, app: ReplyRealm, worker: string, seconds: number) {
  if (!macEnabled(app)) return null;
  const job = await queue(app, "claim", { hash, worker, seconds });
  if (!job) return null;
  const offer = await current(job);
  if (!offer) {
    await invalidate(job);
    return null;
  }
  const { deviceId, configVersion, provider, model } = offer.device;
  const { requestId, expiresAt, target } = job.payload;
  const payload = macInput.parse({
    requestId,
    consent: true,
    promptVersion: macPrompt,
    deviceId,
    configVersion,
    expiresAt,
    provider,
    model,
    ...offer.fields,
  });
  if (!(await queue(app, "check", { hash, worker, id: job.id, lease: job.lease_token }))) return null;
  return {
    id: job.id,
    kind: "studio.reply_draft",
    location_id: target.locationId,
    device_id: deviceId,
    created_by_clerk_user_id: target.accountId,
    attempts: 1,
    max_attempts: 1,
    lease_token: job.lease_token,
    lease_expires_at: job.lease_expires_at!,
    payload,
  };
}

export async function finishMacReply(hash: string, app: ReplyRealm, operation: string, body: Record<string, unknown>) {
  const lost = operation === "fail" ? "lease_lost" : false;
  const binding = { hash, worker: body.workerId, id: body.jobId, lease: body.leaseToken };
  const job = await queue(app, "check", binding);
  if (!job) return lost;
  const offer = await current(job);
  if (!offer || operation === "fail") {
    await invalidate(job);
    return operation === "fail" ? "failed" : lost;
  }
  if (operation === "extend") return !!(await queue(app, "extend", { ...binding, seconds: body.leaseSeconds }));
  if (operation !== "complete") return false;
  const result = macResult.parse(body.result);
  if (result.requestId !== job.payload.requestId || result.executionUsage.provider !== offer.device.provider)
    return false;
  const remaining = Date.parse(job.payload.expiresAt) - Date.now();
  if (remaining <= 0 || !(await temporary().set(cacheKey(job.id), result.output.reply, "PX", remaining, "NX")))
    return false;
  const done = await queue(app, "complete", { ...binding, requestId: result.requestId, usage: result.executionUsage });
  if (!done) await temporary().del(cacheKey(job.id));
  return !!done;
}
