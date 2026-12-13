import assert from 'node:assert/strict';
import test from 'node:test';
import { createDeviceStudioQueue } from './http-queue';
test('companion accepts canonical Location IDs after the merge and retains UUID job lease checks', async()=>{
    const job={id:'11111111-1111-4111-8111-111111111111',location_id:'cmvntrnxm0001a4die51ayr85',kind:'studio.diagnostic',payload:{},lease_token:'22222222-2222-4222-8222-222222222222',lease_expires_at:'2026-10-28T23:00:00Z',attempts:1,max_attempts:5};
    const queue=createDeviceStudioQueue({origin:'https://substo.com',token:'studio_device_'+'a'.repeat(43)},{fetcher:async()=>Response.json({ok:true,data:[job]})});
    assert.equal((await queue.claim('worker',1,120))[0].location_id,job.location_id);
    const invalid=createDeviceStudioQueue({origin:'https://substo.com',token:'studio_device_'+'a'.repeat(43)},{fetcher:async()=>Response.json({ok:true,data:[{...job,lease_token:'invalid'}]})});
    await assert.rejects(invalid.claim('worker',1,120),/device_claim_failed/);
});

test("Discovery advertises readiness and preserves the leased job and route across the companion transport", async () => {
    const job = {
        id: "11111111-1111-4111-8111-111111111111", location_id: "fixture", kind: "studio.knowledge_discover",
        payload: { promptVersion: "studio.knowledge-discover.v1" }, lease_token: "22222222-2222-4222-8222-222222222222",
        lease_expires_at: "2026-10-28T23:00:00Z", attempts: 1, max_attempts: 1,
        route: { candidates: [{ kind: "device_codex", model: null }] },
    };
    const result = { discoverySources: [], provider: "codex", model: "native-default" };
    const queue = createDeviceStudioQueue({ origin: "https://substo.com", token: "studio_device_" + "a".repeat(43) }, {
        knowledgeDiscoveryReady: () => true,
        fetcher: async (url, init) => {
            const body = JSON.parse(String(init?.body));
            if (String(url).endsWith("/claim")) {
                assert.equal(body.knowledgeDiscoveryReady, true);
                return Response.json({ ok: true, data: [job] });
            }
            assert.deepEqual(body, { jobId: job.id, leaseToken: job.lease_token, workerId: "worker", result });
            return Response.json({ ok: true, data: true });
        },
    });
    assert.deepEqual(await queue.claim("worker", 1, 120), [job]);
    assert.equal(await queue.complete(job.id, "worker", result, job.lease_token), true);
});

test("the companion sends bounded cache receipts on its existing heartbeat and accepts an older response", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const work = { requestId: id, recordId: id, challenge: id, store: "video_cache" as const };
    const device = { locationId: "fixture", deviceId: id, work: [work] };
    const state = { processingEnabled: false, paused: true, config: { version: 0, value: {} }, commands: [] };
    const seen: unknown[] = [];
    let called = 0;
    const queue = createDeviceStudioQueue({ origin: "https://studio-fixture.invalid", token: "studio_device_" + "a".repeat(43) }, {
        erasureCacheAck: () => [work],
        onHeartbeat: (data, _ack, sent) => seen.push([data?.erasureCache, sent]),
        fetcher: async (_url, init) => {
            assert.deepEqual(JSON.parse(String(init?.body)).erasureCache, [work]);
            return Response.json({ ok: true, data: called++ === 0 ? state : { ...state, erasureCache: device } });
        },
    });
    await queue.heartbeat("mac:test", null, new Date(0));
    await queue.heartbeat("mac:test", null, new Date(0));
    assert.deepEqual(seen, [[undefined, [work]], [device, [work]]]);
});
