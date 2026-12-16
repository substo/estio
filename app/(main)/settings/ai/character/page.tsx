import Link from "next/link";
import { getCharacter } from "@/lib/studio/character";
import { getCharacterSheets } from "@/lib/studio/character-sheets";
import { requireSettingsContext } from "../../_components/context";
import { AiPage } from "../_components/ai-page";
import { CharacterCard } from "../_components/character-card";

export const dynamic = "force-dynamic";
export const metadata = { title: "AI settings: Character" };

export default async function AiCharacterPage() {
  const { locationId } = await requireSettingsContext();
  if (!locationId) return null;
  const [character, sheets] = await Promise.all([getCharacter(locationId).catch(() => null), getCharacterSheets(locationId).catch(() => [])]);
  return <AiPage lead={<>Who appears in your storyboard frames. The frames themselves are drawn on the <Link href="/settings/ai/images" className="fm-link">Images</Link> model you choose.</>} width="page">
    {character ? <CharacterCard locationId={locationId} photos={character.photos.map(p => ({ n: p.n, role: p.role, url: p.url }))} profile={character.profile} sheets={sheets} /> : <p className="fm-meta">You do not have access to this page.</p>}
  </AiPage>;
}
