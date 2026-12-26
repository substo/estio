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

export type LibraryTargetKey = keyof typeof libraryDraftLabels;
const keys = Object.keys(libraryDraftLabels) as LibraryTargetKey[];
export const libraryHeading = (label:string) => "Studio Library · "+label+" (reviewer-reported)";

// A label is a navigation hint only. Never copy free text into the URL.
export function libraryQuestionTarget(question:string) {
  const first = question.trim().split(/\r?\n/,1)[0];
  return keys.find(key=>first===libraryHeading(libraryDraftLabels[key]));
}

export function libraryLocateTarget(hash:string) {
  return keys.find(key=>hash==="#locate-"+key);
}
