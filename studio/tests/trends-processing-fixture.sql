-- Only synthetic actors, saved evidence and device heartbeats.
\o /dev/null
SELECT public.test_location('tp-est','estio');
SELECT public.test_location('tp-sub','substo');
SELECT public.test_location('tp-other','estio');
SELECT public.test_member('tp-est','tp_owner','admin');
SELECT public.test_member('tp-est','tp_teammate','admin');
SELECT public.test_member('tp-sub','tp_owner','admin');
SELECT public.test_member('tp-other','tp_owner','admin');
SELECT studio.studio_trends_set_enabled('tp-est','estio','tp_owner',true,0);
SELECT studio.studio_trends_set_enabled('tp-sub','substo','tp_owner',true,0);
SELECT studio.studio_trends_set_enabled('tp-other','estio','tp_owner',true,0);

INSERT INTO studio.studio_devices(id,location_id,app,name,platform,token_hash,request_id,created_by,seen_at,processing_enabled,desired_config,report)
SELECT v.id::uuid,v.location,v.app,v.name,'macOS',repeat(v.token,64),gen_random_uuid(),v.owner,
  clock_timestamp(),'true','{"features":{"text":true}}'::jsonb,
  '{"deviceAiRouteVersion":1,"handlers":["studio.library_summary"],"codex":{"ready":true,"authenticated":true,"loginMethod":"chatgpt"},"claude":{"ready":true,"authenticated":true,"loginMethod":"claudeai"},"capacity":{"codex":true,"claude":true}}'::jsonb
FROM (VALUES
 ('d0000000-0000-4000-8000-000000000001','tp-est','estio','Owner Mac','1','tp_owner'),
 ('d0000000-0000-4000-8000-000000000002','tp-est','estio','Second Mac','2','tp_owner'),
 ('d0000000-0000-4000-8000-000000000003','tp-est','estio','Teammate Mac','3','tp_teammate'),
 ('d0000000-0000-4000-8000-000000000004','tp-sub','substo','Substo Mac','4','tp_owner'),
 ('d0000000-0000-4000-8000-000000000005','tp-other','estio','Other Location Mac','5','tp_owner')
) v(id,location,app,name,token,owner);

CREATE TABLE public.estio_t5_disposable_marker (test text PRIMARY KEY);
INSERT INTO public.estio_t5_disposable_marker VALUES ('trends-processing');
GRANT SELECT ON public.estio_t5_disposable_marker TO estio_app;
\o
