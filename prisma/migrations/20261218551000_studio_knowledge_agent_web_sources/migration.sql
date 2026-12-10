-- Consumer web research on the single Knowledge agent. The quoted sources a Mac research pass publishes are Knowledge
-- evidence: each one is an excerpt under the subject's typed Website source (named for the site), never a Library record.
-- Each new quote starts one agent run through the same intake as every other connector item. Replays store and queue nothing.
CREATE OR REPLACE FUNCTION studio.studio_intake_consumer_web_sources(p_location text,p_app text,p_actor text,p_subject uuid,p_sources jsonb)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item jsonb; rec uuid; host text;
BEGIN
 IF jsonb_typeof(p_sources) IS DISTINCT FROM 'array' OR jsonb_array_length(p_sources)>4 THEN
   RAISE EXCEPTION 'Invalid web research sources' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_sources) ORDER BY value->>'url',value->>'quote' LOOP
   IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR NOT item ?& ARRAY['url','title','quote']
     OR item-ARRAY['url','title','quote']<>'{}' OR EXISTS (
       SELECT 1 FROM jsonb_each(item) f WHERE jsonb_typeof(f.value) IS DISTINCT FROM 'string'
     ) OR item->>'url' !~* '^https?://[^/@[:space:]]+([/?][^[:space:]]*)?$'
     OR length(item->>'url')>1000 OR length(btrim(item->>'title')) NOT BETWEEN 1 AND 160
     OR length(btrim(item->>'quote')) NOT BETWEEN 1 AND 450 THEN
     RAISE EXCEPTION 'Invalid web research source' USING ERRCODE='22023';
   END IF;
   IF p_subject IS NULL OR NOT EXISTS (
     SELECT 1 FROM studio.studio_knowledge_topics WHERE location_id=p_location AND id=p_subject AND payload ? 'subject'
   ) THEN CONTINUE; END IF;
   host:=lower(substring(item->>'url' FROM '^[A-Za-z][A-Za-z0-9+.-]*://([^/?#]+)'));
   rec:=studio.studio_knowledge_save_excerpt(p_location,p_subject,
     studio.studio_knowledge_ensure_source(p_location,p_subject,'website',host,jsonb_build_object('host',host)),btrim(item->>'quote'),
     jsonb_build_object('url',item->>'url'),
     jsonb_build_object('_title',btrim(item->>'title'),'_sourceUrl',item->>'url',
       'importEvidence',jsonb_build_object('method','knowledge_web_research','sourceUrl',item->>'url')),NULL,item->>'url');
   PERFORM studio.studio_queue_knowledge_intake(p_location,p_app,p_actor,rec,p_subject,NULL,'community');
 END LOOP;
END $$;
