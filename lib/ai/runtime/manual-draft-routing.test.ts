import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// Isolate the two real server action bodies; run the real reviewed draft service.
// Stub external data, authorization, guidance and both generation boundaries.
const source = ts.createSourceFile('actions.ts', fs.readFileSync(path.join(process.cwd(), 'app/(main)/admin/conversations/actions.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
const names = ['generateAIDraft', 'generateComposerAIDraft'];
const actions = source.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text || ''));
assert.equal(actions.length, 2);
const code = ts.transpileModule(actions.map(node => node.getText(source)).join('\n'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
} }).outputText;

test('both manual actions use one reviewed generation and never replay uncertain results', async t => {
  function stub(path: string, exports: object) {
    const key = require.resolve(path);
    const previous = require.cache[key];
    require.cache[key] = { exports, loaded: true } as NodeModule;
    t.after(() => { if (previous) require.cache[key] = previous; else delete require.cache[key]; });
  }
  const location = { id: 'loc', authRealm: 'estio' };
  const target = { locationId: 'loc', conversationId: 'canonical', contactId: 'local', userId: 'member' };
  let outcome = '';
  let attempts = 0;
  let checks = 0;
  let expired = 0;
  let suggestions = 0;
  const generate = (realm: string, instruction: string, model: string) => {
    attempts++;
    assert.equal(realm, location.authRealm);
    assert.equal(instruction, 'Revise with guidance');
    assert.equal(model, 'chosen');
    if (outcome === 'throw') throw new Error('uncertain execution');
    if (outcome === 'unavailable') return { draft: '', unavailable: true };
    if (outcome === 'truncated') return { draft: 'incomplete', truncated: true };
    return { draft: outcome === 'empty' ? '  ' : 'reply', agentExecutionId: 'generation' };
  };
  stub('@/lib/db', { __esModule: true, default: {
    user: { findUnique: async () => ({ name: 'Operator' }) },
    aiSuggestedResponse: { create: async ({ data }: any) => {
      suggestions++;
      assert.equal(data.conversationId, 'canonical');
      assert.equal(data.contactId, 'local');
      assert.equal(data.status, 'pending');
      assert.equal(data.body, 'reply');
      assert.equal(data.metadata.requiresHumanApproval, true);
      assert.equal(data.metadata.guidanceSummary, "Team style");
      if (outcome === 'save failed') throw new Error('uncertain save');
      return { id: 'pending' };
    }, updateMany: async ({ where, data }: any) => {
      assert.equal(where.id, 'pending');
      assert.equal(where.locationId, 'loc');
      assert.equal(where.status, 'pending');
      assert.equal(data.status, 'expired');
      expired++;
    } },
  } });
  stub('@/lib/conversations/outreach-guard', { outreachHoldReason: async () =>
    outcome === 'restricted' || (outcome === 'restricted midflight' && attempts) ? 'Outreach held' : null });
  stub('@/lib/location', {});
  stub('@/lib/crm/contact-sync', {});
  stub('@/lib/queue/paste-lead-property-import', { getPendingPasteLeadPropertyImports: async () => [] });
  stub('@/lib/conversations/composer-draft', {
    authorizeComposerDraft: async (loc: any, conversation: string, contact: string) => {
      checks++;
      if (outcome === 'revoked during save' && suggestions) return null;
      assert.equal(loc, location);
      assert.equal(conversation, 'thread');
      assert.equal(contact, 'person');
      if (outcome === 'denied' || (outcome === 'reassigned' && attempts)) return null;
      const changed = (outcome === 'changed' && attempts) || (outcome === 'changed during save' && suggestions);
      return { ...target, realm: location.authRealm, lastMessageAt: new Date(changed ? 20 : 10) };
    },
    generateSubstoComposerDraft: async (_target: unknown, instruction: string, model: string) =>
      generate('substo', instruction, model),
  });
  stub('@/lib/conversations/reply-guidance', { readReplyRules: async () => ({ version: 1 }), resolveReplyGuidance: async (input: any) => {
    assert.equal(input.conversationId, 'canonical');
    assert.equal(input.baseDraft, 'original');
    assert.equal(input.realm, location.authRealm);
    return { version: 1, instruction: input.instruction + ' with guidance', selectedSkillId: 'fixture', routeReason: 'configured', summary: 'Team style' };
  } });
  stub('@/lib/ai/coordinator', { generateDraft: async (args: any) => {
    assert.equal(args.executionMode, 'interactive');
    assert.equal(args.agentName, 'Operator');
    assert.deepEqual(args.replyHistory, { skillName: 'fixture', summary: 'Team style' });
    assert.equal(args.baseDraft, 'original');
    assert.equal(args.conversationId, 'canonical');
    return generate('estio', args.instruction, args.model);
  } });
  const { generateReviewedDraft } = require('@/lib/conversations/reviewed-draft');
  const exports: Record<string, Function> = {};
  vm.runInNewContext(code, { exports, generateReviewedDraft,
    assertCrmActionAllowed: async () => {}, getAuthenticatedLocationReadOnly: async () => location,
  });
  for (const name of names) for (const realm of ['estio', 'substo']) {
    location.authRealm = realm;
    const quickAction = name === 'generateAIDraft';
    const outcomes = ['restricted', 'restricted midflight', 'draft', 'empty', 'throw', 'denied', 'reassigned', 'changed', 'truncated', 'unavailable'];
    if (quickAction) outcomes.push('save failed', 'revoked during save', 'changed during save');
    for (outcome of outcomes) {
      attempts = checks = suggestions = expired = 0;
      const request = exports[name]('thread', 'person', 'Revise', ' chosen ', { baseDraft: 'original' });
      if (outcome === 'draft') {
        const result = await request;
        assert.equal(result.draft, 'reply');
        assert.equal(result.requiresHumanApproval, true);
        assert.equal(result.selectedSkillId, 'fixture');
        assert.equal(result.routeReason, 'configured');
        assert.equal(checks, quickAction ? 3 : 2);
      } else {
        await assert.rejects(request, outcome.startsWith('restricted') ? /Outreach held/ : outcome === 'save failed' ? /uncertain save/ :
          outcome === 'throw' ? /uncertain execution/ :
          outcome.startsWith('changed') ? /conversation changed/ :
          outcome === 'truncated' ? /incomplete/ :
          outcome === 'unavailable' ? /No AI connection/ :
          outcome === 'empty' ? /empty draft/ : /Unauthorized/);
      }
      assert.equal(attempts, outcome === 'denied' || outcome === 'restricted' ? 0 : 1);
      assert.equal(expired, outcome.endsWith('during save') ? 1 : 0);
      assert.equal(suggestions, quickAction && ['draft', 'save failed', 'revoked during save', 'changed during save'].includes(outcome) ? 1 : 0);
    }
  }
});
