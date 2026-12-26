// Fixed navigation links only. Never pass a URL, page text or owner wording between pages.
export const libraryAreas={
  "studio.library.top-left":"Top left of the visible Library",
  "studio.library.top":"Top center of the visible Library",
  "studio.library.top-right":"Top right of the visible Library",
  "studio.library.left":"Middle left of the visible Library",
  "studio.library.center":"Center of the visible Library",
  "studio.library.right":"Middle right of the visible Library",
  "studio.library.bottom-left":"Bottom left of the visible Library",
  "studio.library.bottom":"Bottom center of the visible Library",
  "studio.library.bottom-right":"Bottom right of the visible Library",
} as const;
export const libraryDraftLabels={
  ...libraryAreas,
  "studio.library.add-source":"Add source in the Library header",
  "studio.library.add-source-empty":"Add first source in the empty Library",
  "studio.library.search":"Search in the Library toolbar",
  "studio.library":"Library page",
} as const;

export function libraryDraftLabel(hash:string) {
  for(const [key,label] of Object.entries(libraryDraftLabels))
    if(hash==="#plan-"+key) return label;
}
