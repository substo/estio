import { instant, type Publication } from "./release-publication";
import type { ReleaseTrail } from "./release-evidence";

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
    revision: "b88d2a78848929f33b83c958681f352aa23c4aec",
    app: "estio",
    what: "Unify Platform and DearBuild navigation",
    why: "Platform administrators need one route to access settings and development without selecting a Location.",
    how: "Open Platform from the dashboard. Use the same links on desktop and mobile. DearBuild keeps its own workspace and links back to Platform.",
    checks: "Navigation checks covered both layouts, keyboard use, legacy links and access restrictions. See the 31 December Platform verification record.",
  },
  {
    revision: "6a862fcad9f09d7d4cd5b9ca712983b07e29d271",
    app: "estio",
    what: "Check decisions and open tasks before drafting Library feedback",
    why: "A question about one feature could bring in unrelated changes that used the same words.",
    how: "Select a Library feature and choose Check decisions and work. Ask AI limits its history to the selected feature. Remove the selection for a wider search.",
    checks: "Chrome checked the selected revision, task navigation, draft recovery, cleared previews and access loss. A prompt test rejected unrelated history.",
  },
  {
    revision: "c52de3ddc3881a5c34eae8caf47c087171e2d248",
    app: "estio",
    what: "Find published task reports in Product and Ask AI",
    why: "A completed DearBuild edit could appear in Work but be missing from the next question.",
    how: "Search Product or ask a question about a linked feature. The report includes the commit while it remains in the current release.",
    checks: "Chrome checked the selected feature, a rollback, the next prompt and a separate read-only client.",
  },
  {
    revision: "1fd1930de04bab2028cbbe1daf2d93b1d7afda29",
    app: "estio",
    what: "Separate feature outcomes, next steps and ideas in Product",
    why: "A new suggestion could disappear beside an earlier implementation. Owners also needed to check the latest rule after release.",
    how: "Filter outcomes in Product. Expand a linked change in Work to check the current rule and any matching Library measurement.",
    checks: "Phone and desktop checks covered changed decisions, older imports, uncertain delivery, replaced releases and revoked access.",
  },
  {
    revision: "2f8db0a5a5e024da3affa94250ea638e2929f404",
    app: "estio",
    what: "See current feature outcomes in Product and Ask AI",
    why: "Search could show an old choice and leave out the change that replaced it.",
    how: "Open an analyzed thread in Work. Select View outcomes in Product to see the summary, sources and backend paths. Use Settled thread history to include older work.",
    checks: "Offline Chrome and PostgreSQL checked later corrections, new questions and plans, pause and recovery. No live history analysis ran.",
  },
  {
    revision: "4fb556f722eb7c3f19f174f2728dd7e343c10c02",
    app: "estio",
    what: "Track T3 conversations and plan changes from Library",
    why: "Work started outside DearBuild was hard to follow. A Library change needed a clear target.",
    how: "In Work, add a T3 link or ID. On Home, pick a Library control and describe a change. Review the draft before sending.",
    checks: "Offline Chrome checked mobile and desktop, access loss, duplicate imports and the separate Review plan. No Library comment was saved.",
  },
  {
    revision: "bd532ed2ef571ce82296d2fe0dc7f52f1065c530",
    app: "estio",
    what: "Read the chart and T3 release summary in Work",
    why: "The release appeared as a commit ID and disappeared from the Estio filter.",
    how: "Open Recent changes to see the database links and T3 receipt checks. The local build now previews titles before publication.",
    checks: "Offline Chrome verified the order of six releases at phone and desktop widths. A rebuild kept its own checks. Substo excluded Estio entries.",
  },
  {
    revision: "2ce7182a755d9bf6df6d49e7c5538d12c9d3ea66",
    app: "estio",
    what: "Finish a task after a branch push",
    why: "A successful push left the task asking for deployment even when the owner wanted to stop there.",
    how: "Choose Finish after push on Home or in Chats. Confirm closure to keep the branch and its original push time in Work.",
    checks: "Local phone and desktop checks covered lost replies, revoked access and a competing deployment request. No live task ran.",
  },
  {
    revision: "4a2f6df1ae3b038a71c44859d7ba196b031a5628",
    app: "estio",
    what: "Trace more Studio and CRM requests in App architecture",
    why: "The chart missed connections from screens to handlers such as Studio uploads.",
    how: "The chart and agent lookup follow grouped routes, encoded IDs and calls through shared helpers.",
    checks: "Local Chrome followed Watched channels to its database and back to the caller. The chart shows possible paths through the code.",
  },
  {
    revision: "a44c2510bc7692b26ca05ba4365536c52a88d60b",
    app: "estio",
    what: "Change the planning model in an existing chat",
    why: "An unavailable planner could prevent a correction.",
    how: "Use saved model preferences for a revised plan. Edits still need approval.",
    checks: "Offline phone and desktop checks covered changed settings, cancellation and keeping the original chat.",
  },
  {
    revision: "d7da2d2b073841eaef22e8888df213ca3a478d08",
    app: "estio",
    what: "Check subagent settings before sharing an answer",
    why: "The model name alone could hide a change in reasoning level.",
    how: "The relay checks the selected settings and looks for further delegation before accepting work.",
    checks: "Offline tests stopped a reply after a settings change. This requires a matching Mac relay.",
  },
  {
    revision: "3f3e91c2e4800fdf23cf44c0ba81c80dc25db850",
    app: "estio",
    what: "Check saved preferences before autonomous work",
    why: "Another device could change the settings while a draft was open.",
    how: "DearBuild keeps the draft and asks the owner to check the new defaults before starting.",
    checks: "Offline tests confirmed that a stale request queued no work.",
  },
  {
    revision: "b497e55825e7916e98a6c7de027b469d82e38a23",
    app: "estio",
    what: "Close a planning request and keep its chat",
    why: "Unsent or unsuccessful plans could stay in Needs you.",
    how: "Close request removes eligible plans from active work. The conversation stays in Chats.",
    checks: "Offline tests checked closure and retention of the original request.",
  },
  {
    revision: "89d7ee07d999e208f0c0f76875ec62a7ce3085d8",
    app: "estio",
    what: "Repeat a failed check without repeating the edit",
    why: "A temporary test failure could force another round of planning.",
    how: "Verify again checks the same commit with the approved reviewer. Push requires separate approval.",
    checks: "Offline phone checks confirmed the same commit and a stop before push.",
  },
  {
    revision: "a49b157db51025ecfc376fdc7d44d5e8e317708b",
    app: "estio",
    what: "Stop automatic push after an unreadable review",
    why: "Completing a review does not prove that the checks passed.",
    how: "Ask AI reports the missing result and lets the owner request another plan.",
    checks: "Offline tests confirmed the stop and a new plan in the same chat. This requires a matching Mac relay.",
  },
  {
    revision: "edb03737db754d7056007cb7e15e3164135d1a8d",
    app: "estio",
    what: "Keep the approved checks with each task step",
    why: "A reviewer needs the original acceptance conditions to assess the change.",
    how: "DearBuild carries the checks into implementation and verification. The owner can compare results before release.",
    checks: "Offline tests checked the active plan after a revision and a failed check.",
  },
  {
    revision: "699130cbabefa3b77f066e6045dffee24c34d92c",
    app: "estio",
    what: "Read cited research findings in Work",
    why: "An investigation should answer a question without starting an implementation.",
    how: "Authorized research shows the source date, cited files and uncertainty. It cannot queue changes.",
    checks: "Offline tests rejected proposed work and a page draft. Research needs a separately enabled worker.",
  },
  {
    revision: "e4b24c284ac4e40f4ac6fa9b0874e14367d165e1",
    app: "estio",
    what: "Reopen the plan started from a Library comment",
    why: "Similar requests could make the right conversation hard to find.",
    how: "An authorized filing links to its original Ask AI plan when Library review is enabled.",
    checks: "Offline phone checks recovered the plan after a lost reply and distinguished a competing request.",
  },
  {
    revision: "c595876c35b7769496cf9a4bf5bff88fa0dd02da",
    app: "estio",
    what: "Find older unfiled Library comments",
    why: "Newer filed comments could fill the first page.",
    how: "When Library review is enabled, Unfiled only checks current assignments before paging.",
    checks: "Offline tests covered older comments and removed assignments.",
  },
  {
    revision: "9c437cfb84d8c3824db7cda3196a841760fbd34b",
    app: "estio",
    what: "Check publication after an uncertain push",
    why: "Another release can include a commit even when the push reply is missing.",
    how: "Work shows release and rollback evidence while keeping the push unconfirmed.",
    checks: "Offline checks covered publication and rollback without repeating the push.",
  },
  {
    revision: "6c846457c4d376d4fe1d9e973f98eb4975f955c8",
    app: "estio",
    what: "Check the task branch again after a GitHub outage",
    why: "A temporary connection failure could hide a successful push.",
    how: "The Mac reads the original branch again without repeating the push.",
    checks: "Offline checks covered lost contact and a different branch tip. This requires a matching Mac relay.",
  },
  {
    revision: "33d8f1f3b936402b4a80e9eff1dc80d1ce1cee5d",
    app: "estio",
    what: "Review the verified commit before pushing",
    why: "The owner needs to know which changes will reach the task branch.",
    how: "The push review shows edits and checks. The server verifies the approval history before proceeding.",
    checks: "Offline tests covered changed history and separate approval for deployment.",
  },
  {
    revision: "45ffd43c52a789a76a4773ffcf5b94ca5fab5fcf",
    app: "estio",
    what: "Show when a release removes or restores an edit",
    why: "Earlier checks can remain valid for an edit that is no longer in the current release.",
    how: "Work compares consecutive releases and keeps the original edit checks.",
    checks: "Offline phone and desktop tests covered rollback, restoration and missing evidence.",
  },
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
    revision: "a789cf09d97eca9fb5065ae92e9b40db57ea0bca",
    buildId: "kG5CkUOVUa5bAGMhwYc0P",
    app: "estio",
    what: "Trace database calls and check T3 follow-up",
    why: "The chart missed database calls and included test links. A pending T3 receipt could look stuck.",
    how: "App architecture shows 99 more database links and removes 27 test links. Chats checks pending receipts while T3 follow-up is open.",
    checks: "The signed-in chart showed 40 features and marked untraced models as Schema only. Local phone tests covered late receipts and pinned threads.",
  },
  {
    revision: "cb677e73f11d7bbc453a17338f9d0be5f3edfaeb",
    buildId: "3sL2GRcQsuV8q93CXGe1U",
    app: "estio",
    what: "Find API routes and tables from a feature",
    why: "A screen can reach data through several files. The first link rarely shows the complete path.",
    how: "Open Product → App architecture. Choose a feature, expand API routes and data, then select a destination to see the source lines.",
    checks: "Local tests traced Import video to studio/studio_records. The live dashboard file matched the build. Source links alone cannot prove runtime behavior.",
  },
  {
    revision: "8403676ea8db9e504c4f7e6af5c431d4e872823e",
    buildId: "OXVZLzjMtJpQWt6bly8BV",
    app: "estio",
    what: "Find closed tasks that need T3 follow-up",
    why: "A task can close before the Mac confirms that its thread has settled.",
    how: "Open Chats and select T3 follow-up. Open a task to see what still needs attention.",
    checks: "Local tests covered competing closure and verification requests. The live dashboard file matched the build. No live thread changed.",
  },
  {
    revision: "98a65624b8dd66886f81794cc6aaf9889b471200",
    buildId: "b8mFas6bvYkDZNawoi7WW",
    app: "estio",
    what: "Reopen a T3 thread from its task",
    why: "Settling a thread early could block the next step without explaining how to continue.",
    how: "Chats explains the hold. Reopen in T3 can restore an eligible thread. You choose the next step separately.",
    checks: "The Mac relay reported ready. Local tests covered reopening and protected threads. The release checks did not change live threads.",
  },
  {
    revision: "c74fc44e751d0df1627a540a2444013880bf2534",
    buildId: "XOKV8KUWlRzmgIm7dZoOQ",
    app: "estio",
    what: "Keep typing in App architecture search",
    why: "An earlier navigation could move focus away from the search field.",
    how: "The chart keeps focus in search if you start typing before navigation finishes.",
    checks: "Local keyboard checks passed. Both production health samples passed. Library saves stayed off.",
  },
  {
    revision: "474cb9ad6e299b77740b18e98c84e028f4240e36",
    buildId: "wuHy3c215nH39btZ2BYEj",
    app: "estio",
    what: "Work explains earlier releases",
    why: "Older entries showed only a revision, which made it hard to tell what changed.",
    how: "Work adds three release summaries. App architecture also traces more Studio and CRM requests.",
    checks: "The production dashboard file matched the release. Both health samples passed. Local tests covered the extra links.",
  },
  {
    revision: "2da871a370e945a4ac2d5c6d630f5321cd61ed31",
    buildId: "yDIM6zj7eoMGAwJ11sX8r",
    app: "estio",
    what: "Include feature source paths in new plans",
    why: "The planner needs a starting point for the feature you selected.",
    how: "DearBuild supplies a path to check in the task checkout. The Mac also protects pinned threads and can recover an interrupted receipt.",
    checks: "The release and idle Mac passed health checks. Local tests recovered interrupted runs without sending twice.",
  },
  {
    revision: "7318669e3c2d2b3aa5ac6aef3b1aa19a0643f935",
    buildId: "U8_X2WXUDmKoIzTm3t5Oa",
    app: "estio",
    what: "Explore app architecture and settle completed tasks",
    why: "Owners and agents need to trace dependencies and keep active conversations open.",
    how: "Product shows linked screens, APIs and data. Closing an eligible task lets the Mac check its threads for settlement.",
    checks: "Both server health checks passed. Local browser tests followed Import video from its form to stored records.",
  },
  {
    revision: "79178d22d26f583e2eb766d7680c8fa5fcc61165",
    buildId: "1QNkdojuVnCqwAg8o2OZO",
    app: "estio",
    what: "Change plan models and request a second review",
    why: "A task can need a different model or an independent check before push.",
    how: "Review the proposed models before approval. Request another review of the verified commit before pushing.",
    checks: "The web release passed both health checks. Local tests covered plan changes and a second review.",
  },
  {
    revision: "2730d79e15c89e7eb16000ff83c1d8c81f565df4",
    buildId: "9qUOJC4zP_FRsKys32Xg1",
    app: "estio",
    what: "Start new questions and plans with Astra 6.3 High",
    why: "The first model needs to assess the whole request before it assigns work.",
    how: "The planner chooses a model for each step. Saved preferences and existing chats keep their settings.",
    checks: "The web and Mac checks confirmed all six model settings. No live AI request ran during release checks.",
  },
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

// Only these labels can reach Work. Never render Git subjects, paths or unchecked codes.
const labels=new Map([
  ["history","Work release history"], ["threads","T3 thread tracking"],
  ["knowledge","Product knowledge and links"], ["context","T3 context"],
  ["tasks","Ask AI tasks"], ["feedback","Library feedback"],
  ["dearbuild","DearBuild"], ["platform","Platform administration"],
  ["library","Studio Library"], ["studio","Studio"], ["editor","Video editor"],
  ["access","Account access"], ["crm","CRM"], ["ai","AI services"],
  ["database","Database schema"], ["deployment","Deployment"],
]);

export function sourceDescription({releases,areas,parents}:ReleaseTrail,index:number) {
  const current=releases[index], previous=releases[index+1];
  if (!areas || !previous || instant(previous.at)>instant(current.at)) return;
  const found=new Set<string>();
  let id:string|undefined=current.revision;
  let commits=0;
  // Only explain complete forward ranges on the canonical first-parent chain.
  // Never treat a side branch, rebuild or rollback as a fresh set of edits.
  while (id && id!==previous.revision && commits<512) {
    const codes=areas.get(id);
    if (!codes || codes.some(code=>!labels.has(code))) return;
    for (const code of codes) found.add(code);
    id=parents.get(id)?.[0];
    commits++;
  }
  if (!commits || id!==previous.revision || !parents.has(id) || !found.size) return;
  if (["history","threads","knowledge","context","tasks","feedback"].some(code=>found.has(code))) found.delete("dearbuild");
  const names=[...labels].filter(([key])=>found.has(key)).map(([,name])=>name);
  const title=names.slice(0,2).join(" and ")+(names.length>2?" +"+(names.length-2):"");
  return {
    what:"Code changes · "+title,
    how:"Edits since "+previous.revision.slice(0,9)+" touched "+names.join(", ")+". These areas come from source files. Some edits may have been reversed.",
  };
}
