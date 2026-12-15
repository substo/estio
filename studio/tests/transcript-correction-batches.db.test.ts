import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../lib/studio/db";
import { defaultDeviceConfig, readDeviceCommand, type DeviceOperation } from "../../lib/studio/devices-policy";
import { createLocalTextAdapter } from "../../lib/studio/companion/providers";
import { createVideoDeviceApi, type VideoLease } from "../../lib/studio/companion/video-api";
import { createVideoTranscribeHandler } from "../../lib/studio/companion/video-transcribe";
import { executeTranscriptCorrection } from "../../lib/studio/transcript-correction-device";
import { type CorrectionCheck } from "../../lib/studio/transcript-correction-policy";
import type { StudioJob } from "../../lib/studio/worker/queue";

const url = process.env.STUDIO_TEST_DATABASE_URL;
assert.ok(url && new URL(url).pathname === "/knowledge_correction_batches"
  && new URL(url).searchParams.get("host")?.includes("estio-studio-test."), "Run on the disposable correction test database.");
const origin = "https://substo.com";
const app = "substo";
const actor = "batch-check-owner";
const location = "batch-check-location";
const deviceToken = "studio_device_" + "a".repeat(43);
const hash = createHash("sha256").update(deviceToken).digest("hex");
const config = { ...defaultDeviceConfig, features: { ...defaultDeviceConfig.features, transcription: true, text: true }, textProvider: "codex" as const };
const report = {
  version: "studio-companion-99", deviceAiRouteVersion: 1, slidesVersion: 1, knowledgeLibrarySectionsVersion: 1, video: { ready: true },
  knowledgeAgentConversationVersion: 1, knowledgeAgentBudgetVersion: 1, knowledgeAgentVersion: 1, knowledgeAgentProviders: ["codex"],
  handlers: ["studio.video_transcribe", "studio.library_summary", "studio.text_run", "studio.knowledge_agent"],
  codex: { ready: true, authenticated: true, loginMethod: "chatgpt" }, capacity: { codex: true },
};
const asLease = (j: StudioJob, workerId: string): VideoLease => ({ jobId: j.id, leaseToken: j.lease_token, workerId });
const recordUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

function recording(duration: number, segmentCount: number) {
  const segments = Array.from({ length: segmentCount }, (_, index) => {
    const start = Math.floor(index * duration / segmentCount);
    const repeated = index >= 41 && index < 62;
    const candidate = index < 68 || index === segmentCount - 1;
    return { start, end: start + 2, candidate, text: repeated
      ? "🎬 Maubin Studio. Maubin appears again."
      : candidate ? "🎬 Open Maubin now." : "Keep the original narration and advance to the next slide." };
  });
  const timed = segments.filter(s => s.candidate);
  const frames = Array.from({ length: 14 }, (_, index) => {
    const occurrences = timed.filter((_, n) => n % 14 === index).map(({ start, end }) => ({ start, end }));
    return { index, occurrences, timeSeconds: occurrences[0].start, sceneStart: occurrences[0].start, sceneEnd: occurrences[0].end,
      ocr: "Mobbin Studio", audioContext: "", selection: "settled-visual-change",
      sha256: createHash("sha256").update(String(index)).digest("hex"), byteSize: 64 };
  });
  const chunks = [];
  for (let i = 0; i < segments.length; i += 100) {
    chunks.push(segments.slice(i, i + 100).map(({ start, end, text }) => ({ start, end, text })));
  }
  return { duration, count: segments.length, chunks, frames, lastStart: segments.at(-1)!.start };
}

type PromptGroup = {
  chunkIndex: number; segment: number; from: number; through: number; contextFrom: number; context: string; original: string;
  choices: Array<{ id: string }>;
};

test("correction batches run against PostgreSQL, resume on a fresh lease, and release downstream work once", async t => {
  const tx = new PrismaClient({ datasourceUrl: url });
  try {
    const db = createStudioDb(tx);
    const scalar = async <T>(query: Prisma.Sql) => (await tx.$queryRaw<{ value: T }[]>(query))[0].value;
    assert.equal(await scalar(Prisma.sql`SELECT current_setting('server_version_num')::int/10000 AS value`), 17);
    assert.ok(await scalar(Prisma.sql`SELECT extversion AS value FROM pg_extension WHERE extname='vector'`));
    await tx.$executeRaw`CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
      LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$`;
    await tx.$executeRaw`SELECT studio.studio_create_substo_location(${location},'Batch fixture',${actor})`;
    const device = await scalar<string>(Prisma.sql`SELECT public.test_knowledge_agent_pair(${location},${actor},'BATCARSA',${hash})::text AS value`);
    const setReport = (update = report, offline = false) => tx.$executeRaw`
      UPDATE studio.studio_devices SET seen_at=clock_timestamp()-make_interval(secs=>${offline ? 3600 : 0}),
        report=report||${JSON.stringify(update)}::jsonb WHERE id=${device}::uuid`;
    await tx.$executeRaw`UPDATE studio.studio_devices SET processing_enabled=true, config_version=2,applied_config_version=2,
      config_status='applied', desired_config=${JSON.stringify(config)}::jsonb,
      allowed_kinds=ARRAY['studio.diagnostic','studio.video_transcribe','studio.library_summary','studio.text_run'] WHERE id=${device}::uuid`;
    await setReport();
    await tx.$executeRaw`INSERT INTO studio.studio_knowledge_agent_locations VALUES (${location})`;
    await tx.$executeRaw`INSERT INTO public.settings_documents(scope_type,scope_id,domain,payload) VALUES (
      'LOCATION',${location},'location.ai','{"aiRouting":{"chain":[{"kind":"device_codex","model":"fixture-model"},{"kind":"openai_key"}]}}')`;
    const subject = (await db.call<{ topicId: string }>("studio_create_knowledge_subject", {
      p_location: location, p_app: app, p_user: actor, p_request: randomUUID(), p_name: "Synthetic library", p_template: "blank", p_lenses: [],
    })).topicId;
    const command = <T>(op: DeviceOperation, body: Record<string, unknown>, observed?: unknown) =>
      db.call<T>("studio_priority_device_command", { p_token_hash: hash, p_app: app, p_operation: op,
        p_body: readDeviceCommand(op, body), p_observed: observed });
    const claim = async (workerId: string, flags: Record<string, boolean>) => (await command<StudioJob[]>("claim",
      { workerId, limit: 1, leaseSeconds: 120, ...flags }))[0];
    const waitFlags = { summaryReady: true, knowledgeAgentReady: true };
    const workFlags = { videoReady: true, textReady: true };
    const queuedCorrection = (recordId: string) => scalar<{ id: string; status: string } | null>(Prisma.sql`
      SELECT (SELECT jsonb_build_object('id',id,'status',status) FROM studio.studio_jobs WHERE location_id=${location}
        AND payload->>'recordId'=${recordId} AND payload->>'correctionOnly'='true' ORDER BY created_at DESC LIMIT 1) AS value`);
    const revision = (recordId: string) => scalar<{ id: string; transcript: string; changes: Array<{ id: string }> } | null>(Prisma.sql`
      SELECT (SELECT to_jsonb(v) FROM studio.studio_current_transcript_correction(r) v WHERE v.id IS NOT NULL) AS value
      FROM studio.studio_records r WHERE (r.location_id,r.id)=(${location},${recordId}::uuid)`);
    const knowledgeCount = (recordId: string) => scalar<number>(Prisma.sql`SELECT count(*)::int AS value
      FROM studio.studio_knowledge_agent_intakes WHERE location_id=${location} AND source_id=${recordId}::uuid`);
    const expire = (job: StudioJob) => tx.$executeRaw`UPDATE studio.studio_jobs
      SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=${job.id}::uuid`;
    const save = async (video: string, consent: boolean) => {
      const recordId = randomUUID();
      await db.call("studio_save_record", { p_location_id: location, p_record_id: recordId, p_kind: "reference",
        p_title: "Synthetic demonstration", p_payload_patch: { url: recordUrl(video), platform: "youtube", format: "video" },
        p_expected_version: 0, p_clerk_user_id: actor });
      const capture = await db.call<{ transcriptionId: string }>("studio_enqueue_video_transcription", {
        p_location_id: location, p_actor_app: app, p_clerk_user_id: actor, p_command: { recordId, requestKey: randomUUID(), origin: "paste" },
      });
      if (consent) await scalar(Prisma.sql`SELECT studio.studio_confirm_video_destination(${location},${app},${actor},
        ${recordId}::uuid,${randomUUID()}::uuid,${JSON.stringify({ kind: "existing", id: subject, expectedPath: "Synthetic library" })}::jsonb,
        'auto',${capture.transcriptionId}::uuid,NULL) AS value`);
      return { recordId, capture: capture.transcriptionId };
    };
    const finishCapture = async (saved: ReturnType<typeof recording>, j: StudioJob, worker: string, options: { redo?: boolean; failOcr?: boolean } = {}) => {
      const lease = asLease(j, worker);
      if (!options.redo) {
        for (const [chunkIndex, segments] of saved.chunks.entries()) {
          assert.equal(await command("video_transcript_chunk", { ...lease, chunkIndex, segments }), true);
        }
        assert.equal(await command("video_transcript_saved", { ...lease, chunkCount: saved.chunks.length }), true);
        assert.equal(await knowledgeCount(String(j.payload.recordId)), 0);
        assert.equal(await claim("other-worker", waitFlags), undefined);
      }
      if (!options.failOcr) {
        await command("video_frames_reserve", { ...lease, frames: saved.frames });
        await command("video_frames_verify", { ...lease, indexes: saved.frames.map(f => f.index) }, { bucket: "fixture-frames",
          frames: saved.frames.map(({ index, sha256, byteSize }) => ({ index, sha256, byteSize })) });
      }
      assert.equal(await command("complete", { ...lease, result: { outcome: "transcribed", method: "local-parakeet-tdt-v3-4bit",
        durationSeconds: saved.duration, transcript: { chunks: saved.chunks.length, segments: saved.count },
        visual: options.failOcr ? { status: "failed", error: "Synthetic OCR failure." } : { status: "ready", frames: saved.frames.length },
      } }), true);
    };

    let loseReplies = 0;
    let firstReceipt: CorrectionCheck | undefined;
    let generated: PromptGroup[][] = [];
    let selectEdits = true;
    const makeHandler = () => {
      const api = createVideoDeviceApi({ origin, token: deviceToken }, { fetcher: async (target, init) => {
        assert.equal(new URL(String(target)).origin, origin);
        const op = String(target).endsWith("_plan") ? "video_correction_plan" : "video_correction_check";
        const request = JSON.parse(String(init?.body));
        const data = await executeTranscriptCorrection(db, hash, app, null, op, readDeviceCommand(op, request));
        if (op === "video_correction_check") {
          firstReceipt ??= request.check;
          if (loseReplies > 0) { loseReplies--; throw new Error("Simulated lost response after saving"); }
        }
        return Response.json({ ok: true, data });
      } });
      const adapter = createLocalTextAdapter("codex", async request => {
        assert.equal(request.command, "codex");
        const args = request.args;
        if (args.includes("--version")) return { stdout: "codex-cli 0.171.0", stderr: "" };
        if (args.includes("--help")) return { stdout: "--ignore-user-config --ignore-rules --ephemeral --output-schema --json", stderr: "" };
        if (args[0] === "login") return { stdout: "Logged in using ChatGPT", stderr: "" };
        assert.equal(args[args.indexOf("--model") + 1], "fixture-model");
        assert.ok(args.includes('web_search="disabled"'));
        const schema = JSON.parse(await readFile(args[args.indexOf("--output-schema") + 1], "utf8"));
        const prompt = String(request.input);
        const groups: PromptGroup[] = JSON.parse(prompt.slice(prompt.indexOf("Evidence JSON: ") + "Evidence JSON: ".length));
        assert.ok(Buffer.byteLength(prompt) < 28 * 1024);
        generated.push(groups);
        for (const g of groups) {
          assert.equal(Array.from(g.context).slice(g.from - g.contextFrom, g.through - g.contextFrom).join(""), g.original);
        }
        assert.deepEqual(schema.properties.ids.items.enum, groups.flatMap(g => g.choices.map(c => c.id)));
        const chosen: PromptGroup[] = [];
        if (selectEdits) for (const group of groups) {
          if (!chosen.some(p => p.chunkIndex === group.chunkIndex && p.segment === group.segment && p.through > group.from)) chosen.push(group);
        }
        const text = JSON.stringify({ ids: chosen.map(g => g.choices[0].id) });
        return { stdout: JSON.stringify({ type: "item.completed", item: { type: "agent_message", text } }) +
          '\n{"type":"turn.completed"}\n', stderr: "" };
      });
      return createVideoTranscribeHandler({ api, adapter: provider => { assert.equal(provider, "codex"); return adapter; },
        enabled: () => true, config: () => config, deviceId: device, usage: async () => ({}), scriptsDir: "/synthetic",
        tools: async () => assert.fail("Correction must use saved evidence"), run: async () => assert.fail("No video process may start"),
      });
    };

    const short = recording(1125, 299);
    const full = await save("fixture47bA", true);
    const fullJob = await claim("capture", workFlags);
    assert.equal(fullJob.payload.transcriptionId, full.capture);
    await finishCapture(short, fullJob, "capture");
    const checkJob = await queuedCorrection(full.recordId);
    assert.ok(checkJob);
    assert.equal(await claim("summary-first", waitFlags), undefined);
    assert.equal(await knowledgeCount(full.recordId), 0);
    let job = await claim("first-worker", workFlags);
    assert.equal(job.id, checkJob.id);
    const firstLease = asLease(job, "first-worker");
    loseReplies = 2;
    await assert.rejects(makeHandler()(job, { workerId: "first-worker", signal: new AbortController().signal }), { code: "video_correction_receipt_unconfirmed" });
    assert.equal(generated.length, 1);
    assert.equal(firstReceipt!.ids.length, 32, "The device accepted every ID in a full authorized batch");
    assert.equal(await revision(full.recordId), null);
    assert.equal(await knowledgeCount(full.recordId), 0);
    assert.equal(await command("complete", { ...firstLease, result: { transcriptCorrection: true } }), false);
    await expire(job);
    job = await claim("restarted-worker", workFlags);
    const lease = asLease(job, "restarted-worker");
    assert.equal(job.id, checkJob.id);
    assert.notEqual(lease.leaseToken, firstLease.leaseToken);
    const ack = (l: VideoLease, check: CorrectionCheck) => executeTranscriptCorrection(db, hash, app, null,
      "video_correction_check", readDeviceCommand("video_correction_check", { ...l, check }));
    assert.equal(await ack(firstLease, firstReceipt!), false);
    assert.equal(await ack(lease, firstReceipt!), true);
    assert.equal(await ack(lease, { ...firstReceipt!, ids: [] }), false);
    await tx.$executeRaw`UPDATE studio.studio_video_frames SET ocr_text='Changed slide evidence.'
      WHERE (location_id,transcription_id)=(${location},${full.capture}::uuid) AND frame_index=0`;
    assert.equal(await ack(lease, firstReceipt!), false);
    await tx.$executeRaw`UPDATE studio.studio_video_frames SET ocr_text=${short.frames[0].ocr}
      WHERE (location_id,transcription_id)=(${location},${full.capture}::uuid) AND frame_index=0`;
    const correctionResult = await makeHandler()(job, { workerId: lease.workerId, signal: new AbortController().signal });
    assert.deepEqual(correctionResult, { transcriptCorrection: true });
    const checkedCount = generated.flat().length;
    assert.equal(checkedCount, 111);
    assert.equal(new Set(generated.flat().map(g => g.choices[0].id)).size, checkedCount);
    assert.ok(generated.at(-1)!.some(g => g.chunkIndex === 2 && g.segment === 99));
    for (const group of generated.flat().filter(g => g.original === "Maubin Studio")) {
      assert.equal(generated.filter(batch => batch.some(g => g.chunkIndex === group.chunkIndex && g.segment === group.segment
        && g.from < group.through && group.from < g.through)).length, 1);
    }
    const saved = await revision(full.recordId);
    assert.ok(saved && saved.transcript.endsWith("🎬 Open Mobbin now."));
    assert.equal(saved.changes.length, 90);
    assert.equal(await ack(lease, firstReceipt!), true);
    assert.equal(await knowledgeCount(full.recordId), 0);
    assert.equal(await command("complete", { ...lease, result: correctionResult }), true);
    assert.equal(await command("complete", { ...lease, result: correctionResult }), true);
    assert.equal(await knowledgeCount(full.recordId), 1);
    const summary = await claim("summary", { summaryReady: true });
    assert.match(String(summary.payload.transcript), /^\[00:00:00\] 🎬 Open Mobbin now/);
    assert.equal(await command("complete", { ...asLease(summary, "summary"), result: { summary: "Fixture", provider: "codex", model: "fixture-model" } }), true);
    assert.deepEqual(await scalar(Prisma.sql`SELECT jsonb_agg(segments ORDER BY chunk_index) AS value
      FROM studio.studio_video_transcript_chunks WHERE (location_id,transcription_id)=(${location},${full.capture}::uuid)`), short.chunks);
    assert.equal(await scalar(Prisma.sql`SELECT studio.studio_undo_transcript_correction(${location},${app},${actor},
      ${full.recordId}::uuid,${saved.id}::uuid,${saved.changes[0].id}) AS value`), true);
    assert.match((await revision(full.recordId))!.transcript, /^\[00:00:00\] 🎬 Open Maubin now/);
    const undoSummary = await claim("undo-summary", { summaryReady: true });
    assert.match(String(undoSummary.payload.transcript), /^\[00:00:00\] 🎬 Open Maubin now/);
    assert.equal(await command("complete", { ...asLease(undoSummary, "undo-summary"),
      result: { summary: "Fixture after Undo", provider: "codex", model: "fixture-model" } }), true);
    t.diagnostic(`19-minute fixture: ${checkedCount} groups in ${generated.length} batches`);

    const long = recording(2396, 311);
    const libraryOnly = await save("fixture47bB", false);
    const old = { ...report, version: "studio-companion-98" };
    await setReport(old);
    await finishCapture(long, await claim("old-mac", workFlags), "old-mac", { failOcr: true });
    assert.equal(await queuedCorrection(libraryOnly.recordId), null);
    assert.equal(await knowledgeCount(libraryOnly.recordId), 0);
    assert.equal(await scalar(Prisma.sql`SELECT studio.studio_video_evidence_pending(${location},${libraryOnly.recordId}::uuid) AS value`), false);
    await setReport();
    const redo = await db.call<{ transcriptionId: string }>("studio_enqueue_video_pass", {
      p_location_id: location, p_actor_app: app, p_clerk_user_id: actor,
      p_command: { recordId: libraryOnly.recordId, requestKey: randomUUID(), pass: "slides" },
    });
    const redoJob = await claim("redo", workFlags);
    assert.equal(redoJob.payload.transcriptionId, redo.transcriptionId);
    await finishCapture(long, redoJob, "redo", { redo: true });
    assert.ok(await queuedCorrection(libraryOnly.recordId));
    assert.equal(await claim("early-summary", { summaryReady: true }), undefined);
    await setReport(old);
    assert.equal(await claim("unsupported", workFlags), undefined);
    await setReport(report, true);
    assert.equal(await scalar(Prisma.sql`SELECT studio.studio_video_evidence_pending(${location},${libraryOnly.recordId}::uuid) AS value`), false);
    await setReport();
    selectEdits = false;
    generated = [];
    job = await claim("no-change", workFlags);
    const unchanged = await makeHandler()(job, { workerId: "no-change", signal: new AbortController().signal });
    assert.equal(generated.flat().length, 111);
    assert.equal(await revision(libraryOnly.recordId), null);
    await expire(job);
    job = await claim("after-restart", workFlags);
    const generationCount = generated.length;
    assert.deepEqual(await makeHandler()(job, { workerId: "after-restart", signal: new AbortController().signal }), unchanged);
    assert.equal(generated.length, generationCount);
    assert.equal(await command("complete", { ...asLease(job, "after-restart"), result: unchanged }), true);
    assert.equal(await knowledgeCount(libraryOnly.recordId), 0);
    assert.equal(await scalar(Prisma.sql`SELECT count(*)::int AS value FROM studio.studio_ai_attempts a
      JOIN studio.studio_jobs j ON j.id=a.job_id WHERE j.location_id=${location} AND j.payload->>'correctionOnly'='true'`), 0);
    t.diagnostic(`40-minute slides redo: 111 groups in ${generationCount} batches, with zero repeat generation`);
  } finally { await tx.$disconnect(); }
});
