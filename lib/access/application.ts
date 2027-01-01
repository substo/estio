import type { Realm } from "./store";
import type { State } from "./policy";

export const appName = { estio: "Estio", substo: "Substo" } as const;
export type Purpose = "apply" | "status" | "reply";
export const goals = {
  estio: {
    contact: "Save a contact",
    "follow-up": "Schedule a follow-up",
    listing: "Follow up on a listing enquiry",
    other: "Other",
  },
  substo: {
    idea: "Save an idea",
    script: "Write a script",
    research: "Save an idea for research",
    other: "Other",
  },
} as const;
export function safeReferral(value: unknown) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(value) ? value : "";
}

export type Outcome = {
  state: State | "missing" | "changed" | "queued" | "unavailable";
  question?: string;
  proof?: string;
  team?: { name: string; role: string };
};
export type Result = string | Outcome;
export function receipt(realm: Realm) {
  return `We received your request for ${appName[realm]}. We’ll email you when we’ve reviewed it. You don’t need to apply again.`;
}
