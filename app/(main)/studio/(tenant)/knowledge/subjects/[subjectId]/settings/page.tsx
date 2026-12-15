import { auth } from "@clerk/nextjs/server";
import { getKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { notFound } from "next/navigation";
import { getStudioAccess } from "@/lib/studio/access";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { getSubject } from "@/lib/studio/knowledge-base";
import { describeKnowledgeAnalysisRoute } from "@/lib/studio/knowledge-analysis-route";
import { getKnowledgeCheckoutState, listKnowledgeWatches, listSubjectProjectPaths } from "@/lib/studio/knowledge-watches";
import { WATCH_SOURCE_LABELS } from "@/lib/studio/knowledge-watches-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { getTriagePreferences } from "@/lib/studio/knowledge-triage";
import { ReviewPreferences } from "../../../review-preferences";
import { ReadingLevelPolicy } from "./reading-level-policy";
import { WeeklyDiscovery } from "./weekly-discovery";
import { listSubjectPastes, listSubjectSources } from "@/lib/studio/knowledge-subject-sources";
import { readKnowledgeLearningModes } from "@/lib/studio/knowledge-learning-mode";
import { saveSubjectLearningModeAction } from "./actions";
import { SubjectLearningMode } from "./learning-mode";
import { manageCodingGrant } from "@/lib/studio/knowledge-coding-server";
import { changeCodingReaderGrant } from "./coding-reader-action";
import { CodingReaderSettings } from "./coding-reader-settings";
import { changeEditorialMemory } from "./editorial-memory-action";
import { EditorialMemorySettings } from "./editorial-memory";
import { SubjectQuality } from "./subject-quality";
import { loadSubjectQuality } from "./subject-quality-action";
import { SourcesView } from "./sources-view";
import { SubjectRemoval } from "../../subject-removal";

export const dynamic = "force-dynamic";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "long", timeZone: "UTC" });

export default async function KnowledgeSubjectSettingsPage({ params, searchParams }: {
  params: Promise<{ subjectId: string }>; searchParams: Promise<{ added?: string }>;
}) {
  const { locationId, subjectId } = await studioRouteParams(params);
  const [access, subject, watches, discovery, session, projectPaths, subjectSources, pastes] = await Promise.all([
    getStudioAccess(locationId), getSubject(locationId, subjectId), listKnowledgeWatches(locationId, subjectId),
    getKnowledgeDiscovery(locationId, subjectId), auth(), listSubjectProjectPaths(locationId, subjectId),
    listSubjectSources(locationId, subjectId), listSubjectPastes(locationId, subjectId),
  ]);
  if (!access || !subject || !watches || !discovery) notFound();
  const { added } = await searchParams;
  const canEdit = canManageStudioAi(access) && !session.actor;
  const [checkoutState, route, preferences] = canEdit ? await Promise.all([
    getKnowledgeCheckoutState(locationId, subjectId), describeKnowledgeAnalysisRoute(locationId, true), getTriagePreferences(locationId, subjectId),
  ]) : [undefined, null, null];
  const canManageReader = access.role === "ADMIN" && !session.actor;
  const [learning, codingReader] = await Promise.all([
    readKnowledgeLearningModes(locationId, subjectId),
    canManageReader ? manageCodingGrant(access, subjectId, "get").catch(() => undefined) : undefined,
  ]);
  const saveLearningMode = access.role === "ADMIN" && !session.actor
    ? saveSubjectLearningModeAction.bind(null, locationId, subjectId, undefined) : undefined;
  const last = discovery.lastRun;
  return <SourcesView locationId={locationId} subjectId={subjectId} subjectName={subject.name}
    initialAddedId={watches.find(watch => watch.id === added)?.id} watches={watches} subjectSources={subjectSources} pastes={pastes} labels={WATCH_SOURCE_LABELS} canEdit={canEdit}
    checkoutState={checkoutState} route={route} discovery={discovery} projectPaths={projectPaths} githubRepos={checkoutState?.githubRepos}>
    <SubjectLearningMode mode={learning.subjectMode} save={saveLearningMode}
      projects={saveLearningMode && checkoutState?.projectTopicScopes?.map(source => ({
        id: source.id, label: source.label, mode: learning.sources.find(item => item.sourceId === source.id)?.mode ?? "inherit",
        save: saveSubjectLearningModeAction.bind(null, locationId, subjectId, source.id),
      })) || []} />
    {canManageReader && <EditorialMemorySettings subjectId={subjectId} change={changeEditorialMemory.bind(null, locationId, subjectId)} />}
    {canManageReader && <SubjectQuality load={loadSubjectQuality.bind(null, locationId, subjectId)} />}
    {codingReader ? <CodingReaderSettings grant={codingReader.grant}
      change={changeCodingReaderGrant.bind(null, locationId, subjectId)} />
      : canManageReader && <p role="status" className="text-sm text-muted-foreground">Coding agent access is temporarily unavailable.</p>}
    <section aria-labelledby="weekly-discovery" className="space-y-1 rounded-lg border p-4">
      <h2 id="weekly-discovery" className="font-semibold">Weekly source discovery</h2>
      <p className="text-sm text-muted-foreground">When your paired Mac is ready, it looks for public sources to suggest once a week.</p>
      <WeeklyDiscovery locationId={locationId} subjectId={subjectId} enabled={subject.discoveryEnabled} canEdit={canEdit} />
      <p className="text-sm text-muted-foreground">Last search (manual or weekly) {last
        ? <><time dateTime={last.finishedAt}>{dateFormat.format(new Date(last.finishedAt))}</time>{last.status === "failed" && " (failed)"}</>
        : "— Never"}</p>
    </section>
    <section aria-labelledby="reading-levels" className="space-y-1 rounded-lg border p-4">
      <h2 id="reading-levels" className="font-semibold">Reading levels</h2>
      {access.role === "ADMIN" && !session.actor
        ? <ReadingLevelPolicy locationId={locationId} subjectId={subjectId} autoApply={subject.subject.outlineAutoApply === true} />
        : <p className="text-sm text-muted-foreground">Automatic reading level updates are {subject.subject.outlineAutoApply === true ? "on" : "off"}.</p>}
    </section>
    {preferences?.subject && <ReviewPreferences locationId={locationId} scopes={[
      { id: subjectId, label: subject.name, prefs: preferences.subject },
      { id: null, label: "Whole Location", prefs: preferences.location },
    ]} />}
    {canEdit && <SubjectRemoval locationId={locationId} subjectId={subjectId} name={subject.name} />}
  </SourcesView>;
}
