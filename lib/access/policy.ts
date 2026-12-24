export const modes = ["approval", "open", "invite", "closed"] as const;
export const labels = {
  approval: "Approval required",
  open: "Open",
  invite: "Invitation only",
  closed: "Closed",
};
export const states = [
  "pending",
  "waitlisted",
  "question",
  "invited",
  "expired",
  "declined",
  "blocked",
  "active",
  "suspended",
  "revoked",
] as const;
export type State = (typeof states)[number];
export const notices = [
  "pending",
  "waitlisted",
  "question",
  "reply",
  "invited",
  "expired",
  "declined",
  "blocked",
  "active",
  "suspended",
  "revoked",
  "restored",
  "mode",
];
export const choices: Record<string, string> = {
  invited: "Approve",
  waitlisted: "Waitlist",
  question: "Request information",
  declined: "Decline",
  blocked: "Block",
  pending: "Reopen",
  suspended: "Suspend",
  revoked: "Revoke access",
  restored: "Restore access",
  note: "Private note",
};
export function actions(state: State) {
  if (state === "active") return ["suspended", "revoked", "note"];
  if (state === "suspended" || state === "revoked") return ["restored", "note"];
  if (state === "blocked") return ["pending", "note"];
  return [
    "invited",
    "waitlisted",
    "question",
    "declined",
    "blocked",
    "note",
  ].filter((x) => x !== state || x === "invited" || x === "question");
}
export function admit(
  mode: string,
  state: State | undefined,
  team: boolean,
  valid: boolean,
) {
  if (mode === "closed") return false;
  if (state === "invited") return valid;
  if (state) return false;
  return team ? mode !== "closed" : mode === "open";
}
