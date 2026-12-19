import { stages, type AgentReceipt } from "@/lib/platform-health/agent";
import type { z } from "zod";
import { Activity, Gauge, Database, HardDrive, Server, ShieldCheck, Bell, RefreshCw } from "lucide-react";
import { Crumbs, FormPage, FormButton, FormButtonLink } from "@/components/form";
import { actions, incidentState, fresh, minute, type Report, type Sample } from "@/lib/platform-health/report";
import {
  mediaProblem,
  type delivery,
  type MediaReport,
  type rehearsal,
  type phoneStatus,
} from "@/lib/platform-health/evidence";
import {
  displayAge,
  providers,
  reserve,
  routes,
  type Allowance,
  type Capacity,
} from "@/lib/platform-health/subscriptions";
import { problemsAt, type Snapshot } from "@/lib/platform-backups/policy";
import { bytes, time, Trends } from "./trends";
import styles from "./health.module.css";

type Props = {
  report: Report | null;
  now: number;
  range?: string;
  result?: string;
  backup: Snapshot | null;
  media: MediaReport | null;
  watcher: z.infer<typeof delivery> | null;
  gmail: z.infer<typeof delivery> | null;
  drill: z.infer<typeof rehearsal> | null;
  ownerState: {
    agent?: AgentReceipt | null;
    allowance?: Allowance | null;
    google: boolean;
    sms: number;
    whatsapp: number;
    enabled: boolean;
    external: boolean;
    phone: boolean;
    smsLog: z.infer<typeof phoneStatus> | null;
    waLog: z.infer<typeof phoneStatus> | null;
  } | null;
  change: (form: FormData) => Promise<void>;
};
const names = {
  blue: "Blue",
  green: "Green",
  studio: "Studio worker",
  scraper: "Scraper",
  relay: "Viewing relay",
  "crm-blue": "CRM worker (blue)",
  "crm-green": "CRM worker (green)",
};
function age(at: number, now: number) {
  return now >= at ? Math.floor((now - at) / minute) + " min ago" : "clock mismatch";
}
function Metrics({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl>
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value ?? "Unknown"}</dd>
        </div>
      ))}
    </dl>
  );
}
function Host({ s }: { s: Sample }) {
  const h = s.host;
  return (
    <section className={styles.card}>
      <h2>
        <Server />
        Shared server
      </h2>
      {!h ? (
        <p>Host readings unavailable.</p>
      ) : (
        <>
          <Metrics
            items={[
              [
                "CPU · 1 min load",
                (h.cpu === null ? "Warming up" : h.cpu + "%") +
                  " · " +
                  h.load.toFixed(2) +
                  " / " +
                  h.cores +
                  " cores",
              ],
              ["Memory available", bytes(h.available) + " of " + bytes(h.memory)],
              ["Swap used", bytes(h.swapped) + " of " + bytes(h.swap)],
              ["Disk used", bytes(h.disk - h.free) + " of " + bytes(h.disk)],
              ["Free space", bytes(h.free)],
              ["Kernel memory kills", h.oom],
              ["Redis", s.redis ? "Responding" : "Unreachable"],
            ]}
          />
          <p>Disk warning below 8 GiB. Critical below 5 GiB. Keep extra space for restore drills.</p>
          <details>
            <summary>Pressure thresholds</summary>
            <p>
              Check two samples at 90% CPU or a load of 1.5 per core. Check available memory below 10%, swap at 80%
              or a process heap at 1,500 MiB.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
function DatabasePanel({ d }: { d: Sample["db"] }) {
  return (
    <section className={styles.card}>
      <h2>
        <Database />
        PostgreSQL
      </h2>
      {!d ? (
        <p>Connection or aggregate check failed. Check the local service and runtime receipt.</p>
      ) : (
        <>
          <Metrics
            items={[
              ["Connection check", d.latency + " ms"],
              ["Database size", bytes(d.bytes)],
              ["Client connections", d.connections + " / " + d.limit],
              ["Active · waiting · locks", d.active + " · " + d.waiting + " · " + d.locks],
              ["Running over 5 s", d.slow],
              ["Transactions · blocks read", (d.transactions ?? "—") + " · " + (d.reads ?? "—")],
            ]}
          />
          <details>
            <summary>Slow and repeated reads</summary>
            <p>Check connections at 80% capacity. Review lock waits and queries running over 5 seconds.</p>
            <p>Activity covers the app role. Totals cover the database. Changes use the previous sample.</p>
            {d.reset && <p>Statistics reset. A new baseline has started.</p>}
            {!d.statements ? (
              <p>Statement statistics unavailable. Check extension access.</p>
            ) : d.baseline ? (
              <p>Collecting a baseline.</p>
            ) : d.statements.length ? (
              d.statements.map((v) => (
                <p key={v.id}>
                  <b>{v.id}</b> · {v.calls} calls · {v.ms} ms mean · {v.blocks} blocks read · {v.rows} rows
                </p>
              ))
            ) : (
              <p>No qualifying changes among the sampled statements.</p>
            )}
            <p>
              Review repeated reads and query plans before adding a cache. Fingerprints exclude SQL and arguments.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
function forwardCounts(p: Pick<Report["activity"][number], "forwardLoops" | "forwardBusy" | "forwardTimeouts">) {
  if (!p.forwardLoops && !p.forwardBusy && !p.forwardTimeouts) return null;
  return `Server Actions · ${p.forwardLoops ?? 0} repeat forwards blocked · ${p.forwardBusy ?? 0} refused at capacity · ${p.forwardTimeouts ?? 0} header timeouts`;
}

function Services({ s, events }: { s: Sample; events: Report["activity"] }) {
  return (
    <section className={styles.card}>
      <h2>
        <Activity />
        Applications and workers
      </h2>
      <p>
        {s.release
          ? "Release " + s.release.revision + " · " + time(s.release.at) + " UTC"
          : "Serving release unknown"}{" "}
        · Request errors · Estio {s.estioErrors} · Substo {s.substoErrors}
      </p>
      {!s.services ? (
        <p>PM2 status unavailable.</p>
      ) : (
        s.services.map((p) => {
          const web = p.role === "blue" || p.role === "green";
          const state = p.phase ? " · " + p.phase : web && s.release?.slot === p.role ? " · serving" : "";
          return (
            <details key={p.role}>
              <summary>
                {names[p.role]}
                {state} · {p.online ? "Online" : "Offline"}
                {p.queueState && " · queues " + p.queueState}
                {p.crashes ? " · " + p.crashes + " restarts" : p.planned ? " · release restart" : ""}
              </summary>
              <p>
                Started {time(p.since)} UTC · PM2 restarts {p.restarts} · Unexpected {p.crashes} · Errors{" "}
                {p.errors} · Heap failures {p.exhausted}
              </p>
              {p.heap !== null && (
                <p>
                  Heap {p.heap} MiB · Peak sample {p.peak} MiB · Resident memory {p.rss} MiB · Event loop p99{" "}
                  {p.lag} ms
                  {p.pid && " · Last PID " + p.pid}
                  {p.peakPid && " · Peak PID " + p.peakPid}
                  {p.limit && " · Peak process heap limit " + p.limit + " MiB"}
                  {p.gcMs !== undefined && " · " + p.gcCount + " garbage collections in " + p.gcMs + " ms"}
                </p>
              )}
              {forwardCounts(p) && <p>{forwardCounts(p)}</p>}
              {p.work?.length ? (
                <>
                  <p>Heap samples cover the whole process while each workload ran. Workloads can overlap.</p>
                  {p.work.map((w) => (
                    <p key={w.name}>
                      {w.name} · {w.started} started · {w.active} active at last sample · Peak {w.peak} MiB
                    </p>
                  ))}
                </>
              ) : null}
              {p.incomplete && <p>Partial log coverage for this interval.</p>}
            </details>
          );
        })
      )}
      {events.length > 0 && (
        <details>
          <summary>Recent restarts and error signals</summary>
          {events.slice(0, 20).map((e) => (
            <p key={e.at + e.role}>
              {time(e.at)} · {names[e.role]}
              {e.phase && " · " + e.phase} · {e.revision ?? "Unknown release"} ·{" "}
              {e.planned ? "Release restart" : e.crashes + " unexpected restarts"} · {e.errors} errors ·{" "}
              {forwardCounts(e) && <span>{forwardCounts(e)} · </span>}
              {e.work?.map((w) => (
                <span key={w.name}>
                  {w.name} · {w.started} started · Process peak {w.peak} MiB ·{" "}
                </span>
              ))}
              {e.exitCode !== undefined && "PM2 exit code " + e.exitCode + " · "}
              {e.exhausted} heap failures{e.peak !== null ? " · Peak sample " + e.peak + " MiB" : ""}
            </p>
          ))}
        </details>
      )}
      {s.truncated && <p>Log counts can be incomplete after startup, rotation or a burst of errors.</p>}
    </section>
  );
}
function Storage({ media, backup, now }: Props) {
  const current = media?.current ?? media?.last;
  return (
    <section className={styles.card}>
      <h2>
        <HardDrive />
        Storage and media
      </h2>
      <p>
        {backup && !problemsAt(backup, now).some((k) => ["storage", "monitor"].includes(k))
          ? backup.total + " scheduled database archives · " + bytes(backup.stored)
          : "Archive inventory unavailable"}
      </p>
      <p>
        Studio R2 · {mediaProblem(media, now) ? "Check needed" : "Sampling"} · Last pass {time(current?.at)} UTC
      </p>
      {current &&
        (["estio", "substo"] as const).map((key) => {
          const source = current[key].source;
          return (
            <details key={key}>
              <summary>
                {key === "estio" ? "Estio" : "Substo"} · {source.found} of {source.checked} checked files found
              </summary>
              {[current, media?.current ? media.last : null].map((s, i) =>
                s ? (
                  <div key={i}>
                    <b>
                      {i || !media?.current ? "Last complete pass" : "In progress"} · {time(s.start)} –{" "}
                      {time(s.at)}
                    </b>
                    {(["source", "copy"] as const).map((k) => {
                      const c = s[key][k];
                      return k === "copy" && !s.mirror ? null : (
                        <p key={k}>
                          {k === "source" ? "Source" : "Separate copy"} · {bytes(c.bytes)} · {c.checked} checked ·{" "}
                          {c.missing} missing · {c.errors} unknown · {c.mismatch} mismatches · {c.verified} SHA-256
                          samples matched · {time(c.verifiedAt)}
                        </p>
                      );
                    })}
                  </div>
                ) : null,
              )}
            </details>
          );
        })}
      {!current?.mirror && <p>Independent media copies and restore samples are unverified.</p>}
      <p>
        Each pass checks referenced Studio files. Totals exclude unreferenced files, CRM images and messaging
        attachments.
      </p>
    </section>
  );
}
function Recovery({ backup: b, drill: r, now }: Props) {
  return (
    <section className={styles.card}>
      <h2>
        <ShieldCheck />
        Recovery · incomplete
      </h2>
      <Metrics
        items={[
          ["R2 encrypted read-back", time(b?.latest?.verifiedAt)],
          ["Mac check-in", time(b?.macAt)],
          ["Staging restore", time(b?.drill?.at)],
          ["Latest independent verification", time(r?.at)],
        ]}
      />
      {b?.drill && (
        <p>
          {b.drill.tables} tables · {b.drill.migrations} migrations · {b.drill.media} media references.{" "}
          {problemsAt(b, now).includes("drill") ? "Drill overdue or failed." : ""}
        </p>
      )}
      {r ? (
        <p>
          Archive {r.stage} in {Math.ceil(r.elapsed / 1000)} s. Snapshot age at start {Math.ceil(r.age / minute)}{" "}
          min. Configuration {r.config ? "present" : "incomplete"}.
        </p>
      ) : (
        <p>Independent decryption of the current archive has no confirmed result.</p>
      )}
      <p>
        {b && !problemsAt(b, now).includes("monitor") && b.journalActive === false
          ? "Erasure journal inactive. Keep the primary available for verification."
          : "Verify the erasure journal and current primary."}{" "}
        Keep restored data isolated.
      </p>
      <details>
        <summary>Replacement host checklist</summary>
        <ol>
          <li>Fence workers, cron, mail and webhooks. Preserve the primary and the last confirmed write time.</li>
          <li>
            Recover the owner key off host. Verify the encrypted receipt, hashes and both schemas on a private
            socket.
          </li>
          <li>
            Verify erasure evidence, runtime grants, KMS access, both Clerk realms and independent media samples.
          </li>
          <li>
            Measure recovery time and reconcile lost writes. Targets are 4 hours and a 12-hour backup interval.
          </li>
        </ol>
        <p>
          Replacement infrastructure, key escrow, sign-in, media recovery and actual loss remain unverified. Never
          publish a drill.
        </p>
      </details>
    </section>
  );
}
const responses = new Map([
  ["enable", "Gmail alerts enabled. Use a test to verify delivery."],
  ["disable", "Gmail alerts disabled."],
  ["test", "Test requested. The next check applies incident priority and rate limits."],
  ["failure", "Could not save your request. Check the monitor."],
]);
const modelNames = {
  "gpt-6.2-sol": "GPT-6.2 Sol",
  "gpt-6.3-astra": "GPT-6.3 Astra",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "claude-opus-5-5": "Claude Opus 5.5",
};
function preferredModel(sample: Allowance, level: "medium" | "hard") {
  const best = routes(sample, level)[0];
  return best ? modelNames[best.model] + " · High" : "Main agent only";
}

function Subscriptions({ sample, now }: { sample: Allowance | null; now: number }) {
  const percent = (n?: number) => (n === undefined ? "Unknown" : Number(n.toFixed(2)) + "%");
  return (
    <section id="subscriptions" className={styles.card}>
      <h2>
        <Gauge />
        AI subscriptions · remaining
      </h2>
      {!sample ? (
        <p>Waiting for the first Mac reading. Check the incident monitor and both subscription logins.</p>
      ) : !fresh(sample.at, now, displayAge) ? (
        <p>Reading out of date · {time(sample.at)} UTC. Check that the signed-in Mac is awake.</p>
      ) : (
        <>
          <p>
            Mac check · {time(sample.at)} UTC · {age(sample.at, now)}
          </p>
          <div className={styles.columns}>
            {providers.map((provider) => {
              const values: Capacity = sample[provider];
              const models = provider === "codex" ? (["astra", "sol"] as const) : (["opus", "sonnet"] as const);
              return (
                <div key={provider}>
                  <b>{provider === "codex" ? "OpenAI Codex" : "Claude Code"}</b>
                  <Metrics
                    items={[
                      ["Session", percent(values.session)],
                      ["Daily", percent(values.daily)],
                      ["Weekly", percent(values.weekly)],
                      ...models.flatMap((k): [string, string][] =>
                        values[k] === undefined ? [] : [[k[0].toUpperCase() + k.slice(1), percent(values[k])]],
                      ),
                    ]}
                  />
                  {values.session == null && values.daily == null && values.weekly == null && (
                    <p>Check this subscription’s sign-in on the Mac.</p>
                  )}
                </div>
              );
            })}
          </div>
          <details>
            <summary>Incident model preferences</summary>
            <Metrics
              items={[
                ["Standard", preferredModel(sample, "medium")],
                ["Complex", preferredModel(sample, "hard")],
              ]}
            />
            <p>
              These preferences use the last sample. T3 checks model availability for each new incident. The model
              with the most allowance left across its reported limits ranks first. A limit of {reserve}% or less
              excludes it.
            </p>
          </details>
          <p>Unknown means the provider did not report a usable limit. A session can cover five hours.</p>
        </>
      )}
    </section>
  );
}

function AgentStatus({ agent, now }: { agent: AgentReceipt | null; now: number }) {
  if (!agent || !fresh(agent.at, now, 30 * minute))
    return <p>T3 investigations · No recent Mac check-in. Check the watcher and thread binding.</p>;
  return (
    <details>
      <summary>T3 investigations · {stages[agent.stage]}</summary>
      <Metrics
        items={[
          ["Mac check (UTC)", time(agent.at)],
          ["Incident sample", time(agent.incident)],
          ["T3 accepted", time(agent.accepted)],
          ["Observed running", time(agent.started)],
          ["Reply confirmed", time(agent.completed)],
          ["Latest research report", time(agent.lastReport)],
        ]}
      />
      <p>
        The main thread coordinates. A separate read-only research agent investigates. The Mac can miss short runs
        between checks.
      </p>
      {agent.stage === "reused" && (
        <p>Open the incident thread in T3 for the previous findings and any outstanding recommendation.</p>
      )}
      {agent.stage === "uncertain" && (
        <p>Inspect the incident thread before retrying. The watcher will not repeat an uncertain submission.</p>
      )}
    </details>
  );
}
const stepLabels = {
  start: "Deployment started",
  web: "Web started",
  paused: "Candidate CRM paused",
  studio: "Studio ready",
  switch: "Switch started",
  bothPaused: "CRM pause checks passed",
  published: "Release published",
  removed: "Previous CRM stopped",
  active: "Serving CRM active",
  scraper: "Scraper started",
  relay: "Viewing relay started",
  saved: "PM2 state saved",
  drained: "Previous web retired",
  aborted: "Deployment aborted",
};
function Timeline({ s }: { s: Sample }) {
  const r = s.rollout;
  if (!r) return <p>Deployment timeline unavailable.</p>;
  const steps = Object.entries(r.steps).sort((a, b) => a[1]! - b[1]!);
  return (
    <details>
      <summary>
        Deployment · {r.slot} · {r.steps.drained ? r.passes + "/2 healthy samples" : "Handoff pending"}
      </summary>
      <p>
        Release {r.revision} · First verified {time(r.verifiedAt)} · All times UTC
      </p>
      <Metrics items={steps.map(([key, value]) => [stepLabels[key as keyof typeof stepLabels], time(value)])} />
      {r.passes !== 2 && (
        <p>
          Wait for the previous slot to retire and two consecutive healthy five-minute samples before the next
          release.
        </p>
      )}
    </details>
  );
}
function Alerts({ report, ownerState: o, watcher, gmail, now, change, result }: Props) {
  const d = o?.external ? watcher : gmail;
  return (
    <section id="alerts" className={styles.card}>
      <h2>
        <Bell />
        Owner alerts
      </h2>
      {o?.agent !== undefined && <AgentStatus agent={o.agent} now={now} />}
      {result && responses.has(result) && <p role="status">{responses.get(result)}</p>}
      <p>
        Estio admin inbox ·{" "}
        {!report
          ? "No evidence"
          : report.notifyFailed
            ? "Delivery unavailable"
            : "Last alert " + time(report?.delivered)}
        . The Mac fallback needs an awake, signed-in Mac.
      </p>
      <p>
        {o?.external && fresh(watcher?.at, now, 15 * minute)
          ? "Independent watcher reported " + time(watcher?.at) + " UTC."
          : "Independent coverage unavailable. Host or database loss can prevent email."}
      </p>
      {!o ? (
        <p>Owner settings unavailable. Check the sole Estio platform administrator.</p>
      ) : (
        <>
          <p>
            Gmail ·{" "}
            {o.external
              ? "Independent watcher"
              : !o.google
                ? "Connect the administrator’s Google account"
                : o.enabled
                  ? "Enabled"
                  : "Off"}{" "}
            · Last accepted {d?.lastKind ?? ""} {time(d?.lastAccepted)}
          </p>
          {o.enabled && !o.external && !fresh(d?.at, now) && (
            <p>Gmail monitor unavailable or waiting for the next check.</p>
          )}
          {d?.failed && (
            <p>Delivery failed. Verify the connected mailbox matches the administrator. Attempts {d.attempts}.</p>
          )}
          {d?.retry && <p>Next eligible attempt {time(d.retry)} UTC.</p>}
          {!o.external && (
            <div className={styles.row}>
              {!o.google && (
                <FormButtonLink size="sm" href="/settings/integrations/google">
                  Google settings
                </FormButtonLink>
              )}
              <form action={change}>
                {(o.google || o.enabled) && (
                  <FormButton type="submit" size="sm" name="choice" value={o.enabled ? "disable" : "enable"}>
                    {o.enabled ? "Disable" : "Enable"} Gmail alerts
                  </FormButton>
                )}
                {o.enabled && o.google && (
                  <FormButton type="submit" size="sm" name="choice" value="test">
                    Send me a test
                  </FormButton>
                )}
              </form>
            </div>
          )}
          <p>
            Only the matching administrator mailbox can send and receive alerts. Gmail acceptance does not confirm
            inbox receipt.
          </p>
          <p>
            Estio workspaces · {o.sms} linked SMS devices online · {o.whatsapp} WhatsApp sessions ready.{" "}
            {!o.phone ? "Phone delivery is off." : "Phone reminders require a pinned owner and workspace."}
          </p>
          {o.phone &&
            [o.smsLog, o.waLog].map((v, i) =>
              v ? (
                <p key={i}>
                  {i ? "WhatsApp" : "SMS"} · {v.pending ? "Check before retrying" : i ? "Submitted" : "Queued"} ·{" "}
                  {time(v.at)}
                </p>
              ) : null,
            )}
          <div className={styles.row}>
            <FormButtonLink size="sm" href="/settings/integrations/sms-relay">
              SMS devices
            </FormButtonLink>
            <FormButtonLink size="sm" href="/settings/integrations/whatsapp">
              WhatsApp settings
            </FormButtonLink>
          </div>
        </>
      )}
    </section>
  );
}
export function Health(props: Props) {
  const { report: r, now, range } = props;
  const allowance = props.ownerState?.allowance;
  const s = r?.latest,
    active = r?.events.filter((e) => !e.end) ?? [],
    live = fresh(s?.at, now);
  return (
    <FormPage width="page" className={styles.page}>
      <Crumbs items={[{ label: "Platform", href: "/admin/platform" }, { label: "System Health" }]} />
      <header className="fm-page-head">
        <div>
          <h1 className="fm-title fm-title--compact">System Health</h1>
          <p>Estio and Substo · All times UTC</p>
        </div>
        <div className={styles.row}>
          <FormButtonLink href="/admin/platform/backups">Backups &amp; recovery</FormButtonLink>
          <FormButtonLink href="/admin/platform/health" icon={<RefreshCw size={15} />}>
            Refresh
          </FormButtonLink>
        </div>
      </header>
      <section className={styles.hero}>
        <div>
          <h2>
            {!s
              ? "No report available"
              : !live
                ? "Report out of date"
                : active.length
                  ? active.length === 1
                    ? "One check needs attention"
                    : active.length + " checks need attention"
                  : "Live checks passing"}
          </h2>
          <p>{s ? time(s.at) + " · " + age(s.at, now) : "Waiting for the first valid sample."}</p>
        </div>
        {(["estio", "substo"] as const).map((key) => (
          <div key={key}>
            <b>{key === "estio" ? "Estio" : "Substo"}</b>
            <p>{!live ? "Unknown" : s?.[key] ? "Responding" : "Probe failed"}</p>
          </div>
        ))}
      </section>
      {(!live || active.length > 0) && (
        <section className={styles.notice} aria-label="Needs attention">
          {!live && <b>Check the five-minute collector and cron. Treat previous readings as historical.</b>}
          {active.map((e) => (
            <p key={e.key}>
              {actions[e.key]} · Since {time(e.start)}
            </p>
          ))}
        </section>
      )}
      <div className={styles.row}>
        {s && <a href="#history">Incidents</a>}
        <a href="#storage">Storage and recovery</a>
        {allowance !== undefined && <a href="#subscriptions">AI subscriptions</a>}
        <a href="#alerts">Alerts</a>
      </div>
      {s && r && (
        <>
          <Trends points={r.points} now={now} range={range} />
          <div className={styles.columns}>
            <Host s={s} />
            <DatabasePanel d={s.db} />
          </div>
          <div className={styles.columns}>
            <Services s={s} events={r.activity} />
            <section id="history" className={styles.card}>
              <h2>Incidents</h2>
              <Timeline s={s} />
              {r.events.length ? (
                r.events.slice(0, 12).map((e) => (
                  <div key={e.key + e.start}>
                    <b>
                      {incidentState(e)} · {time(e.start)} → {e.end ? time(e.end) : "Open"}
                    </b>
                    <p>
                      {actions[e.key]} · {e.revision ?? "Unknown release"}
                    </p>
                    {e.prior && (
                      <p>
                        Same check at {time(e.prior.start)} on {e.prior.revision ?? "an unknown release"}.
                      </p>
                    )}
                    {e.owners && (
                      <p>
                        CRM at onset · blue {e.owners.blue} · green {e.owners.green}
                      </p>
                    )}
                    {e.fatalAt && <p>Heap exhaustion at {time(e.fatalAt)}</p>}
                    {e.dualAt && <p>Both CRM workers active at {time(e.dualAt)}</p>}
                    <p>
                      {e.verified
                        ? "Verified on " + e.verified.revision + " at " + time(e.verified.at)
                        : e.end
                          ? "Service recovered. Cause unresolved."
                          : "Investigation reference " + e.key + "-" + e.start}
                    </p>
                  </div>
                ))
              ) : (
                <p>No recorded incidents in the available samples.</p>
              )}
              <p>Up to 12 recent incidents · 7 days retained · Sample took {r.duration} ms</p>
            </section>
          </div>
        </>
      )}
      <div id="storage" className={styles.columns}>
        <Storage {...props} />
        <Recovery {...props} />
      </div>
      {allowance !== undefined && <Subscriptions sample={allowance} now={now} />}
      <Alerts {...props} />
    </FormPage>
  );
}
