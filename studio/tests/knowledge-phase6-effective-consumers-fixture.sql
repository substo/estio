-- Run against the same dated facts and exact saved receipt citations as the validity assertions.
CREATE FUNCTION pg_temp.assert_effective_consumers(loc text,actor text,subject uuid,topic uuid,price uuid,seasonal uuid,
  original text,corrected text,scheduled text,watch_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  hash text:=encode(sha256(convert_to('synthetic orchard current reader','UTF8')),'hex');
  result jsonb; items jsonb; citation jsonb; entry jsonb; date_address jsonb; exact uuid;
  tool text; page_ids uuid[]; next_id uuid; page_id uuid; source uuid:=gen_random_uuid();
  evidence uuid:=gen_random_uuid(); future_evidence uuid:=gen_random_uuid(); draft_stamp jsonb;
  another_subject uuid; leaf uuid;
BEGIN
  PERFORM studio.studio_manage_knowledge_coding_grant(loc,'substo',actor,subject,'issue',NULL,hash);
  -- The effective row is also an eligible decision on this topic.
  UPDATE studio.studio_knowledge_statements SET payload=payload||'{"kind":"participant_decision"}'
  WHERE (location_id,id)=(loc,price);
  -- An unverified anchor on the future revision must not affect the current decision search.
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,authority)
  VALUES(loc,price,5,gen_random_uuid(),'{"code":{"feature":"future"},"quote":"Future-only code anchor."}','internal');

  FOREACH tool IN ARRAY ARRAY['read_overview','read_topic','search_decisions'] LOOP
    result:=studio.studio_read_knowledge_coding_grant('substo',hash,tool,
      CASE WHEN tool='read_overview' THEN '{}'::jsonb
        ELSE jsonb_build_object('topicId',topic,'query','orchard permit') END);
    ASSERT result->>'outcome'='ok',result::text;
    items:=result#>'{data,items}';
    SELECT value INTO entry FROM jsonb_array_elements(items) WHERE value->>'id'=price::text;
    ASSERT entry->>'revision'='4' AND entry->>'snippet'=original AND entry->>'kind'='participant_decision'
      AND entry->>'authority'=(studio.studio_knowledge_revision_effect(loc,price,4)).claim_authority,result::text;
    ASSERT position(scheduled IN result::text)=0 AND position(seasonal::text IN result::text)=0,result::text;
    SELECT ref INTO STRICT date_address FROM jsonb_array_elements(entry->'evidenceRefs') ref
      JOIN studio.studio_knowledge_statement_evidence e
      ON (e.location_id,e.statement_id,e.revision_no,e.evidence_id)=(loc,price,4,(ref->>'evidenceId')::uuid)
      WHERE e.payload->>'quote'=original;
    citation:=studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',date_address)->'data';
    ASSERT citation->>'quote'=original AND citation->>'revision'='4' AND citation->'historical'='false'
      AND citation->>'quoteSha256'=encode(sha256(convert_to(original,'UTF8')),'hex')
      AND citation->'byteRange'=jsonb_build_object('start',0,'end',octet_length(original)),citation::text;
  END LOOP;
  SELECT evidence_id INTO STRICT exact FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(loc,price,3);
  citation:=studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',
    jsonb_build_object('statementId',price,'revision',3,'evidenceId',exact))->'data';
  ASSERT citation->>'quote'=corrected AND citation->>'revision'='3' AND citation->'historical'='true',citation::text;
  SELECT evidence_id INTO STRICT exact FROM studio.studio_knowledge_statement_evidence
    WHERE (location_id,statement_id,revision_no)=(loc,price,5) AND payload->>'quote'=scheduled;
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',
    jsonb_build_object('statementId',price,'revision',5,'evidenceId',exact))->>'outcome'='unavailable';
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',
    date_address||'{"revision":5}')->>'outcome'='unavailable';

  result:=studio.studio_search_knowledge(loc,'orchard permit',subject,NULL);
  SELECT value INTO entry FROM jsonb_array_elements(result->'takeaways') WHERE value->>'id'=price::text;
  ASSERT entry->>'revision'='4' AND entry->>'statement'=original,result::text;
  citation:=studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',
    date_address||jsonb_build_object('evidenceId',entry->'evidence_id'))->'data';
  ASSERT entry->>'quote'=citation->>'quote',result::text;
  ASSERT position(scheduled IN result::text)=0 AND position(seasonal::text IN result::text)=0,result::text;
  ASSERT studio.studio_search_knowledge('different-location','orchard permit',subject,NULL)='{"layers":[],"takeaways":[]}'::jsonb;
  ASSERT studio.studio_read_knowledge_coding_grant('estio',hash,'read_overview','{}')->>'outcome'='denied';

  another_subject:=(studio.studio_create_knowledge_subject(loc,'substo',actor,gen_random_uuid(),'Other permits','product',
    ARRAY['feature'])->>'topicId')::uuid;
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_topic',jsonb_build_object('topicId',another_subject))->>'outcome'='unavailable';
  ASSERT studio.studio_search_knowledge(loc,'orchard permit',another_subject,NULL)->'takeaways'='[]'::jsonb;

  ASSERT studio.studio_knowledge_research_topic_visible(loc,topic);
  draft_stamp:=studio.studio_knowledge_overview_children(loc,topic);
  PERFORM studio.studio_knowledge_record_overview_stamp(loc,topic,draft_stamp);
  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,cited_insight_ids,stale,stale_since)
  VALUES(loc,topic,'Orchard permit',original,original,ARRAY[price],false,NULL)
  ON CONFLICT (location_id,topic_id) DO UPDATE SET headline=excluded.headline,summary=excluded.summary,brief=excluded.brief,
    cited_insight_ids=excluded.cited_insight_ids,stale=false,stale_since=NULL,model=NULL;
  ASSERT studio.studio_knowledge_research_brief_current(loc,topic), (
    SELECT jsonb_agg(jsonb_build_object('text',i.statement,'payload',e.payload,'visible',v.evidence_id IS NOT NULL))::text
    FROM studio.studio_knowledge_current_facts i
    LEFT JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id,e.revision_no)=(i.location_id,i.id,i.version)
    LEFT JOIN studio.studio_knowledge_research_evidence v USING (evidence_id)
    WHERE i.location_id=loc AND i.topic_id=topic);

  ASSERT studio.studio_search_knowledge(loc,'orchard permit',subject,NULL)->'layers' @> jsonb_build_array(jsonb_build_object('id',topic));

  -- A parent can still have an unchanged immediate snapshot when a child's effective facts change.
  PERFORM studio.studio_knowledge_record_overview_stamp(loc,subject,studio.studio_knowledge_overview_children(loc,subject));
  INSERT INTO studio.studio_knowledge_briefs(location_id,topic_id,headline,summary,brief,cited_insight_ids,stale,stale_since)
  VALUES(loc,subject,'Orchard permit',original,original,ARRAY[price],false,NULL)
  ON CONFLICT (location_id,topic_id) DO UPDATE SET headline=excluded.headline,summary=excluded.summary,brief=excluded.brief,
    cited_insight_ids=excluded.cited_insight_ids,stale=false,stale_since=NULL,model=NULL;
  ASSERT studio.studio_knowledge_research_brief_current(loc,subject);
  UPDATE studio.studio_knowledge_watches SET enabled=false,authorization_revoked=true WHERE (location_id,id)=(loc,watch_id);
  ASSERT NOT studio.studio_knowledge_research_brief_current(loc,topic);
  ASSERT studio.studio_search_knowledge(loc,'orchard office',subject,NULL)::text NOT LIKE '%accepts applications on Mondays%';
  UPDATE studio.studio_knowledge_watches SET enabled=true,authorization_revoked=false WHERE (location_id,id)=(loc,watch_id);
  ASSERT studio.studio_knowledge_research_brief_current(loc,topic);

  -- Give the saved child a stamp that reflects a fact before it expired.
  INSERT INTO studio.studio_knowledge_overview_stamps(location_id,topic_id,generation,children)
  SELECT loc,topic,max(generation)+1,jsonb_set(draft_stamp,ARRAY['statements',seasonal::text],'1')
  FROM studio.studio_knowledge_overview_stamps WHERE (location_id,topic_id)=(loc,topic);
  PERFORM studio.studio_knowledge_record_overview_stamp(loc,subject,studio.studio_knowledge_overview_children(loc,subject));
  UPDATE studio.studio_knowledge_briefs SET headline='Expired orchard permit',summary='Expired orchard permit',brief='Expired orchard permit'
  WHERE location_id=loc AND topic_id IN (topic,subject);
  ASSERT NOT studio.studio_knowledge_research_brief_current(loc,topic);
  ASSERT NOT studio.studio_knowledge_research_brief_current(loc,subject);
  ASSERT studio.studio_search_knowledge(loc,'orchard permit',subject,NULL)->'layers'='[]'::jsonb;
  result:=studio.studio_knowledge_subject_maintenance(loc,'substo',actor,subject,gen_random_uuid(),'summaries');
  ASSERT result->>'summaries'='1',result::text;
  ASSERT (SELECT count(*)=2 AND bool_and(stale) FROM studio.studio_knowledge_briefs
    WHERE location_id=loc AND topic_id IN (topic,subject));
  ASSERT studio.studio_knowledge_subject_maintenance(loc,'substo',actor,subject,gen_random_uuid(),'summaries')->>'summaries'='0';


  -- Attach different Library citations to each price revision. The legacy and linked tools use
  -- the same query with different bounds. Insert direct Library evidence as older imports did.
  INSERT INTO studio.studio_records(location_id,id,kind,title,payload)
  VALUES(loc,source,'reference','Orchard price record','{}');
  INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,source_id,payload,authority)
  SELECT loc,price,v.rev,v.id,source,jsonb_build_object('quote',v.quote,'source_version',s.version,'evidence_type','text'),'internal'
  FROM studio.studio_records s CROSS JOIN (VALUES (4,evidence,original),(5,future_evidence,scheduled)) v(rev,id,quote)
  WHERE (s.location_id,s.id)=(loc,source);
  ASSERT (SELECT count(*)=1 AND bool_and(f.evidence_id=evidence AND f.statement=original AND f.quote=original)
    FROM studio.studio_knowledge_research_findings(loc,ARRAY[source],NULL,40) f);
  ASSERT (SELECT count(*)=1 AND bool_and(f.evidence_id=evidence AND f.statement=original AND f.quote=original)
    FROM studio.studio_knowledge_research_findings(loc,NULL,ARRAY['%orchard%'],60) f);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_research_findings(loc,ARRAY[gen_random_uuid()],NULL,40));
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_research_findings(loc,NULL,ARRAY['%fifteen credits%'],60));
  ASSERT (SELECT count(*)=1 AND bool_and(f.id=evidence AND f.statement=original AND f.quote=original)
    FROM studio.studio_agent_evidence_options(loc,NULL,source,ARRAY[evidence,future_evidence]) f);
  UPDATE studio.studio_records SET payload='{"visibility":"private"}' WHERE (location_id,id)=(loc,source);
  ASSERT NOT EXISTS (SELECT FROM studio.studio_knowledge_research_findings(loc,ARRAY[source],NULL,40));
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',
    jsonb_build_object('statementId',price,'revision',4,'evidenceId',evidence))->>'outcome'='unavailable';
  ASSERT NOT (studio.studio_read_knowledge_coding_grant('substo',hash,'read_overview','{}')#>'{data,items}'
    @> jsonb_build_array(jsonb_build_object('id',price)));

  UPDATE studio.studio_knowledge_topics SET payload=payload||'{"visibility":"private"}' WHERE (location_id,id)=(loc,topic);
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_topic',jsonb_build_object('topicId',topic))->>'outcome'='unavailable';
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_citation',date_address)->>'outcome'='unavailable';
  ASSERT studio.studio_search_knowledge(loc,'orchard permit',subject,NULL)->'takeaways'='[]'::jsonb;
  UPDATE studio.studio_knowledge_topics SET payload=payload-'visibility' WHERE (location_id,id)=(loc,topic);

  -- Verify that hidden and expired Statements do not consume slots or become page cursors.
  leaf:=(studio.studio_create_knowledge_topic(loc,'substo',actor,gen_random_uuid(),subject,subject,'Pagination')->>'topicId')::uuid;
  UPDATE studio.studio_knowledge_statements SET topic_id=leaf WHERE location_id=loc AND id IN (price,seasonal);
  SET CONSTRAINTS ALL DEFERRED;
  FOR page_id IN SELECT gen_random_uuid() FROM generate_series(1,9) LOOP
    INSERT INTO studio.studio_knowledge_statements(location_id,id,subject_id,topic_id,status,authority,head_revision)
    VALUES(loc,page_id,subject,leaf,'approved','internal',1);
    INSERT INTO studio.studio_knowledge_statement_revisions(location_id,statement_id,revision_no,full_text,level_state,reason,original_status)
    VALUES(loc,page_id,1,'Paginated orchard fact.','derive','fixture','approved');
    INSERT INTO studio.studio_knowledge_statement_evidence(location_id,statement_id,revision_no,evidence_id,payload,authority)
    VALUES(loc,page_id,1,gen_random_uuid(),'{"quote":"Paginated orchard fact."}','internal');
    page_ids:=array_append(page_ids,page_id);
  END LOOP;
  SELECT array_agg(id ORDER BY id) INTO page_ids FROM unnest(page_ids) id;
  result:=studio.studio_read_knowledge_coding_grant('substo',hash,'read_topic',jsonb_build_object('topicId',leaf))->'data';
  next_id:=(result->>'nextStatementId')::uuid;
  ASSERT jsonb_array_length(result->'items')=8 AND next_id=page_ids[8],result::text;
  result:=studio.studio_read_knowledge_coding_grant('substo',hash,'read_topic',
    jsonb_build_object('topicId',leaf,'afterStatementId',next_id))->'data';
  ASSERT jsonb_array_length(result->'items')=1 AND result#>>'{items,0,id}'=page_ids[9]::text
    AND result->'nextStatementId'='null',result::text;

  UPDATE public."UserLocationRole" SET role='MEMBER' WHERE "locationId"=loc;
  ASSERT studio.studio_read_knowledge_coding_grant('substo',hash,'read_overview','{}')->>'outcome'='denied';
  ASSERT NOT has_function_privilege('authenticated','studio.studio_search_knowledge(text,text,uuid,text)','EXECUTE');
  ASSERT NOT has_function_privilege('anon','studio.studio_knowledge_research_findings(text,uuid[],text[],integer)','EXECUTE');
  ASSERT has_function_privilege('service_role','studio.studio_knowledge_research_brief_current(text,uuid)','EXECUTE');
  RAISE NOTICE 'Effective coding and draft readers, exact citations, pagination, stale briefs and access checks passed.';
END $$;
