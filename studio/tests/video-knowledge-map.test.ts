import assert from "node:assert/strict";
import { test } from "node:test";
import { videoAdaptationDraft, videoTakeawaysView } from "../../app/(main)/studio/_components/video-takeaways-view";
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
  assert.match(videoAdaptationDraft(chapter, "This draft uses the parts read so far."),
    /This draft uses the parts read so far.[\s\S]*1\. Cuenta las piezas[\s\S]*Source example:[\s\S]*2\. Asigna una sección[\s\S]*Reserva espacio/);

  outline.batches[1].result!.findings[0].topicPath = ["Preparar la muestra", "Otra tarea"];
  assert.equal(videoTakeawaysView(outline).chapters[0].workflow, false, "numbering alone does not connect distinct tasks");
  outline.batches[0].result = null;
  assert.equal(videoTakeawaysView(outline).chapters[0].workflow, false, "a partial sequence stays a set of source points");
});
