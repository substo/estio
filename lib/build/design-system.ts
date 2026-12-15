/**
 * Which design system a Build project uses. The choice is a project decision kept by Build, not a global agent rule:
 * Build stores it on its control record (`worker.designSystem`) and writes one pinned product-memory note, so every new
 * conversation and task for this project receives it with the rest of the product memory. Another project can choose
 * another system, or extract its own with the taste skills. Client-safe (no database import).
 */
import { z } from "zod";
import { remember, type MemoryEntry } from "./memory";

export type DesignSystem = {
  id: string; name: string; summary: string;
  /** The taste canvas: values, rules and live pieces. Agents read it before UI work. */
  canvas: string;
  /** The written guide. */
  guide: string;
  tokens?: string; components?: string;
  /** In-app specimen page, when the system has one. */
  page?: string;
};

export const designSystems = {
  form: {
    id: "form",
    name: "Form",
    summary: "Minimal white interface, large bold titles, soft rounded grey surfaces, one dark primary, blue links, 3D subject artwork, system fonts.",
    canvas: "design/taste/form/index.html",
    guide: "documentation/design-system.md",
    tokens: "components/form/tokens.css",
    components: "components/form/",
    page: "/admin/platform/build/design",
  },
} as const satisfies Record<string, DesignSystem>;
export type DesignSystemId = keyof typeof designSystems;
export const designSystemIds = Object.keys(designSystems) as [DesignSystemId, ...DesignSystemId[]];

export type DesignChoice = { id: DesignSystemId; at: string; by: string };
export const designSystemCommand = z.object({ action: z.literal("design-system"), id: z.enum(designSystemIds).nullable() }).strict();

const notePrefix = "Design system: ";
/** The pinned memory line agents receive. Names the system and where to read it. */
export function designSystemNote(system: DesignSystem) {
  return `${notePrefix}${system.name} (${system.canvas}; guide ${system.guide}${system.tokens ? `; tokens ${system.tokens}` : ""}). Read the canvas before UI work on this project.`;
}

/** The project's current system, or null when none is recorded. */
export function designSystemOf(worker: unknown): (DesignSystem & { at: string; by: string }) | null {
  const choice = (worker as { designSystem?: Partial<DesignChoice> } | null | undefined)?.designSystem;
  const system = choice?.id && Object.hasOwn(designSystems, choice.id) ? designSystems[choice.id as DesignSystemId] : null;
  return system && choice?.at ? { ...system, at: choice.at, by: choice.by ?? "unknown" } : null;
}

/**
 * The control worker JSON after recording a choice (or clearing it with null). Replaces any earlier "Design system:"
 * memory note, so agents only ever see the current one; other memory is untouched.
 */
export function chooseDesignSystem<W extends { memory?: MemoryEntry[]; designSystem?: DesignChoice }>(worker: W, id: DesignSystemId | null, by: string, now = new Date()): W {
  const memory = (worker.memory ?? []).filter(m => !m.text.startsWith(notePrefix));
  if (!id) { const next = { ...worker, memory }; delete next.designSystem; return next; }
  const system = designSystems[id];
  return { ...worker, designSystem: { id, at: now.toISOString(), by }, memory: remember(memory, [{ kind: "decision", text: designSystemNote(system), pinned: true }], now) };
}
