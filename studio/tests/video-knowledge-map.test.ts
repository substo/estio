import type { VideoSynthesisRead } from "../../lib/studio/video-creation-context";
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveVideoRefs } from "../../app/(main)/studio/_components/video-reuse";
import { videoAdaptationDraft, videoSynthesisReady, videoTakeawaysView } from "../../app/(main)/studio/_components/video-takeaways-view";
import { discussionVideoOutline, orderedVideoOutline, skewedVideoOutline } from "./video-knowledge-fixtures";

test("the saved skewed outline yields a compact map and retains each finding and citation", () => {
  const outline = skewedVideoOutline("fixture");
  const findings = outline.batches.flatMap(part => part.result!.findings);
  assert.equal(outline.batches.length, 16);
  assert.equal(new Set(findings.map(point => point.topicPath!.join("/"))).size, 40);
  assert.equal(new Set(findings.map(point => point.curation?.use)).size, 46);
  assert.equal(findings.filter(point => point.curation?.featured).length, 47);

  const view = videoTakeawaysView(outline);
  assert.deepEqual(view.chapters.map(chapter => chapter.count), [56, 5, 1]);
  assert.equal(view.pointCount, 62);
  const primary = view.chapters[0];
  assert.ok(primary.stages.length >= 5 && primary.stages.length <= 11);
  assert.ok(primary.stages.every(stage => stage.points.length <= 10 && stage.time));
  assert.equal(primary.workflow, false, "28 method tags do not establish an ordered procedure");
  assert.ok(primary.stages.some(stage => stage.steps.some(step => step.examples.length)));
  const points = view.chapters.flatMap(chapter => chapter.stages.flatMap(stage => stage.points));
  assert.deepEqual(points.map(point => point.statement), findings.map(point => point.statement));
  assert.deepEqual(points.map(point => point.citations[0].quote), findings.map(point => point.quote));
  assert.equal(new Set(points.flatMap(point => point.citations.map(citation => citation.number))).size, 62);
  const brief = videoAdaptationDraft(primary);
  assert.ok(primary.stages.flatMap(stage => stage.points).every(point => brief.includes(point.statement)));
  assert.doesNotMatch(brief, /Exact sample passage|\n\d+\. /);
  assert.match(brief, /Adapt relevant methods to my tool/);

  const topic = videoAdaptationDraft(primary, { scope: "outline", videoId: "fixture0001" });
  assert.match(topic, /Partial topic outline/);
  assert.match(topic, /Check the full source for caveats and any required order/);
  assert.ok(topic.length < brief.length / 2);
  for (const stage of primary.stages) {
    assert.ok(topic.includes(stage.title));
    assert.ok(topic.includes(stage.lead.statement));
    assert.ok(topic.includes(stage.time!));
  }
  assert.match(topic, /https:\/\/www\.youtube\.com\/watch\?v=fixture0001&t=0/);
  assert.match(topic, /Source claim to verify: The organiser reports/);
  assert.doesNotMatch(topic, /Saved exhibit point 2\.|\n\d+\. /);

  const section = videoAdaptationDraft(primary, { scope: 0, note: "This draft uses the parts read so far." });
  assert.match(section, /Selected section[\s\S]*This draft uses the parts read so far/);
  assert.ok(primary.stages[0].points.every(point => section.includes(point.statement)));
  assert.ok(primary.stages.slice(1).every(stage => stage.points.every(point => !section.includes(point.statement))));
  assert.match(section, /Source example: Saved exhibit point 2\./);

  const [first, ...rest] = primary.stages;
  const longLead = { ...first.lead, statement: `発言者の説明${"続き".repeat(105)}ただし条件があります。` };
  const sparse = videoAdaptationDraft({ ...primary, stages: [{ ...first, lead: longLead }, ...rest] }, { scope: "outline" });
  assert.ok(sparse.includes(first.title));
  assert.doesNotMatch(sparse, /発言者の説明/);
});

test("discussion keeps competing voices, caveats and unrelated advice without steps", () => {
  const [chapter] = videoTakeawaysView(discussionVideoOutline("fixture")).chapters;
  assert.equal(chapter.workflow, false);
  assert.equal(chapter.stages[0].steps.length, 2);
  assert.equal(chapter.stages[0].points.filter(point => point.unverified).length, 2);
  const draft = videoAdaptationDraft(chapter);
  assert.match(draft, /Source claim to verify: Alba says/);
  assert.match(draft, /Source claim to verify: Ren says/);
  assert.match(draft, /estimate excludes weekday events/);
  assert.match(draft, /Source example: Alba describes a covered board/);
  assert.doesNotMatch(draft, /\n\d+\. /);
});

test("explicit saved sequence and shared task support a workflow across parts", () => {
  const outline = orderedVideoOutline("fixture");
  const [chapter] = videoTakeawaysView(outline).chapters;
  assert.equal(chapter.workflow, true);
  assert.deepEqual(chapter.stages[0].steps.map(step => step.point.statement), [
    "Cuenta las piezas disponibles.", "Asigna una sección a cada pieza.",
  ]);
  assert.match(videoAdaptationDraft(chapter, { note: "This draft uses the parts read so far." }),
    /This draft uses the parts read so far.[\s\S]*1\. Cuenta las piezas[\s\S]*Source example:[\s\S]*2\. Asigna una sección[\s\S]*Reserva espacio/);

  outline.batches[1].result!.findings[0].topicPath = ["Preparar la muestra", "Otra tarea"];
  assert.equal(videoTakeawaysView(outline).chapters[0].workflow, false, "numbering alone does not connect distinct tasks");
  outline.batches[0].result = null;
  assert.equal(videoTakeawaysView(outline).chapters[0].workflow, false, "a partial sequence stays a set of source points");
});

test("a larger mixed chapter retains its workflow and competing claims when copied in full", () => {
  const [chapter] = videoTakeawaysView(orderedVideoOutline("fixture", true)).chapters;
  assert.equal(chapter.workflow, true);
  assert.ok(chapter.stages.length > 1);
  assert.match(videoAdaptationDraft(chapter),
    /1\. Cuenta[\s\S]*Source claim to verify: Luz propone[\s\S]*Source claim to verify: Sol prefiere[\s\S]*2\. Asigna[\s\S]*Reserva espacio/);
  const index = chapter.stages.findIndex(stage => stage.steps.some(({ point }) => point.statement.startsWith("Asigna")));
  const section = videoAdaptationDraft(chapter, { scope: index });
  assert.match(section, /2\. Asigna[\s\S]*Reserva espacio/);
  assert.doesNotMatch(section, /1\. Cuenta/);
});

test("synthesis refs resolve the exact quote of each saved alias, and stale results lose their evidence", () => {
  const outline = skewedVideoOutline("fixture");
  const early = outline.batches[0];
  const late = outline.batches[7];
  late.result!.findings[1].statement = early.result!.findings[1].statement;
  const firstRef = `finding:${early.reviewId}:1`;
  const lateRef = `finding:${late.reviewId}:1`;
  const refs = [lateRef, lateRef, "finding:missing:0"];
  const synthesis: VideoSynthesisRead = { status: "ready", result: { concepts: [], ideas: [],
    overview: { title: "Test", text: "Compare before choosing.", refs: [firstRef, ...refs] } } };
  const view = videoTakeawaysView({ ...outline, synthesis });
  assert.equal(view.pointCount, 61);
  assert.equal(view.citations[firstRef].quote, "Exact sample passage 2.");
  assert.equal(view.citations[lateRef].quote, "Exact sample passage 30.");
  assert.deepEqual(resolveVideoRefs(refs, view.citations), { quotes: [view.citations[lateRef]], missing: true });
  assert.equal(videoSynthesisReady(view), synthesis.result);
  const stale = videoTakeawaysView({ ...outline, stale: true, synthesis });
  assert.equal(videoSynthesisReady(stale), undefined);
  assert.deepEqual(stale.citations, {});
});
