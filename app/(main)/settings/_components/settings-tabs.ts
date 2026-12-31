export const AI_TYPES = [
  { href: "/settings/ai", label: "Text and reasoning", hint: "Connections, models, fallback order and limits" },
  { href: "/settings/ai/connections", label: "AI providers", hint: "Every platform and its API key" },
  { href: "/settings/ai/voice", label: "Voice", hint: "Narration providers" },
  { href: "/settings/ai/audio", label: "Music and sound effects", hint: "Where audio is made, and its providers" },
  { href: "/settings/ai/images", label: "Images", hint: "Storyboard frames: platforms, keys and models" },
  { href: "/settings/ai/character", label: "Character", hint: "Your photos and the character card every storyboard frame is drawn from" },
] as const;

export const WEBSITE_TABS = [
  { href: "/settings/website", label: "General" },
  { href: "/settings/website/domains", label: "Domains" },
  { href: "/settings/website/redirects", label: "Redirects" },
] as const;
