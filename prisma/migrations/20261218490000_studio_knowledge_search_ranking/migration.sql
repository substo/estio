-- search_knowledge ranks on any matching word (OR) instead of requiring every word, with generic synonym groups
-- so paraphrases reach the same takeaways. Trigram similarity stays as the fallback. Not tied to any Location.
CREATE FUNCTION studio.studio_knowledge_search_query(p_query text) RETURNS tsquery
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH base AS (SELECT to_tsvector('pg_catalog.english',coalesce(p_query,'')) AS v),
 groups(words) AS (VALUES
  (ARRAY['font','typeface','typography','type','text','size','scale']),
  (ARRAY['banned','forbidden','prohibited','avoid','never','must not','not allowed','phrase','wording']),
  (ARRAY['open','close','expand','collapse','toggle','show','hide']),
  (ARRAY['duplicate','already','repeat','again','redundant','stated','twice']),
  (ARRAY['record','recorded','save','store','keep','capture','remember']),
  (ARRAY['deploy','release','ship','publish','launch']),
  (ARRAY['screen','viewport','window','page','display']),
  (ARRAY['wide','width','column','measure','margin']),
  (ARRAY['start','begin','trigger','kick','initiate','loop','cycle']),
  (ARRAY['name','called','title','label','rename']),
  (ARRAY['change','edit','modify','update','revise','amend']),
  (ARRAY['skip','ignore','dismiss','reject','discard','decline']),
  (ARRAY['thread','conversation','chat','discussion'])),
 extra AS (
  SELECT string_agg(w,' ') AS t FROM (
   SELECT DISTINCT unnest(g.words) AS w FROM groups g,base b
   WHERE EXISTS (SELECT 1 FROM unnest(g.words) m WHERE m NOT LIKE '% %' AND b.v @@ plainto_tsquery('pg_catalog.english',m))) x),
 lex AS (
  SELECT DISTINCT unnest(tsvector_to_array(to_tsvector('pg_catalog.english',coalesce(p_query,'')||' '||coalesce((SELECT t FROM extra),'')))) AS l)
 SELECT coalesce(nullif(string_agg(quote_literal(l),' | '),'')::tsquery,''::tsquery) FROM lex
$$;
REVOKE ALL ON FUNCTION studio.studio_knowledge_search_query(text) FROM PUBLIC;

DO $migration$
DECLARE def text;
BEGIN
 def:=pg_get_functiondef('studio.studio_knowledge_agent_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer)'::regprocedure);
 IF position('websearch_to_tsquery(''pg_catalog.english'',p_query)' IN def)=0 THEN RAISE EXCEPTION 'Search definition changed'; END IF;
 def:=replace(def,'websearch_to_tsquery(''pg_catalog.english'',p_query)','studio.studio_knowledge_search_query(p_query)');
 EXECUTE def;
END $migration$;
