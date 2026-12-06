-- Retire the hand-written synonym groups. The agent rephrases its own queries; search keeps ranking on any matching word.
CREATE OR REPLACE FUNCTION studio.studio_knowledge_search_query(p_query text) RETURNS tsquery
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(nullif(string_agg(quote_literal(l),' | '),'')::tsquery,''::tsquery)
 FROM unnest(tsvector_to_array(to_tsvector('pg_catalog.english',coalesce(p_query,'')))) AS l
$$;
