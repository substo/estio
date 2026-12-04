-- Mirrors readingLevelFidelityIssues in lib/studio/knowledge-reading-levels-policy.ts.
CREATE OR REPLACE FUNCTION studio.studio_reading_levels_faithful(p_levels jsonb,p_source text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 src text:=studio.studio_strip_citation_tokens(coalesce(p_source,''));
 status_word constant text:='\m(planned|proposed|draft|tentative|unconfirmed|unverified|speculative|upcoming)\M';
 status_claim constant text:='(.*?)\m(?:is|are)[[:space:]]+(?:planned|proposed|draft|tentative|unconfirmed)\M';
 content_word constant text:='[A-Za-z]{4,}';
 stop_words constant text[]:=ARRAY[
   'about','after','also','another','because','before','being','both','could','does',
   'each','from','have','into','more','most','only','other','others','over','same',
   'should','some','such','than','that','their','them','then','there','these','they',
   'this','those','through','under','very','were','what','when','where','which','while',
   'will','with','without','would','your'
 ];
 source_words text[];
BEGIN
 IF p_levels->>'headline' ~* status_word AND EXISTS (
   SELECT 1 FROM regexp_split_to_table(src,'[.!?;\n]+') s WHERE btrim(s)<>'' AND s !~* status_word
 ) THEN RETURN false; END IF;

 source_words:=ARRAY(
   SELECT DISTINCT regexp_replace(lower(token[1] COLLATE pg_catalog."C"),'s$','')
   FROM regexp_split_to_table(src,'[.!?;\n]+') sentence
   CROSS JOIN LATERAL regexp_matches(sentence COLLATE pg_catalog."C",content_word,'g') token
   WHERE sentence COLLATE pg_catalog."C" ~* status_word
     AND lower(token[1] COLLATE pg_catalog."C")<>ALL(stop_words)
     AND token[1] COLLATE pg_catalog."C" !~* status_word
 );

 RETURN NOT EXISTS (
   SELECT 1
   FROM (
     SELECT p_levels->>'headline' AS line
     UNION ALL SELECT b#>>'{}' FROM jsonb_array_elements(p_levels->'bullets') b
   ) levels
   CROSS JOIN LATERAL regexp_split_to_table(line,'[.!?;:\n]+') clause
   CROSS JOIN LATERAL regexp_matches(clause COLLATE pg_catalog."C",status_claim,'gi') claim
   WHERE NOT EXISTS (
     SELECT 1 FROM regexp_matches(claim[1] COLLATE pg_catalog."C",content_word,'g') token
     WHERE lower(token[1] COLLATE pg_catalog."C")<>ALL(stop_words)
       AND token[1] COLLATE pg_catalog."C" !~* status_word
       AND regexp_replace(lower(token[1] COLLATE pg_catalog."C"),'s$','')=ANY(source_words)
   )
 );
END $$;
