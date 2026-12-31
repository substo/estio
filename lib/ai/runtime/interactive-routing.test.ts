import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import * as visibility from '../../conversations/internal-message-visibility';
import crypto from 'node:crypto';
import test from 'node:test';
import ts from 'typescript';

// Execute the actual queue/finalization paths with an isolated database. No
// provider, credentials, production database or runtime scheduler is loaded.
const source = fs.readFileSync(path.join(__dirname, 'engine.ts'), 'utf8')
  + '\nexport { queueDecisionAndJob, processClaimedRuntimeJob };';
const code = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
} }).outputText;
function fixture(orchestrate?: (input: any) => Promise<any>) {
  const writes: any[] = [];
  const db = {
    outreachHoldReason: async () => null,
    aiDecision: {
      create: async (input: any) => ({ id: 'decision', status: input.data.status }),
      updateMany: async () => ({ count: 1 }), update: async () => ({}),
    },
    message: { findMany: async () => [] },
    aiRuntimeJob: {
      create: async (input: any) => { writes.push(input.data); return { id: 'job' }; },
      update: async (input: any) => { writes.push(input.data); return {}; },
    },
  };
  const module = { exports: {} as any };
  vm.runInNewContext(code, { module, exports: module.exports, console, Date, Error,
    require: (name: string) => (<Record<string, unknown>>{
      crypto,
      '@/lib/db': db,
      '@/lib/conversations/outreach-guard': db,
      '@/lib/conversations/reply-guidance': { resolveReplyGuidance: async ({ planned }: any) => ({
          hold: planned.latestInbound === 'STOP', teamGuidance: 'Respect team style', version: 4,
      }) },
      '@/lib/conversations/internal-message-visibility': visibility,
      '@/lib/ai/orchestrator': { orchestrate },
      '@/lib/ai/skills/loader': { SkillLoader: { loadSkill: () => ({}) } },
      '@/lib/conversations/scheduled-messages': { getScheduledMessageAiContext: async () => '' },
      '@/lib/ai/location-learning': { formatLocationKnowledgeForPrompt: () => '', listActiveLocationKnowledge: async () => [] },
      '@/lib/ai/runtime/config': {
        ...Object.fromEntries(['Channel', 'ContactSegments', 'Decision', 'Compliance', 'Style', 'Research']
          .map(key => [`Skill${key}${key === 'ContactSegments' ? '' : 'Policy'}Schema`, { parse: () => ({}) }])),
        parsePolicyJson: () => ({}),
      },
    })[name] ?? {},
  });
  return { ...module.exports, writes, db: db as any };
}
const now = new Date('2026-11-18T10:00:00Z');
const job = (interactive: boolean) => ({ id: 'job', locationId: 'loc', lockedBy: 'worker', lockedAt: now, decisionId: 'decision', attemptCount: 0,
  maxAttempts: 6, payload: interactive ? { interactiveTextOnly: true } : {}, decision: null });

test('a background claimant stops interactive work before reading skills or calling providers', async () => {
  const f = fixture();
  assert.equal(await f.processClaimedRuntimeJob(job(true), now), 'dead');
  assert.equal(f.writes[0].status, 'dead');
  assert.match(f.writes[0].lastError, /background provider fallback is blocked/);
});

test('interactive jobs cannot retry and background jobs can retry a preparation failure', async () => {
  const f = fixture();
  assert.equal(await f.processClaimedRuntimeJob(job(true), now, { model: 'chosen', executionMode: 'interactive' }), 'dead');
  assert.match(f.writes[0].lastError, /no decision payload/);
  assert.equal(await f.processClaimedRuntimeJob(job(false), now), 'retry');
  assert.equal(f.writes[1].status, 'pending');
});

test('interactive queue persists only a routing fence and allows one attempt', async () => {
  for (const interactiveTextOnly of [true, false]) {
    const f = fixture();
    await f.queueDecisionAndJob({ locationId: 'loc', conversationId: 'conv', contactId: 'contact',
      source: 'manual', selectedPolicy: { id: 'policy', skillId: 'skill', objective: 'nurture', version: 1 },
      evaluation: { holdReason: null, score: 1, scoreBreakdown: {} }, now,
      contextSummary: 'fixture', interactiveTextOnly,
    });
    assert.equal(f.writes[0].maxAttempts, interactiveTextOnly ? 1 : 6);
    assert.deepEqual(Object.keys(f.writes[0].payload).sort(), interactiveTextOnly
      ? ['contextSummary', 'extraInstruction', 'interactiveTextOnly'] : ['contextSummary', 'extraInstruction']);
  }
});

test('uncertain background generation is not rescheduled after dispatch', async () => {
  let dispatches = 0;
  const f = fixture(async () => { dispatches++; throw new Error('provider outcome uncertain'); });
  const background = backgroundJob();
  assert.equal(await f.processClaimedRuntimeJob(background, now), 'dead');
  assert.equal(dispatches, 1);
  assert.equal(f.writes[0].status, 'dead');
  assert.match(f.writes[0].lastError, /provider outcome uncertain/);
});

function backgroundJob() {
  return {
    ...job(false),
    decision: {
      id: 'decision', locationId: 'loc', contactId: 'contact', status: 'queued', dueAt: now, source: 'automation',
      policy: { id: 'policy', locationId: 'loc', enabled: true, skillId: 'fixture', objective: 'nurture' },
      conversation: { id: 'conversation', contactId: 'contact' },
    },
  };
}

test('run-now scopes defaults, saved policies, selection and atomic claim to Estio and the requested Location', async () => {
  const f = fixture();
  const filters: any[] = [];
  const empty = async ({ where }: any) => { filters.push(where); return []; };
  f.db.location = { findMany: empty };
  f.db.aiSkillPolicy = { findMany: empty };
  f.db.aiRuntimeJob.findFirst = async ({ where }: any) => {
    filters.push(where);
    return { id: 'job' };
  };
  f.db.aiRuntimeJob.updateMany = async ({ where }: any) => {
    filters.push(where);
    return { count: 1 };
  };
  f.db.aiRuntimeJob.findUnique = async ({ where }: any) => {
    filters.push(where);
    return null;
  };
  await f.runAiRuntimeCron({ locationId: 'loc', workerId: 'worker', now });
  assert.equal(filters.length, 5);
  assert.equal(filters[0].authRealm, 'estio');
  assert.equal(filters[0].id, 'loc');
  for (const where of filters.slice(1, 4)) {
    assert.equal(where.location.authRealm, 'estio');
    assert.equal(where.locationId, 'loc');
  }
  assert.equal(filters[4].locationId, 'loc');
  assert.equal(filters[4].lockedBy, 'worker');
  assert.equal(filters[4].status, 'processing');
});

test('dispatch and publication require current ownership and no new visible message', async () => {
  for (const change of ['none', 'before', 'during', 'foreign']) {
    const calls: any[] = [];
    const saves: any[] = [];
    const f = fixture(async input => { calls.push(input); return { draftReply: 'draft' }; });
    const job = backgroundJob();
    job.payload = { ...job.payload, extraInstruction: 'Use plain English' } as any;
    if (change === 'foreign') job.decision.locationId = 'other';
    f.db.aiRuntimeJob.updateMany = async () => ({ count: 1 });
    f.db.aiSuggestedResponse = { create: async (input: any) => saves.push(input) };
    const queries: any[] = [];
    f.db.message.findMany = async (input: any) => {
      queries.push(input);
      return Array.from({ length: 45 }, (_, i) => ({ direction: 'inbound', body: String(45 - i) })).slice(0, input.take);
    };
    const guards: any[] = [];
    f.db.aiDecision.updateMany = async ({ where, data }: any) => {
      if (data.status === 'running') guards.push(where);
      return { count: change === 'before' ? 0 : 1 };
    };
    f.db.aiDecision.findFirst = async ({ where }: any) => {
      guards.push(where);
      return change === 'during' ? null : { id: 'decision' };
    };
    assert.equal(await f.processClaimedRuntimeJob(job, now), change === 'none' ? 'completed' : 'skipped');
    assert.equal(saves.length, Number(change === 'none'));
    assert.equal(calls.length, Number(change === 'none' || change === 'during'));
    if (change === 'foreign') continue;
    assert.equal(guards.length, calls.length + 1);
    for (const where of guards) {
      assert.equal(where.location.authRealm, 'estio');
      assert.equal(where.runtimeJobs.some.lockedBy, 'worker');
      assert.equal(where.runtimeJobs.some.status, 'processing');
      assert.equal(where.conversation.messages.none.createdAt.gt, now);
      assert.equal(where.policy.locationId, 'loc');
      assert.equal(where.contact.locationId, 'loc');
    }
    const query = JSON.parse(JSON.stringify(queries[0]));
    assert.deepEqual(query.orderBy, [{ createdAt: 'desc' }, { id: 'desc' }]);
    assert.deepEqual(query.where, { conversationId: 'conversation', ...visibility.draftMessageWhere() });
    if (calls.length) {
      assert.match(calls[0].message, /Additional instruction:\nUse plain English/);
      assert.match(calls[0].message, /Respect team style/);
      assert.equal(calls[0].conversationHistory, Array.from({ length: 40 }, (_, i) => 'User: ' + (6 + i)).join('\n'));
    }
  }
});

test('a stopped follow-up cannot dispatch a model request', async () => {
  let dispatches = 0;
  const f = fixture(async () => { dispatches++; });
  f.db.message.findMany = async () => [{ direction: 'inbound', body: 'STOP' }];
  f.db.aiRuntimeJob.updateMany = async () => ({ count: 1 });
  assert.equal(await f.processClaimedRuntimeJob(backgroundJob(), now), 'skipped');
  assert.equal(dispatches, 0);
});

test('a late restriction prevents generation or publication independently of reply guidance', async () => {
  for (const stage of [1, 2, 3]) {
    let dispatches = 0;
    let reads = 0;
    let published = 0;
    const f = fixture(async () => { dispatches++; return { draftReply: 'draft' }; });
    f.db.outreachHoldReason = async () => ++reads === stage ? 'held' : null;
    f.db.aiRuntimeJob.updateMany = async () => ({ count: 1 });
    f.db.aiDecision.findFirst = async () => ({ id: 'decision' });
    f.db.aiSuggestedResponse = { create: async () => { published++; } };
    assert.equal(await f.processClaimedRuntimeJob(backgroundJob(), now), 'skipped');
    assert.equal(dispatches, stage === 3 ? 1 : 0);
    assert.equal(published, 0);
  }
});
