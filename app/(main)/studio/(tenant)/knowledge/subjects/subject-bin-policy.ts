export type SubjectBinAction = "bin" | "forever" | "bin_forever";

export type SubjectBinBlocker = "publication" | "grant" | "collection" | "history" | "material" | "jobs" | "external" | "dependencies" | "files";

export interface SubjectBinPreview {
  name: string;
  counts: Record<string, number>;
  blockers: SubjectBinBlocker[];
  preservedLibrary: number;
  cancelledPreviews: number;
  stamp: string;
}

export type SubjectBinResult = { ok?: boolean; purgePending?: boolean; preview?: SubjectBinPreview; error?: string };
