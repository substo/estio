import { deploymentSnapshot } from "./deployment-queue";
import { z } from "zod";
import { ownerMemoryTarget } from "./product-memory-api";
import { playbookNames } from "./playbook";
import { researchFinding, researchScope } from "./watch-finding";

export const researchPanelHeader = "x-dearbuild-findings";

export const panelViews = ["home", "work", "playbook", "settings"] as const;
export const panelEditions = ["estio", "substo"] as const;
export const panelRequest = z.object({
  view: z.enum(panelViews),
  app: z.enum(panelEditions).optional(),
}).strict();
export type PanelRequest = z.infer<typeof panelRequest>;

const edition = z.enum([...panelEditions, "both"]);
const prose = (limit: number) => z.string().min(1).max(limit).refine(text => !!text.trim() && !/[\0\uD800-\uDFFF]/u.test(text));
export const panelTime = z.string().datetime({ precision: 3 }).refine(value => {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString() === value;
});
export const panelRevision = z.string().regex(/^[a-f0-9]{40}$/);

export const groups = {
  attention: ["proposed", "review", "external-review"],
  progress: ["approved", "working", "stopping", "external-working", "merge-queued", "merge-running", "deploy-queued", "deploy-running"],
  blockers: ["blocked-configuration", "blocked-stale-approval", "blocked-lease-expired", "waiting-for-capacity", "failed",
    "external-blocked", "external-failed", "merge-blocked", "deploy-blocked"],
  results: ["done", "external-done", "merged", "deploy-done", "revoked"],
} as const;
export const homeWorkLimit = 4;
export const boardWorkLimit = 16;
export const approvedGuidanceLimit = 20;
export const panelInstructions = playbookNames;

const story = z.object({
  area: prose(60).optional(),
  concept: prose(600),
  achieved: z.array(prose(280)).max(12),
  howItWorks: z.array(prose(280)).max(12),
  next: z.array(prose(280)).max(8),
}).strict();
const workItem = z.object({
  title: prose(4000),
  outcome: prose(4000),
  acceptance: z.array(prose(4000)).min(1).max(20),
  updatedAt: panelTime,
  story: story.optional(),
  evidence: z.enum(["passed", "failed"]).optional(),
  research: researchScope.extend({answer:researchFinding.nullable()}).optional(),
}).strict();

function workGroup<const T extends readonly [string, ...string[]]>(statuses: T, limit: number) {
  return z.object({
    items: z.array(workItem.extend({ status: z.enum(statuses) })).max(limit),
    more: z.boolean(),
  }).strict();
}

const base = z.object({ mode: z.literal("lookup-only"), app: z.enum(panelEditions).nullable() }).strict();
const difference = z.object({
  feature: z.literal("pilot-20261220-studio-source-import"),
  revision: z.number().int().positive(),
  edition: z.enum(panelEditions),
  checkedAt: z.string().datetime(),
}).strict();
export type LibraryDifference = z.infer<typeof difference>;

const homePanel = base.extend({
  libraryDifferences: z.array(difference).min(1).max(2).optional(),
  view: z.literal("home"),
  attention: workGroup(groups.attention, homeWorkLimit),
  blockers: workGroup(groups.blockers, homeWorkLimit),
});
const workPanel = base.extend({
  view: z.literal("work"),
  deployments: deploymentSnapshot.nullable().optional(),
  attention: workGroup(groups.attention, boardWorkLimit),
  progress: workGroup(groups.progress, boardWorkLimit),
  blockers: workGroup(groups.blockers, boardWorkLimit),
  results: workGroup(groups.results, boardWorkLimit),
});

const instruction = z.object({
  name: z.enum(panelInstructions),
  text: prose(8000),
  source: z.enum(["default", "saved"]),
}).strict();
export const playbookSourcesHeader = "x-dearbuild-playbook-sources";
const decision = z.object({
  source: z.object({
    target: ownerMemoryTarget, position: z.number().int().positive().safe(),
    revision: z.number().int().positive().max(2147483647),
  }).strict().optional(),
  name: prose(160),
  app: edition,
  kind: z.enum(["decision", "goal"]),
  text: prose(4000),
  acceptedAt: panelTime,
}).strict();
export type PlaybookRule = z.infer<typeof decision>;
const approvedGuidance = z.discriminatedUnion("status", [
  z.object({ status: z.enum(["complete", "truncated"]), items: z.array(decision).max(approvedGuidanceLimit) }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
]);
export const panelRepoFile = z.string().max(200).regex(/^(?:AGENTS\.md|documentation\/(?:software-factory|build-workspace)\.md|video-editor\/AGENTS\.md|\.agents\/skills\/[a-zA-Z0-9_-]+\/SKILL\.md)$/);
const playbookPanel = base.extend({
  view: z.literal("playbook"),
  approved: approvedGuidance,
  instructions: z.array(instruction).length(panelInstructions.length),
  repositoryGuidance: z.array(panelRepoFile).max(20),
});

export const panelRepository = z.string().max(240).regex(/^[a-z0-9.-]+\/[a-z0-9_-]+\/[a-z0-9_.-]+$/);
const settingsPanel = base.extend({
  view: z.literal("settings"),
  project: z.object({
    name: prose(160),
    editions: z.array(z.enum(panelEditions)).min(1).max(2),
    repositories: z.array(panelRepository).max(8),
  }).strict(),
  queue: z.enum(["paused", "enabled", "unavailable"]),
  worker: z.object({ lastSeenAt: panelTime.nullable() }).strict(),
  inventory: z.object({ scannedAt: panelTime, head: panelRevision }).strict().nullable(),
  dailyReview: z.enum(["on", "off", "unavailable"]),
  autopilot: z.enum(["on", "record", "off", "unavailable"]),
  permissions: z.object({
    role: z.literal("owner"),
    execution: z.literal("off"),
    externalReports: z.literal("off"),
    reviewCapture: z.literal("off"),
    workflowActions: z.literal("off"),
    pilotSetup: z.enum(["available", "off"]),
  }).strict(),
});

export const ownerPanel = z.discriminatedUnion("view", [homePanel, workPanel, playbookPanel, settingsPanel])
  .superRefine((panel, ctx) => {
    const fail = () => ctx.addIssue({ code: "custom", message: "Invalid panel scope" });
    if (panel.view==="work" || panel.view==="home") {
      const lanes = [panel.attention, panel.blockers, ...(panel.view==="work" ? [panel.progress,panel.results] : [])];
      for (const lane of lanes) for (const item of lane.items) {
        if (item.research && (panel.view!=="work" || item.status!=="done" || item.story || item.evidence ||
          (panel.app && item.research.app!==panel.app) || item.outcome!==item.research.question)) fail();
      }
    }
    if (panel.view === "home" && panel.libraryDifferences) {
      const editions = panel.libraryDifferences.map(row => row.edition);
      if (new Set(editions).size !== editions.length || (panel.app && editions.some(app => app !== panel.app))) fail();
    }
    if (panel.view === "playbook") {
      if (panel.instructions.some((row, index) => row.name !== panelInstructions[index])) fail();
      if (panel.approved.status !== "unavailable" &&
          panel.approved.items.some(item => item.source && item.source.target.app !== item.app)) fail();
      if (panel.app && panel.approved.status !== "unavailable" &&
          panel.approved.items.some(item => item.app !== panel.app && item.app !== "both")) fail();
    }
    if (panel.view === "settings" && (new Set(panel.project.editions).size !== panel.project.editions.length ||
        (panel.app !== null && !panel.project.editions.includes(panel.app)))) fail();
  });

export type OwnerPanel = z.infer<typeof ownerPanel>;
export type PanelWorkItem = z.infer<typeof workItem> & { status: typeof groups[keyof typeof groups][number] };

export function parseOwnerPanel(value: unknown, request: PanelRequest) {
  const panel = ownerPanel.parse(value);
  if (panel.view !== request.view || panel.app !== (request.app ?? null)) throw new Error("DearBuild panel scope changed");
  return panel;
}
