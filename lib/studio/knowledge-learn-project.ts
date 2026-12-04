import "server-only";
import { Prisma } from "@prisma/client";
import { getBusinessProfile } from "../business-profile/service";
import { resolveLocationAiRoute, toStudioTextRoute } from "../ai/location-ai-route";
import type { StudioDb } from "./db";
import type { StudioAccess } from "./access";
import type { LearnConversationIndex, LearnSurface } from "./companion/knowledge-learn-evidence";
import { redactConversation } from "./companion/knowledge-conversation-redaction";
import type { LearnStageInput } from "./companion/knowledge-learn-project";
import { assignDropped, learnSeed, packExchanges, type LearnArea, type LearnQuestion, type LearnStage, type LearnStructure, type LearnTarget } from "./knowledge-learn-policy";
import type { learnCore } from "./knowledge-learn-policy";
import type { z } from "zod";

export type LearnEstimate = { branch: string; commit: string; areas: number; exchanges: number; minutes: [number, number]; tokens: [number, number] };
export type LearnCoreView = z.infer<typeof learnCore>;
type Core = LearnCoreView;
type Status = "estimating" | "estimated" | "running" | "paused" | "complete" | "cancelled";
type Candidate = { finding: number; id: string; statement: string; version: number; category: string | null };
type Index = LearnConversationIndex & { commit?: string; changed?: string[] };
type StageState = {
  structure?: LearnStructure | null;
  estimate?: LearnEstimate; seed?: LearnStageInput["seed"]; core?: Core; surface?: LearnSurface;
  overviewOnly?: boolean;
  changed?: string[]; areas?: LearnArea[]; indexId?: string; assigned?: Record<string, string[]>; queue?: string[]; active?: string;
  extraction?: LearnStageInput["extraction"]; comparison?: LearnStageInput["comparison"];
  verification?: LearnStageInput["verification"]; shortlist?: Candidate[];
  completed?: number; partial?: number;
  cursor?: { commit: string; positions: LearnConversationIndex["positions"]; since: string };
  scanStartedAt?: string; narration?: string[]; anchors?: Record<string, string[]>;
};
type Run = {
  location_id: string; subject_id: string; run_id: string; app: "estio" | "substo"; actor_id: string;
  status: Status; job_id: string | null; target: LearnTarget; state: StageState;
  stage: LearnStage | null; job_status: string | null; expired: boolean; due: boolean; error_code: string | null;
  route_label: string | null; model: string | null;
};
type ModelCard = {
  headline: { text: string }; summary: { text: string }; steps: Array<{ text: string; pages: string[]; citations: Array<{ path: string; line: number }> }>;
  decisions: Array<{ statement: string }>; quotes: Array<{ statement: string }>; history: Array<{ statement: string }>; openItems: Array<{ statement: string; planned?: boolean }>;
};
export type LearnAreaView = {
  topicId: string; name: string; stale: boolean; commit: string | null;
  result: { area: LearnArea; card?: ModelCard | null; partial?: boolean; reason?: string | null };
};
export type LearnQuestionView = {
  id: string; topicId: string; area: string | null; body: LearnQuestion & { profilePath?: string };
  status: "open" | "answered"; answer: string | null; profileUpdate: { path: string; value: string } | null;
};
export type LearnProjectView = {
  structure?: LearnStructure | null;
  status: Status; runId: string; stage: LearnStage | null; estimate?: LearnEstimate; target: LearnTarget;
  active?: string; narration: string[]; core?: Core; pendingQuestions: number; areas: LearnAreaView[]; questions: LearnQuestionView[];
  canControl: boolean; partial: number;
};

const selectRun = Prisma.sql`
  SELECT p.location_id,p.subject_id::text,p.run_id::text,p.app,p.actor_id,p.status,p.job_id::text,p.target,p.state,
    j.payload->>'stage' AS stage,j.status AS job_status,(j.lease_expires_at<=clock_timestamp()) AS expired,
    (p.next_check_at<=clock_timestamp()) AS due,j.last_error_code AS error_code
  FROM studio.studio_knowledge_learn_projects p LEFT JOIN studio.studio_jobs j ON j.id=p.job_id`;
const readRun = (db: StudioDb, location: string, subject: string) =>
  db.one<Run>(Prisma.sql`${selectRun} WHERE p.location_id=${location} AND p.subject_id=${subject}::uuid`);

type Step = { stage?: LearnStage; input?: LearnStageInput; effects?: Record<string, unknown> };
async function command(db: StudioDb, run: Run, action: string, next: Step = {}) {
  const hasStage = Boolean(next.stage);
  const decision = hasStage ? await resolveLocationAiRoute(run.location_id, "knowledge_learn_project",
    { background: true, actorId: run.actor_id, authorizedBackgroundMac: true }) : null;
  if (decision && !decision.candidates.length) return false;
  const route = decision ? toStudioTextRoute(decision) : null;
  return db.call<boolean>("studio_learn_project_command", {
    p_location: run.location_id, p_subject: run.subject_id, p_app: run.app, p_user: run.actor_id, p_action: action,
    p_run: run.run_id, p_expected_job: run.job_id, p_target: run.target, p_state: run.state, p_stage: next.stage ?? null,
    p_input: next.input ?? {}, p_route: route, p_effects: next.effects ?? {},
  });
}

const jobValue = <T>(db: StudioDb, location: string, jobId: string) => db.one<{ value: T }>(Prisma.sql`
  SELECT result->'value' AS value FROM studio.studio_jobs
  WHERE location_id=${location} AND id=${jobId}::uuid AND status='succeeded' AND payload->>'knowledgeLearnProject'='true'`);
const narrate = (state: StageState, line: string) => {
  state.narration = [...(state.narration ?? []), line].slice(-30);
};
const currentContext = (state: StageState): LearnStageInput => {
  const area = state.areas?.find(item => item.name === state.active);
  if (!area || !state.surface) throw new Error("Missing Learn project area checkpoint");
  return { area, commit: state.cursor?.commit ?? state.estimate?.commit,
    surface: { pages: state.surface.pages.filter(page => area.pages.includes(page.route)), menu: [], jobs: [], tables: [] } };
};

const areaExchanges = (index: Index, state: StageState, active?: string) => {
  const ids = new Set(active ? state.assigned?.[active] : []);
  return packExchanges(index.exchanges.filter(exchange => ids.has(exchange.id)), 240_000);
};
const nextArea = (state: StageState, index: Index): Step => {
  state.active = state.queue?.shift();
  state.extraction = undefined;
  state.comparison = undefined;
  state.verification = undefined;
  state.shortlist = undefined;
  if (!state.active) {
    narrate(state, state.partial ? "Finished with areas that need review" : "Finished checking the project");
    return {};
  }
  narrate(state, `Learning ${state.active}`);
  return { stage: "extract", input: { ...currentContext(state), exchanges: areaExchanges(index, state, state.active) } };
};

async function shortlist(db: StudioDb, run: Run, findings: NonNullable<LearnStageInput["extraction"]>["findings"]) {
  const phrases = findings.map(({ statement }) => statement);
  return db.rows<Candidate>(Prisma.sql`
    SELECT (q.ordinality-1)::int AS finding,i.id::text,left(i.statement,420) AS statement,i.version,i.payload->>'category' AS category
    FROM jsonb_array_elements_text(${JSON.stringify(phrases)}::jsonb) WITH ORDINALITY AS q(phrase,ordinality)
    CROSS JOIN LATERAL (
      SELECT hit FROM jsonb_array_elements(studio.studio_search_knowledge(${run.location_id},q.phrase,${run.subject_id}::uuid,NULL)->'takeaways') AS hits(hit) LIMIT 3
    ) matches
    JOIN studio.studio_knowledge_insights i ON i.id=(matches.hit->>'id')::uuid
    WHERE i.location_id=${run.location_id} AND i.subject_id=${run.subject_id}::uuid AND i.status='approved' AND NOT i.unconfirmed
    LIMIT 130`);
}

const question = (path: string, seed: NonNullable<StageState["seed"]>) => {
  const label = path.split(".").at(-1)?.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() ?? path;
  return { text: `What should the business profile say for ${label}?`, guess: seed.suggested[path] ?? "",
    why: "Your answer gives this project a confirmed fact to use in future work.", profilePath: path, findings: [] };
};

function areaUpdates(run: Run, index: Index) {
  const { extraction, comparison, shortlist } = run.state;
  const evidence = areaExchanges(index, run.state, run.state.active);
  return (comparison?.decisions ?? []).flatMap(decision => {
    const finding = extraction?.findings[decision.finding];
    if (!finding || decision.action === "ignore" || finding.kind === "description" || finding.kind === "how_it_works") return [];
    const exchange = evidence.find(item => finding.exchanges.includes(item.id));
    if (!exchange) return [];
    const existing = shortlist?.find(item => item.finding === decision.finding && item.id === decision.existingId);
    return [{ ...decision, statement: finding.statement, version: existing?.version ?? null,
      lens: finding.kind === "open_item" ? "problem" : finding.kind === "owner_quote" ? "positioning" : "change",
      unconfirmed: finding.kind === "open_item",
      citation: { type: "conversation", role: "owner", quote: exchange.owner.slice(0, 1800), conversationId: exchange.id, conversationAt: exchange.date },
    }];
  });
}

export async function advanceLearnProject(db: StudioDb, run: Run) {
  const { state, stage } = run;
  if (run.status === "complete" && run.due && state.cursor && state.areas && state.surface) {
    state.scanStartedAt = new Date().toISOString();
    state.narration = [];
    state.partial = 0;
    state.completed = 0;
    return command(db, run, "check", { stage: "conversations", input: { surface: state.surface, areas: state.areas, previous: { ...state.cursor, anchors: state.anchors } } });
  }
  if (run.status === "paused" && run.due && stage && run.error_code === "subscription_capacity") {
    return command(db, run, "resume", { stage });
  }
  if ((run.status !== "estimating" && run.status !== "running") || !run.job_id || !stage) return false;
  if (run.job_status === "failed" || run.job_status === "cancelled" || run.expired && run.job_status === "running") return command(db, run, "pause");
  if (run.job_status !== "succeeded") return false;
  let next: Step;
  switch (stage) {
    case "preflight":
      state.estimate = (await jobValue<LearnEstimate>(db, run.location_id, run.job_id))?.value;
      next = {};
      break;
    case "core":
      state.core = (await jobValue<Core>(db, run.location_id, run.job_id))?.value;
      next = { stage: "surface", input: { commit: state.estimate?.commit }, effects: { core: state.core, questions: state.core?.questions ?? [] } };
      narrate(state, "Wrote the core idea");
      break;
    case "surface":
      state.surface = (await jobValue<LearnSurface>(db, run.location_id, run.job_id))?.value;
      next = { stage: "map", input: { surface: state.surface, core: state.core } };
      narrate(state, `Indexed ${state.surface?.pages.length ?? 0} product pages`);
      break;
    case "map": {
      const map = (await jobValue<{ areas: LearnArea[]; structure?: LearnStructure }>(db, run.location_id, run.job_id))?.value;
      state.areas = map?.areas ?? [];
      state.structure = map?.structure;
      next = state.overviewOnly ? { effects: { areas: state.areas } }
        : { stage: "conversations", input: { surface: state.surface, areas: state.areas }, effects: { areas: state.areas } };
      narrate(state, `Found ${state.areas.length} product areas`);
      break;
    }
    case "conversations": {
      const index = (await jobValue<Index>(db, run.location_id, run.job_id))?.value;
      if (!index) return false;
      state.indexId = run.job_id;
      state.cursor = { commit: index.commit ?? state.estimate!.commit, since: index.more
        ? state.cursor?.since ?? new Date(0).toISOString()
        : state.scanStartedAt ?? new Date().toISOString(), positions: index.positions };
      narrate(state, `Read ${index.read} owner exchanges`);
      narrate(state, `Kept ${index.collected} exchanges after filtering task orders and pastes`);
      state.changed = index.changed;
      next = { stage: "assign", input: { areas: state.areas, heads: index.exchanges.map(item => ({ id: item.id, date: item.date, head: item.owner.slice(0, 330) })) },
        effects: { stale: index.changed ?? [] } };
      break;
    }
    case "assign": {
      const assignments = (await jobValue<{ assignments: Array<{ id: string; areas: string[]; kind: string }> }>(db, run.location_id, run.job_id))?.value.assignments ?? [];
      const index = state.indexId && (await jobValue<Index>(db, run.location_id, state.indexId))?.value;
      if (!index) return false;
      const byId = new Map(assignments.map(item => [item.id, item]));
      const assigned: Record<string, string[]> = {};
      for (const exchange of index.exchanges) {
        const item = byId.get(exchange.id);
        if (item && assignDropped(item.kind)) continue;
        // Content decides; touched files only fill in when the model named no area.
        for (const name of item?.areas.length ? item.areas : exchange.hints ?? []) (assigned[name] ??= []).push(exchange.id);
      }
      const incremental = state.changed !== undefined;
      const stored = incremental ? [] : await db.rows<{ name: string }>(Prisma.sql`
        SELECT a.name FROM studio.studio_knowledge_learn_areas a
        WHERE a.location_id=${run.location_id} AND a.subject_id=${run.subject_id}::uuid AND EXISTS (
          SELECT 1 FROM studio.studio_knowledge_insights i WHERE i.location_id=a.location_id AND i.topic_id=a.topic_id
            AND i.status='approved' AND i.superseded_by IS NULL
        )`);
      const storedAreas = new Set(stored.map(area => area.name));
      state.assigned = assigned;
      state.queue = (state.areas ?? []).filter(area => assigned[area.name]?.length
        || (incremental ? state.changed?.includes(area.name) : area.kind === "aspect" || storedAreas.has(area.name))).map(area => area.name)
        .sort((a, b) => (assigned[b]?.length ?? 0) - (assigned[a]?.length ?? 0));
      const covered = Object.values(assigned).reduce((sum, ids) => sum + ids.length, 0);
      narrate(state, `Matched ${covered} owner messages to ${state.queue.length} product areas`);
      next = nextArea(state, index);
      break;
    }
    case "extract":
      state.extraction = (await jobValue<NonNullable<StageState["extraction"]>>(db, run.location_id, run.job_id))?.value;
      state.shortlist = await shortlist(db, run, state.extraction?.findings ?? []);
      next = { stage: "compare", input: { area: currentContext(state).area, extraction: state.extraction, shortlist: state.shortlist } };
      break;
    case "compare": {
      state.comparison = (await jobValue<NonNullable<StageState["comparison"]>>(db, run.location_id, run.job_id))?.value;
      const approvedTakeaways = await db.rows<{ id: string; version: number; statement: string }>(Prisma.sql`
        SELECT i.id::text,i.version::int,left(i.statement,420) AS statement
        FROM studio.studio_knowledge_learn_areas area JOIN studio.studio_knowledge_insights i
          ON i.location_id=area.location_id AND i.topic_id=area.topic_id AND i.subject_id=area.subject_id
        WHERE area.location_id=${run.location_id} AND area.subject_id=${run.subject_id}::uuid AND area.name=${state.active}
          AND i.status='approved' AND i.superseded_by IS NULL ORDER BY i.valid_from DESC NULLS LAST,i.id LIMIT 15`);
      next = { stage: "verify", input: { ...currentContext(state), extraction: state.extraction, approvedTakeaways } };
      break;
    }
    case "verify":
      state.verification = (await jobValue<NonNullable<StageState["verification"]>>(db, run.location_id, run.job_id))?.value;
      next = { stage: "write", input: { area: currentContext(state).area, seed: state.seed && { ...state.seed, confirmed: {}, suggested: {} },
        extraction: state.extraction, comparison: state.comparison, verification: state.verification } };
      break;
    case "write": {
      const result = (await jobValue<{ partial: boolean; card: ModelCard | null; reason: string | null; questions: LearnQuestion[] }>(db, run.location_id, run.job_id))?.value;
      const index = state.indexId && (await jobValue<Index>(db, run.location_id, state.indexId))?.value;
      if (!result || !index) return false;
      state.completed = (state.completed ?? 0) + 1;
      state.partial = (state.partial ?? 0) + Number(result.partial);
      if (state.active && result.card) {
        state.anchors = { ...state.anchors, [state.active]: [...new Set(result.card.steps.flatMap(step => step.citations.map(cite => cite.path)))] };
      }
      const updates = areaUpdates(run, index);
      const effects = { card: { ...result, name: state.active, commit: state.cursor?.commit }, updates, questions: [...(state.verification?.discrepancies ?? []), ...result.questions] };
      next = { ...nextArea(state, index), effects };
      break;
    }
  }
  return command(db, run, "advance", next);
}

export async function nudgeLearnProjectForJob(db: StudioDb, jobId: string) {
  const run = await db.one<Run>(Prisma.sql`${selectRun} WHERE p.job_id=${jobId}::uuid`);
  if (run) await advanceLearnProject(db, run);
}

export async function dispatchLearnProjects(db: StudioDb) {
  const runs = await db.rows<Run>(Prisma.sql`${selectRun}
    WHERE (p.status IN ('running','estimating') AND (j.status IN ('succeeded','failed','cancelled') OR j.lease_expires_at<=clock_timestamp()))
      OR (p.status='paused' AND p.next_check_at<=clock_timestamp())
    ORDER BY p.updated_at LIMIT 12`);
  const outcomes = await Promise.allSettled(runs.map(run => advanceLearnProject(db, run)));
  return { advanced: outcomes.filter(item => item.status === "fulfilled" && item.value).length,
    unconfirmed: outcomes.filter(item => item.status === "rejected").length };
}

export async function submitLearnProject(db: StudioDb, access: StudioAccess, subject: string,
  intent: { action: "prepare"; target: LearnTarget; requestId: string } | { action: "start" | "resume" | "cancel" }) {
  const { locationId, app, userId } = access;
  if (intent.action === "prepare") {
    return command(db, { location_id: locationId, subject_id: subject, app, actor_id: userId,
      target: intent.target, run_id: intent.requestId, job_id: null, state: { overviewOnly: true } } as Run, "prepare", { stage: "preflight", input: { overviewOnly: true } });
  }
  const run = await readRun(db, locationId, subject);
  if (!run || run.actor_id !== userId) return false;
  if (intent.action === "cancel") return command(db, run, "cancel");
  if (intent.action === "resume") return run.stage ? command(db, run, "resume", { stage: run.stage }) : false;
  if (run.status !== "estimated" || !run.state.estimate) return false;
  const { profile, version } = await getBusinessProfile(locationId);
  const seed = learnSeed(profile, app, value => redactConversation(value).text);
  run.state.seed = seed;
  run.state.scanStartedAt = new Date().toISOString();
  narrate(run.state, "Read your business profile");
  return command(db, run, "start", { stage: "core", input: { seed }, effects: {
    facts: Object.entries(seed.confirmed).map(([path, statement]) => ({ path, statement, version })),
    questions: seed.missing.map(path => question(path, seed)),
  } });
}

export async function readLearnProject(db: StudioDb, access: StudioAccess, subject: string, canAnswer: boolean): Promise<LearnProjectView | null> {
  const run = await readRun(db, access.locationId, subject);
  if (!run) return null;
  const [areas, questions, pending] = await Promise.all([
    db.rows<LearnAreaView>(Prisma.sql`
      SELECT topic_id::text AS "topicId",name,stale,commit_sha AS commit,result FROM studio.studio_knowledge_learn_areas
      WHERE location_id=${access.locationId} AND subject_id=${subject}::uuid ORDER BY name`),
    canAnswer ? db.rows<LearnQuestionView>(Prisma.sql`
      SELECT id::text,topic_id::text AS "topicId",area,body,status,answer,profile_update AS "profileUpdate"
      FROM studio.studio_knowledge_learn_questions WHERE location_id=${access.locationId} AND subject_id=${subject}::uuid
        AND profile_update IS NOT NULL ORDER BY created_at DESC,id LIMIT 10`) : [],
    canAnswer ? db.one<{ count: number }>(Prisma.sql`
      SELECT count(*)::int AS count FROM studio.studio_knowledge_learn_questions
      WHERE location_id=${access.locationId} AND subject_id=${subject}::uuid AND status='open'`) : null,
  ]);
  const { state, status, target } = run;
  return { status, target, structure: state.structure, runId: run.run_id, stage: run.stage, estimate: state.estimate, active: state.active,
    narration: state.narration ?? [], core: state.core, pendingQuestions: pending?.count ?? 0,
    areas, questions, canControl: access.userId === run.actor_id, partial: state.partial ?? 0 };
}


export function readOpenTopicQuestions(db: StudioDb, locationId: string, subjectId: string, topicId: string) {
  return db.rows<LearnQuestionView>(Prisma.sql`
    SELECT id::text,topic_id::text AS "topicId",area,body,status,answer,profile_update AS "profileUpdate"
    FROM studio.studio_knowledge_learn_questions
    WHERE location_id=${locationId} AND subject_id=${subjectId}::uuid
      AND topic_id=${topicId}::uuid AND status='open'
      AND (NOT (body ? 'takeawayId') OR EXISTS (
        SELECT 1 FROM studio.studio_knowledge_insights i
        WHERE i.location_id=${locationId} AND i.subject_id=${subjectId}::uuid AND i.topic_id=${topicId}::uuid
          AND i.id::text=body->>'takeawayId' AND i.version::text=body->>'takeawayVersion'
          AND i.status='approved' AND i.superseded_by IS NULL
      ))
    ORDER BY created_at,id LIMIT 30`);
}
