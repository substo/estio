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
  "setup_failed",
  "team_review",
  "opened",
  "first_result",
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
export function actions(state: State, linked = false) {
  if (linked) {
    if (state === "active") return ["pending", "suspended", "revoked", "note"];
    if (state === "pending")
      return [
        "restored",
        "waitlisted",
        "question",
        "declined",
        "suspended",
        "revoked",
        "note",
      ];
    return ["pending", "restored", "suspended", "revoked", "note"].filter(
      (action) => action !== state,
    );
  }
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

export const eventNames: Record<string, string> = {
  pending: "Pending review",
  waitlisted: "Waitlisted",
  question: "Information requested",
  reply: "Applicant reply",
  invited: "Invitation issued",
  expired: "Invitation expired",
  declined: "Declined",
  blocked: "Blocked",
  active: "Account activated",
  suspended: "Suspended",
  revoked: "Access revoked",
  restored: "Access restored",
  mode: "Registration settings changed",
  opened: "First business visit",
  team_review: "Review team invitation",
  setup_failed: "Business setup failed",
  first_result: "First result saved",
  invitation_resend: "Invitation resend requested",
};

export const statusNames: Record<State, string> = {
  pending: "Pending review",
  active: "Active",
  suspended: "Suspended",
  revoked: "Revoked",
  blocked: "Blocked",
  declined: "Declined",
  waitlisted: "Waitlisted",
  invited: "Invited",
  expired: "Expired",
  question: "Awaiting reply",
};
