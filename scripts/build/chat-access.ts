import { taskAccess, type TaskAccess } from "../../lib/build/owner-chat-api";

// Authority comes only from the Mac connection. No owner message, planner
// output or relay assignment may choose the T3 permission mode.
export const taskMode = taskAccess;
export type TaskMode = TaskAccess;
export const supervised = "approval-required" as const;
export type BoundMode = { runtimeMode?: TaskMode };

export function boundMode(binding: BoundMode): TaskMode {
  return binding.runtimeMode ?? supervised;
}

// Missing fields belong to existing supervised reservations and receipts.
export function checkMode(binding: BoundMode, fullAccess: boolean | undefined, task: boolean) {
  if (boundMode(binding) === "full-access" && !(fullAccess && task))
    throw Error("Full access requires an authorized Mac task connection");
}
