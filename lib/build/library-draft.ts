// Fixed navigation links only. Never pass a URL, page text or owner wording between pages.
export const libraryDraftLabels={
  "studio.library.add-source":"Add source in the Library header",
  "studio.library.add-source-empty":"Add first source in the empty Library",
  "studio.library.search":"Search in the Library toolbar",
  "studio.library":"Library page",
} as const;

export function libraryDraftLabel(hash:string) {
  for(const [key,label] of Object.entries(libraryDraftLabels))
    if(hash==="#plan-"+key) return label;
}
