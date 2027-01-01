import { z } from "zod";
import type { AuthRealm } from "@/lib/auth/auth-realm";

export type Sandbox = { realm: AuthRealm; enabled: boolean; version: number };
export type Plan = {
  id: string;
  name: string;
  amount: string;
  currency: string;
  period_days: number;
  trial_days: number;
  offered: boolean;
};

export const eventLabels = {
  trial: "Trial started",
  subscribe: "Checkout completed",
  convert: "Trial converted",
  renew: "Subscription renewed",
  decline: "Renewal declined",
  cancel: "Subscription cancelled",
} as const;
export type BillingEvent = {
  kind: keyof typeof eventLabels;
  state: "trialing" | "active" | "past_due" | "cancelled";
  revision: number;
  ends_at: Date;
  created: Date;
  plan: string;
};

export class BillingError extends Error {}

const integer = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})$/)
  .transform(Number);
const realm = z.enum(["estio", "substo"]);
const version = integer;
const plan = z.string().uuid();
const currencies = new Set(Intl.supportedValuesOf("currency"));

export const configuration = z
  .discriminatedUnion("kind", [
    z.object({ realm, version, kind: z.enum(["enable", "disable"]) }),
    z.object({ realm, version, kind: z.enum(["offer", "hide"]), plan }),
    z.object({
      realm,
      version,
      kind: z.literal("create"),
      name: z.string().trim().min(1).max(80),
      amount: z
        .string()
        .trim()
        .regex(/^(0|[1-9]\d{0,11})(\.\d{1,4})?$/),
      currency: z.string().trim().toUpperCase(),
      period_days: integer.pipe(z.number().min(1).max(36500)),
      trial_days: integer.pipe(z.number().max(36500)),
    }),
  ])
  .refine((data) => {
    if (data.kind !== "create") return true;
    if (!currencies.has(data.currency)) return false;
    const digits = new Intl.NumberFormat("en", {
      style: "currency",
      currency: data.currency,
    }).resolvedOptions().maximumFractionDigits;
    return (data.amount.split(".")[1]?.length ?? 0) <= (digits ?? 0);
  });

export const command = z.object({
  realm,
  version,
  plan,
  location: z.string().min(1),
  actor: z.string().min(1),
  revision: integer,
  request: z.string().uuid(),
  kind: z.enum(["trial", "subscribe", "convert", "renew", "decline", "cancel"]),
});
export type Command = z.infer<typeof command>;

export function status(event: BillingEvent | undefined, now: Date) {
  if (!event) return "none";
  if (event.state === "cancelled" || event.state === "past_due")
    return event.state;
  return event.ends_at <= now ? "expired" : event.state;
}

export function transition(
  kind: Command["kind"],
  plan: Plan,
  current: BillingEvent | undefined,
  trialUsed: boolean,
  now: Date,
): Pick<BillingEvent, "state" | "ends_at"> {
  const state = status(current, now);
  const daysAfter = (date: Date, days: number) =>
    new Date(date.getTime() + days * 86400000);
  if (state === "none" || state === "expired" || state === "cancelled") {
    if (plan.offered && kind === "trial" && plan.trial_days > 0 && !trialUsed)
      return { state: "trialing", ends_at: daysAfter(now, plan.trial_days) };
    if (plan.offered && kind === "subscribe")
      return { state: "active", ends_at: daysAfter(now, plan.period_days) };
  } else if (current?.plan === plan.id) {
    if (kind === "cancel") return { state: "cancelled", ends_at: now };
    if (kind === "convert" && state === "trialing")
      return {
        state: "active",
        ends_at: daysAfter(current.ends_at, plan.period_days),
      };
    if (state === "active" || state === "past_due") {
      if (kind === "decline" && state === "active")
        return { state: "past_due", ends_at: current.ends_at };
      if (kind === "renew")
        return {
          state: "active",
          ends_at: daysAfter(
            current.ends_at > now ? current.ends_at : now,
            plan.period_days,
          ),
        };
    }
  }
  throw new BillingError(
    "This action is unavailable. Refresh to see the current subscription.",
  );
}

export function describe(plan: Plan) {
  const price = new Intl.NumberFormat("en", {
    style: "currency",
    currency: plan.currency,
    currencyDisplay: "code",
  }).format(Number(plan.amount));
  return (
    price +
    " every " +
    plan.period_days +
    (plan.period_days === 1 ? " day" : " days")
  );
}
export function dateLabel(date: Date) {
  return date.toISOString().slice(0, 19).replace("T", " ") + " UTC";
}
