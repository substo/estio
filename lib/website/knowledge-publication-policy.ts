import { sitePath } from "@/lib/substo-sites/policy";

export const isKnowledgeWebsiteReservation = (id: string) => id.startsWith("knowledge-website-");

export function knowledgeWebsiteHref(app: "estio" | "substo", address: string, slug: string) {
  const page = encodeURIComponent(slug);
  return app === "substo" ? `${sitePath(address)}/${page}` : `https://${address}/${page}`;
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
