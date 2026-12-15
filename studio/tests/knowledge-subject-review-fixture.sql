-- The import visibility test leaves this disposable record private after its final assertion.
UPDATE studio.studio_records SET payload=payload-'visibility'
WHERE location_id='phase4-source-fixture' AND title='Stored instructions';

-- Use the saved source receipt and exact evidence from the source-intake suite.
-- Stable row IDs and reversed receipt IDs distinguish the tiebreaker from the URL key.
WITH template AS (
  SELECT c.* FROM studio.studio_knowledge_changes c
  JOIN studio.studio_records r ON r.location_id=c.location_id AND r.id::text=c.receipt->>'sourceRecordId'
  WHERE c.location_id='phase4-source-fixture' AND r.title='Stored instructions' AND c.kind='add' AND c.status='applied'
)
INSERT INTO studio.studio_knowledge_changes (
  location_id,id,idempotency_key,request_id,kind,status,subject_id,mode,actor_app,actor_clerk_user_id,receipt,result,created_at,decided_at
)
SELECT t.location_id,('38000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  '39000000-0000-4000-8000-'||lpad((1000-n)::text,12,'0'),gen_random_uuid(),'add',
  CASE WHEN n>=301 THEN 'dismissed' ELSE 'pending' END,t.subject_id,'owner',t.actor_app,t.actor_clerk_user_id,
  jsonb_set(
    CASE
      WHEN n=206 THEN jsonb_set(t.receipt,'{evidence,0,visibility}','"restricted"')
      WHEN n=208 THEN jsonb_set(t.receipt,'{sourceRecordId}',to_jsonb(gen_random_uuid()))
      WHEN n IN (199,200,201,204) THEN t.receipt
      ELSE t.receipt-'sourceIntakeJobId'
    END,
    '{input}',(t.receipt->'input')||jsonb_build_object('text',sentence,'levels',jsonb_build_object(
      'format','exact_edit','headline',sentence,
      'bullets',jsonb_build_array(jsonb_build_object('text',sentence,'citations','[0]'::jsonb)),
      'sentenceSpans',jsonb_build_array(jsonb_build_object('start',0,'end',char_length(sentence),'citations','[0]'::jsonb))
    ))),
  CASE WHEN n=207 THEN '{"reason":"source_removed"}'::jsonb END,
  now()-interval '1 hour',CASE WHEN n>=301 THEN now()-((n-300)||' minutes')::interval END
FROM template t CROSS JOIN generate_series(1,323) n
CROSS JOIN LATERAL (SELECT 'The receiving bay stores labelled seed sacks in bin '||n||'.' AS sentence) text
WHERE n<=208 OR n>=301;

UPDATE studio.studio_knowledge_changes SET decided_at=now()-interval '15 days'
WHERE location_id='phase4-source-fixture' AND id='38000000-0000-4000-8000-000000000323';
