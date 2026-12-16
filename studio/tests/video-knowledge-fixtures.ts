import type { KnowledgeExtractionResult, KnowledgeExtractionSnapshot } from "@/lib/studio/knowledge-extraction-policy";
import type { KnowledgeOutline, OutlineBatch } from "@/lib/studio/knowledge-outline";

type Finding = KnowledgeExtractionResult["findings"][number];
type Seed = Pick<Finding, "kind" | "statement"> & { path: string[]; quote?: string; use?: string; featured?: boolean };

function fixtureOutline(id: string, parts: Seed[][]): KnowledgeOutline {
  let index = 0;
  const source = { id: "fixture-video", version: 1, title: "Video", url: null };
  const batches = parts.map<OutlineBatch>((part, batch) => {
    const units: KnowledgeExtractionSnapshot["units"] = [];
    const findings = part.map<Finding>(seed => {
      const unitIndex = index++;
      const quote = seed.quote ?? `Exact sample passage ${unitIndex + 1}.`;
      const unit = { id: `unit-${unitIndex}`, unitIndex, text: quote, startChar: null, endChar: null,
        startSeconds: unitIndex * 12, endSeconds: unitIndex * 12 + 6,
        evidenceType: seed.kind === "example" ? "ocr" as const : "speech" as const };
      units.push(unit);
      return {
        kind: seed.kind, statement: seed.statement, unitId: unit.id, quote, evidenceRole: "proof",
        topicPath: seed.path, suggestedTopic: seed.path[0],
        curation: seed.use ? { use: seed.use, featured: Boolean(seed.featured), equivalentPoint: null,
          basis: seed.kind === "claim" ? "speaker_claim" : seed.kind === "example" ? "example" : "advice" } : undefined,
      };
    });
    return {
      reviewId: `${id}:${batch}`, model: "fixture", status: "succeeded", error: null, stale: false, applied: [],
      snapshot: { source, mode: "outline", evidenceMode: "record_text", evidenceInputId: "transcript", inputId: "transcript", startUnit: index - units.length,
        unitCount: units.length, focus: "", fingerprint: "fixture", coverage: { totalUnits: index, selectedUnits: units.length, totalCharacters: null }, units },
      result: { findings },
    };
  });
  return { id, sourceId: source.id, provider: "location_order", usesMac: true, stale: false, annotations: {}, batches, createdAt: "2026-12-16" };
}

export const exhibitSummary = {
  status: "ready", basis: "Based on the saved transcript.",
  text: "The video explains how to set up a community exhibit with limited space. It covers selection, layout and labels.\n\nThe later questions address storage and access.",
};

export function skewedVideoOutline(id: string) {
  const subjects = ["Plan an exhibit", "Visitor questions", "Storage"];
  const sections = ["Select the material", "Arrange the layout", "Write the labels", "Prepare for visitors"];
  const items = Array.from({ length: 62 }, (_, i): Seed => {
    const root = i < 56 ? 0 : i < 61 ? 1 : 2;
    const leaf = i < 44 ? Math.floor(i / 2) : i - 22;
    const path = [subjects[root], sections[Math.min(3, Math.floor(i / 14))], `Exhibit detail ${leaf + 1}`];
    const kind = i < 42 ? i % 2 === 0 ? "method" : "example" : i < 49 ? "method" : i < 60 ? "claim" : "objection";
    const use = i < 32 ? i - (i % 2) : i;
    return { kind, path, use: `Prepare exhibit item ${use + 1}`, featured: i < 47,
      statement: kind === "claim" ? `The organiser reports result ${i + 1}.` : `Saved exhibit point ${i + 1}.` };
  });
  return fixtureOutline(id, Array.from({ length: 16 }, (_, part) => items.slice(part * 4, part * 4 + 4)));
}

export function discussionVideoOutline(id: string) {
  return fixtureOutline(id, [[
    { kind: "claim", statement: "Alba says the square should stay open after dark.", path: ["Use of the square", "Opening hours"], use: "Decide opening hours" },
    { kind: "method", statement: "Alba suggests recording visitor counts.", path: ["Use of the square", "Attendance"], use: "Collect counts", featured: true },
    { kind: "claim", statement: "Ren says later hours could disturb nearby households.", path: ["Use of the square", "Opening hours"], use: "Decide opening hours" },
    { kind: "objection", statement: "Ren says the estimate excludes weekday events.", path: ["Use of the square", "Opening hours"] },
    { kind: "method", statement: "Ren suggests fitting a rain cover to the notice board.", path: ["Use of the square", "Equipment"], use: "Protect the notices", featured: true },
    { kind: "example", statement: "Alba describes a covered board in another square.", path: ["Use of the square", "Equipment"], use: "Protect the notices" },
  ]]);
}

export function orderedVideoOutline(id: string, withDiscussion = false) {
  const path = ["Preparar la muestra", "Asignar secciones"];
  const discussionPath = [path[0], "Debate sobre el acceso"];
  return fixtureOutline(id, [
    [
      { kind: "method", statement: "Cuenta las piezas disponibles.", path, quote: "１． Cuenta las piezas disponibles." },
      { kind: "example", statement: "La autora utiliza tres piezas.", path },
    ],
    ...(withDiscussion ? [[
      { kind: "claim" as const, statement: "Luz propone abrir el patio.", path: discussionPath },
      { kind: "claim" as const, statement: "Sol prefiere cerrar el patio.", path: discussionPath },
      ...Array.from({ length: 7 }, (_, index): Seed => ({
        kind: "objection", statement: `Luz añade la condición ${index + 1}.`, path: discussionPath,
      })),
    ]] : []),
    [
      { kind: "method", statement: "Asigna una sección a cada pieza.", path, quote: "２． Asigna una sección a cada pieza." },
      { kind: "objection", statement: "Reserva espacio para el acceso.", path },
    ],
  ]);
}
