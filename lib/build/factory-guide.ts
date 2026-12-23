/**
 * The short "How DearBuild works" shown in Settings. The full explainer is documentation/software-factory.md; update
 * both with every factory change. Client-safe: no Node imports.
 */
export const ownerGuide = [
  { title: "Trace a feature", text: "Open App architecture in Product. Pick a feature. Open API routes and data to trace a path to a route or table. Select a file and open Linked features to see which features can reach it. Each line number comes from the source code." },
  { title: "Start a task", text: "Describe the result in Ask AI on Home. Review plan lets you change the plan before you approve the steps and models. Autonomous can start edits without waiting." },
  { title: "Find a plan", text: "Open Needs you on Home. Select Review plan and models for your request. Check the edition, steps and checks before you approve." },
  { title: "Change one model", text: "Open Change models for this plan. Select a model for a step or verification. Approve the plan to start work. Your saved preferences stay the same." },
  { title: "Find a repeated task", text: "If the same request is open, choose Open existing task. Changing the mode or model cannot approve an earlier plan. Describe a different outcome to start separate work." },
  { title: "Answer a question", text: "Select Answer in DearBuild under Needs you or open the chat. The agent can keep working while you answer. Your answer does not approve the plan. Only T3 Code can accept command permissions." },
  { title: "Review a result", text: "An external report in Work describes work done elsewhere. Opening it starts no work. Product rules guide future tasks. Approving a rule does not approve an implementation plan." },
  { title: "Close a task", text: "Choose Finish locally to keep the commit on the Mac. Choose Finish after push to keep the branch without requesting deployment. Both choices close the task. The Mac settles new task threads after closure. Chats keeps the result. Open T3 follow-up in Chats to find closed tasks without confirmed settlement. Open one task to check the reason. For older tasks, choose Settle in T3. Settling in T3 alone leaves the DearBuild task open. If you settled a thread early, choose Reopen in T3 here when available. Otherwise, use Unsettle in T3. Then choose the next step separately." },
  { title: "Get a second opinion", text: "Leave automatic push off. After verification passes, choose Get a second opinion before push. A fresh reviewer checks the same commit. A failed review blocks push." },
  { title: "Release a change", text: "Review plan requires approval to push. Autonomous can push if you opt in. Both modes require separate approval to request deployment." },
  { title: "Find work for a feature", text: "Open the feature in Product. Choose an edition and open Linked chats and changes. Earlier names keep their history. Only conversations started with that product selected appear here." },
  { title: "Check what shipped", text: "Open Recent changes in Work. Use Older changes for earlier releases. Open task returns to the original conversation when available. A release request alone does not confirm publication." },
] as const;

export const loop: { step: string; who: string; text: string }[] = [
  { step: "Talk", who: "You and the agent", text: "Start a conversation in DearBuild or T3. Open Design to check the project’s design system. Find ready tasks in Product. In Ask AI, answer supported task questions in Home or Chats. T3 handles permission requests. Save task defaults in Settings to use them on another device. A delegated step needs confirmation of the planned model." },
  { step: "Notice", who: "System", text: "If enabled, the daily review checks one screen a day and suggests improvements." },
  { step: "Start", who: "You or autopilot", text: "Start a saved plan or task on the page. In T3, a new exact Start or Start it after the saved plan approves it too. Start before a plan only asks for planning; autopilot can start small, safe suggestions." },
  { step: "Implement", who: "System", text: "Started tasks continue their planning conversation and branch. Pausing blocks new claims and requests a stop at the next task heartbeat. Check T3 to confirm the task stopped. Conversations and approved merge or deploy actions can continue. Track owner-authorized T3 work as external work to avoid a duplicate. External reports record progress and evidence. Verification, merge and deploy have separate checks." },
  { step: "Review", who: "You", text: "Read the story on the work card. Open the conversation for an internal task here or in T3. Reply to a returned result to redo the same scoped task. Outside reports show progress without opening the reported thread." },
  { step: "Ship", who: "You", text: "Accept and merge, then separately approve Deploy current release. Both run in the linked conversation; it handles conflicts and reports verified results." },
];
