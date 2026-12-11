import Redis from "ioredis";

const channel = "studio:hosted-claim-wake";
const connection = {
  host: process.env.REDIS_HOST || "127.0.0.1",
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: 0,
  connectTimeout: 1_000,
};

let publisher: Redis | undefined;

/** The queue is durable in PostgreSQL. Redis carries only a hint to end idle backoff. */
export async function publishHostedClaimWake() {
  if (!publisher) {
    publisher = new Redis({ ...connection, commandTimeout: 1_000, lazyConnect: true });
    publisher.on("error", ignoreTransportError);
  }
  try { await publisher.publish(channel, "work"); } catch { /* an idle poll still discovers this job */ }
}

function ignoreTransportError() {
  // The worker retains its normal polling schedule if Redis is unavailable.
}

export function listenForHostedClaimWake() {
  const subscriber = new Redis({ ...connection, autoResubscribe: false });
  let wake = new AbortController();
  subscriber.on("error", ignoreTransportError);
  subscriber.on("message", incoming => {
    if (incoming !== channel) return;
    const previous = wake;
    wake = new AbortController();
    previous.abort();
  });
  subscriber.on("ready", () => { void subscriber.subscribe(channel).catch(ignoreTransportError); });
  return { signal: () => wake.signal, close: () => subscriber.disconnect() };
}
