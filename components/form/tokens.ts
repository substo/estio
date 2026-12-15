/**
 * The names and roles of the Form tokens, for the Design page and the token tests. Values are NOT repeated here:
 * they live only in tokens.css and the page reads them from the browser, so the CSS stays the one source.
 */
export type TokenInfo = { name: string; role: string };

export const colourTokens: { group: string; tokens: TokenInfo[] }[] = [
  { group: "Surfaces", tokens: [
    { name: "--form-canvas", role: "Page ground" },
    { name: "--form-surface", role: "Raised parts: dialogs, selected segment" },
    { name: "--form-soft", role: "Soft grey fills: search, chips, secondary buttons, quotes" },
    { name: "--form-soft-hover", role: "Hover on soft fills (9% ink)" },
    { name: "--form-line", role: "Hairlines between list rows and statements" },
  ] },
  { group: "Ink", tokens: [
    { name: "--form-ink", role: "Titles, primary button fill, body on soft" },
    { name: "--form-body", role: "Long prose" },
    { name: "--form-muted", role: "Metadata, counts, inactive tabs" },
  ] },
  { group: "Accent", tokens: [
    { name: "--form-accent", role: "Links, citation numbers, focus ring" },
    { name: "--form-on-accent", role: "Text on accent" },
  ] },
  { group: "Status", tokens: [
    { name: "--form-removed-bg", role: "Before block" },
    { name: "--form-removed-text", role: "Removed text, error text" },
    { name: "--form-added-bg", role: "After block" },
    { name: "--form-added-text", role: "Added text, success text" },
    { name: "--form-notice-bg", role: "Notice block" },
    { name: "--form-notice", role: "Notice text" },
    { name: "--form-danger", role: "Destructive action text" },
  ] },
  { group: "Subject tiles", tokens: [
    { name: "--form-tile-blue", role: "Cool subject tile" },
    { name: "--form-tile-blue-hover", role: "Cool tile, hover" },
    { name: "--form-tile-warm", role: "Warm subject tile" },
    { name: "--form-tile-warm-hover", role: "Warm tile, hover" },
  ] },
];

export const typeScale: { name: string; role: string; className: string; sample: string; spec: string }[] = [
  { name: "--form-text-h1", role: "Page title", className: "fm-title", sample: "Knowledge", spec: "670 · 34–48 / 1.08 · −0.055em" },
  { name: "--form-text-tile", role: "Subject tile title", className: "", sample: "Harbour pricing", spec: "640 · 30 / 1.1 · −0.05em" },
  { name: "--form-text-h2", role: "Section title", className: "fm-h2", sample: "Latest changes", spec: "640 · 23 / 1.18 · −0.038em" },
  { name: "--form-text-h3", role: "Statement headline", className: "fm-h3", sample: "Guests can book a second night at half price.", spec: "620 · 19 / 1.32 · −0.028em" },
  { name: "--form-text-lead", role: "Lead and overview", className: "fm-lead", sample: "Everything the team knows about the harbour, kept with its sources.", spec: "400 · 17 / 1.58 · −0.016em" },
  { name: "--form-text-row", role: "List row title", className: "", sample: "The ferry timetable changed for winter.", spec: "510 · 16 / 1.4 · −0.019em" },
  { name: "--form-text-body", role: "Body", className: "fm-body", sample: "Bookings open on the first Monday of each month.", spec: "400 · 15 / 1.5 · −0.012em" },
  { name: "--form-text-control", role: "Buttons, chips, links", className: "fm-eyebrow", sample: "Add subject", spec: "550 · 14 / 1.2" },
  { name: "--form-text-small", role: "Metadata", className: "fm-meta", sample: "Harbour · Pricing · 8 min ago", spec: "450 · 13 / 1.45 · −0.008em" },
  { name: "--form-text-caption", role: "Citation numbers, keys", className: "", sample: "1  2  K", spec: "550 · 12" },
];

export const spaceTokens = ["--form-space-0", "--form-space-1", "--form-space-2", "--form-space-3", "--form-space-4", "--form-space-5", "--form-space-6"];
export const radiusTokens: TokenInfo[] = [
  { name: "--form-radius-pill", role: "Buttons, chips, search, tabs" },
  { name: "--form-radius-tile", role: "Subject tiles, empty states" },
  { name: "--form-radius-dialog", role: "Dialogs" },
  { name: "--form-radius-block", role: "Blocks: review bar, diff, quotes" },
  { name: "--form-radius-field", role: "Text areas and inputs" },
  { name: "--form-radius-chip", role: "Tags" },
  { name: "--form-radius-cite", role: "Citation markers" },
];
export const shadowTokens: TokenInfo[] = [
  { name: "--form-shadow-raised", role: "Selected segment" },
  { name: "--form-shadow-floating", role: "Floating bars" },
  { name: "--form-shadow-toast", role: "Toasts" },
  { name: "--form-shadow-dialog", role: "Dialogs" },
];
export const motionTokens: TokenInfo[] = [
  { name: "--form-ease", role: "Every transform and entrance" },
  { name: "--form-duration-instant", role: "Press (scale 0.965)" },
  { name: "--form-duration-fast", role: "Small fades" },
  { name: "--form-duration", role: "Colour and background changes" },
  { name: "--form-duration-slow", role: "Transforms, entrances, slides" },
  { name: "--form-duration-art", role: "Artwork drift on hover" },
  { name: "--form-press-scale", role: "Pressed buttons and chips" },
  { name: "--form-lift", role: "Tile lift on hover" },
  { name: "--form-travel", role: "Enter and slide distance" },
  { name: "--form-stagger", role: "Delay between list items" },
];

/** The numbered rules of Form. The same rules head the taste canvas (design/taste/form/index.html). */
export const formRules = [
  "Ink #101114, #63666e on white; soft grey #f4f5f7 fills instead of borders; one blue #075fe8 for links, citations and focus.",
  "Titles 670 at 48/1.08 with −0.055em tracking; sections 640 at 23; body 15/1.5 at 400 with −0.012em; system sans only.",
  "Every control is a 100px pill at 40 high; blocks 19–20 radius; subject tiles 28; tags 9; citations 7.",
  "One dark primary per view: ink fill, white text. Secondary is a soft grey fill. Never a coloured button.",
  "Motion uses cubic-bezier(.22,.75,.19,1): colour 0.22 s, transforms 0.33 s, press scales to 0.965 in 0.1 s, tiles lift 3 px.",
  "Content column ≈ 960 on home and 1090 with a 202 rail on a subject; tiles sit two per row, 18 apart.",
];
