import { teamChoices } from "@/lib/access/team-review";
import { progress, summary, funnel } from "@/lib/access/reporting";
import { Filters } from "./filters";
import { Confirm } from "./confirm";
import db from "@/lib/db";
import { getPlatformAdminContext } from "@/lib/auth/platform-access";
import { notFound } from "next/navigation";
import { Crumbs, FormPage } from "@/components/form";
import { actions, choices, statusNames, eventNames, states } from "@/lib/access/policy";
import type { Entry } from "@/lib/access/store";
import { ready } from "@/lib/access/mail";
import { decide, invite } from "./actions";
const input = "rounded-md border bg-transparent px-3 py-2 min-w-0";
const date = (d: Date) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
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
  const [rows, counts, events, failures, cohorts, totals, exceptions] = await Promise.all([
    db.$queryRaw<
      (Entry & { protected: boolean })[]
    >`select r.*,exists(select 1 from "User" u where u."clerkId"=r.subject and u."authRealm"::text=r.realm and u."platformRole"='PLATFORM_ADMIN') as protected from access_request r where (${realm}='' or realm=${realm}) and (${state}='' or state=${state}) and (${id}='' or id::text=${id}) and concat(name,' ',email) ilike ${"%" + q + "%"} order by (state='pending') desc,changed desc,id limit 51 offset ${offset}`,
    db.$queryRaw<
      { state: string; n: number }[]
    >`select state,count(*)::int n from access_request where (${realm}='' or realm=${realm}) group by state`,
    db.$queryRaw<
      (History & { email: string })[]
    >`select e.*,r.email from access_event e left join access_request r on r.id=e.request where e.kind<>'note' and (${realm}='' or e.realm=${realm}) order by e.created desc limit 20`,
    db.$queryRaw<
      { n: number }[]
    >`select count(*)::int n from access_delivery d join access_event e on e.id=d.event
      where sent is null and suppressed is null and failed_at is not null and (${realm}='' or e.realm=${realm})`,
    summary(realm),
    funnel(realm),
    db.$queryRaw<{ id: string; realm: string; kind: string }[]>`
      select r.id,r.realm,case when problem then 'Delivery failed' when setup then 'Setup incomplete'
        when reply then 'Applicant replied' else 'Verified request' end kind
      from access_request r cross join lateral (select
        exists(select from access_event e join access_delivery d on d.event=e.id where e.request=r.id and d.failed_at is not null
          and d.sent is null and d.suppressed is null) problem,
        exists(select from access_event e where e.request=r.id and e.kind='setup_failed' and e.created>=r.changed) setup,
        exists(select from access_event e where e.request=r.id and e.kind='reply' and e.created=r.changed) reply) flags
      where (${realm}='' or realm=${realm}) and (problem or setup or (state='pending' and verified))
      order by problem desc,setup desc,reply desc,r.changed limit 6`,
  ]);
  const [results, teams] = await Promise.all([
    progress(rows.map((r) => r.id)),
    Promise.all(
      rows.map((r) =>
        !r.subject && actions(r.state, false).includes("invited")
          ? teamChoices(r.realm, r.email)
          : [],
      ),
    ),
  ]);
  const history = await db.$queryRaw<
    History[]
  >`select e.*,coalesce(u.email,e.actor) as by_name from access_event e left join "User" u on u.id=e.actor where request::text=any(${rows.map((r) => r.id)}::text[]) order by e.created desc`;
  const link = (start: number) =>
    "?" + new URLSearchParams({ realm, state, q, start: String(start) });
  return (
    <FormPage width="page" className="space-y-5">
      <Crumbs
        items={[
          {
            label: "Platform",
            href:
              realm === "estio" || realm === "substo"
                ? "/platform?edition=" + realm
                : "/platform",
          },
          { label: "Access requests" },
        ]}
      />
      <header className="fm-page-head">
        <h1 className="fm-title fm-title--compact">Access requests</h1>
        <div className="fm-set-actions">
          <a
            className="fm-btn"
            href={"/platform/access/billing?app=" + (realm === "substo" ? "substo" : "estio")}
          >
            Billing sandbox
          </a>
          <a
            className="fm-btn"
            href={"/platform/access/launch?app=" + (realm === "substo" ? "substo" : "estio")}
          >
            Launch settings
          </a>
          <details>
            <summary className="fm-btn fm-btn--primary cursor-pointer">Invite someone</summary>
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
              <input name="email" type="email" aria-label="Email" required className={input} />
              <Confirm kind="invite" target="new owner" label="Send invitation" />
            </form>
          </details>
        </div>
      </header>
      {!ready() && (
        <p role="alert">
          Email is not configured. Verification and notification delivery need attention.
        </p>
      )}
      {failures[0].n > 0 && (
        <p role="alert">
          {failures[0].n} delivery attempts failed. The scheduler retries automatically.
        </p>
      )}
      {exceptions.length > 0 && !q && !state && !id && (
        <nav aria-label="Needs attention" className="flex flex-wrap gap-2">
          {exceptions.map((e, i) => (
            <a key={e.id} className="fm-btn" href={"?realm=" + e.realm + "&id=" + e.id}>
              {i + 1} · {e.realm} · {e.kind}
            </a>
          ))}
        </nav>
      )}
      <Filters>
        <input
          className={input}
          name="q"
          defaultValue={q}
          aria-label="Name or email"
          placeholder="Name or email"
        />
        <select className={input} name="realm" aria-label="Application" defaultValue={realm}>
          <option value="">Both apps</option>
          <option value="estio">Estio</option>
          <option value="substo">Substo</option>
        </select>
        <select className={input} name="state" aria-label="Status" defaultValue={state}>
          <option value="">All statuses</option>
          {states.map((s) => (
            <option key={s} value={s}>
              {statusNames[s]} ({counts.find((c) => c.state === s)?.n ?? 0})
            </option>
          ))}
        </select>
        <button className="fm-btn">Search</button>
        <a className="fm-btn" href="/platform/access">
          Clear
        </a>
      </Filters>
      <section
        className="group fm-set-card !p-0 overflow-hidden"
        aria-label="Accounts and requests"
      >
        <form id="bulk" action={decide} className="hidden group-has-[:checked]:block p-3">
          <Confirm kind="invited" label="Approve selected requests" target="selection" />
        </form>
        {!rows.length && (
          <p className="fm-meta p-4">
            {q || realm || id || state
              ? "No matching accounts or requests."
              : "No requests yet. Verified requests will appear here."}
          </p>
        )}
        <div className="divide-y">
          {rows.slice(0, 50).map((r, index) => {
            const result = results.find((item) => item.id === r.id);
            const invitations = teams[index];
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
                    {!linked &&
                      !invitations.length &&
                      r.intent !== "team" &&
                      ["pending", "waitlisted"].includes(r.state) && (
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
                      {r.name && <div className="fm-meta break-all">{r.email}</div>}
                    </div>
                  </div>
                  <span className="fm-meta">{r.realm === "estio" ? "Estio" : "Substo"}</span>
                  <div>
                    <span className={r.state === "active" ? "fm-tag fm-tag--ok" : "fm-tag"}>
                      {statusNames[r.state]}
                    </span>
                    {r.intent && (
                      <p className="fm-meta">{r.intent === "team" ? "Teammate" : "Owner"}</p>
                    )}
                    {result?.reply && <p className="fm-meta">New reply</p>}
                    {result?.failed && <p role="alert">Delivery failed · retry pending</p>}
                    {result?.setup && <p role="alert">Setup incomplete</p>}
                    {r.state === "active" && !r.protected && (
                      <p className="fm-meta">
                        {!result?.membership
                          ? "No current business access"
                          : result.opened_at
                            ? "Business opened"
                            : r.intent
                              ? "Awaiting first visit"
                              : "Member"}
                        {result?.first_result_at ? " · First result saved" : ""}
                      </p>
                    )}
                  </div>
                  <form action={decide} className="flex flex-wrap gap-2 lg:justify-end">
                    <input type="hidden" name="entry" value={entry} />
                    <input type="hidden" name="notify" disabled />
                    {r.protected && <span className="fm-meta">Platform administrator</span>}
                    {permitted
                      .filter(
                        (a) =>
                          inline.includes(a) &&
                          !(a === "invited" && (invitations.length || r.intent === "team")),
                      )
                      .map((a) => (
                        <Confirm key={a} kind={a} target={r.email} label={label(a)} />
                      ))}
                  </form>
                </div>
                {invitations.map((team) => (
                  <form
                    key={team.id}
                    action={decide}
                    className="mt-2 flex flex-wrap items-center gap-2"
                  >
                    <input type="hidden" name="entry" value={entry} />
                    <input type="hidden" name="teamId" value={team.id} />
                    <span className="text-sm break-all">
                      {team.name} · {team.role}
                    </span>
                    <Confirm
                      kind="invited"
                      target={r.email + " to join " + team.name + " as " + team.role}
                      label="Approve team invitation"
                    />
                  </form>
                ))}
                {r.intent === "team" && !r.subject && !invitations.length && (
                  <p>Review the team invitation. A current invitation is required.</p>
                )}
                <details open={r.id === id || undefined} className="mt-1">
                  <summary className="fm-meta cursor-pointer">
                    Details, more actions &amp; history
                  </summary>
                  <div className="mt-3 grid gap-2 text-sm break-words">
                    <p className="fm-meta">
                      {date(r.created)} ·{" "}
                      {r.verified ? "Verified email" : "Verification not recorded"}
                      {r.expires ? " · Expires " + date(r.expires) : ""}
                    </p>
                    {result?.accepted && (
                      <p>Provider accepted the message. Inbox delivery is unconfirmed.</p>
                    )}
                    {r.approved_at && <p>Approved {date(r.approved_at)}</p>}
                    {result?.opened_at && <p>First visit {date(result.opened_at)}</p>}
                    {result?.first_result_at && (
                      <p>First result {date(result.first_result_at)}</p>
                    )}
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
                              <button className="fm-btn" key={a} name="decision" value="note">
                                Save private note
                              </button>
                            ) : (
                              <Confirm key={a} kind={a} target={r.email} label={label(a)} />
                            ),
                          )}
                      </div>
                    </form>
                    {history
                      .filter((e) => e.request === r.id)
                      .map((e) => (
                        <p className="fm-meta" key={e.id}>
                          {date(e.created)} · {eventNames[e.kind] || e.kind} · {e.by_name}{" "}
                          {e.body}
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
        <summary>Conversion, first results and return visits</summary>
        <div className="grid gap-3 mt-3 text-sm">
          {totals.map((t) => (
            <section key={t.realm}>
              <h2 className="font-semibold">{t.realm === "estio" ? "Estio" : "Substo"}</h2>
              <p>
                Last 30 UTC days · {t.starts} signup codes sent · {t.verified} used ·{" "}
                {Math.max(0, t.starts - t.verified)} unused so far · {t.requests} new
                applications · {t.referred} with referral
              </p>
              <p>
                Mean time to first review ·{" "}
                {t.hours === null
                  ? "No decisions"
                  : t.hours + " h across " + t.decisions + " requests"}{" "}
                · {t.missing} active accounts without business access
              </p>
              {cohorts
                .filter((c) => c.realm === t.realm)
                .map((c) => (
                  <div key={c.intent} className="mt-2">
                    <strong>{c.intent === "owner" ? "New owners" : "Teammates"}</strong>
                    <p>
                      {c.approved} approved · {c.unclaimed} unclaimed · {c.opened} opened ·{" "}
                      {c.saved} saved work
                    </p>
                    <p>
                      Saved within seven days of approval ·{" "}
                      {c.eligible
                        ? Math.round((c.activated * 100) / c.eligible) +
                          "% (" +
                          c.activated +
                          "/" +
                          c.eligible +
                          ")"
                        : "No mature cohort"}
                    </p>
                    <p>
                      Returned in week two ·{" "}
                      {c.observed ? c.returned + " of " + c.observed : "No mature cohort"}
                    </p>
                  </div>
                ))}
            </section>
          ))}
          <p className="fm-meta">
            Resends can increase the email count. First results count a dated contact follow-up
            or a new Studio piece. Return visits count activity seven to fourteen days after
            opening the business. Only fully observed periods count. Older accounts without a
            recorded approval are excluded.
          </p>
        </div>
      </details>
    </FormPage>
  );
}
