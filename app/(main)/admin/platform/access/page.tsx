import { Confirm } from "./confirm";
import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { notFound } from "next/navigation";
import { FormPage } from "@/components/form";
import {
  actions,
  choices,
  labels,
  modes,
  notices,
  states,
} from "@/lib/access/policy";
import type { Entry, Policy } from "@/lib/access/store";
import { ready } from "@/lib/access/mail";
import { decide, invite, settings } from "./actions";
const input = "rounded-md border bg-transparent px-3 py-2 min-w-0";
const date = (d: Date) =>
  d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
type History = {
  id: string;
  request: string;
  realm: string;
  kind: string;
  body: string;
  created: Date;
  actor: string;
  by_name: string;
};
export default async function Access({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  if (!(await getPlatformAdminContext())) notFound();
  const params = await searchParams;
  const q = String(params.q || "").slice(0, 100);
  const realm = String(params.realm || "");
  const state = String(params.state || "");
  const id = String(params.id || "");
  const offset = Math.max(0, Math.min(100000, parseInt(params.start) || 0));
  const [policies, rows, counts, events, failures, stats] = await Promise.all([
    db.$queryRaw<Policy[]>`select * from access_policy order by realm`,
    db.$queryRaw<
      Entry[]
    >`select * from access_request where (${realm}='' or realm=${realm}) and (${state}='' or state=${state}) and (${id}='' or id::text=${id}) and concat(name,' ',email) ilike ${"%" + q + "%"} order by (state='pending') desc,changed desc,id limit 51 offset ${offset}`,
    db.$queryRaw<
      { state: string; n: number }[]
    >`select state,count(*)::int n from access_request where (${realm}='' or realm=${realm}) group by state`,
    db.$queryRaw<
      (History & { email: string })[]
    >`select e.*,r.email from access_event e left join access_request r on r.id=e.request order by e.created desc limit 20`,
    db.$queryRaw<
      { n: number }[]
    >`select count(*)::int n from access_delivery where sent is null and attempts>0`,
    db.$queryRaw<
      { realm: string; source: string; total: number; active: number }[]
    >`select realm,coalesce(nullif(details->>'referral',''),'Unspecified') as source,count(*)::int total,count(*) filter(where state='active')::int active from access_request where created>=now()-interval '30 days' group by 1,2 order by 3 desc limit 25`,
  ]);
  const history = await db.$queryRaw<
    History[]
  >`select e.*,coalesce(u.email,e.actor) as by_name from access_event e left join "User" u on u.id=e.actor where request::text=any(${rows.map((r) => r.id)}::text[]) order by e.created desc`;
  const link = (start: number) =>
    "?" + new URLSearchParams({ realm, state, q, start: String(start) });
  return (
    <FormPage width="page" className="space-y-5">
      <header>
        <a className="fm-meta" href="/admin/platform">
          ← Platform overview
        </a>
        <h1 className="fm-title">Access requests</h1>
        <a className="fm-btn" href="/admin/platform/notifications">Email &amp; notifications</a>
      </header>
      {!ready() && (
        <p role="alert">
          Email is not configured. Verification and notification delivery need
          attention.
        </p>
      )}
      {failures[0].n > 0 && (
        <p role="alert">
          {failures[0].n} deliveries await confirmation. The scheduler retries
          automatically.
        </p>
      )}
      <nav className="flex flex-wrap gap-2">
        {counts.map((c) => (
          <a
            key={c.state}
            className="fm-btn"
            href={"?realm=" + encodeURIComponent(realm) + "&state=" + c.state}
          >
            {c.state} · {c.n}
          </a>
        ))}
      </nav>
      <form className="flex flex-wrap gap-2">
        <input
          className={input}
          name="q"
          defaultValue={q}
          aria-label="Name or email"
          placeholder="Name or email"
        />
        <select
          className={input}
          name="realm"
          aria-label="Application"
          defaultValue={realm}
        >
          <option value="">Both apps</option>
          <option value="estio">Estio</option>
          <option value="substo">Substo</option>
        </select>
        <select
          className={input}
          name="state"
          aria-label="Status"
          defaultValue={state}
        >
          <option value="">All statuses</option>
          {states.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="fm-btn">Filter</button>
        <a className="fm-btn" href="/admin/platform/access">
          Clear
        </a>
      </form>
      <form id="bulk" action={decide}>
        <Confirm
          kind="invited"
          label="Approve selected requests"
          target="selection"
        />
      </form>
      {!rows.length && <p>No matching accounts or requests.</p>}
      {rows.slice(0, 50).map((r) => (
        <article key={r.id} className="fm-panel grid gap-2 p-4 break-words">
          <div className="flex flex-wrap items-center gap-3">
            {["pending", "waitlisted"].includes(r.state) && (
              <input
                form="bulk"
                type="checkbox"
                name="entry"
                value={r.id + ":" + r.version}
                aria-label={"Select " + r.email}
              />
            )}
            <strong className="break-all">
              {r.name} · {r.email}
            </strong>
            <span className="fm-tag">{r.realm}</span>
            <b>{r.state}</b>
          </div>
          <p className="fm-meta">
            {date(r.created)} ·{" "}
            {r.verified ? "Verified email" : "Verification not recorded"}{" "}
            {r.expires ? " · Expires " + date(r.expires) : ""}
          </p>
          <details open={r.id === id || undefined}>
            <summary className="cursor-pointer">Review and manage</summary>
            {Object.entries(r.details).map(
              ([k, v]) =>
                v && (
                  <p key={k}>
                    {k} · {v}
                  </p>
                ),
            )}
            {r.id === id && actions(r.state).includes(params.choice) && (
              <p>
                Selected by email · {choices[params.choice]}. Confirm your
                decision below.
              </p>
            )}
            <form action={decide} className="my-3 grid gap-3">
              <input
                type="hidden"
                name="entry"
                value={r.id + ":" + r.version}
              />
              <label className="grid gap-1">
                Question or private note
                <textarea className={input} name="body" maxLength={1000} />
              </label>
              {r.state === "active" && (
                <label>
                  <input type="checkbox" name="notify" /> Email the account
                  holder about suspension or revocation
                </label>
              )}
              <div className="flex flex-wrap gap-2">
                {actions(r.state).map((a) => (
                  <Confirm
                    key={a}
                    kind={a}
                    target={r.email}
                    label={
                      a === "invited" && r.state === "invited"
                        ? "Resend invitation"
                        : choices[a]
                    }
                  />
                ))}
              </div>
            </form>
            {history
              .filter((e) => e.request === r.id)
              .map((e) => (
                <p className="fm-meta" key={e.id}>
                  {date(e.created)} · {e.kind} · {e.by_name} {e.body}
                </p>
              ))}
          </details>
        </article>
      ))}
      <div className="flex gap-3">
        {offset > 0 && <a href={link(offset - 50)}>Previous</a>}
        {rows.length > 50 && <a href={link(offset + 50)}>Next</a>}
      </div>
      <details>
        <summary>Recent notifications</summary>
        {events.map((e) => (
          <p key={e.id}>
            <a href={e.request ? "?id=" + e.request : "?"}>
              {date(e.created)} · {e.realm} · {e.email} · {e.kind}
            </a>
          </p>
        ))}
      </details>
      <details>
        <summary>Signups by referral · last 30 days</summary>
        {stats.length ? (
          stats.map((s) => (
            <p key={s.realm + s.source}>
              {s.realm} · {s.source} · {s.total} requests and accounts ·{" "}
              {s.active} active
            </p>
          ))
        ) : (
          <p>No recent requests.</p>
        )}
      </details>
      <details>
        <summary>Invite someone</summary>
        <form action={invite} className="flex flex-wrap gap-2">
          <select className={input} aria-label="Application" name="realm">
            <option>estio</option>
            <option>substo</option>
          </select>
          <input
            name="email"
            type="email"
            aria-label="Email"
            required
            className={input}
          />
          <button className="fm-btn">Send invitation</button>
        </form>
      </details>
      {policies.map((p) => (
        <details key={p.realm} id={p.realm}>
          <summary>
            {p.realm} · {labels[p.mode]}
          </summary>
          <form action={settings} className="grid gap-3 py-3">
            <input type="hidden" name="realm" value={p.realm} />
            <select
              name="mode"
              aria-label="Registration"
              className={input}
              defaultValue={p.mode}
            >
              {modes.map((m) => (
                <option key={m} value={m}>
                  {labels[m]}
                </option>
              ))}
            </select>
            <p>
              Daily email summary for selected events. All other events send
              immediately.
            </p>
            <div className="flex flex-wrap gap-3">
              {notices.map((n) => (
                <label key={n}>
                  <input
                    type="checkbox"
                    name="digest"
                    value={n}
                    defaultChecked={p.digest.includes(n)}
                  />{" "}
                  {n}
                </label>
              ))}
            </div>
            <button className="fm-btn">Save {p.realm} settings</button>
          </form>
        </details>
      ))}
    </FormPage>
  );
}
