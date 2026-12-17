import assert from "node:assert/strict";
import { test } from "node:test";
import { scriptEditorHref, scriptSourceLinks, sourceScriptRoute } from "./script-navigation";

const draft = "b3ace3cd-0000-4000-8000-000000000001";
const earlier = "b3ace3cd-0000-4000-8000-000000000002";
const source = "b3ace3cd-0000-4000-8000-000000000003";
const turn = "b3ace3cd-0000-4000-8000-000000000004";
const content = { id: draft, kind: "content", title: "Same title", archived: false };
const reference = { ...content, id: source, kind: "reference" };
const links = [content, { ...content, id: earlier }, reference];
const query = { mode: "create", draft: earlier.toUpperCase() };

test("old Library links resolve the selected draft even when another draft has the same title", () => {
  const route = sourceScriptRoute(query, links, false);
  assert.equal(route.editor, `/studio/content/${earlier}?mode=script&brief=open`);
  assert.equal(route.editor, scriptEditorHref(earlier));
  const fresh = sourceScriptRoute({ mode: "create" }, links, false);
  assert.equal(fresh.editor, null);
  assert.equal(fresh.draftId, undefined);
  assert.equal(fresh.creating, true);
});

test("focused proposal stays on the selected draft, and transcript, citation or slide wins over creation", () => {
  const proposal = { ...query, proposalTurn: turn, proposalIndex: "2" };
  const focused = sourceScriptRoute(proposal, links, false);
  assert.equal(focused.editor, null);
  assert.equal(focused.draftId, earlier);
  assert.deepEqual(focused.focus, { turnId: turn, index: 2 });
  for (const q of [query, proposal, { ...query, returnDraft: earlier }]) {
    const evidence = sourceScriptRoute(q, links, true);
    assert.equal(evidence.editor, null);
    assert.equal(evidence.focus, null);
    assert.equal(evidence.returning, undefined);
    assert.equal(evidence.draftId, undefined);
    assert.equal(evidence.creating, false);
  }
});

test("a missing, unlinked or malformed draft never silently starts a new conversation", () => {
  for (const id of [source, turn, "", draft + "&other", [draft] as unknown as string]) {
    const route = sourceScriptRoute({ ...query, draft: id }, links, false);
    assert.equal(route.editor, null);
    assert.equal(route.creating, false);
    assert.equal(route.unavailable, true);
    assert.equal(route.draftId, undefined);
  }
  assert.equal(sourceScriptRoute({ ...query, proposalTurn: turn, proposalIndex: "0" },
    [{ ...content, id: earlier, archived: true }], false).unavailable, true);
});

test("Back to source carries the exact draft without re-entering creation or trusting old snapshots", () => {
  const others = [{ ...reference, id: turn }, ...links];
  const [back] = scriptSourceLinks(others, source, earlier);
  assert.equal(back.href, `/studio/library/${source}?returnDraft=${earlier}#script`);
  const query = Object.fromEntries(new URL(back.href, "https://fixture.invalid").searchParams);
  const route = sourceScriptRoute(query, links, false);
  assert.equal(route.returning, earlier);
  assert.equal(route.creating, false);
  assert.equal(route.editor, null);
  assert.equal(route.draftId, undefined);
  assert.equal(sourceScriptRoute(query, [content], false).returning, undefined);
  assert.deepEqual(scriptSourceLinks([content, { ...reference, archived: true }], source, earlier), []);
  assert.equal(scriptSourceLinks(others, undefined, earlier).length, 2);
});
