import { Filters } from "./filters";
import { Confirm } from "./confirm";
import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { notFound } from "next/navigation";
import { FormPage } from "@/components/form";
import {
  actions,
  choices,
  statusNames,
  eventNames,
  states,
} from "@/lib/access/policy";
import type { Entry } from "@/lib/access/store";
import { ready } from "@/lib/access/mail";
import { decide, invite } from "./actions";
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
  const [rows, counts, events, failures, stats] = await Promise.all([
    db.$queryRaw<
      (Entry & { protected: boolean })[]
    >`select r.*,exists(select 1 from "User" u where u."clerkId"=r.subject and u."authRealm"::text=r.realm and u."platformRole"='PLATFORM_ADMIN') as protected from access_request r where (${realm}='' or realm=${realm}) and (${state}='' or state=${state}) and (${id}='' or id::text=${id}) and concat(name,' ',email) ilike ${"%" + q + "%"} order by (state='pending') desc,changed desc,id limit 51 offset ${offset}`,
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
      <header className="fm-page-head">
        <div>
          <a className="fm-meta" href="/admin/platform">
            ← Platform overview
          </a>
          <h1 className="fm-title fm-title--compact">Access requests</h1>
        </div>
        <div className="fm-set-actions">
          <a className="fm-btn" href="/admin/platform/notifications">
            Email &amp; notifications
          </a>
          <a
            className="fm-btn"
            href={
              "/admin/platform/access/settings?app=" +
              (realm === "substo" ? "substo" : "estio")
            }
          >
            Access settings
          </a>
          <details>
            <summary className="fm-btn fm-btn--primary cursor-pointer">
              Invite someone
            </summary>
            <form action={invite} className="mt-2 flex flex-wrap gap-2 min-w-0">
              <select
                className={input}
                aria-label="Application"
                name="realm"
                defaultValue={realm || "estio"}
              >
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
        </div>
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
      <Filters>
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
            <option key={s} value={s}>
              {statusNames[s]} ({counts.find((c) => c.state === s)?.n ?? 0})
            </option>
          ))}
        </select>
        <button className="fm-btn">Search</button>
        <a className="fm-btn" href="/admin/platform/access">
          Clear
        </a>
      </Filters>
      <section
        className="group fm-set-card !p-0 overflow-hidden"
        aria-label="Accounts and requests"
      >
        <form
          id="bulk"
          action={decide}
          className="hidden group-has-[:checked]:block p-3"
        >
          <Confirm
            kind="invited"
            label="Approve selected requests"
            target="selection"
          />
        </form>
        {!rows.length && (
          <p className="fm-meta p-4">No matching accounts or requests.</p>
        )}
        <div className="divide-y">
          {rows.slice(0, 50).map((r) => {
            const linked = Boolean(r.subject);
            const permitted = r.protected ? ["note"] : actions(r.state, linked);
            const inline = linked
              ? ["pending", "restored", "suspended", "revoked"]
              : ["invited", "waitlisted", "declined"];
            const label = (a: string) =>
              a === "pending"
                ? "Move to review"
                : a === "restored" && r.state === "pending"
                  ? "Approve access"
                  : a === "invited" && r.state === "invited"
                    ? "Resend invitation"
                    : choices[a];
            const entry = r.id + ":" + r.version;
            return (
              <article key={entry} className="px-4 py-3">
                <div className="grid gap-3 lg:grid-cols-[minmax(0,1.3fr)_6rem_9rem_minmax(0,1.8fr)] lg:items-center">
                  <div className="flex gap-3 items-center min-w-0">
                    {!linked && ["pending", "waitlisted"].includes(r.state) && (
                      <input
                        form="bulk"
                        type="checkbox"
                        name="entry"
                        value={entry}
                        aria-label={"Select " + r.email}
                      />
                    )}
                    <div className="min-w-0">
                      <strong className="block text-sm break-words">
                        {r.name || r.email}
                      </strong>
                      {r.name && (
                        <div className="fm-meta break-all">{r.email}</div>
                      )}
                    </div>
                  </div>
                  <span className="fm-meta">
                    {r.realm === "estio" ? "Estio" : "Substo"}
                  </span>
                  <div>
                    <span
                      className={
                        r.state === "active" ? "fm-tag fm-tag--ok" : "fm-tag"
                      }
                    >
                      {statusNames[r.state]}
                    </span>
                  </div>
                  <form
                    action={decide}
                    className="flex flex-wrap gap-2 lg:justify-end"
                  >
                    <input type="hidden" name="entry" value={entry} />
                    <input type="hidden" name="notify" disabled />
                    {r.protected && (
                      <span className="fm-meta">Platform administrator</span>
                    )}
                    {permitted
                      .filter((a) => inline.includes(a))
                      .map((a) => (
                        <Confirm
                          key={a}
                          kind={a}
                          target={r.email}
                          label={label(a)}
                        />
                      ))}
                  </form>
                </div>
                <details open={r.id === id || undefined} className="mt-1">
                  <summary className="fm-meta cursor-pointer">
                    Details, more actions &amp; history
                  </summary>
                  <div className="mt-3 grid gap-2 text-sm break-words">
                    <p className="fm-meta">
                      {date(r.created)} ·{" "}
                      {r.verified
                        ? "Verified email"
                        : "Verification not recorded"}
                      {r.expires ? " · Expires " + date(r.expires) : ""}
                    </p>
                    {Object.entries(r.details).map(
                      ([k, v]) =>
                        v && (
                          <p key={k}>
                            {k} · {v}
                          </p>
                        ),
                    )}
                    <form action={decide} className="grid gap-2">
                      <input type="hidden" name="entry" value={entry} />
                      <textarea
                        className={input}
                        aria-label="Question or private note"
                        placeholder={
                          permitted.includes("question")
                            ? "Question or private note"
                            : "Private note"
                        }
                        name="body"
                        maxLength={1000}
                      />
                      <div className="flex flex-wrap gap-2">
                        {permitted
                          .filter((a) => !inline.includes(a))
                          .map((a) =>
                            a === "note" ? (
                              <button
                                className="fm-btn"
                                key={a}
                                name="decision"
                                value="note"
                              >
                                Save private note
                              </button>
                            ) : (
                              <Confirm
                                key={a}
                                kind={a}
                                target={r.email}
                                label={label(a)}
                              />
                            ),
                          )}
                      </div>
                    </form>
                    {history
                      .filter((e) => e.request === r.id)
                      .map((e) => (
                        <p className="fm-meta" key={e.id}>
                          {date(e.created)} · {eventNames[e.kind] || e.kind} ·{" "}
                          {e.by_name} {e.body}
                        </p>
                      ))}
                  </div>
                </details>
              </article>
            );
          })}
        </div>
      </section>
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
    </FormPage>
  );
}
