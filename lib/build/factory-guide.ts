/**
 * The short "How DearBuild works" shown in Settings. The full explainer is documentation/software-factory.md; update
 * both with every factory change. Client-safe: no Node imports.
 */
export const loop: { step: string; who: string; text: string }[] = [
  { step: "Talk", who: "You and the agent", text: "Start a conversation in DearBuild or T3. Open Design to check the project’s design system. Find ready tasks in Product." },
  { step: "Notice", who: "System", text: "If enabled, the daily review checks one screen a day and suggests improvements." },
  { step: "Start", who: "You or autopilot", text: "Start a saved plan or task on the page. In T3, a new exact Start or Start it after the saved plan approves it too. Start before a plan only asks for planning; autopilot can start small, safe suggestions." },
  { step: "Implement", who: "System", text: "Started tasks continue their planning conversation and branch. Pausing blocks new claims and requests a stop at the next task heartbeat. Check T3 to confirm the task stopped. Conversations and approved merge or deploy actions can continue. Track owner-authorized T3 work as external work to avoid a duplicate. External reports record progress and evidence. Verification, merge and deploy have separate checks." },
  { step: "Review", who: "You", text: "Each piece of work reads as a short story: what it is, what was achieved, how it works and what is next. Open its conversation from the work card. Read it here or in T3; reply on a returned result to redo the same scoped task." },
  { step: "Ship", who: "You", text: "Accept and merge, then separately approve Deploy current release. Both run in the linked conversation; it handles conflicts and reports verified results." },
];
