export type SubjectBinAction = "bin" | "forever" | "bin_forever";

export type SubjectBinBlocker = "publication" | "grant" | "collection" | "history" | "material" | "jobs" | "external" | "dependencies";

export interface SubjectBinPreview {
  name: string;
  counts: Record<string, number>;
  blockers: SubjectBinBlocker[];
  preservedLibrary: number;
  cancelledPreviews: number;
  stamp: string;
}

export type SubjectBinResult = { ok?: boolean; preview?: SubjectBinPreview; error?: string };
