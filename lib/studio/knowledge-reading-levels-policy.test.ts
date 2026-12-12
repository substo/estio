import assert from "node:assert/strict";
import test from "node:test";
import { cascadeReadingLevelInstructions, cascadeReadingLevelSchema, cleanReadingLevels, preparedReadingLevels, preparedReadingLevelIssues, preserveReadingBulletCitations, readingLevelFidelityIssues, readingLevels, stripCitationTokens, validateReadingLevelResult } from "./knowledge-reading-levels-policy";

const brief = `Principles: serve the primary task in the first viewport. [t:0a081964-4d60-47c9-81a4-df18e0a2a005] [t:89b325fa-48a2-a140-9e0c3b2b1d35]
The Knowledge palette, type scale and focus tokens are adopted and live on Knowledge. Planned: extend them to other app surfaces. [t:9a31a6db-d688-4aaf-8ca6-b2f54064ff40]
Naming: each concept has one name.`;

test("citation markers are removed from text and refused in levels", () => {
  assert.equal(stripCitationTokens("Serve the task. [t:0a081964-4d60-47c9-81a4-df18e0a2a005] [t:89b325fa-48a2-a140-9e0c3b2b1d35]"), "Serve the task.");
  assert.equal(readingLevels.safeParse({ headline: "Design rules", bullets: ["One [t:0a081964-4d60-47c9-81a4-df18e0a2a005]", "Two", "Three"] }).success, false);
});

test("a clause-level Planned is not promoted to the whole topic or to adopted material", () => {
  const wrong = { headline: "Planned design, naming and voice rules for Substo's Knowledge-led app surfaces",
    bullets: ["Visual reference is planned: the Knowledge palette is to be extended.", "Naming is settled.", "Voice is clear."] };
  assert.deepEqual(readingLevelFidelityIssues(wrong, brief), ["headline_status", "bare_status"]);
  const faithful = { headline: "Substo's design principles, visual language, naming rules and brand voice",
    bullets: ["The Knowledge palette, type scale and focus tokens are adopted.", "Planned: extend them to other app surfaces.", "Each concept has one name."] };
  assert.deepEqual(readingLevelFidelityIssues(faithful, brief), []);
  const snapshot = { direction: "derive", targetKind: "topic", text: brief, parentId: null };
  assert.throws(() => validateReadingLevelResult({ levels: wrong, parent: null, fullText: null }, snapshot), /result_validation_failed/);
  assert.ok(validateReadingLevelResult({ levels: faithful, parent: null, fullText: null }, snapshot));
});

test("an uncertainty the source states keeps its wording", () => {
  const source = "The offer is proposed and unconfirmed. The price is proposed.";
  const levels = { headline: "A proposed offer", bullets: ["The offer is proposed.", "The price is proposed.", "The offer is unconfirmed."] };
  assert.deepEqual(readingLevelFidelityIssues(levels, source), []);
});

test("owner takeaways can restate a final Planned clause as a bullet", () => {
  const cases = [
    {
      source: "Pages have a headline and bullets. The full text adds detail. Planned: a one-step context export for a page.",
      levels: { headline: "Page reading levels and context export",
        bullets: ["Pages have a headline and bullets.", "The full text adds detail.", "A one-step context export for a page is planned."] },
    },
    {
      source: "Notes are captured in full. Readers can scan the summary. Planned: searchable tags, and the paragraph section as the stored unit, because sections retain context.",
      levels: { headline: "Capturing and finding notes",
        bullets: ["Notes are captured in full and readers can scan the summary.", "Searchable tags are planned.", "The paragraph section is planned as the stored unit because sections retain context."] },
    },
  ];
  for (const { source, levels } of cases) {
    assert.ok(validateReadingLevelResult({ levels, parent: null, fullText: null }, { direction: "derive", targetKind: "takeaway", text: source }));
  }
});

test("a planned rollout supports the rollout claim and leaves live components alone", () => {
  const source = "The principles, visual reference, components and patterns are adopted and live. Planned: roll the visual reference out to the other pages.";
  const levels = { headline: "Design and brand",
    bullets: ["The design principles are live.", "The visual reference is adopted.", "Rolling the visual reference out to other pages is planned."] };
  assert.deepEqual(readingLevelFidelityIssues(levels, source), []);
  assert.deepEqual(readingLevelFidelityIssues({ ...levels, bullets: [...levels.bullets, "Components and patterns are planned."] }, source), ["bare_status"]);
  assert.deepEqual(readingLevelFidelityIssues({ ...levels, headline: "Components and patterns are planned" }, source), ["headline_status", "bare_status"]);
});

test("owner takeaway preserves proposed changes and unconfirmed guesses", () => {
  const text = `Proposed changes arrive in Updates, where you keep, edit or skip each one. The agent can sort them using your stated preferences, but your own decision always wins. Anything the agent had to guess stays marked unconfirmed until you answer, so a guess is never mistaken for an approved fact. Automatic changes can be undone. Each control shows its state once and offers the inverse, for example "Unmark as our business" when a subject is already marked, never both at once. This keeps the screen glanceable: you see what is true now and the one action that reverses it.`;
  const bullets = [
    "Changes are proposed in Updates, where you keep, edit or skip them. The agent can sort them by your preferences, and your decision always wins.",
    "Guesses are unconfirmed until you answer so they cannot be mistaken for approved facts. You can undo automatic changes.",
    "Each control shows its current state and one inverse action, such as \"Unmark as our business\" for a marked subject.",
  ];
  const snapshot = { direction: "derive", targetKind: "takeaway", text, citationVersion: 1 };
  for (const headline of ["How proposed changes are reviewed in Updates", "Proposed changes and the Unconfirmed badge"]) {
    const levels = { headline, bullets: bullets.map(text => ({ text, citations: [] })) };
    assert.deepEqual(readingLevelFidelityIssues(levels, text), []);
    const result = { levels, parent: null, fullText: null };
    assert.deepEqual(validateReadingLevelResult(result, snapshot), result);
  }

  const unrelated = { headline: "Reviewing updates", bullets: ["Changes are unconfirmed.", ...bullets.slice(1)] };
  assert.deepEqual(readingLevelFidelityIssues(unrelated, text), ["bare_status"]);
  const mixed = { headline: "Reviewing updates", bullets: ["Guesses are unconfirmed and planned.", ...bullets.slice(1)] };
  assert.deepEqual(readingLevelFidelityIssues(mixed, text), ["bare_status"]);
});

test("each status claim needs its own significant overlap", () => {
  const source = "The UPCOMING export for these pages is planned.";
  const levels = { headline: "Page export",
    bullets: ["A Page is planned.", "The export is planned.", "The export concerns pages."] };
  assert.deepEqual(readingLevelFidelityIssues(levels, source), []);
  const wrong = { ...levels, bullets: ["The export is planned and these upcoming UI components are planned.", ...levels.bullets.slice(1)] };
  assert.equal(readingLevelFidelityIssues(wrong, source).length, 1);
});

test("structured bullets cite only markers in their own snapshot source", () => {
  const first = "0a081964-4d60-47c9-81a4-df18e0a2a005";
  const parentId = "9a31a6db-d688-4aaf-8ca6-b2f54064ff40";
  const levels = { headline: "Design rules", bullets: [
    { text: "Prioritize the primary task.", citations: [first] },
    { text: "Use a consistent palette.", citations: [] },
    { text: "Give each concept one name.", citations: [] },
  ] };
  const parent = { ...levels, bullets: [{ text: "Verify focus.", citations: [parentId] }, ...levels.bullets.slice(1)] };
  const snapshot = { direction: "derive", citationVersion: 1, parentId, text: `Serve the primary task [t:${first.toUpperCase()}].`,
    parent: { overview: { brief: `Verify keyboard focus [t:${parentId}].` } } };
  const result = { levels, parent, fullText: null };

  assert.deepEqual(validateReadingLevelResult(result, snapshot), result);
  assert.deepEqual(cleanReadingLevels(levels), levels);
  assert.throws(() => validateReadingLevelResult({ ...result, parent: levels }, snapshot), /result_validation_failed/);
  assert.throws(() => validateReadingLevelResult({ ...result, levels: parent }, snapshot), /result_validation_failed/);
  for (const bullet of [
    { text: `Focus [t:${first}].`, citations: [first] },
    { text: "Focus.", citations: [first, first] },
    "Legacy bullet",
  ]) {
    assert.throws(() => validateReadingLevelResult({ ...result, levels: { ...levels, bullets: [bullet, ...levels.bullets.slice(1)] } }, snapshot));
  }
  assert.deepEqual(preserveReadingBulletCitations(["Use a consistent palette.", "Use clear names.", "Prioritize the primary task."], levels, true), [
    levels.bullets[1], { text: "Use clear names.", citations: [] }, levels.bullets[0],
  ]);
  const legacy = { ...levels, bullets: [`One [t:${first}]`, "Two", "Three"] };
  assert.deepEqual(cleanReadingLevels(legacy), { ...legacy, bullets: ["One", "Two", "Three"] });
});

const savedLevels = { headline: "Care of the orchard", bullets: ["Water trees at the roots.", "Keep a weekly record.", "Adjust for rain."] };
const cascade = (step: string, extra: Record<string, unknown> = {}) => ({ direction: "derive", targetKind: "topic", levels: savedLevels,
  text: "Water trees at the roots and keep a weekly record. Adjust for rain.", cascade: { step, after: "Use drip irrigation at the roots.", upstreamText: "Drip irrigation" }, ...extra });

test("a cascade step returns update or unchanged with a one-line reason", () => {
  const update = { decision: "update", reason: "The overview now mentions drip irrigation.", parent: null, fullText: null,
    levels: { headline: "Care centres on drip irrigation", bullets: ["Water trees with drip irrigation at the roots.", "Keep a weekly record.", "Adjust for rain."] } };
  assert.deepEqual(validateReadingLevelResult(update, cascade("parent")), update);
  const unchanged = { decision: "unchanged", reason: "The change does not affect this overview.", levels: null, parent: null, fullText: null };
  assert.deepEqual(validateReadingLevelResult(unchanged, cascade("subject")), unchanged);
});

test("a cascade step cannot keep levels that were never saved, skip the reason or change a parent in the same call", () => {
  const unchanged = { decision: "unchanged", reason: "Still holds.", levels: null, parent: null, fullText: null };
  assert.throws(() => validateReadingLevelResult(unchanged, cascade("levels", { levels: null })));
  assert.throws(() => validateReadingLevelResult({ ...unchanged, reason: "" }, cascade("parent")));
  assert.throws(() => validateReadingLevelResult({ ...unchanged, decision: "update", levels: savedLevels, parent: savedLevels }, cascade("parent")));
  assert.throws(() => validateReadingLevelResult({ ...unchanged, levels: savedLevels }, cascade("parent")));
});

test("cascade instructions ask for a decision, a reason and a sequential, single-target answer", () => {
  assert.match(cascadeReadingLevelInstructions, /decision "unchanged"/);
  assert.match(cascadeReadingLevelInstructions, /one plain sentence/);
  assert.match(cascadeReadingLevelInstructions, /one step at a time/);
  assert.deepEqual(cascadeReadingLevelSchema.required, ["decision", "reason", "levels", "parent", "fullText"]);
});

test("bullets accept a bold label and up to three sub-bullets, and old single-line bullets stay valid", async () => {
  const { splitReadingBullet, readingBulletLines, readingBulletsFromLines } = await import("./knowledge-reading-levels-policy");
  const labelled = "**Discuss with AI:** opens the Ask AI panel with the update attached.\n- Ask what it means.\n- Ask it to narrow the update.";
  assert.ok(readingLevels.safeParse({ headline: "Reviewing updates", bullets: [labelled, "Plain old bullet.", "**Keep is instant:** it applies at once."] }).success);
  assert.equal(readingLevels.safeParse({ headline: "H", bullets: ["a\n- 1\n- 2\n- 3\n- 4", "b", "c"] }).success, false);
  assert.equal(readingLevels.safeParse({ headline: "H", bullets: ["a\r\n- 1", "b", "c"] }).success, false);
  assert.deepEqual(splitReadingBullet(labelled).subs, ["Ask what it means.", "Ask it to narrow the update."]);
  assert.deepEqual(readingBulletsFromLines(readingBulletLines([labelled, "Plain"])), [labelled, "Plain"]);
});

const preparedText = "🌱 Seeds grow. Leaves follow.";
const preparedLevels = {
  headline: "Seed growth",
  bullets: [
    { text: "**Seed growth:** Seeds grow.", citations: [0] },
    { text: "**Leaf growth** — Leaves follow.", citations: [1] },
    { text: "**Growth order:** Leaves follow seeds.", citations: [0, 1] },
  ],
  sentenceSpans: [{ start: 0, end: 13, citations: [0] }, { start: 14, end: 28, citations: [1] }],
};

test("a prepared revision validates headline, bullets and exact Unicode sentence spans together", () => {
  const levels = preparedReadingLevels.parse(preparedLevels);
  assert.deepEqual(preparedReadingLevelIssues(levels, preparedText, 2), []);
  assert.equal(preparedReadingLevels.safeParse({ ...levels, bullets: [
    { text: "**Récolte locale:** Les graines poussent.", citations: [0] }, ...levels.bullets.slice(1),
  ] }).success, true);
  assert.deepEqual(preparedReadingLevelIssues(levels, preparedText + " Another claim.", 2), ["schema"]);
  assert.deepEqual(preparedReadingLevelIssues(levels, preparedText, 1), ["citation_unknown"]);
  assert.deepEqual(preparedReadingLevelIssues({ ...levels, bullets: [
    { ...levels.bullets[0], citations: [2] }, ...levels.bullets.slice(1),
  ] }, preparedText, 3), ["citation_unknown"]);
  assert.equal(preparedReadingLevels.safeParse({ ...levels, bullets: [
    { ...levels.bullets[0], citations: ["0a081964-4d60-47c9-81a4-df18e0a2a005"] }, ...levels.bullets.slice(1),
  ] }).success, false);
});

test("prepared bullet labels have two to four bold words and one plain sentence", () => {
  for (const text of [
    "**Seeds:** Seeds grow.", "**One Two Three Four Five:** Seeds grow.",
    "Seed growth: Seeds grow.", "**Seed growth:** Seeds grow. Leaves follow.",
    "**Seed growth:** Seeds grow.\n- Leaves follow.", "**Seed growth:** Seeds **grow**.",
  ]) {
    assert.equal(preparedReadingLevels.safeParse({ ...preparedLevels, bullets: [
      { text, citations: [0] }, ...preparedLevels.bullets.slice(1),
    ] }).success, false, text);
  }
});
