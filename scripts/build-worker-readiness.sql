-- Run with psql -X -qAt -v ON_ERROR_STOP=1 under existing operator read authority.
-- A single snapshot of all Build rows. Never report payloads, identifiers or tokens.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
SET LOCAL row_security = off;
SET LOCAL search_path = pg_catalog;
WITH jobs AS (
  SELECT state, approval IS NOT NULL AS approved, checkpoint, "leaseUntil",
         "leaseToken" IS NOT NULL AS token,
         state NOT IN ('done', 'external-done', 'revoked') AS pending
  FROM public."BuildJob"
), work AS (
  SELECT count(*) FILTER (WHERE pending) AS jobs,
         count(*) FILTER (WHERE state = 'approved' OR (pending AND approved)) AS approvals,
         count(*) FILTER (WHERE NOT pending AND approved) AS retained,
         count(*) FILTER (WHERE token OR "leaseUntil" IS NOT NULL
                           OR state IN ('working', 'stopping', 'blocked-lease-expired')) AS leases,
         count(*) FILTER (WHERE state = 'blocked-lease-expired'
                           OR "leaseUntil" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')) AS expired,
         count(*) FILTER (WHERE jsonb_typeof(checkpoint) <> 'object'
                           OR (checkpoint ? 'workflow' AND
                               (checkpoint #>> '{workflow,state}' IS DISTINCT FROM 'done'
                                OR checkpoint #> '{workflow,stopped}' IS DISTINCT FROM 'true'::jsonb))
                           OR (checkpoint ? 'merge' AND
                               checkpoint #>> '{merge,state}' IS DISTINCT FROM 'merged')) AS actions
  FROM jobs
), conversations AS (
  SELECT count(*) FILTER (WHERE state <> 'archived') AS talks,
         count(*) FILTER (WHERE jsonb_typeof(messages) IS DISTINCT FROM 'array'
                           OR messages @> '[{"role":"owner","sent":false}]'::jsonb) AS unsent
  FROM public."BuildTalk"
), policy AS (
  SELECT count(*) AS controls, bool_and(id = 'build' AND paused) AS paused,
         count(*) FILTER (WHERE jsonb_typeof(worker) IS DISTINCT FROM 'object'
                           OR (worker ? 'daily' AND worker #> '{daily,enabled}' IS DISTINCT FROM 'false'::jsonb)
                           OR (worker ? 'autoApprove' AND worker #>> '{autoApprove,mode}' IS DISTINCT FROM 'off')
                           OR EXISTS (SELECT FROM jsonb_array_elements(profiles) p
                                      WHERE p->'enabled' IS DISTINCT FROM 'false'::jsonb)) AS grants
  FROM public."BuildControl"
), refs AS (
  SELECT count(*) FILTER (WHERE spec ? 'watch'
                           AND coalesce(spec #>> '{watch,status}', '') NOT IN ('adopted', 'rejected')) AS watches
  FROM public."BuildNode"
)
SELECT json_build_object('source', 'build-ledger-v1', 'at', floor(extract(epoch FROM CURRENT_TIMESTAMP)),
                         'controls', controls, 'paused', paused, 'grants', grants, 'watches', watches,
                         'jobs', jobs, 'approvals', approvals, 'retained', retained, 'actions', actions,
                         'leases', leases, 'expired', expired, 'talks', talks, 'unsent', unsent)
FROM work CROSS JOIN conversations CROSS JOIN policy CROSS JOIN refs;
ROLLBACK;
