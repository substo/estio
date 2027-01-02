import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readDeviceCommand, safeDeviceCapabilities } from '../devices-policy';
import { StudioCompletionPending } from '../worker/queue';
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

test("a project pass replays its persisted completion before the next scheduled claim", async t => {
    const directory = await mkdtemp(join(tmpdir(), "project-completion-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const credentials = { origin: "https://studio-fixture.invalid", token: "studio_device_" + "a".repeat(43) };
    const id = "11111111-1111-4111-8111-111111111111";
    const lease = "22222222-2222-4222-8222-222222222222";
    const result = { knowledgeAgent: true, projectPass: true, capability: id, provider: "codex", model: "fixture",
        usage: { input: 400, output: 100, cached: 0 }, wallMs: 42 };
    const seen: string[] = [];
    const queue = createDeviceStudioQueue(credentials, {
        knowledgeCompletionDirectory: directory,
        fetcher: async () => { throw new Error("fixture response lost"); },
    });
    await assert.rejects(queue.complete(id, "worker:old", result, lease), StudioCompletionPending);
    assert.deepEqual(await readdir(directory), [`${lease}.json`]);

    const resumed = createDeviceStudioQueue(credentials, {
        knowledgeCompletionDirectory: directory,
        knowledgeAgentReady: () => true,
        fetcher: async (url, init) => {
            const response = JSON.parse(String(init?.body));
            if (String(url).endsWith("/complete")) {
                const parsed = readDeviceCommand("complete", response);
                assert.deepEqual(parsed, { jobId: id, workerId: "worker:old", leaseToken: lease, result });
                seen.push("complete");
                return Response.json({ ok: true, data: true });
            }
            const claim = readDeviceCommand("claim_scheduled", response);
            assert.equal(claim.knowledgeProjectContinuationVersion, 1);
            assert.equal(claim.knowledgeProjectOllamaVersion, 1);
            assert.equal(claim.resourceMode, "normal");
            seen.push("claim");
            return Response.json({ ok: true, data: { jobs: [], maintenanceAllowed: true } });
        },
    });
    const oldReport = { knowledgeAgentVersion: 1, knowledgeProjectAccessVersion: 1, knowledgeProjectContinuationVersion: 1 };
    assert.equal(safeDeviceCapabilities(oldReport).knowledgeProjectContinuationVersion, 1);
    assert.equal(safeDeviceCapabilities(oldReport).knowledgeProjectOllamaVersion, undefined);
    assert.equal(safeDeviceCapabilities({ ...oldReport, knowledgeProjectOllamaVersion: 1 }).knowledgeProjectOllamaVersion, 1);
    assert.deepEqual(await resumed.claim("worker:new", 1, 120, "normal"), []);
    assert.deepEqual(seen, ["complete", "claim"]);
    assert.deepEqual(await readdir(directory), []);
});

test("a Library section replays its persisted completion before the next scheduled claim", async t => {
    const directory = await mkdtemp(join(tmpdir(), "library-completion-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const credentials = { origin: "https://studio-fixture.invalid", token: "studio_device_" + "a".repeat(43) };
    const id = "11111111-1111-4111-8111-111111111111";
    const lease = "22222222-2222-4222-8222-222222222222";
    const result = { knowledgeAgent: true, sourceCheckpoint: { processedPartIds: [id], proposalIds: [], skipReason: "No further facts." }, capability: id, provider: "codex", model: "fixture",
        usage: { input: 400, output: 100, cached: 0 }, wallMs: 42 };
    const seen: string[] = [];
    const queue = createDeviceStudioQueue(credentials, {
        knowledgeCompletionDirectory: directory,
        fetcher: async () => { throw new Error("fixture response lost"); },
    });
    await assert.rejects(queue.complete(id, "worker:old", result, lease), StudioCompletionPending);
    assert.deepEqual(await readdir(directory), [`${lease}.json`]);

    const resumed = createDeviceStudioQueue(credentials, {
        knowledgeCompletionDirectory: directory,
        knowledgeAgentReady: () => true,
        fetcher: async (url, init) => {
            const response = JSON.parse(String(init?.body));
            if (String(url).endsWith("/complete")) {
                const parsed = readDeviceCommand("complete", response);
                assert.deepEqual(parsed, { jobId: id, workerId: "worker:old", leaseToken: lease, result });
                seen.push("complete");
                return Response.json({ ok: true, data: true });
            }
            const claim = readDeviceCommand("claim_scheduled", response);
            assert.equal(claim.knowledgeLibrarySectionsVersion, 1);
            assert.equal(claim.resourceMode, "normal");
            seen.push("claim");
            return Response.json({ ok: true, data: { jobs: [], maintenanceAllowed: true } });
        },
    });
    assert.equal(safeDeviceCapabilities({ knowledgeAgentVersion: 1, knowledgeLibrarySectionsVersion: 1 }).knowledgeLibrarySectionsVersion, 1);
    assert.deepEqual(await resumed.claim("worker:new", 1, 120, "normal"), []);
    assert.deepEqual(seen, ["complete", "claim"]);
    assert.deepEqual(await readdir(directory), []);
});

test("single-message authorization survives the scheduled claim and its lease renewals only", async () => {
    const job = {
        id: "11111111-1111-4111-8111-111111111111", location_id: "fixture", kind: "studio.reply_draft",
        payload: {}, lease_token: "22222222-2222-4222-8222-222222222222",
        lease_expires_at: "2026-12-31T23:00:00Z", attempts: 1, max_attempts: 1,
    };
    const seen: unknown[] = [];
    const queue = createDeviceStudioQueue({origin: "https://substo.com", token: "studio_device_"+"a".repeat(43)}, {
        replyDraftVersion: 1, replySetupVersion: 1, textReady: () => true,
        fetcher: async (url, init) => {
            const input = JSON.parse(String(init?.body));
            const claim = String(url).endsWith("/claim_scheduled");
            const body = readDeviceCommand(claim ? "claim_scheduled" : "extend", input);
            seen.push([body.replyDraftVersion, body.replySetupVersion, body.textReady]);
            return Response.json({ok:true, data:claim ? {
                jobs:body.resourceMode === "normal" ? [job] : [], maintenanceAllowed:false
            } : true});
        },
    });
    assert.deepEqual(await queue.claim("worker", 1, 120, "interactive"), []);
    assert.deepEqual(await queue.claim("worker", 1, 120, "normal"), [job]);
    assert.ok(await queue.extend(job.id, "worker", 120, job.lease_token));
    assert.ok(await queue.extend(job.id, "worker", 120, "33333333-3333-4333-8333-333333333333"));
    assert.deepEqual(seen, [
        [undefined, undefined, true], [1, 1, true],
        [1, undefined, undefined], [undefined, undefined, undefined],
    ]);
    const report = safeDeviceCapabilities({replyDraftVersion:1, handlers:[job.kind]});
    assert.equal(report.replyDraftVersion, 1);
    assert.deepEqual(report.handlers, [job.kind]);
});

test("the companion can claim Open in editor without claiming assembly or agent editing", async () => {
    const report = safeDeviceCapabilities({ handlers: ["studio.open_editor"], videoAssembly: { ready: false, editorReady: true } });
    assert.deepEqual(report.videoAssembly, { ready: false, editorReady: true, missing: [] });
    const preview = { ready: false, recordings: 1, enhance: 1, reuse: 1, missing: [] };
    assert.deepEqual(safeDeviceCapabilities({ version: "studio-companion-121", videoAssembly: preview }).videoAssembly, preview);
    assert.deepEqual(safeDeviceCapabilities({ version: "studio-companion-122", videoAssembly: { ...preview, editorReady: true } }).videoAssembly,
        { ...preview, editorReady: true });
    assert.deepEqual(safeDeviceCapabilities({ videoAssembly: { editorReady: "true" } }).videoAssembly, { ready: false, missing: [] });
    let enabled = true;
    const queue = createDeviceStudioQueue({ origin: "https://studio-fixture.invalid", token: "studio_device_" + "a".repeat(43) }, {
        editorReady: () => enabled,
        fetcher: async (_, init) => {
            const claim = readDeviceCommand("claim_scheduled", JSON.parse(String(init?.body)));
            assert.equal(claim.editorReady, enabled || undefined);
            assert.equal(claim.assembleReady, false);
            return Response.json({ ok: true, data: { jobs: [], maintenanceAllowed: false } });
        },
    });
    await queue.claim("mac", 1, 120, "normal");
    enabled = false;
    await queue.claim("mac", 1, 120, "normal");
});
