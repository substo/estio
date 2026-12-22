import assert from "node:assert/strict";
import test from "node:test";
import { checkGithub, describeUrl, watchId } from "./watch";
import { readResearchFinding } from "./watch-finding";

test("only stopped research with clean evidence and exact scoped citations can report a finding", () => {
  const scope = ["lib/build/watch.ts"];
  const answer = { finding: "One commit observed.", uncertainty: "Runtime unknown.", files: scope };
  const result = { status: "completed", stopped: true, text: JSON.stringify(answer) };
  const evidence = { ok: true, files: [] };
  assert.deepEqual(readResearchFinding(result, evidence, scope), answer);
  for (const extra of [{stopped:false}, {status:"failed"}, {textTruncated:true}, {text:"Not JSON"}])
    assert.equal(readResearchFinding({...result,...extra}, evidence, scope), null);
  for (const extra of [{ok:false}, {files:scope}])
    assert.equal(readResearchFinding(result, {...evidence,...extra}, scope), null);
  for (const extra of [{files:["elsewhere.ts"]}, {files:[...scope,...scope]}, {files:["../file"]},
    {uncertainty:""}, {finding:"answer\ncommand"}, {proposals:[]}, {app:"substo"}])
    assert.equal(readResearchFinding({...result,text:JSON.stringify({...answer,...extra})}, evidence, scope), null);
});

test("links are described and keyed stably", () => {
  assert.deepEqual(describeUrl("https://github.com/deepseek-ai/dsh-superagent-prototype"), { name: "deepseek-ai/dsh-superagent-prototype", area: "GitHub", github: { owner: "deepseek-ai", repo: "dsh-superagent-prototype" } });
  assert.equal(describeUrl("https://youtu.be/OrcsMi2-IcM?is=abc").area, "Video");
  assert.equal(describeUrl("https://example.com/feature").name, "example.com/feature");
  assert.throws(() => describeUrl("http://example.com"));
  assert.equal(watchId("https://youtu.be/OrcsMi2-IcM?is=a"), watchId("https://youtu.be/OrcsMi2-IcM?is=b"));
  assert.notEqual(watchId("https://www.youtube.com/watch?v=a"), watchId("https://www.youtube.com/watch?v=b"));
});

test("GitHub check reports release and commit without a model", async () => {
  const fake = (async (u: string) => ({ ok: true, status: 200, json: async () => u.includes("releases") ? { tag_name: "v2" } : [{ sha: "abcdef1234567890", commit: { message: "Add thing\n\nbody", committer: { date: "2026-11-02T10:00:00Z" } } }] })) as unknown as typeof fetch;
  const r = await checkGithub("https://github.com/o/r", fake);
  assert.equal(r.latest, "v2@abcdef123456");
  assert.match(r.summary, /Latest release v2\. Latest commit abcdef123456 \(2026-11-02\): Add thing$/);
  const down = (async () => ({ ok: false, status: 403, json: async () => ({}) })) as unknown as typeof fetch;
  assert.equal((await checkGithub("https://github.com/o/r", down)).latest, undefined);
});
