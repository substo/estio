import type { CreationState } from "./creation-policy";

export const SCRIPT_BRIEF_LIMIT = 4000;

export function reviseBrief(state: CreationState, brief: string, turnId?: string): CreationState {
  // A direction confirmed verbatim from the original brief must follow edits.
  const direction = state.direction.choice === "brief" ? { ...state.direction, goal: brief } : state.direction;
  const next = { ...state, brief, direction };
  if (!brief.trim()) delete next.briefTurnId;
  else if (turnId) next.briefTurnId = turnId;
  return next;
}

export function savedBrief(payload: Record<string, unknown>) {
  const state = payload.creation as CreationState | undefined;
  return state?.schema === 1 && typeof state.brief === "string" ? state.brief : "";
}
