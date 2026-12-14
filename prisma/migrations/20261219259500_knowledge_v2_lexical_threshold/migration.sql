-- Keep the indexed trigram search in a function whose settings are not replayed by
-- later reader migrations. A fresh migration connection has not loaded pg_trgm yet.
DO $migration$
DECLARE
  trgm_schema text;
  original text;
  patched text;
BEGIN
  SELECT n.nspname INTO STRICT trgm_schema FROM pg_extension e
  JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm';

  -- Load the extension before setting the threshold on the new helper.
  EXECUTE format('SELECT %I.similarity($1,$1)',trgm_schema) USING 'lexical candidates';

  EXECUTE format($definition$
    CREATE FUNCTION studio.studio_knowledge_lexical_candidates(
      p_location text,p_subject uuid,p_query text,p_terms tsquery,p_quoted boolean
    ) RETURNS TABLE(id uuid,revision_no bigint,full_text text,document tsvector)
    LANGUAGE sql STABLE SET search_path='' SET pg_trgm.similarity_threshold='0.23' AS $search$
      SELECT d.statement_id,d.revision_no,d.full_text,d.document
      FROM studio.studio_knowledge_lexical_heads d
      WHERE (d.location_id,d.subject_id)=(p_location,p_subject)
        AND (d.document @@ p_terms OR (NOT p_quoted AND d.full_text OPERATOR(%I.%%) p_query))
    $search$;
  $definition$,trgm_schema);

  original:=pg_get_functiondef('studio.studio_knowledge_statement_search(text,uuid,uuid,boolean,text,date,uuid,integer,integer)'::regprocedure);
  patched:=replace(original,E'\n SET "pg_trgm.similarity_threshold" TO ''0.23''','');
  IF patched=original THEN RAISE EXCEPTION 'Missing lexical similarity threshold'; END IF;
  original:=patched;

  patched:=replace(original,format($old$SELECT d.statement_id AS id,d.revision_no,d.full_text,d.document
    FROM studio.studio_knowledge_lexical_heads d CROSS JOIN query q
    WHERE p_as_of IS NULL AND d.location_id=p_location AND d.subject_id=p_subject
      AND (d.document @@ q.ts OR (NOT q.quoted AND d.full_text OPERATOR(%I.%%) p_query))$old$,trgm_schema),
    $new$SELECT d.id,d.revision_no,d.full_text,d.document
    FROM query q
    CROSS JOIN LATERAL studio.studio_knowledge_lexical_candidates(p_location,p_subject,p_query,q.ts,q.quoted) d
    WHERE p_as_of IS NULL$new$);
  IF patched=original THEN RAISE EXCEPTION 'Missing indexed lexical candidate query'; END IF;
  EXECUTE patched;

  REVOKE ALL ON FUNCTION studio.studio_knowledge_lexical_candidates(text,uuid,text,tsquery,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
END $migration$;
