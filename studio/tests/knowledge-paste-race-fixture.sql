-- Only the disposable routing suite calls this fixture.
SELECT studio.studio_create_substo_location('fixture-paste-race','Paste race fixture','fixture-paste-race-owner') AS created \gset
SELECT studio.studio_create_knowledge_subject('fixture-paste-race','substo','fixture-paste-race-owner',
  gen_random_uuid(),'Paste race','product',ARRAY['feature'])->>'topicId' AS subject \gset
INSERT INTO studio.studio_knowledge_agent_locations VALUES('fixture-paste-race');
SELECT public.test_knowledge_agent_pair('fixture-paste-race','fixture-paste-race-owner','KBPASTER',:'token') AS device \gset
UPDATE studio.studio_devices SET seen_at=statement_timestamp(),report=report||
  '{"knowledgeAgentVersion":1,"knowledgeAgentProviders":["codex"],"deviceAiRouteVersion":1,"handlers":["studio.text_run","studio.knowledge_agent"],"knowledgeAgentPasteVersion":2}'
  WHERE id=:'device';
SELECT studio.studio_queue_knowledge_intake('fixture-paste-race','substo','fixture-paste-race-owner',
  :'subject',NULL,:'paste',convert_to('A lantern stands on the desk.','UTF8'),'A lantern stands on the desk.') AS original \gset
SELECT studio.studio_priority_device_command(:'token','substo','claim',
  '{"workerId":"paste-race","limit":1,"leaseSeconds":90,"knowledgeAgentReady":true}')->0 AS claimed \gset
SELECT (:'claimed'::jsonb)->>'id' AS job, (:'claimed'::jsonb)->>'lease_token' AS lease,
  (:'claimed'::jsonb)#>>'{payload,sourceRevisionId}' AS version \gset
SELECT studio.studio_priority_device_command(:'token','substo','knowledge_agent_tool',jsonb_build_object(
  'workerId','paste-race','jobId',:'job','leaseToken',:'lease','capability',:'lease','tool','read_source_chunk',
  'input',jsonb_build_object('sourceRevisionId',:'version')))->>'partId' AS part \gset
SELECT :'subject',:'job',:'lease',:'part',
  studio.studio_knowledge_paste_preview('fixture-paste-race','substo','fixture-paste-race-owner',:'subject',:'paste')->>'stamp';
