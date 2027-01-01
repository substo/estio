import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Crumbs, FormPage } from "@/components/form";
import {
  SettingsCard,
  SettingsRow,
  StateTag,
} from "@/app/(main)/settings/_components/settings-ui";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import {
  BillingError,
  dateLabel,
  describe,
  eventLabels,
} from "@/lib/commercial/billing";
import { BillingForm } from "@/lib/commercial/billing-form";
import { configure, overview } from "@/lib/commercial/store";

async function save(data: FormData) {
  "use server";
  const owner = await getPlatformAdminContext();
  if (!owner) return "Platform administrator access required.";
  try {
    await configure(owner, data);
    revalidatePath("/platform/access/billing");
    revalidatePath("/settings/billing");
    return null;
  } catch (error) {
    if (error instanceof BillingError) return error.message;
    throw error;
  }
}

export default async function BillingSettings({
  searchParams,
}: {
  searchParams: Promise<{ app?: string }>;
}) {
  const owner = await getPlatformAdminContext();
  if (!owner) notFound();
  const { app = "estio" } = await searchParams;
  if (app !== "estio" && app !== "substo") notFound();
  const { settings, offers, events } = await overview(owner, app);
  const fields = { realm: app, version: settings.version };
  const name = app === "estio" ? "Estio" : "Substo";
  const toggle = settings.enabled ? "Disable" : "Enable";
  return (
    <FormPage width="form">
      <Crumbs
        items={[
          { label: "Platform", href: "/platform?edition=" + app },
          { label: "Access requests", href: "/platform/access?realm=" + app },
          { label: "Billing" },
        ]}
      />
      <h1 className="fm-title fm-title--compact">Billing sandbox</h1>
      <nav className="flex flex-wrap gap-2" aria-label="Application">
        {["Estio", "Substo"].map((label) => (
          <a
            key={label}
            href={"?app=" + label.toLowerCase()}
            className={label === name ? "fm-btn fm-btn--primary" : "fm-btn"}
            aria-current={label === name ? "page" : undefined}
          >
            {label}
          </a>
        ))}
      </nav>
      <div
        key={app + settings.version}
        className="fm-set [overflow-wrap:anywhere]"
      >
        <SettingsCard
          title={name + " checkout"}
          help="Simulate subscriptions in Settings → Billing. No real payments, automatic renewals or changes to account access."
        >
          <SettingsRow
            label={<StateTag on={settings.enabled} />}
            help="Turning this off blocks all sandbox actions. Saved periods continue to run."
          >
            <BillingForm
              fields={{
                ...fields,
                kind: settings.enabled ? "disable" : "enable",
              }}
              saveAction={save}
              label={toggle + " sandbox"}
              confirmation={
                settings.enabled
                  ? "Stop all sandbox actions for " +
                    name +
                    " and keep the history?"
                  : "Allow business administrators in " +
                    name +
                    " to test the offered plans?"
              }
            />
          </SettingsRow>
        </SettingsCard>
        <SettingsCard
          title="Plans"
          help="Hide a plan to stop new checkouts. Add a replacement to change the price or duration. Existing subscriptions retain their terms."
        >
          {offers.length === 0 && (
            <p className="fm-meta">
              No plans yet. Create a plan, then offer it for testing.
            </p>
          )}
          {offers.map((p) => (
            <SettingsRow
              key={p.id}
              label={p.name + " · " + (p.offered ? "Offered" : "Hidden")}
              help={
                describe(p) +
                " · " +
                (p.trial_days ? p.trial_days + " trial days" : "No trial")
              }
            >
              <BillingForm
                saveAction={save}
                fields={{
                  ...fields,
                  kind: p.offered ? "hide" : "offer",
                  plan: p.id,
                }}
                label={p.offered ? "Hide plan" : "Offer plan"}
                confirmation={
                  (p.offered
                    ? "Remove from new checkouts"
                    : "Offer for sandbox checkout") +
                  " in " +
                  name +
                  "? " +
                  p.name +
                  " · " +
                  describe(p)
                }
              />
            </SettingsRow>
          ))}
          <details className="p-3">
            <summary className="cursor-pointer text-sm font-medium">
              Add a plan
            </summary>
            <BillingForm
              saveAction={save}
              fields={{ ...fields, kind: "create" }}
              label="Save hidden plan"
            >
              <div className="mt-3 grid w-full gap-3 text-sm sm:grid-cols-2 [&_input]:w-full [&_input]:min-w-0 [&_input]:rounded-lg [&_input]:border [&_input]:p-2">
                <label className="sm:col-span-2">
                  Plan name
                  <input name="name" required maxLength={80} />
                </label>
                <label>
                  Price per period
                  <input
                    name="amount"
                    required
                    inputMode="decimal"
                    maxLength={17}
                  />
                </label>
                <label>
                  Currency code
                  <input
                    name="currency"
                    required
                    pattern="[a-zA-Z]{3}"
                    maxLength={3}
                  />
                </label>
                <label>
                  Days per period
                  <input
                    type="number"
                    min={1}
                    max={36500}
                    name="period_days"
                    required
                  />
                </label>
                <label>
                  Trial days (0 for none)
                  <input
                    type="number"
                    min={0}
                    max={36500}
                    name="trial_days"
                    required
                  />
                </label>
              </div>
              <p className="fm-meta">
                Use a decimal point and the three-letter currency code. Each
                business can test one trial.
              </p>
            </BillingForm>
          </details>
        </SettingsCard>
        <SettingsCard
          title="Recent sandbox activity"
          help="Latest 25 events for this app."
        >
          {!events.length && (
            <p className="fm-meta">No sandbox activity yet.</p>
          )}
          {events.map((event, i) => (
            <SettingsRow
              key={i}
              label={
                (event.business || "Unnamed business") +
                " · " +
                eventLabels[event.kind]
              }
              help={
                offers.find((p) => p.id === event.plan)?.name +
                " · " +
                dateLabel(event.created)
              }
            />
          ))}
        </SettingsCard>
      </div>
    </FormPage>
  );
}
