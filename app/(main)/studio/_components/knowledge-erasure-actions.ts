"use server";

import { z } from "zod";
import { StudioDbError } from "@/lib/studio/db";
import { readKnowledgeErasure, type KnowledgeErasureImpact, type KnowledgeErasureStatus } from "@/lib/studio/knowledge-erasure-db";
import { getConfiguredErasureJournal, getKnowledgeErasureOwner, getStudioErasureBrowserScope, requestStudioKnowledgeErasure } from "@/lib/studio/knowledge-erasure";
import { studioDb } from "@/lib/studio/studio-db";

const uuid = z.string().uuid();
const kind = z.enum(["watch", "paste", "library"]);
const original = z.object({ kind, originalId: uuid }).strict();
const confirmation = original.extend({ version: z.literal(1), stamp: z.string().regex(/^[a-f0-9]{64}$/) });
type Preview = KnowledgeErasureImpact & { subjects: { id: string; name: string | null }[] };
const unavailable = { outcome: "unavailable" } as const;

export async function previewStudioErasure(locationId: string, input: unknown) {
  const parsed = original.safeParse(input);
  if (!parsed.success) return unavailable;
  try {
    const owner = await getKnowledgeErasureOwner(locationId);
    if (!owner) return unavailable;
    if (!getConfiguredErasureJournal()) return { outcome: "disabled" } as const;
    const impact = await studioDb.call<Preview | null>("studio_knowledge_erasure_preview_details", {
      p_location: owner.locationId, p_app: owner.app, p_user: owner.userId,
      p_kind: parsed.data.kind, p_original: parsed.data.originalId,
    });
    return impact ? { outcome: "preview" as const, impact: { ...impact, locationName: owner.locationName } } : unavailable;
  } catch {
    return unavailable;
  }
}

export async function submitStudioErasure(locationId: string, requestId: string, input: unknown) {
  const parsed = confirmation.safeParse(input);
  if (!parsed.success || !uuid.safeParse(requestId).success) return unavailable;
  try {
    return await requestStudioKnowledgeErasure(locationId, requestId, parsed.data);
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "42501") return unavailable;
    if (error instanceof StudioDbError && error.code === "55P03") return { outcome: "busy" } as const;
    return { outcome: "unverified" } as const;
  }
}

export async function readStudioErasureStatus(locationId: string, requestId: string) {
  if (!uuid.safeParse(requestId).success) return null;
  try {
    const owner = await getKnowledgeErasureOwner(locationId);
    return owner ? await readKnowledgeErasure(studioDb, owner, requestId) : null;
  } catch {
    return null;
  }
}

export async function listStudioErasureControls(locationId: string, category?: string, cursor?: string) {
  const owner = await getKnowledgeErasureOwner(locationId);
  if (!owner) return null;
  const selectedKind = kind.safeParse(category);
  const after = uuid.safeParse(cursor);
  const rows = await studioDb.call<KnowledgeErasureStatus[] | string[]>("studio_list_knowledge_erasure_controls", {
    p_location: locationId, p_app: owner.app, p_user: owner.userId,
    p_kind: selectedKind.success ? selectedKind.data : null, p_after: after.success ? after.data : null,
  });
  return { kind: selectedKind.success ? selectedKind.data : null, rows };
}

export async function readStudioErasureBrowserEpoch(locationId: string) {
  try {
    const scope = await getStudioErasureBrowserScope(locationId);
    return scope ? {
      account: scope.account,
      epoch: scope.epoch,
    } : null;
  } catch {
    return null;
  }
}
