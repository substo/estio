\ir knowledge-phase6-paste-fixture.sql
CREATE OR REPLACE FUNCTION studio.studio_knowledge_v2_reader_enabled() RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT true $$;

CREATE FUNCTION pg_temp.maintain(loc text,actor text,subject uuid,action text,run uuid DEFAULT NULL,request uuid DEFAULT gen_random_uuid())
RETURNS jsonb LANGUAGE sql AS $$
 SELECT studio.studio_knowledge_subject_maintenance(loc,'substo',actor,subject,request,action,run)
$$;

CREATE FUNCTION pg_temp.maintenance_grant(loc text,actor text,app text DEFAULT 'substo')
RETURNS uuid LANGUAGE sql AS $$
 SELECT (studio.studio_knowledge_maintenance_subscription(loc,app,actor)->>'grantId')::uuid
$$;

CREATE FUNCTION pg_temp.maintenance_claim(token text,version boolean DEFAULT true)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT studio.studio_claim_scheduled_device(token,'substo',
   '{"workerId":"maintenance-fixture","limit":1,"leaseSeconds":90,"resourceMode":"normal","knowledgeAgentReady":true,
     "knowledgeProjectAccessVersion":1,"knowledgeProjectOverviewVersion":1,"knowledgeProjectTopicVersion":1,"knowledgeProjectContinuationVersion":1}'
   ||CASE WHEN version THEN '{"knowledgeMaintenanceVersion":1}'::jsonb ELSE '{}'::jsonb END,NULL,NULL)#>'{jobs,0}'
$$;

CREATE FUNCTION pg_temp.maintenance_lease(claim jsonb)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('jobId',claim->'id','workerId','maintenance-fixture','leaseToken',claim->'lease_token',
   'capability',claim#>'{payload,capability}')
$$;

CREATE FUNCTION pg_temp.maintenance_context(token text,lease jsonb)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT studio.studio_priority_device_command(token,'substo','knowledge_agent_tool',
   lease||'{"tool":"read_maintenance_context","input":{}}')
$$;

CREATE FUNCTION pg_temp.maintenance_result(lease jsonb,proposal jsonb,tokens integer DEFAULT 100)
RETURNS jsonb LANGUAGE sql AS $$
 SELECT lease||jsonb_build_object('result',jsonb_build_object('capability',lease->'capability','provider','codex','model','native-default',
   'knowledgeAgent',true,'maintenance',jsonb_build_object('proposal',proposal),
   'wallMs',5,'usage',jsonb_build_object('input',tokens,'cached',0,'output',20)))
$$;

CREATE FUNCTION pg_temp.maintenance_proposal(context jsonb,body jsonb,topics uuid[])
RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('change',body,'evidence',(SELECT jsonb_agg(f-ARRAY['text','topicId','quote'])
   FROM unnest(topics) topic CROSS JOIN LATERAL (
     SELECT f FROM jsonb_array_elements(context->'facts') f WHERE f->>'topicId'=topic::text LIMIT 1
   ) selected))
$$;
