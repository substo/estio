"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Settings → AI, by what is being made. Every provider key and every "which model or provider for this" choice is on one of these pages. */
export const AI_TYPES = [
  { href: "/settings/ai", label: "Text and reasoning", hint: "Connections, models, fallback order and limits" },
  { href: "/settings/ai/connections", label: "Connections", hint: "Every platform and its API key" },
  { href: "/settings/ai/voice", label: "Voice", hint: "Narration providers" },
  { href: "/settings/ai/audio", label: "Music and sound effects", hint: "Where audio is made, and its providers" },
  { href: "/settings/ai/images", label: "Images", hint: "Storyboard frames: platforms, keys and models" },
  { href: "/settings/ai/character", label: "Character", hint: "Your photos and the character card every storyboard frame is drawn from" },
] as const;

export function AiTypeNav() {
  const pathname = usePathname();
  return <nav aria-label="AI settings by type" className="fm-tabs">
    {AI_TYPES.map(t => <Link key={t.href} href={t.href} aria-current={pathname === t.href ? "page" : undefined} title={t.hint} className="fm-tab">{t.label}</Link>)}
  </nav>;
}
