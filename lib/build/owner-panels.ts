import "server-only";

import { Prisma, type BuildMemoryEvent } from "@prisma/client";
import { z } from "zod";
import db from "../db";
import { deploymentSnapshot } from "./deployment-queue";
import { readProductOverview } from "./briefing-work";
import { currentLibraryCheck, ownerLibraryReading } from "./library-check";
import { differences } from "./library-check-api";
import { ownerOverview } from "./product-overview-api";
import {
  approvedGuidanceLimit, boardWorkLimit, groups, homeWorkLimit, panelInstructions, panelRepoFile,
  panelEditions, panelRevision, panelTime, parseOwnerPanel, type LibraryDifference, type PanelRequest,
} from "./owner-panels-api";
import { pilotSetupEnabled } from "./pilot/setup-gate";
import { playbookText } from "./playbook";
import { confirmedProductSubject } from "./product-identity-store";
import { verifyOwnerJournal } from "./product-memory-store";
import { adminProject, BuildForbidden, ownerMode, projectIdOf, type BuildAdmin } from "./project-access";
import { storyFrom } from "./story";
import { researchScope, researchFinding } from "./watch-finding";

type Tx = Prisma.TransactionClient;
type Group = keyof typeof groups;
type Scope = PanelRequest["app"] | null;
const boardGroups: Group[] = ["attention", "progress", "blockers", "results"];
const homeGroups: Group[] = ["attention", "blockers"];

type JobRow = {
  status: string;
  lane: Group;
  updatedAt: Date;
  title: unknown;
  outcome: unknown;
  acceptance: unknown;
  story: unknown;
  evidence: unknown;
  research: boolean;
  source: unknown;
  finding: unknown;
  revision: string | null;
  files: unknown;
};

async function readWork(tx: Tx, projectId: string, app: Scope, view: "home" | "work", findings: boolean) {
  const lanes = view === "home" ? homeGroups : boardGroups;
  const limit = view === "home" ? homeWorkLimit : boardWorkLimit;
  const laneCases = lanes.map(lane => Prisma.sql`WHEN status IN (${Prisma.join(groups[lane])}) THEN ${lane}`);
  const rows = await tx.$queryRaw<JobRow[]>`
    WITH work AS (
      SELECT j.id, j."updatedAt", j.spec,
        j.approval ? 'research' AS research, j.approval->'researchScope' AS source,
        CASE WHEN j.approval ? 'research' THEN j.checkpoint->'finding' END AS finding,
        j.checkpoint->'story' AS story, j.checkpoint #> '{evidence,ok}' AS evidence,
        CASE
          WHEN j.state LIKE 'external-%' THEN j.state
          WHEN NOT (COALESCE(j.checkpoint, '{}'::jsonb) ? 'external')
            AND j.checkpoint #>> '{workflow,kind}' IN ('merge', 'deploy')
            AND j.checkpoint #>> '{workflow,state}' IN ('queued', 'running', 'blocked', 'done')
            AND NOT (j.checkpoint #>> '{workflow,kind}' = 'merge' AND j.checkpoint #>> '{workflow,state}' = 'done')
            THEN (j.checkpoint #>> '{workflow,kind}') || '-' || (j.checkpoint #>> '{workflow,state}')
          WHEN j.state = 'done' THEN CASE j.checkpoint #>> '{merge,state}'
            WHEN 'queued' THEN 'merge-queued'
            WHEN 'merging' THEN 'merge-running'
            WHEN 'resolving' THEN 'merge-running'
            WHEN 'failed' THEN 'merge-blocked'
            WHEN 'merged' THEN 'merged'
            ELSE j.state END
          ELSE j.state
        END AS status
      FROM "BuildJob" j
      WHERE j."projectId" = ${projectId}
        AND (${app}::text IS NULL OR NOT COALESCE(j.approval ? 'research',false)
          OR j.approval #>> '{researchScope,app}'=${app}::text)
        AND jsonb_typeof(j.spec->'nodeIds') = 'array'
        AND (${app}::text IS NULL OR NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(j.spec->'nodeIds') = 'array' THEN j.spec->'nodeIds' ELSE '[]'::jsonb END
          ) AS linked(id)
          LEFT JOIN "BuildNode" n ON n."projectId" = j."projectId" AND n.id = linked.id
          WHERE COALESCE(n.spec->>'app', '') NOT IN (${app}::text, 'both')
        ))
    ), grouped AS (
      SELECT *, CASE ${Prisma.join(laneCases, " ")} END AS lane FROM work
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY lane ORDER BY "updatedAt" DESC, id) AS rank
      FROM grouped WHERE lane IS NOT NULL
    )
    SELECT status, lane, "updatedAt", story, evidence, research, source, finding,
      spec->>'baseRevision' AS revision, CASE WHEN research THEN spec->'scope' END AS files, spec->'title' AS title,
      spec->'outcome' AS outcome, spec->'acceptance' AS acceptance
    FROM ranked WHERE rank <= ${limit + 1} ORDER BY lane, rank`;

  return Object.fromEntries(lanes.map(lane => {
    const matches = rows.filter(row => row.lane === lane);
    return [lane, {
      more: matches.length > limit,
      items: matches.slice(0, limit).map(row => {
        if (row.research) {
          // Do not return the model prompt, watched excerpt, raw response or
          // worker-supplied story. Keep older results without scope unlabelled.
          const parsed = researchScope.safeParse(row.source);
          const source = parsed.success && parsed.data.revision===row.revision ? parsed.data : null;
          const finding = researchFinding.safeParse(row.finding);
          const files = Array.isArray(row.files) ? row.files : [];
          const answer = finding.success && finding.data.files.every(file=>files.includes(file)) ? finding.data : null;
          return {
            status:row.status, updatedAt:row.updatedAt.toISOString(), title:row.title,
            outcome:source?.question ?? "Research question unavailable",
            acceptance:["Review the saved observation separately from live behavior."],
            ...(source && findings && view==="work" && row.status==="done" && {research:{...source,answer}}),
          };
        }
        const saved = storyFrom({ story: row.story });
        return {
          status: row.status, updatedAt: row.updatedAt.toISOString(), title: row.title,
          outcome: row.outcome, acceptance: row.acceptance,
          ...(typeof row.evidence === "boolean" && { evidence: row.evidence ? "passed" : "failed" }),
          ...(saved && { story: {
            area: saved.area, concept: saved.concept, achieved: saved.achieved,
            howItWorks: saved.howItWorks, next: saved.next,
          } }),
        };
      }),
    }];
  }));
}

const journalLimit = 1024;
const nodeBytes = 128 * 1024;
type MemoryNode = { id: string; spec: unknown; revision: number };
const unavailable = { status: "unavailable" } as const;

async function readApproved(tx: Tx, projectId: string, app: Scope, sources: boolean) {
  // Read every revision in the selected journals. Filtering on accepted events
  // would miss edits, supersessions and the evidence required to verify them.
  const rows = await tx.buildMemoryEvent.findMany({
    where: { projectId, ...(app && { app: { in: [app, "both"] } }) },
    orderBy: [{ subjectId: "asc" }, { app: "asc" }, { position: "asc" }],
    take: journalLimit + 1,
  });
  if (rows.length > journalLimit) return unavailable;
  const ids = [...new Set(rows.map(row => row.subjectId))];
  const nodes = ids.length ? await tx.$queryRaw<MemoryNode[]>`
    SELECT id, revision, CASE WHEN octet_length(spec::text) <= ${nodeBytes} THEN spec END AS spec
    FROM "BuildNode" WHERE "projectId" = ${projectId} AND id = ANY(${ids}::text[])` : [];

  try {
    const subjects = new Map(nodes.map(node => [node.id, confirmedProductSubject(projectId, node)]));
    const revisions = new Map(nodes.map(node => [node.id, node.revision]));
    const journals = new Map<string, BuildMemoryEvent[]>();
    for (const row of rows) {
      const key = `${row.subjectId}/${row.app}`;
      const journal = journals.get(key);
      if (journal) journal.push(row);
      else journals.set(key, [row]);
    }
    const items = [...journals.values()].flatMap(journal => {
      const { subjectId, app } = journal[0];
      const subject = subjects.get(subjectId);
      if (!subject || (app !== "estio" && app !== "substo" && app !== "both")) throw new Error("Missing journal scope");
      const { current, revisions: history } = verifyOwnerJournal({ projectId, subjectId, app, subjects: [subject] }, journal);
      const positions = sources ? new Map(history.map((item, index) => [item.event.change.eventId, index + 1])) : undefined;
      return current.map(row => ({
        name: subject.name, app, kind: row.kind, text: row.text, acceptedAt: row.event.at,
        // A position in the verified append-only journal is sufficient. Keep
        // attribution, record IDs and original prose out of the list response.
        ...(sources && row.evidence.kind === "memory" && { source: {
          target: { subjectId, nodeRevision: revisions.get(subjectId), kind: subject.kind, app },
          position: positions?.get(row.event.change.eventId),
          revision: row.revision,
        } }),
      }));
    });
    items.sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));
    return {
      status: items.length > approvedGuidanceLimit ? "truncated" : "complete",
      items: items.slice(0, approvedGuidanceLimit),
    };
  } catch {
    return unavailable;
  }
}

const playbookEdit = z.object({ text: z.string().min(20).max(8000).refine(text => !!text.trim()) });

async function readPlaybook(tx: Tx, projectId: string, app: Scope, sources: boolean) {
  const [control] = await tx.$queryRaw<{ playbook: unknown; files: unknown }[]>`
    SELECT worker->'playbook' AS playbook, (
      SELECT jsonb_agg(file->'path')
      FROM (
        SELECT file FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(worker #> '{docs,files}') = 'array'
            THEN worker #> '{docs,files}' ELSE '[]'::jsonb END
        ) AS docs(file) LIMIT 20
      ) AS reported
    ) AS files
    FROM "BuildControl" WHERE "projectId" = ${projectId} AND id = 'build'`;
  const edits = z.record(z.unknown()).safeParse(control?.playbook);
  const instructions = panelInstructions.map(name => {
    const raw = edits.success ? edits.data[name] : undefined;
    if (raw === undefined) return { name, text: playbookText(undefined, name), source: "default" };
    return { name, text: playbookEdit.parse(raw).text, source: "saved" };
  });
  const repositoryGuidance = Array.isArray(control?.files) ? [...new Set(control.files.flatMap(path => {
    const file = panelRepoFile.safeParse(path);
    return file.success ? [file.data] : [];
  }))] : [];
  return { instructions, repositoryGuidance, approved: await readApproved(tx, projectId, app, sources) };
}

async function readSettings(tx: Tx, projectId: string) {
  const project = await tx.buildProject.findUniqueOrThrow({
    where: { id: projectId },
    select: {
      name: true,
      editions: { select: { key: true }, orderBy: { key: "asc" } },
      repositories: { select: { identity: true }, orderBy: { identity: "asc" }, take: 9 },
    },
  });
  const [control] = await tx.$queryRaw<{
    paused: boolean; lastSeenAt: unknown; scannedAt: unknown; head: unknown; daily: unknown; autopilot: unknown;
  }[]>`
    SELECT paused, worker->'lastSeenAt' AS "lastSeenAt", worker->'scannedAt' AS "scannedAt", worker->'head' AS head,
      worker #> '{daily,enabled}' AS daily, worker #> '{autoApprove,mode}' AS autopilot
    FROM "BuildControl" WHERE "projectId" = ${projectId} AND id = 'build'`;
  const lastSeenAt = panelTime.safeParse(control?.lastSeenAt);
  const scannedAt = panelTime.safeParse(control?.scannedAt);
  const head = panelRevision.safeParse(control?.head);
  const mode = z.enum(["on", "record", "off"]).safeParse(control?.autopilot ?? "off");
  return {
    project: { name: project.name, editions: project.editions.map(row => row.key), repositories: project.repositories.map(row => row.identity) },
    queue: control ? (control.paused ? "paused" : "enabled") : "unavailable",
    worker: { lastSeenAt: lastSeenAt.success ? lastSeenAt.data : null },
    inventory: scannedAt.success && head.success ? { scannedAt: scannedAt.data, head: head.data } : null,
    dailyReview: control?.daily === true ? "on" : control && (control.daily === false || control.daily === null) ? "off" : "unavailable",
    autopilot: control && mode.success ? mode.data : "unavailable",
    permissions: {
      role: "owner", execution: "off", externalReports: "off", reviewCapture: "off", workflowActions: "off",
      pilotSetup: pilotSetupEnabled() ? "available" : "off",
    },
  };
}

// A signed measurement alone cannot establish that the rule still applies.
// Check both citations in the owner projection and require the same evidence
// after the read. Return a navigation hint only. Product rechecks on open.
async function libraryDifferences(actor: BuildAdmin, app: Scope) {
  const hints: LibraryDifference[] = [];
  for (const edition of app ? [app] : panelEditions) {
    const observation = await currentLibraryCheck(edition, null);
    if (!observation || !differences(observation.result).length) continue;
    const { feature, revision } = observation.mapping;
    const overview = await readProductOverview({ id: feature, revision, app: edition }, actor);
    if (overview.status === "denied") throw new BuildForbidden();
    if (!("openWork" in overview)) continue;
    const reading = await ownerLibraryReading(ownerOverview.parse(overview), observation.version);
    if ("sample" in reading) hints.push({ feature, revision, edition, checkedAt: reading.sample.check.checkedAt });
  }
  return hints.length ? { libraryDifferences: hints } : {};
}

/** The route supplies an actor pinned to an active lookup session and project owner. */
export async function readOwnerPanel(actor: BuildAdmin, request: PanelRequest, includeLibrary = false, sources = false, findings = false, deployments = false) {
  if (ownerMode() !== "lookup") throw new BuildForbidden();
  const projectId = projectIdOf(adminProject(actor, "read"));
  const app = request.app ?? null;
  const base = { mode: "lookup-only", view: request.view, app };
  const value = await db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    switch (request.view) {
      case "home":
      case "work":
        {
          const work = await readWork(tx, projectId, app, request.view, findings);
          if (!deployments || request.view !== "work" || projectId !== "estio-pilot") return {...base,...work};
          const [row] = await tx.$queryRaw<{report:unknown}[]>`
            SELECT to_jsonb(r)->'deploymentQueue' AS report FROM "BuildChatRelay" r WHERE "projectId"=${projectId}`;
          const report = deploymentSnapshot.safeParse(row?.report);
          return {...base,...work, deployments:report.success ? report.data : null};
        }
      case "playbook":
        return { ...base, ...await readPlaybook(tx, projectId, app, sources) };
      case "settings":
        return { ...base, ...await readSettings(tx, projectId) };
    }
  }, { isolationLevel: "RepeatableRead" });
  if (includeLibrary && request.view === "home" && projectId === "estio-pilot") {
    return parseOwnerPanel({ ...value, ...await libraryDifferences(actor, app) }, request);
  }
  return parseOwnerPanel(value, request);
}
