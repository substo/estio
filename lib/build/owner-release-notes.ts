import type { Publication } from "./release-publication";

// Reviewed descriptions for releases outside the task ledger. This catalog
// cannot establish publication. Never use raw Git messages or private prompts.
// See documentation/2026-12-21-dearbuild/change-history.md for the evidence.
type Note = {
  revision: string;
  buildId: string;
  app: "estio" | "substo" | "both";
  what: string;
  why: string;
  how: string;
  checks: string;
};

// Describe an edit before its release ID exists. These are source checks
// only. The server independently verifies when the commit reached a build.
export const reviewedEdits: readonly Omit<Note, "buildId">[] = [
  {
    revision: "1a401489e3c9017d39761d6d8751f1307a7ec6b0",
    app: "estio",
    what: "Recover a completed result after Mac sleep",
    why: "A long disconnect could leave a finished verification without a result in DearBuild.",
    how: "The updated relay checks the original claim before returning the saved result. A late verification stops before push.",
    checks: "The offline phone test recovered verification without another model call or push. This requires a matching Mac relay.",
  },
  {
    revision: "e54f18b4d31d9d716a35bf622213a56db503bb8d",
    app: "estio",
    what: "Keep an unsent change in the original chat",
    why: "A missing model confirmation could leave the owner unsure whether editing had started.",
    how: "DearBuild holds the request until the Mac confirms the model. The owner can review a new plan in the same chat.",
    checks: "The offline phone test verified that the held prompt stayed on the server. This requires a matching Mac relay.",
  },
  {
    revision: "d587d8fc516225c64a51ec16193bef2fac57d6c0",
    app: "estio",
    what: "Explain how far back Work checked for changes",
    why: "The same warning appeared for a normal history limit and for missing release records.",
    how: "Work uses the result of the release and commit checks to explain the limit that applied.",
    checks: "Offline tests covered 129 releases, missing evidence, a timeout and both phone and desktop layouts.",
  },
  {
    revision: "541b77910f1cb2c9e885fa9332d065fc2d192cec",
    app: "estio",
    what: "Request a replacement plan in the original chat",
    why: "An unreadable AI plan could leave the owner waiting for a reply in T3 Code.",
    how: "DearBuild can request another plan after the Mac confirms the task commit stayed unchanged. The new plan needs approval.",
    checks: "Offline tests verified the same chat, fresh approval and no automatic push. This requires a matching Mac relay.",
  },
];

const notes: readonly Note[] = [
  {
    revision: "65b51f7120fbed3795fe98c097e3e896cffbf19a",
    buildId: "vbw14fJa2_IvLC0omkt26",
    app: "estio",
    what: "Open Ask AI reviews from Home",
    why: "Task approvals were hard to distinguish from Product rules and external reports.",
    how: "Needs you opens the existing chat and shows its edition. Older tasks keep their original permissions.",
    checks: "Signed-in checks at 390 and 1280 pixels opened the same review. No AI request or approval ran.",
  },
  {
    revision: "0be6f4144290d2d7c711d60d47d3591f50d1b80f",
    buildId: "Zro41UVjWv5xiHNJJq8hM",
    app: "estio",
    what: "Show Mac command access for new DearBuild tasks",
    why: "Repeated command prompts interrupted work from a phone.",
    how: "After Mac consent, the relay can offer Full access for new tasks. Ask only stays supervised.",
    checks: "The Mac verified six model settings. The signed-in dashboard showed Full access. No new task ran in this check.",
  },
  {
    revision: "a83487859f7c973b1f79e759bb852e5731466635",
    buildId: "po7Xg-LsIFDzqa2NkuVWR",
    app: "estio",
    what: "Restored recent releases in DearBuild",
    why: "Work showed two older entries and missed the current release.",
    how: "DearBuild now checks the source fingerprint with or without the final line break used by different builds.",
    checks: "The signed-in owner saw 128 entries across six pages. The newest release appeared first. Both edition filters worked at phone width.",
  },
  {
    revision: "4f6b123f7f0b357e4caafdd955b6c5c7b59cbd12",
    buildId: "KPmqnkc9wuoTpVNw4FiMB",
    app: "estio",
    what: "Added task preferences and follow-up questions to DearBuild",
    why: "Owners need to answer questions and review a revised plan from their phone.",
    how: "The Mac relay keeps questions, plan approval and verification in the linked chat. T3 handles command permissions.",
    checks: "The signed-in dashboard fit a 390 px screen. The relay reported all six reasoning options. No live AI task ran.",
  },
  {
    revision: "0eb3d98894f1eb9b2f003e03669774fb1b4b2779",
    buildId: "5t44mfCZeNpgAW_yyyG24",
    app: "both",
    what: "Linked Substo admins to Estio Platform and separated Mac connections",
    why: "One Mac can serve several Locations. Each Location needs its own pairing and permissions.",
    how: "Added a Platform shortcut and separate Companion profiles. Estio still checks administrator access.",
    checks:
      "Release health passed. The Companion and Ask AI relay both reported online. This check did not run an AI task.",
  },
  {
    revision: "bc40a98efbd7e7c09313cee4443ef678bfa0670c",
    buildId: "fF7ZE8Dw1JAXRVP-9n-Zd",
    app: "estio",
    what: "Ask AI can use a pasted link to select the edition",
    why: "A missing edition left the submit button unavailable with no clear next action.",
    how: "Recognize direct Estio and Substo links. Ask for the missing choice when the scope is unclear.",
    checks: "The signed-in dashboard and private chat list passed. No live prompt ran in the release check.",
  },
  {
    revision: "1ea22d8c60710d1272b3afe37faef121f6f76453",
    buildId: "CvWCQ3aT8l5eXHUuijIrM",
    app: "estio",
    what: "Review the AI plan and model choices together",
    why: "Owners had to choose models and steps before the planner knew the task.",
    how: "The planner proposes steps, models and delegated work. One approval covers implementation and verification.",
    checks: "The private chat list and access checks passed. Model execution needs a separate check.",
  },
  {
    revision: "c1f6aa6bd1d5ec033f450518ece523f3e7927e0e",
    buildId: "uioJutnei93KFt8juWSSp",
    app: "estio",
    what: "Added supervised implementation to Ask AI",
    why: "Planning alone left the owner to start implementation in T3 Code.",
    how: "Keep approved edits and verification in the task conversation with an isolated checkout.",
    checks: "The chat migration and service checks passed. No live task ran in the release check.",
  },
];

export function releaseDescription(release: Publication) {
  const note = notes.find((n) => n.revision === release.revision && n.buildId === release.buildId);
  if (!note) return;
  const { app, what, why, how, checks } = note;
  return { app, what, why, how, checks };
}
