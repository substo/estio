import { Bell, ChevronDown, DatabaseBackup, HardDrive, History, Laptop, RefreshCw, ShieldCheck } from "lucide-react";
import { Crumbs, FormPage } from "@/components/form";
import { FormButton, FormButtonLink } from "@/components/form/button";
import { hour, fresh, issueText, nextRun, path, problemsAt, type Snapshot } from "@/lib/platform-backups/policy";
import { allowed } from "@/lib/platform-backups/state";
import styles from "./backups.module.css";

const feedback = new Map([
  ["queued","Backup requested. The server checks for requests every five minutes."],
  ["busy","Could not queue a backup. Refresh the checks and review the schedule."],
  ["sent","Test sent to your Estio notification centre."],
  ["recent","A test was already sent in this ten-minute window."],
  ["nomember","You need an Estio Location membership to receive in-app notifications."],
]);
function time(value?:string|null) {
  return value ? new Date(value).toLocaleString("en-GB",{timeZone:"UTC",day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}) : "No report";
}
function bytes(n:number) {
  return n>=1024**3 ? (n/1024**3).toFixed(1)+" GiB" : (n/1024**2).toFixed(1)+" MiB";
}
function Badge({ok,yes,no}:{ok:boolean;yes:string;no:string}) {
  return <span className={ok?styles.ok:styles.warn}>{ok?yes:no}</span>;
}
type Props = { data:Snapshot|null; now:number; pending:string|null; attempted?:string|null; running:string|null; result?:string;
  queue:()=>Promise<void>; testAlert:()=>Promise<void> };

export function Backups({data:s,now,pending,running,attempted,result,queue,testAlert}:Props) {
  const issues=problemsAt(s,now,running||pending);
  const recent=s?.latest;
  const good=!!recent && !issues.some(k=>["late","missing","failed","monitor","storage"].includes(k));
  const canRun=!pending && !running && !fresh(attempted,now,hour) && allowed(s,now);
  const mirrored=!!recent && !!s.macAt && s.macAt>=recent.verifiedAt && !issues.some(k=>["mac","mirror","monitor","storage"].includes(k));
  return <FormPage width="page" className={styles.page}>
    <Crumbs items={[{label:"Platform",href:"/admin/platform"},{label:"Backups & recovery"}]}/>
    <header className="fm-page-head">
      <div><h1 className="fm-title fm-title--compact">Backups &amp; recovery</h1>
        <p className="fm-meta">Estio and Substo share one PostgreSQL database. All times are UTC.</p></div>
      <div className="flex gap-2 flex-wrap">
        <FormButtonLink href="/admin/platform/health">System Health</FormButtonLink>
        <FormButtonLink href={path} icon={<RefreshCw size={15}/>}>Refresh</FormButtonLink>
        <form action={queue}><FormButton type="submit" variant="primary" disabled={!canRun} icon={<DatabaseBackup size={16}/>}>
          {running?"Backing up…":pending?"Backup queued":"Back up now"}</FormButton></form>
      </div>
    </header>
    {result && feedback.has(result) && <p className={styles.notice} role="status">{feedback.get(result)}</p>}
    <section className={styles.summary} aria-label="Database backup">
      <div><div className={styles.row}><h2>Latest backup</h2><Badge ok={good} yes="Verified in R2" no="Check needed"/></div>
        <strong>{recent?time(recent.verifiedAt):"Awaiting verification"}</strong>
        <p>{recent?bytes(recent.bytes)+" encrypted · SHA-256 checked after upload":"No verified receipt available."}</p>
      </div>
      <div><h2>Next scheduled run</h2><strong>{s?.schedule?time(nextRun(now)):"Unconfirmed"}</strong>
        <p>Daily at 02:17 and 14:17. Extra backups are limited to one per hour.</p></div>
    </section>
    {issues.length>0 && <section aria-label="Attention needed" className={styles.notice}>
      <h2>Needs attention</h2><ul>{issues.map(i=><li key={i}>{issueText[i]}</li>)}</ul>
    </section>}
    <div className={styles.columns}>
      <section className={styles.panel}>
        <div className={styles.row}><h2><History size={17}/> Backup history</h2><span>{s?.total??0} in R2</span></div>
        {s?.recent.length ? <table>
          <caption className="sr-only">Latest scheduled archives in R2, including requested runs</caption>
          <thead><tr><th>Uploaded</th><th>Size</th><th>Copy</th></tr></thead>
          <tbody>{s.recent.map((o,i)=><tr key={i}><td>{time(o.at)}</td><td>{bytes(o.bytes)}</td><td>R2</td></tr>)}</tbody>
        </table> : <p>No inventory available. The next check will look for encrypted backups in R2.</p>}
        <p>Up to 12 recent uploads. Only the latest receipt determines backup health.</p>
        <details><summary>Retention policy <ChevronDown size={16}/></summary>
          <p>Keep all copies for 14 days, one per week for eight weeks and one per month for a year. Always protect the newest two and manual exports.</p>
          <p>{s?.total ? bytes(s.stored)+" stored. "+s.review+" older copies ("+bytes(s.reviewBytes)+") need review." : "Waiting for a complete inventory."} Deletion requires operator review.</p>
        </details>
      </section>
      <div className={styles.stack}>
        <section className={styles.panel}>
          <div className={styles.row}><h2><HardDrive size={17}/> System checks</h2><span>Every 10 min</span></div>
          <dl>
            <div><dt>Last report</dt><dd>{time(s?.at)}</dd></div>
            <div><dt>Database size</dt><dd>{s?.dbBytes?bytes(s.dbBytes):"Unknown"}</dd></div>
            <div><dt>Free disk space</dt><dd>{s?bytes(s.free):"Unknown"}</dd></div>
            <div><dt>Last failed run</dt><dd>{s?.lastFailure?time(s.lastFailure):"None recorded"}</dd></div>
            <div><dt>Mac copy</dt><dd><Badge ok={mirrored} yes="Checksum matched" no="Unconfirmed"/></dd></div>
          </dl>
          <p><Laptop size={15}/> Mac check · {time(s?.macAt)}</p>
        </section>
        <section className={styles.panel}>
          <h2><Bell size={17}/> Alerts</h2>
          <p>Platform admins get an Estio notification when checks fail or recover. An archive is overdue after 14 hours.</p>
          <p>The Mac checks both sites and R2 independently while signed in and awake. Allow macOS notifications for Script Editor.</p>
          <p>Last automatic notification · {time(s?.lastAlert)}</p>
          <form action={testAlert}><FormButton type="submit" size="sm">Test my notification</FormButton></form>
        </section>
      </div>
    </div>
    <section className={styles.panel}>
      <div className={styles.row}><h2><ShieldCheck size={18}/> Recovery readiness</h2>
        <Badge ok={!issues.includes("drill") && fresh(s?.drill?.at,now,30*24*hour)} yes="Database drill passed" no="Check restore test"/></div>
      <p>{s?.drill ? "Isolated restore on "+time(s.drill.at)+" · "+s.drill.tables+" tables · "+s.drill.migrations+" migrations · "+s.drill.media+" media references." : "No recent drill evidence available."}</p>
      <p>The server tests a fresh export on the 1st and 15th at 04:31 UTC. This checks database recovery before testing the full server separately.</p>
      <p>Full server recovery remains unproven. {s?.journalActive?"Verify the protected erasure journal before reopening.":s?.journalActive===false?"The erasure journal is inactive. Recovery requires the current primary.":"Erasure status is unknown."} Media files, sign-in settings and encryption keys need separate recovery.</p>
      <details><summary>Recovery steps <ChevronDown size={16}/></summary>
        <ol><li>Stop writes and workers. Preserve both the original host and the latest verified copy.</li>
          <li>Use the private recovery guide. Check the encrypted file hash, decrypt on protected storage and verify all internal checksums.</li>
          <li>Restore into a new isolated PostgreSQL cluster. Check erasure evidence, permissions, both apps, media and pending jobs.</li>
          <li>Stop if erasure evidence is missing. Reopen only through the guarded release after operator approval.</li></ol>
        <p>Restoration is deliberately unavailable in the browser. The backup key stays on the Mac.</p>
      </details>
    </section>
  </FormPage>;
}
