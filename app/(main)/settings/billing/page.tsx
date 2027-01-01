import { randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { resolveActiveLocation } from "@/lib/auth/active-location";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import {
  BillingError,
  dateLabel,
  describe,
  eventLabels,
  status,
  type Command,
  type Plan,
} from "@/lib/commercial/billing";
import { BillingForm } from "@/lib/commercial/billing-form";
import { checkout, subscription } from "@/lib/commercial/store";
import {
  SettingsCard,
  SettingsPage,
  SettingsRow,
} from "../_components/settings-ui";

async function administrator() {
  const { actor, userId } = await auth();
  const realm = resolveHostBrand(
    (await headers()).get("host"),
    getHostBrandConfig(),
  );
  if (!userId || actor || realm === "tenant") return null;
  const active = await resolveActiveLocation();
  if (
    active.status !== "authorized" ||
    active.role !== "ADMIN" ||
    active.location?.access !== "member" ||
    active.location.authRealm !== realm ||
    active.user?.clerkId !== userId
  )
    return null;
  const name =
    active.location.name?.trim() ||
    (realm === "substo" ? "Unnamed Brand" : "Unnamed Location");
  return {
    realm,
    actor: active.user.id,
    subject: userId,
    location: active.location.id,
    name,
  };
}

async function save(data: FormData) {
  "use server";
  const business = await administrator();
  if (!business) return "Sign in as a business administrator and refresh.";
  try {
    await checkout(business, data);
    revalidatePath("/settings/billing");
    return null;
  } catch (error) {
    if (error instanceof BillingError) return error.message;
    throw error;
  }
}

const states = {
  none: "No subscription",
  trialing: "Trial",
  active: "Active",
  expired: "Expired",
  past_due: "Renewal declined",
  cancelled: "Cancelled",
};

export default async function BillingPage() {
  const business = await administrator();
  if (!business) notFound();
  const { location, actor, name } = business;
  const { settings, events, offers, used, now } = await subscription(business);
  const current = events[0];
  const state = status(current, now);
  const plan = offers.find((p) => p.id === current?.plan);
  const available = offers.filter((p) => p.offered);
  const canStart =
    state === "none" || state === "expired" || state === "cancelled";
  function action(
    p: Plan,
    kind: Command["kind"],
    label: string,
    detail: string,
  ) {
    return (
      <BillingForm
        saveAction={save}
        fields={{
          kind,
          plan: p.id,
          request: randomUUID(),
          revision: current?.revision ?? 0,
          realm: settings.realm,
          version: settings.version,
          location,
          actor,
        }}
        label={label}
        confirmation={
          name +
          " · " +
          p.name +
          " · " +
          describe(p) +
          ". " +
          detail +
          " This simulation makes no charge."
        }
      />
    );
  }
  return (
    <SettingsPage
      title="Billing"
      lead={
        business.name + " · Sandbox only. No charges or changes to your access."
      }
    >
      {!settings.enabled ? (
        <SettingsCard
          title="Billing is off"
          help="Sandbox checkout is unavailable for this app."
        />
      ) : (
        <div
          key={
            business.location +
            ":" +
            settings.version +
            ":" +
            (current?.revision ?? 0)
          }
          className="fm-set [overflow-wrap:anywhere]"
        >
          <SettingsCard
            title={states[state] + (plan ? " · " + plan.name : "")}
            help={
              current
                ? (state === "cancelled"
                    ? "Cancelled on "
                    : state === "expired"
                      ? "Ended on "
                      : state === "past_due"
                        ? "Original period end · "
                        : "Ends on ") + dateLabel(current.ends_at)
                : "Choose an offer to test checkout."
            }
          >
            {plan && !canStart && (
              <SettingsRow
                label={describe(plan)}
                help="Renewals are manual. The sandbox never charges a payment method."
              >
                <div className="flex flex-wrap gap-2">
                  {state === "trialing"
                    ? action(
                        plan,
                        "convert",
                        "Convert trial",
                        "Add one period after the remaining trial.",
                      )
                    : action(
                        plan,
                        "renew",
                        state === "past_due" ? "Retry renewal" : "Renew",
                        "Add one period after the current end date or from today if it has passed.",
                      )}
                  {state === "active" &&
                    action(
                      plan,
                      "decline",
                      "Simulate decline",
                      "Mark this renewal as declined without extending the period.",
                    )}
                  {action(
                    plan,
                    "cancel",
                    "Cancel subscription",
                    "End this sandbox subscription immediately.",
                  )}
                </div>
              </SettingsRow>
            )}
          </SettingsCard>
          {canStart && (
            <SettingsCard
              title="Sandbox checkout"
              help="Trials end without automatic conversion. Each business can test one trial."
            >
              {!available.length && (
                <p className="fm-meta">No plans are available.</p>
              )}
              {available.map((p) => (
                <SettingsRow key={p.id} label={p.name} help={describe(p)}>
                  <div className="flex flex-wrap gap-2">
                    {!used &&
                      p.trial_days > 0 &&
                      action(
                        p,
                        "trial",
                        "Start " + p.trial_days + "-day trial",
                        "Start a trial for " +
                          p.trial_days +
                          " days. It ends automatically.",
                      )}
                    {action(
                      p,
                      "subscribe",
                      "Test checkout",
                      "Start one subscription period now.",
                    )}
                  </div>
                </SettingsRow>
              ))}
            </SettingsCard>
          )}
          {!!events.length && (
            <SettingsCard
              title="Sandbox history"
              help="Latest 20 events for this business."
            >
              {events.map((e) => (
                <SettingsRow
                  key={e.revision}
                  label={eventLabels[e.kind] + " · " + e.plan_name}
                  help={dateLabel(e.created)}
                />
              ))}
            </SettingsCard>
          )}
        </div>
      )}
    </SettingsPage>
  );
}
