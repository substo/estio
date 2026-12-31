import type { ConnectionId } from "@/lib/studio/ai/connections";

// Only exact provider routes are shared with Substo. Google Workspace has its own Estio-only page.
export const providerPages = {
  openai: { slug: "openai", label: "OpenAI API", description: "Text and images. Billed separately from ChatGPT." },
  google: { slug: "gemini", label: "Google Gemini", description: "Text and images with a Google AI API key." },
  elevenlabs: { slug: "elevenlabs", label: "ElevenLabs", description: "Voice, music and sound effects." },
  fish: { slug: "fish", label: "Fish Audio", description: "Voice generation and cloning." },
  fal: { slug: "fal", label: "fal.ai", description: "Images, music and sound effects." },
  replicate: { slug: "replicate", label: "Replicate", description: "Hosted image models." },
  bfl: { slug: "bfl", label: "Black Forest Labs", description: "FLUX image generation and editing." },
  ideogram: { slug: "ideogram", label: "Ideogram", description: "Image generation and typography." },
  stability: { slug: "stability", label: "Stability AI", description: "Stable Diffusion image models." },
} as const satisfies Record<ConnectionId, { slug: string; label: string; description: string }>;

export const providerIds = Object.keys(providerPages) as ConnectionId[];
export const providerHref = (id: ConnectionId) => `/settings/connections/${providerPages[id].slug}`;
export const providerForSlug = (slug: string) => providerIds.find(id => providerPages[id].slug === slug);
export const tenantProvider = (id: ConnectionId) => id === "openai" || id === "google";
