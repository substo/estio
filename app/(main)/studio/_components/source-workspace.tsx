"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { scriptEditorHref } from "@/lib/studio/script-navigation";
import { StudioTime } from "./studio-time";
import { useAgentDraft } from "./agent-workspace";
import type { StudioTextProvider } from "@/lib/studio/text-provider";
import type { VideoBriefCommand } from "@/lib/studio/video-creation-context";
import type { FindingSelection } from "@/lib/studio/knowledge-outline";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type SourceVideoBrief = { brainstorm?: boolean; scope: string; title: string; sourceId: string; command: VideoBriefCommand };

export type IdeaProposal = { title: string; summary: string; ai?: boolean; draftReviewId?: string; limitations?: string[]; evidence?: Array<{ href: string; label: string; quote: string }> };
export const DISCUSS_KNOWLEDGE_EVENT = "studio:discuss-knowledge";
export const OPEN_SOURCE_EVIDENCE_EVENT = "studio:open-source-evidence";
export const DRAFT_FROM_FINDINGS_EVENT = "studio:draft-from-findings";
type Workspace = {
  /** Text the assistant proposes to add to My notes; shown as a change on the left until applied or dismissed. */
  noteProposal: string | null; setNoteProposal: (value: string | null) => void;
  provider: StudioTextProvider; setProvider: (value: StudioTextProvider) => void;
  creating: boolean; setCreating: (value: boolean) => void; changeCreating: (value: boolean) => void;
  ideaProposal: IdeaProposal | null; setIdeaProposal: (value: IdeaProposal | null) => void;
  videoBrief: SourceVideoBrief | null; setVideoBrief: React.Dispatch<React.SetStateAction<SourceVideoBrief | null>>;
  videoBriefCurrent: boolean;
  findingSelection: FindingSelection | null; setFindingSelection: (value: FindingSelection | null) => void;
};
const Context = createContext<Workspace | null>(null);
/** The left side shows what the assistant is working on; the assistant on the right only proposes into it. */
export function SourceWorkspaceProvider({ children, startInCreation = false, draftId, videoBriefScope }: { children: React.ReactNode; startInCreation?: boolean; draftId?: string; videoBriefScope?: string | null }) {
  const [provider, setProvider] = useState<StudioTextProvider>("location_order");
  const [creating, setCreating] = useState(startInCreation);
  useEffect(() => { setCreating(startInCreation); }, [startInCreation, draftId]);
  const changeCreating = useCallback((next: boolean) => {
    setCreating(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set("mode", "create");
    else url.searchParams.delete("mode");
    window.history.replaceState(null, "", url);
  }, []);
  const [noteProposal, setNoteProposal] = useState<string | null>(null);
  const [ideaProposal, setIdeaProposal] = useState<IdeaProposal | null>(null);
  const [findingSelection, setFindingSelection] = useState<FindingSelection | null>(null);
  const [videoBrief, setVideoBrief] = useState<SourceVideoBrief | null>(null);
  const videoBriefCurrent = Boolean(videoBrief && videoBrief.scope === videoBriefScope);
  const value = useMemo(() => ({
    provider, setProvider, creating, setCreating, changeCreating, noteProposal, setNoteProposal, ideaProposal, setIdeaProposal,
    findingSelection, setFindingSelection, videoBrief, setVideoBrief, videoBriefCurrent,
  }), [provider, creating, changeCreating, noteProposal, ideaProposal, findingSelection, videoBrief, videoBriefCurrent]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useOptionalSourceWorkspace() { return useContext(Context); }
export function useSourceWorkspace() {
  const value = useContext(Context);
  if (!value) throw new Error("SourceWorkspaceProvider is missing");
  return value;
}

/** Keep source panels mounted so changing mode keeps the current tab and edits. */
export function SourceWorkArea({ research, creation }: { research: React.ReactNode; creation: React.ReactNode }) {
  const { creating } = useSourceWorkspace();
  return <div className="min-w-0">
    <div hidden={creating && Boolean(creation)}>{research}</div>
    {creation && <div hidden={!creating}>{creation}</div>}
  </div>;
}

/** Brainstorm saves independently of the source chat. Refresh only after a confirmed save or history restoration. */
export function SourceDraftRefresh({ sourceId }: { sourceId: string }) {
  const router = useRouter();
  useEffect(() => {
    const saved = (event: Event) => {
      if ((event as CustomEvent).detail?.sourceId === sourceId) router.refresh();
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) router.refresh(); };
    window.addEventListener("studio:source-draft-created", saved);
    window.addEventListener("pageshow", restored);
    return () => {
      window.removeEventListener("studio:source-draft-created", saved);
      window.removeEventListener("pageshow", restored);
    };
  }, [router, sourceId]);
  return null;
}

type ScriptLink = {
  id: string; title: string; archived: boolean; updatedAt: string; briefPreview: string | null; hasScript: boolean;
};

export function SourceScripts({ links, returning, resumeId, timeZone }: {
  links: ScriptLink[]; returning?: string; resumeId?: string; timeZone?: string | null;
}) {
  const { record, sourceId } = useAgentDraft();
  // A first turn in this page's Assistant can finish after the server rendered the list.
  const current = record && record.state.source?.id === sourceId && !links.some(link => link.id === record.id) ? record : null;
  if (!links.length && !current) return <p className="text-sm text-muted-foreground">No ideas or scripts from this source yet.</p>;
  const recent = links.find(link => link.id === returning);
  const ordered = recent ? [recent, ...links.filter(link => link !== recent)] : links;
  return <ul aria-label="Linked briefs and scripts" className="divide-y text-sm">
    {current && <li><Link href={scriptEditorHref(current.id)} className="fm-link inline-flex min-h-11 items-center">Open current draft</Link></li>}
    {ordered.map(link => <li key={link.id}>
      <Link href={scriptEditorHref(link.id)} className="block min-h-11 space-y-1 py-3 hover:underline">
        <span className="flex flex-wrap items-center gap-2">
          <strong className="min-w-0 break-words font-medium">{link.title}</strong>
          {link.id === returning && <span className="fm-tag">Just viewed</span>}
          <span className="text-primary underline">{link.archived ? "View archived draft" : link.id === resumeId ? "Resume script" : "Open brief and script"}</span>
        </span>
        {link.briefPreview && <span className="block break-words">{link.briefPreview}</span>}
        <span className="block text-xs text-muted-foreground">
          {link.hasScript ? "Script saved" : link.briefPreview ? "Brief saved" : "No brief yet"}
          {" · Updated "}<StudioTime value={link.updatedAt} timeZone={timeZone} />
        </span>
      </Link>
    </li>)}
  </ul>;
}
