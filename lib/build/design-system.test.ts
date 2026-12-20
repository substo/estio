import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chooseDesignSystem, designSystemCommand, designSystemNote, designSystemOf, designSystems } from "./design-system";
import { memoryText } from "./memory";

type DesignWorker = Parameters<typeof chooseDesignSystem>[0];

const now = new Date("2026-12-15T12:00:00Z");

test("recording Form stores the choice and one pinned memory note that agents receive first", () => {
  const worker = chooseDesignSystem<DesignWorker>({ memory: [{ id: "m1", at: "2026-12-01T00:00:00Z", kind: "note", text: "Keep the queue paused at night." }] }, "form", "owner-1", now);
  assert.deepEqual(worker.designSystem, { id: "form", at: now.toISOString(), by: "owner-1" });
  assert.ok(worker.memory);
  const notes = worker.memory.filter(m => m.text.startsWith("Design system:"));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].pinned, true);
  assert.match(notes[0].text, /^Design system: Form \(design\/taste\/form\/index\.html; guide documentation\/design-system\.md/);
  assert.ok(memoryText(worker.memory).startsWith("- Always: Design system: Form"));
  assert.ok(worker.memory.some(m => m.text === "Keep the queue paused at night."), "other memory is kept");
  assert.equal(designSystemOf(worker)?.name, "Form");
});

test("recording again replaces the note, and clearing removes choice and note", () => {
  const once = chooseDesignSystem<DesignWorker>({}, "form", "worker", now);
  const twice = chooseDesignSystem(once, "form", "owner", new Date("2026-12-16T00:00:00Z"));
  assert.ok(twice.memory);
  assert.equal(twice.memory.filter(m => m.text.startsWith("Design system:")).length, 1);
  const cleared = chooseDesignSystem(twice, null, "owner", now);
  assert.equal(cleared.designSystem, undefined);
  assert.deepEqual(cleared.memory, []);
  assert.equal(designSystemOf(cleared), null);
});

test("only known systems are accepted, and an unknown stored id reads as none", () => {
  assert.equal(designSystemCommand.safeParse({ action: "design-system", id: "form" }).success, true);
  assert.equal(designSystemCommand.safeParse({ action: "design-system", id: null }).success, true);
  assert.equal(designSystemCommand.safeParse({ action: "design-system", id: "other" }).success, false);
  assert.equal(designSystemOf({ designSystem: { id: "other", at: now.toISOString() } }), null);
  assert.equal(designSystemOf(null), null);
});

test("every registered system points at files that exist and fits the memory limit", () => {
  for (const system of Object.values(designSystems)) {
    for (const path of [system.canvas, system.guide, system.tokens]) assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path);
    assert.ok(designSystemNote(system).length <= 400);
  }
});
