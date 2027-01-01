import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { journeyCopy, launchSettings, sandbox, simulate } from "@/lib/access/launch";
import { BillingForm } from "@/lib/commercial/billing-form";
import { Crumbs, FormPage } from "@/components/form";

const switches = {
  automatic: "Automatically approve new verified owner applications",
  marketing: "Prepare product news for owners who opted in",
  rewards: "Qualify referral rewards after a first result",
} as const;
async function change(data: FormData) {
  "use server";
  const owner = await getPlatformAdminContext();
  if (!owner || !sandbox()) return "This action requires an isolated sandbox.";
  const realm = data.get("realm");
  const kind = data.get("kind");
  const revision = Number(data.get("revision"));
  if ((realm !== "estio" && realm !== "substo") || !Number.isSafeInteger(revision))
    return "Select an app.";
  const result = await db.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<
      { revision: number }[]
    >`select revision from access_launch where realm=${realm} for update`;
    if (row?.revision !== revision) return "Settings changed. Reload this page.";
    if (kind === "simulate") await simulate(tx, realm);
    else if (kind === "partner") {
      const updated = await tx.$executeRaw`insert into access_partner(request)
        select id from access_request where realm=${realm} and id::text=${String(data.get("request"))}
        and state='active' and intent='owner' and opened_at is not null on conflict do nothing`;
      if (!updated)
        return "Select an active owner who has opened a business and has no referral code.";
    } else {
      if (kind !== "automatic" && kind !== "marketing" && kind !== "rewards")
        return "Select a setting.";
      await tx.$executeRaw`update access_launch set
        automatic=case when ${kind}='automatic' then not automatic else automatic end,
        marketing=case when ${kind}='marketing' then not marketing else marketing end,
        rewards=case when ${kind}='rewards' then not rewards else rewards end,
        revision=revision+1,changed_by=${owner.internalUserId},changed_at=now() where realm=${realm}`;
    }
    return null;
  });
  revalidatePath("/platform/access/launch");
  return result;
}
export default async function Launch({
  searchParams,
}: {
  searchParams: Promise<{ app?: string }>;
}) {
  if (!(await getPlatformAdminContext())) notFound();
  const realm = (await searchParams).app === "substo" ? "substo" : "estio";
  const name = realm === "substo" ? "Substo" : "Estio";
  const current = await launchSettings(db, realm);
  const fields = { realm, revision: current.revision };
  const enabled = sandbox();
  const owners =
    enabled && current.rewards
      ? await db.$queryRaw<{ id: string; name: string; code: string | null }[]>`
    select r.id,r.name,p.code from access_request r left join access_partner p on p.request=r.id
    where r.realm=${realm} and r.intent='owner' and r.state='active' and r.opened_at is not null order by r.opened_at desc limit 50`
      : [];
  const previews =
    enabled && current.marketing
      ? await db.$queryRaw<{ stage: string; token: string }[]>`
    select p.stage,m.token from access_marketing_preview p join access_marketing m on m.request=p.request
      join access_request r on r.id=m.request where r.realm=${realm} and r.state='active' and m.stopped_at is null
      and (p.stage='welcome')=(r.first_result_at is null) order by p.created desc limit 10`
      : [];
  const [counts] = await db.$queryRaw<
    { qualified: number; referred: number; consent: number }[]
  >`
    select count(w.qualified_at)::int qualified,count(w.request)::int referred,
      count(m.request) filter(where m.stopped_at is null)::int consent
    from access_request r left join access_reward w on w.request=r.id left join access_marketing m on m.request=r.id
    where r.realm=${realm}`;
  return (
    <FormPage width="page" className="space-y-4">
      <Crumbs
        items={[
          { label: "Access requests", href: "/platform/access" },
          { label: "Launch settings" },
        ]}
      />
      <h1 className="fm-title">{name} launch settings</h1>
      <nav className="flex gap-2">
        <a className="fm-btn" href="?app=estio">
          Estio
        </a>
        <a className="fm-btn" href="?app=substo">
          Substo
        </a>
      </nav>
      <p>
        {enabled
          ? "Isolated sandbox. Use test identities only. Automatic approval queues invitations."
          : "Sandbox off. These controls are unavailable on the live service."}{" "}
        Marketing previews never send. Rewards have no cash value.
      </p>
      {Object.entries(switches).map(([key, title]) => {
        const active = enabled && current[key as keyof typeof switches];
        return (
          <section
            className="fm-set-card flex flex-wrap items-center justify-between gap-3"
            key={key}
          >
            <h2>
              {title} · {active ? "On" : "Off"}
            </h2>
            {enabled && (
              <BillingForm
                fields={{ ...fields, kind: key }}
                label={active ? "Turn off" : "Turn on"}
                saveAction={change}
                confirmation={
                  title +
                  " for " +
                  name +
                  " in the sandbox · " +
                  (active ? "turn off?" : "turn on?")
                }
              />
            )}
          </section>
        );
      })}
      <p>
        {counts.consent} opted in · {counts.referred} referrals · {counts.qualified} qualified
        rewards
      </p>
      {enabled && (
        <BillingForm
          saveAction={change}
          fields={{ ...fields, kind: "simulate" }}
          label="Update previews and rewards"
        />
      )}
      {owners.map((o) => (
        <section key={o.id} className="fm-set-card break-words">
          <p>{o.name || "Owner"}</p>
          {o.code ? (
            <code>/sign-up?ref={o.code}</code>
          ) : (
            <BillingForm
              saveAction={change}
              fields={{ ...fields, kind: "partner", request: o.id }}
              label="Create test referral code"
            />
          )}
        </section>
      ))}
      {previews.map(({ stage, token }) => {
        const message = journeyCopy(realm, stage);
        return (
          <article key={token} className="fm-set-card space-y-2">
            <h2>{message.subject}</h2>
            <p>{message.task}</p>
            <p>
              Open {name} · {message.path}
            </p>
            <p>Support · /support</p>
            <p>
              Unsubscribe on {name} ·{" "}
              <code className="break-all">/sign-up/unsubscribe?token={token}</code>
            </p>
          </article>
        );
      })}
    </FormPage>
  );
}
