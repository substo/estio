export const isKnowledgeWebsiteReservation = (id: string) => id.startsWith("knowledge-website-");

export function knowledgeWebsiteHref(hostname: string, slug: string) {
  return `https://${hostname}/${encodeURIComponent(slug)}`;
}

export type PublicationOption = { statementId: string; revision: number; evidenceId: string; text: string };
export type PublicationState = {
  subjectName: string | null;
  site: string | null;
  available: boolean;
  slug: string | null;
  generation: string | null;
  options: PublicationOption[];
  current: { title: string; selection: string[]; live: boolean; outOfDate: boolean } | null;
};
export type PublicationPreview = {
  token: string;
  site: string;
  slug: string;
  title: string;
  current: { title: string; paragraphs: string[] } | null;
  items: Array<PublicationOption & { source: string | null; quote: string }>;
};
