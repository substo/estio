BEGIN;

-- Phase 11: coding-conversation backfill from the first conversation, a Quick test that leaves the backfill cursor alone,
-- and agent triage that only sorts the review queue. Migrate-only safe: new tables, replaced functions, no data rewrite.

CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_command(
 p_location text,p_app text,p_user text,p_request uuid,p_action text,p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; command jsonb; result jsonb;
 cfg jsonb; state jsonb; src text; auth text; cadence integer; trust boolean; subject uuid;
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','watch.'||p_action,'input',p_input);
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF p_action IN ('update','approval','enable','delete','run','quick_test') THEN
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=(p_input->>'id')::uuid
     AND subject_id=(p_input->>'subjectId')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Watch unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 IF p_action IN ('create','update') THEN
   subject:=(p_input->>'subjectId')::uuid;
   src:=coalesce(p_input->>'sourceType',w.source_type);
   auth:=p_input->>'authority';
   cadence:=(p_input->>'cadenceHours')::integer;
   trust:=coalesce((p_input->>'trustAutoApply')::boolean,false);
   cfg:=p_input->'target';
   IF src IS NULL OR src NOT IN ('youtube_channel','web_page','web_section','rss','youtube_comments','repository_docs','agent_conversations')
     OR auth IS NULL OR NOT auth=ANY(studio.studio_knowledge_authorities())
     OR (src='youtube_comments' AND auth<>'community') OR (src IN ('repository_docs','agent_conversations') AND auth<>'internal')
     OR cadence IS NULL OR cadence NOT IN (6,24,168)
     OR jsonb_typeof(cfg) IS DISTINCT FROM 'object' OR cfg ? '_watch' OR octet_length(cfg::text)>8192
   THEN RAISE EXCEPTION 'Invalid watch configuration' USING ERRCODE='22023'; END IF;
   IF src='agent_conversations' THEN
     IF jsonb_typeof(cfg->'agents') IS DISTINCT FROM 'array'
       OR NOT ((jsonb_typeof(cfg->'backfillDays')='number' AND cfg->>'backfillDays' IN ('7','30','90'))
         OR (jsonb_typeof(cfg->'backfillDays')='string' AND cfg->>'backfillDays'='all')) OR coalesce(cfg->>'repoPath','') !~ '^/[^[:cntrl:]]+$' OR length(cfg->>'repoPath')>1024
       OR cfg->>'repoPath' ~ '(^|/)\.\.(/|$)' OR cfg - 'repoPath' - 'agents' - 'backfillDays' <> '{}'::jsonb
     THEN RAISE EXCEPTION 'Invalid conversation source configuration' USING ERRCODE='22023'; END IF;
     IF jsonb_array_length(cfg->'agents') NOT BETWEEN 1 AND 3 OR EXISTS (
       SELECT 1 FROM jsonb_array_elements_text(cfg->'agents') a WHERE a IS NULL OR a NOT IN ('claude_code','codex','t3_code'))
     THEN RAISE EXCEPTION 'Invalid conversation agents' USING ERRCODE='22023'; END IF;
     IF NOT EXISTS (SELECT 1 FROM studio.studio_devices d WHERE d.location_id=p_location AND d.app=p_app
       AND d.created_by=p_user AND d.revoked_at IS NULL AND d.report->>'knowledgeConversationsVersion'='1'
       AND (d.report->'knowledgeConversationCheckouts') ? (cfg->>'repoPath'))
     THEN RAISE EXCEPTION 'Checkout is not allowed on the authorizing Mac' USING ERRCODE='KW006'; END IF;
   END IF;
   IF cfg ? 'channelId' THEN
     PERFORM 1 FROM studio.studio_youtube_channels WHERE location_id=p_location AND channel_id=cfg->>'channelId' FOR SHARE;
     IF NOT FOUND THEN RAISE EXCEPTION 'Channel is not approved in this Location' USING ERRCODE='KW001'; END IF;
   END IF;
   IF src='youtube_channel' AND cfg->>'channelId' IS NULL THEN RAISE EXCEPTION 'Channel required' USING ERRCODE='22023'; END IF;
   state:=jsonb_build_object('actor',p_user,'app',p_app);
   IF p_action='create' THEN
     IF (SELECT count(*) FROM studio.studio_knowledge_watches WHERE location_id=p_location)>=100
     THEN RAISE EXCEPTION 'Location watch limit reached' USING ERRCODE='22023'; END IF;
     INSERT INTO studio.studio_knowledge_watches(location_id,subject_id,source_type,target,authority,cadence_hours,trust_auto_apply)
     VALUES(p_location,subject,src,cfg||jsonb_build_object('_watch',state),auth,cadence,trust) RETURNING * INTO w;
   ELSE
     IF w.source_type=src AND w.target-'_watch'=cfg
       AND (src<>'agent_conversations' OR (w.target#>>'{_watch,actor}'=p_user AND w.target#>>'{_watch,app}'=p_app)) THEN
       state:=((w.target->'_watch')-'token'-'leaseUntil')||state;
     END IF;
     UPDATE studio.studio_knowledge_watches SET source_type=src,target=cfg||jsonb_build_object('_watch',state),
       authority=auth,cadence_hours=cadence,trust_auto_apply=trust,next_run_at=clock_timestamp(),last_error=NULL,
       last_fingerprint=CASE WHEN state ? 'items' THEN last_fingerprint END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
 ELSIF p_action='approval' THEN
   IF jsonb_typeof(p_input->'trustAutoApply') IS DISTINCT FROM 'boolean' THEN
     RAISE EXCEPTION 'Approval mode required' USING ERRCODE='22023';
   END IF;
   UPDATE studio.studio_knowledge_watches SET trust_auto_apply=(p_input->>'trustAutoApply')::boolean
   WHERE location_id=p_location AND id=w.id;
 ELSIF p_action='enable' THEN
   IF jsonb_typeof(p_input->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Enabled flag required' USING ERRCODE='22023'; END IF;
   IF w.enabled IS DISTINCT FROM (p_input->>'enabled')::boolean THEN
     UPDATE studio.studio_knowledge_watches SET enabled=(p_input->>'enabled')::boolean,
      target=jsonb_set(target,'{_watch}',(target->'_watch')-'token'-'leaseUntil'),
      next_run_at=CASE WHEN (p_input->>'enabled')::boolean THEN clock_timestamp() ELSE next_run_at END
     WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   END IF;
 ELSIF p_action='delete' THEN
   DELETE FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=w.id;
 ELSIF p_action='quick_test' THEN
   IF w.source_type<>'agent_conversations' THEN RAISE EXCEPTION 'Quick test is for coding conversations' USING ERRCODE='22023'; END IF;
   IF NOT w.enabled THEN RAISE EXCEPTION 'Enable this watch before running it' USING ERRCODE='KW002'; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')>clock_timestamp() THEN
     RAISE EXCEPTION 'A check is already running' USING ERRCODE='KW007';
   END IF;
   UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,quickTest}','true'::jsonb)
   WHERE location_id=p_location AND id=w.id RETURNING * INTO w;
   PERFORM studio.studio_queue_knowledge_watch(w);
 ELSIF p_action='run' THEN
   IF NOT w.enabled THEN RAISE EXCEPTION 'Enable this watch before running it' USING ERRCODE='KW002'; END IF;
   IF coalesce((w.target#>>'{_watch,leaseUntil}')::timestamptz,'-infinity')<=clock_timestamp() THEN
     PERFORM studio.studio_queue_knowledge_watch(w);
   END IF;
 ELSE
   RAISE EXCEPTION 'Invalid watch action' USING ERRCODE='22023';
 END IF;
 result:=jsonb_build_object('id',w.id);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION studio.studio_record_knowledge_watch_check(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_fingerprint text,p_error text,p_cursor text DEFAULT NULL,p_frontier jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; state jsonb; failures integer; changed boolean; quick boolean;
BEGIN
 -- Even a revoked original actor may have a failed scheduled check recorded. No content write is allowed on that path.
 BEGIN
   w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 EXCEPTION WHEN insufficient_privilege THEN
   IF p_error IS NULL THEN RAISE; END IF;
   SELECT * INTO w FROM studio.studio_knowledge_watches WHERE location_id=p_location AND id=p_watch AND enabled
     AND target#>>'{_watch,token}'=p_token::text AND (target#>>'{_watch,leaseUntil}')::timestamptz>clock_timestamp()
     AND EXISTS(SELECT 1 FROM studio.studio_jobs WHERE location_id=p_location AND kind='studio.knowledge_watch'
       AND idempotency_key='knowledge-watch:'||p_token AND status='running'
       AND lease_token=p_worker_lease AND lease_expires_at>clock_timestamp()) FOR UPDATE;
 END;
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN '{"accepted":false}'::jsonb; END IF;
 IF p_error IS NULL AND (p_fingerprint IS NULL OR p_fingerprint !~ '^[a-f0-9]{64}$') THEN
   RAISE EXCEPTION 'Invalid fingerprint' USING ERRCODE='22023';
 END IF;
 quick:=coalesce(w.target#>>'{_watch,quickTest}'='true',false);
 failures:=CASE WHEN p_error IS NULL THEN 0 ELSE least(8,coalesce((w.target#>>'{_watch,failures}')::integer,0)+1) END;
 changed:=p_error IS NULL AND p_fingerprint IS DISTINCT FROM w.last_fingerprint;
 state:=((w.target->'_watch')-'token'-'leaseUntil'-'quickTest')||jsonb_build_object('failures',failures);
 IF p_cursor IS NOT NULL THEN
   state:=state||jsonb_build_object('cursor',left(p_cursor,2048));
   IF w.source_type='repository_docs' THEN
     state:=CASE WHEN p_cursor='' THEN state-'repoSince'
       ELSE state||jsonb_build_object('repoSince',coalesce(state->>'repoSince',w.last_checked_at::text,'initial')) END;
   END IF;
 END IF;
 IF p_frontier IS NOT NULL THEN
   IF jsonb_typeof(p_frontier)<>'array' OR jsonb_array_length(p_frontier)>200 OR octet_length(p_frontier::text)>450000 THEN
     RAISE EXCEPTION 'Invalid crawl frontier' USING ERRCODE='22023';
   END IF;
   state:=state||jsonb_build_object('frontier',p_frontier);
 END IF;
 UPDATE studio.studio_knowledge_watches SET
   target=jsonb_set(target,'{_watch}',state),last_checked_at=clock_timestamp(),
   last_fingerprint=CASE WHEN changed THEN p_fingerprint ELSE last_fingerprint END,last_error=left(p_error,300),
   next_run_at=CASE WHEN quick THEN next_run_at ELSE clock_timestamp()+CASE
     WHEN source_type='agent_conversations' AND p_cursor='more' THEN interval '5 minutes'
     WHEN failures=0 AND source_type='repository_docs' AND coalesce(p_cursor,'')<>'' THEN interval '5 minutes'
     WHEN failures=0 THEN make_interval(hours=>cadence_hours)
     ELSE make_interval(mins=>least(cadence_hours*60,5*(1<<(failures-1)))) END END
 WHERE location_id=p_location AND id=p_watch;
 RETURN jsonb_build_object('accepted',true,'changed',changed);
END $$;

CREATE OR REPLACE FUNCTION studio.studio_knowledge_watch_companion_job(
 p_location text,p_watch uuid,p_token uuid,p_worker_lease uuid,p_record uuid,p_url text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w studio.studio_knowledge_watches%rowtype; d studio.studio_devices%rowtype; j studio.studio_jobs%rowtype;
 key text; actor text; actor_app text;
BEGIN
 w:=studio.studio_lock_knowledge_watch(p_location,p_watch,p_token,p_worker_lease);
 IF w.id IS NULL OR p_worker_lease IS NULL THEN RETURN NULL; END IF;
 actor:=w.target#>>'{_watch,actor}'; actor_app:=w.target#>>'{_watch,app}';
 IF w.source_type NOT IN ('youtube_comments','repository_docs','agent_conversations') THEN RAISE EXCEPTION 'Invalid companion watch' USING ERRCODE='22023'; END IF;
 key:='knowledge-watch-device:'||p_token||':'||coalesce(p_record::text,'repo');
 SELECT * INTO j FROM studio.studio_jobs WHERE location_id=p_location AND (idempotency_key=key
   OR id::text=w.target#>>ARRAY['_watch','deviceJobs',p_record::text]);
 IF FOUND THEN RETURN to_jsonb(j); END IF;
 IF w.source_type='youtube_comments' THEN
   -- The source-details request reuses the existing browser, comment batching and device approval path.
   SELECT * INTO j FROM studio.studio_jobs WHERE id=(studio.studio_request_source_details(
     p_location,actor_app,actor,p_record,p_url,p_url,md5(p_token::text||p_record::text)::uuid)->>'jobId')::uuid;
   -- An already-active Source Details request can be shared. Persist its ID for this check.
   UPDATE studio.studio_knowledge_watches SET target=jsonb_set(target,'{_watch,deviceJobs}',
      coalesce(target#>'{_watch,deviceJobs}','{}'::jsonb)||jsonb_build_object(p_record::text,j.id))
      WHERE location_id=p_location AND id=p_watch;
   RETURN to_jsonb(j);
 END IF;
 PERFORM studio.studio_lock_ai_manager(p_location,actor_app,actor);
 SELECT * INTO d FROM studio.studio_devices x WHERE x.location_id=p_location AND x.app=actor_app
   AND x.created_by=actor AND x.revoked_at IS NULL AND x.processing_enabled AND NOT x.paused
   AND x.report->>'knowledgeRepositoryVersion'='1' AND x.report->>'knowledgeRepositoryReady'='true'
   AND (w.source_type<>'agent_conversations' OR (x.report->>'knowledgeConversationsVersion'='1'
     AND (x.report->'knowledgeConversationCheckouts') ? (w.target->>'repoPath')))
   AND x.report->'handlers' ? 'studio.knowledge_repository'
   AND x.seen_at>clock_timestamp()-interval '2 minutes'
   ORDER BY x.seen_at DESC LIMIT 1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'No ready repository companion' USING ERRCODE='KW004'; END IF;
 j:=studio.studio_enqueue_job(p_location,'studio.knowledge_repository',
   jsonb_build_object('watchId',p_watch,'token',p_token,'repoPath',w.target->'repoPath',
     'includeGlobs',w.target->'includeGlobs','items',coalesce(w.target#>'{_watch,items}','{}'),
     'cursor',w.target#>>'{_watch,cursor}','since',coalesce(w.target#>>'{_watch,repoSince}',w.last_checked_at::text)) ||
   CASE WHEN w.source_type='agent_conversations' THEN jsonb_build_object(
     'sourceType','agent_conversations','agents',w.target->'agents','backfillDays',w.target->'backfillDays',
     'positions',CASE WHEN coalesce(w.target#>>'{_watch,quickTest}','')='true' THEN '{}'::jsonb ELSE coalesce(w.target#>'{_watch,frontier,0}','{}') END,
     'quickTest',coalesce(w.target#>>'{_watch,quickTest}','')='true',
     'progress',coalesce(w.target#>'{_watch,frontier,1}','null'::jsonb),
     'since',CASE WHEN w.target->>'backfillDays'='all' OR coalesce(w.target#>>'{_watch,quickTest}','')='true' THEN '1970-01-01T00:00:00.000Z'
       ELSE to_char((clock_timestamp()-make_interval(days=>(w.target->>'backfillDays')::integer)) AT TIME ZONE 'UTC',
       'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END)
   ELSE '{}'::jsonb END,key,actor,1);
 UPDATE studio.studio_jobs SET execution_target='device',device_id=d.id WHERE id=j.id RETURNING * INTO j;
 RETURN to_jsonb(j);
END $$;

-- Review preferences: plain-language taste rules per subject, or per Location. Members read and edit them.
CREATE TABLE IF NOT EXISTS studio.studio_knowledge_triage_preferences (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  scope_key text NOT NULL CHECK(scope_key='location' OR scope_key ~ '^[0-9a-f-]{36}$'),
  subject_id uuid,
  rules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(rules)='array' AND jsonb_array_length(rules)<=20 AND octet_length(rules::text)<=9000),
  version bigint NOT NULL DEFAULT 1,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(location_id,scope_key),
  CHECK((scope_key='location')=(subject_id IS NULL)),
  FOREIGN KEY(location_id,subject_id) REFERENCES studio.studio_knowledge_topics(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_triage_preferences ENABLE ROW LEVEL SECURITY;

-- Agent decisions are recommendations. They never approve, apply or hide anything. The owner's own private triage stays separate.
CREATE TABLE IF NOT EXISTS studio.studio_knowledge_agent_triage (
  location_id text NOT NULL,
  outline_id uuid NOT NULL,
  finding_key text NOT NULL CHECK(finding_key ~ '^finding:[a-f0-9-]{36}:[0-9]$'),
  decision text NOT NULL CHECK(decision IN ('keep','skip')),
  reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 240),
  scope_key text NOT NULL,
  rules_version bigint NOT NULL,
  model text,
  decided_by text NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  confirmed_at timestamptz,
  confirmed_by text,
  PRIMARY KEY(location_id,outline_id,finding_key),
  FOREIGN KEY(location_id,outline_id) REFERENCES studio.studio_knowledge_outlines(location_id,id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_knowledge_agent_triage ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION studio.studio_get_knowledge_triage_preferences(p_location text,p_app text,p_actor text,p_subject uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 RETURN jsonb_build_object(
  'location',coalesce((SELECT jsonb_build_object('rules',rules,'version',version) FROM studio.studio_knowledge_triage_preferences
     WHERE location_id=p_location AND scope_key='location'),jsonb_build_object('rules','[]'::jsonb,'version',0)),
  'subject',CASE WHEN p_subject IS NULL THEN NULL ELSE coalesce((SELECT jsonb_build_object('rules',rules,'version',version)
     FROM studio.studio_knowledge_triage_preferences WHERE location_id=p_location AND scope_key=p_subject::text),
     jsonb_build_object('rules','[]'::jsonb,'version',0)) END);
END $$;

-- Saving replaces the scope's rule list. An empty list removes the preferences.
CREATE FUNCTION studio.studio_save_knowledge_triage_preferences(p_location text,p_app text,p_user text,p_request uuid,p_subject uuid,p_rules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE command jsonb; result jsonb; scope text; r jsonb; saved studio.studio_knowledge_triage_preferences%rowtype; seen text[]:='{}';
BEGIN
 PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,false);
 command:=jsonb_build_object('actor',p_user,'app',p_app,'action','triage_preferences','input',jsonb_build_object('subject',p_subject,'rules',p_rules));
 result:=studio.studio_knowledge_request_replay(p_location,p_request,command);
 IF result IS NOT NULL THEN RETURN result; END IF;
 IF jsonb_typeof(p_rules) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rules)>20 THEN
  RAISE EXCEPTION 'Invalid review preferences' USING ERRCODE='22023';
 END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(p_rules) LOOP
  IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR r-'id'-'text'<>'{}'::jsonb OR NOT r ?& ARRAY['id','text']
   OR coalesce(r->>'id','') !~ '^[a-f0-9-]{36}$' OR r->>'id'=ANY(seen)
   OR jsonb_typeof(r->'text') IS DISTINCT FROM 'string' OR char_length(btrim(r->>'text')) NOT BETWEEN 1 AND 300
   OR r->>'text' ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'Invalid review preferences' USING ERRCODE='22023'; END IF;
  seen:=seen||(r->>'id');
 END LOOP;
 IF p_subject IS NOT NULL THEN
  PERFORM 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND subject_id=id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subject unavailable' USING ERRCODE='P0002'; END IF;
 END IF;
 scope:=coalesce(p_subject::text,'location');
 INSERT INTO studio.studio_knowledge_triage_preferences(location_id,scope_key,subject_id,rules,updated_by)
 VALUES(p_location,scope,p_subject,(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x->>'id','text',btrim(x->>'text'))),'[]'::jsonb)
   FROM jsonb_array_elements(p_rules) x),p_user)
 ON CONFLICT(location_id,scope_key) DO UPDATE SET rules=excluded.rules,version=studio.studio_knowledge_triage_preferences.version+1,
   updated_by=excluded.updated_by,updated_at=clock_timestamp()
 RETURNING * INTO saved;
 result:=jsonb_build_object('scope',scope,'version',saved.version);
 INSERT INTO studio.studio_knowledge_commands(location_id,request_id,request,result) VALUES(p_location,p_request,command,result);
 RETURN result;
END $$;

-- Record the agent's recommendation for one outline. Findings must belong to the outline. Nothing is approved or hidden.
CREATE FUNCTION studio.studio_record_knowledge_agent_triage(p_location text,p_app text,p_actor text,p_outline uuid,p_scope text,
  p_rules_version bigint,p_model text,p_decisions jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d jsonb; saved integer:=0;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 IF NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location AND o.actor_app=p_app AND o.id=p_outline)
  OR jsonb_typeof(p_decisions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_decisions)>200
  OR coalesce(p_scope,'') !~ '^(location|[a-f0-9-]{36})$' OR coalesce(p_rules_version,-1)<0 THEN
  RAISE EXCEPTION 'Invalid agent triage' USING ERRCODE='22023';
 END IF;
 FOR d IN SELECT value FROM jsonb_array_elements(p_decisions) LOOP
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR d-'key'-'decision'-'reason'<>'{}'::jsonb
   OR coalesce(d->>'decision','') NOT IN ('keep','skip') OR coalesce(d->>'key','') !~ '^finding:[a-f0-9-]{36}:[0-9]$'
   OR char_length(btrim(coalesce(d->>'reason',''))) NOT BETWEEN 1 AND 240 OR d->>'reason' ~ '[[:cntrl:]]'
   OR NOT studio.studio_outline_node_exists(p_location,p_outline,d->>'key') THEN
   RAISE EXCEPTION 'Invalid agent triage' USING ERRCODE='22023';
  END IF;
  INSERT INTO studio.studio_knowledge_agent_triage(location_id,outline_id,finding_key,decision,reason,scope_key,rules_version,model,decided_by)
  VALUES(p_location,p_outline,d->>'key',d->>'decision',btrim(d->>'reason'),p_scope,p_rules_version,left(p_model,100),p_actor)
  ON CONFLICT(location_id,outline_id,finding_key) DO UPDATE SET decision=excluded.decision,reason=excluded.reason,scope_key=excluded.scope_key,
    rules_version=excluded.rules_version,model=excluded.model,decided_by=excluded.decided_by,decided_at=clock_timestamp(),confirmed_at=NULL,confirmed_by=NULL;
  saved:=saved+1;
 END LOOP;
 RETURN jsonb_build_object('saved',saved);
END $$;

-- Undo agent decisions (one key, or every key when p_keys is null). The owner's own decisions are untouched.
CREATE FUNCTION studio.studio_clear_knowledge_agent_triage(p_location text,p_app text,p_actor text,p_outline uuid,p_keys jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE removed integer;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 IF NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location AND o.actor_app=p_app AND o.id=p_outline)
  OR p_keys IS NOT NULL AND (jsonb_typeof(p_keys) IS DISTINCT FROM 'array' OR jsonb_array_length(p_keys)>200) THEN
  RAISE EXCEPTION 'Invalid agent triage' USING ERRCODE='22023';
 END IF;
 DELETE FROM studio.studio_knowledge_agent_triage WHERE location_id=p_location AND outline_id=p_outline
  AND (p_keys IS NULL OR finding_key IN (SELECT jsonb_array_elements_text(p_keys)));
 GET DIAGNOSTICS removed=ROW_COUNT;
 RETURN jsonb_build_object('removed',removed);
END $$;

-- Confirm turns an agent decision into the signed-in owner's private Keep or Skip. An existing own decision always wins.
CREATE FUNCTION studio.studio_confirm_knowledge_agent_triage(p_location text,p_app text,p_actor text,p_request uuid,p_outline uuid,p_keys jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE request jsonb; prior studio.studio_knowledge_outline_commands%rowtype; confirmed integer; result jsonb;
BEGIN
 PERFORM studio.studio_lock_location_member(p_location,p_app,p_actor);
 IF p_request IS NULL OR jsonb_typeof(p_keys) IS DISTINCT FROM 'array' OR jsonb_array_length(p_keys) NOT BETWEEN 1 AND 200
  OR NOT EXISTS(SELECT 1 FROM studio.studio_knowledge_outlines o WHERE o.location_id=p_location AND o.actor_app=p_app AND o.id=p_outline) THEN
  RAISE EXCEPTION 'Invalid agent triage' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('knowledge-outline-request:'||p_location||':'||p_request,0));
 request:=jsonb_build_object('action','confirmAgentTriage','outlineId',p_outline,'keys',p_keys,'app',p_app,'actor',p_actor);
 SELECT * INTO prior FROM studio.studio_knowledge_outline_commands WHERE location_id=p_location AND request_id=p_request;
 IF FOUND THEN
  IF prior.request IS DISTINCT FROM request THEN RAISE EXCEPTION 'Review request reused' USING ERRCODE='23505'; END IF;
  RETURN prior.result;
 END IF;
 INSERT INTO studio.studio_knowledge_private_triage(location_id,outline_id,actor_app,actor_id,finding_key,state)
  SELECT a.location_id,a.outline_id,p_app,p_actor,a.finding_key,CASE a.decision WHEN 'keep' THEN 'kept' ELSE 'hidden' END
  FROM studio.studio_knowledge_agent_triage a WHERE a.location_id=p_location AND a.outline_id=p_outline
   AND a.finding_key IN (SELECT jsonb_array_elements_text(p_keys))
  ON CONFLICT ON CONSTRAINT studio_knowledge_private_triage_pkey DO NOTHING;
 UPDATE studio.studio_knowledge_agent_triage SET confirmed_at=clock_timestamp(),confirmed_by=p_actor
  WHERE location_id=p_location AND outline_id=p_outline AND finding_key IN (SELECT jsonb_array_elements_text(p_keys));
 GET DIAGNOSTICS confirmed=ROW_COUNT;
 result:=jsonb_build_object('confirmed',confirmed);
 INSERT INTO studio.studio_knowledge_outline_commands(location_id,request_id,outline_id,request,result) VALUES(p_location,p_request,p_outline,request,result);
 RETURN result;
END $$;

ALTER FUNCTION studio.studio_get_knowledge_outline(text,text,text,uuid) RENAME TO studio_get_outline_before_agent_triage;
CREATE FUNCTION studio.studio_get_knowledge_outline(p_location text,p_app text,p_actor text,p_outline uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  WITH base AS (SELECT studio.studio_get_outline_before_agent_triage(p_location,p_app,p_actor,p_outline) AS v)
  SELECT CASE WHEN v IS NULL THEN NULL ELSE v||jsonb_build_object('agentTriage',coalesce((
    SELECT jsonb_object_agg(a.finding_key,jsonb_build_object('decision',a.decision,'reason',a.reason,'confirmed',a.confirmed_at IS NOT NULL,'model',a.model))
    FROM studio.studio_knowledge_agent_triage a WHERE a.location_id=p_location AND a.outline_id=p_outline),'{}'::jsonb)) END
  FROM base;
$$;

REVOKE ALL ON FUNCTION studio.studio_get_knowledge_triage_preferences(text,text,text,uuid),
  studio.studio_save_knowledge_triage_preferences(text,text,text,uuid,uuid,jsonb),
  studio.studio_record_knowledge_agent_triage(text,text,text,uuid,text,bigint,text,jsonb),
  studio.studio_clear_knowledge_agent_triage(text,text,text,uuid,jsonb),
  studio.studio_confirm_knowledge_agent_triage(text,text,text,uuid,uuid,jsonb),
  studio.studio_get_knowledge_outline(text,text,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION studio.studio_get_outline_before_agent_triage(text,text,text,uuid) FROM PUBLIC, service_role;
GRANT EXECUTE ON FUNCTION studio.studio_get_knowledge_triage_preferences(text,text,text,uuid),
  studio.studio_save_knowledge_triage_preferences(text,text,text,uuid,uuid,jsonb),
  studio.studio_record_knowledge_agent_triage(text,text,text,uuid,text,bigint,text,jsonb),
  studio.studio_clear_knowledge_agent_triage(text,text,text,uuid,jsonb),
  studio.studio_confirm_knowledge_agent_triage(text,text,text,uuid,uuid,jsonb),
  studio.studio_get_knowledge_outline(text,text,text,uuid) TO service_role;

COMMIT;
