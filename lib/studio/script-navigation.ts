import { readProposalFocus } from "./citation-navigation";

export const scriptEditorHref = (id: string) => `/studio/content/${id}?mode=script&brief=open`;

type Link = { id: string; kind: string; title: string; archived: boolean };
type SourceQuery = { mode?: string; draft?: string; returnDraft?: string; proposalTurn?: string; proposalIndex?: string };

/** Resolve IDs only from this Location's current links. Source evidence takes precedence over a stale creation URL. */
export function sourceScriptRoute(query: SourceQuery, links: readonly Link[], evidence: boolean) {
  const draft = typeof query.draft === "string" ? query.draft.toLowerCase() : null;
  const linked = links.find(link => link.kind === "content" && link.id === draft);
  const focus = evidence ? null : readProposalFocus(query.proposalTurn, query.proposalIndex);
  const creating = !evidence && query.mode === "create";
  const editor = creating && linked && !focus ? scriptEditorHref(linked.id) : null;
  const unavailable = !evidence && (query.draft !== undefined || focus !== null) && (!linked || (linked.archived && !editor));
  const returning = evidence ? undefined : links.find(link => link.kind === "content" && link.id === query.returnDraft)?.id;
  return { editor, unavailable, returning, creating: creating && !unavailable,
    draftId: !evidence && !unavailable ? linked?.id : undefined, focus: linked && !unavailable ? focus : null };
}

/** A snapshot can outlive its link. Never construct a source URL from the snapshot alone. */
export function scriptSourceLinks(links: readonly Link[], originalId: string | undefined, draftId: string) {
  const sources = links.filter(link => link.kind === "reference" && !link.archived);
  const original = sources.find(link => link.id === originalId);
  return (original ? [original] : sources).map(({ id, title }) => ({
    title, href: `/studio/library/${id}?returnDraft=${draftId}#script`,
  }));
}
