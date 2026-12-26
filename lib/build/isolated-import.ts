// Public descriptors only. The server independently checks the selected
// revision and publication before every prompt. No test output is copied.
export const importId = "pilot-20261220-studio-source-import";
export const importCheckHeader = "x-dearbuild-import-check";
export const importResult = "The importer reused one YouTube source and kept the original notes on repeat import and retry.";
export function matchesImport(id?:string|null, revision?:number|null) {
  return id === importId && revision === 1;
}

export const importUnavailable = "No verified repeat-import result is available for this build.";
export function importCheckText(commit:string|undefined, app:"estio"|"substo") {
  if (!commit) return JSON.stringify({app,unavailable:importUnavailable})+"\n";
  return JSON.stringify({check:"Isolated import check",app,commit,source:"lib/studio/library-import.test.ts (repeat-video-v1)",
    result:importResult,limit:"Simulated database and metadata. Cite as a test only, not a live measurement or approved rule. Approved rules take priority."})+"\n";
}
