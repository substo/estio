import type { PrismaClient } from "@prisma/client";
import type { CheckSession } from "./onboard";
import { body } from "./device-contract";

type Registration = {
  event:string; harness:"t3"|"external"; observed:Date; payload:unknown;
  original:string|null; name:string|null; version:number|null; number:number|null;
  feedback:unknown; feedbackAt:Date|null; evidence:unknown; evidenceAt:Date|null;
};

// One statement keeps the registration, reports, decision and feature in
// the same snapshot. Enforce retention even before the next physical sweep.
export async function ownerWork(db:PrismaClient,project:string,user:string,membership:string,generation:string,feature?:string) {
  const rows=await db.$queryRaw<Registration[]>`
    WITH recent AS (
      SELECT e.project,e.device,e.event,e.observed,e.payload,d.harness,
        lower(e.payload->'basis'->>'feature') AS feature,
        statement_timestamp()-make_interval(days=>p.retention_days) AS cutoff
      FROM build_connection.entry e
      JOIN build_connection.profile p ON p.project=e.project
      JOIN build_connection.device d ON d.project=e.project AND d.id=e.device
      JOIN "BuildProjectMember" m ON m."projectId"=p.project
      WHERE p.project=${project} AND p.generation=${generation}::uuid
        AND m."userId"=${user} AND m."reviewVersion"=${membership}::uuid AND m.role='OWNER' AND m."revokedAt" IS NULL
        AND e.operation='register-work' AND e.payload IS NOT NULL
        AND e.observed>=statement_timestamp()-make_interval(days=>p.retention_days)
        AND (${feature??null}::text IS NULL OR lower(e.payload->'basis'->>'feature')=${feature??null}::text)
      ORDER BY e.observed DESC,e.event DESC LIMIT 21
    ), reports AS (
      SELECT DISTINCT ON (w.event,r.operation) w.event,r.operation,r.payload,r.observed
      FROM recent w JOIN build_connection.entry r ON r.project=w.project AND r.device=w.device
        AND lower(r.payload->>'work')=w.event::text
      WHERE r.operation IN ('receive-event','report-evidence') AND r.observed>=w.cutoff
      ORDER BY w.event,r.operation,r.observed DESC,r.event DESC
    )
    SELECT w.event,w.observed,w.payload,w.harness,f.name AS original,latest.name,latest.version,g.number,
      a.payload AS feedback,a.observed AS "feedbackAt",b.payload AS evidence,b.observed AS "evidenceAt"
    FROM recent w
    LEFT JOIN build_connection.feature f ON f.project=w.project AND f.id=w.feature::uuid
      AND f.version=(w.payload->'basis'->>'version')::integer
    LEFT JOIN LATERAL (
      SELECT name,version FROM build_connection.feature WHERE project=w.project AND id=f.id ORDER BY version DESC LIMIT 1
    ) latest ON true
    LEFT JOIN LATERAL (
      SELECT number FROM build_connection.decision WHERE project=w.project AND feature=f.id ORDER BY number DESC LIMIT 1
    ) g ON true
    LEFT JOIN reports a ON a.event=w.event AND a.operation='receive-event'
    LEFT JOIN reports b ON b.event=w.event AND b.operation='report-evidence'
    ORDER BY w.observed DESC,w.event DESC`;
  const items=rows.slice(0,20).map(row=>{
    const work=body.parse(row.payload);
    const feedback=row.feedback===null?null:body.parse(row.feedback);
    const evidence=row.evidence===null?null:body.parse(row.evidence);
    if(work.operation!=="register-work" ||
      (feedback && (feedback.operation!=="receive-event" || feedback.work.toLowerCase()!==row.event)) ||
      (evidence && (evidence.operation!=="report-evidence" || evidence.work.toLowerCase()!==row.event)))
      throw Error("Invalid work history");
    const {basis}=work;
    return {
      harness:row.harness,registered:row.observed.toISOString(),outcome:work.outcome,
      basis:basis?{original:row.original,name:row.name,version:basis.version,number:basis.number,
        current:row.version===basis.version && row.number===basis.number}:null,
      feedback:feedback && {text:feedback.feedback,at:row.feedbackAt!.toISOString()},
      evidence:evidence && {check:evidence.check,passed:evidence.passed,commit:evidence.commit,at:row.evidenceAt!.toISOString()}
    };
  });
  return {items,partial:rows.length>20};
}

// A restored project can have no active devices. Match the registration by
// project and event, even after its text expires. Never read the thread or
// return another operation's receipt for the same ID.
export async function workReceipt(
  db:PrismaClient,project:string,user:string,generation:string,event:string,
  checkSession:CheckSession,
) {
  return db.$transaction(async tx=>{
    const rows=await tx.$queryRaw<{
      registered:Date|null; harness:"t3"|"external"|null; outcome:string|null;
      feature:string|null; name:string|null; version:number|null; number:number|null; current:boolean|null;
      operation:"receive-event"|"report-evidence"|null; reported:Date|null; passed:boolean|null; commit:string|null;
    }[]>`
      SELECT e.observed AS registered,d.harness,
        report.operation,report.observed AS reported,report.passed,report.commit,
        retained.payload->>'outcome' AS outcome, f.id AS feature, f.name,
        (retained.payload->'basis'->>'version')::integer AS version,
        (retained.payload->'basis'->>'number')::integer AS number,
        f.version=(retained.payload->'basis'->>'version')::integer AND
          g.number=(retained.payload->'basis'->>'number')::integer AND
          g.feature_version=f.version AND g.rule IS NOT NULL AS current
      FROM build_connection.profile p
      JOIN "BuildProjectMember" m ON m."projectId"=p.project
      LEFT JOIN build_connection.entry e ON e.project=p.project AND e.event=${event}::uuid
        AND e.operation='register-work'
      LEFT JOIN build_connection.device d ON d.project=p.project AND d.id=e.device
      LEFT JOIN LATERAL (
        SELECT e.payload WHERE e.observed>=statement_timestamp()-make_interval(days=>p.retention_days)
      ) retained ON true
      LEFT JOIN LATERAL (
        SELECT DISTINCT ON (r.operation) r.operation,r.observed,
          (r.payload->>'passed')::boolean AS passed,left(r.payload->>'commit',12) AS commit
        FROM build_connection.entry r
        WHERE retained.payload IS NOT NULL AND r.project=e.project AND r.device=e.device
          AND r.operation IN ('receive-event','report-evidence')
          AND lower(r.payload->>'work')=e.event::text
          AND r.observed>=statement_timestamp()-make_interval(days=>p.retention_days)
        ORDER BY r.operation,r.observed DESC,r.event DESC
      ) report ON true
      LEFT JOIN LATERAL (
        SELECT id,name,version FROM build_connection.feature
        WHERE project=p.project AND id=(retained.payload->'basis'->>'feature')::uuid
        ORDER BY version DESC LIMIT 1
      ) f ON true
      LEFT JOIN LATERAL (
        SELECT number,feature_version,rule FROM build_connection.decision
        WHERE project=p.project AND feature=f.id ORDER BY number DESC LIMIT 1
      ) g ON true
      WHERE p.project=${project} AND p.generation=${generation}::uuid AND m."userId"=${user}
        AND m.role='OWNER' AND m."revokedAt" IS NULL
      FOR SHARE OF p,m`;
    const [row]=rows;
    if(!row) throw Error("Project access changed");
    await checkSession(tx);
    if(!row.registered) return null;
    if(!row.harness) throw Error("Invalid work history");
    const basis=row.feature && row.name && row.version && row.number ?
      {feature:row.feature,name:row.name,version:row.version,number:row.number,current:row.current===true}:null;
    // Both rows refer to the same registration. Only expose the result and
    // timestamps, never the device's feedback text or check details.
    const feedbackAt=rows.find(r=>r.operation==="receive-event")?.reported?.toISOString()??null;
    const evidence=rows.find(r=>r.operation==="report-evidence");
    const check=evidence?.reported && evidence.commit && evidence.passed!==null
      ? {at:evidence.reported.toISOString(),commit:evidence.commit,passed:evidence.passed} : null;
    return {registered:row.registered.toISOString(),harness:row.harness,outcome:row.outcome,basis,feedbackAt,check};
  });
}
