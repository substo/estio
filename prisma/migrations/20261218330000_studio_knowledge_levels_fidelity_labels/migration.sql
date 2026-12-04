-- Mirrors readingLevelFidelityIssues in lib/studio/knowledge-reading-levels-policy.ts.
CREATE OR REPLACE FUNCTION studio.studio_reading_levels_faithful(p_levels jsonb,p_source text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 src text:=studio.studio_strip_citation_tokens(coalesce(p_source,''));
 headline text:=btrim(p_levels->>'headline');
 status_pattern constant text:='(planned|proposed|draft|tentative|unconfirmed|unverified|speculative|upcoming)';
 status_word constant text:='\m'||status_pattern||'\M';
 status_label constant text:='^'||status_pattern||'[[:space:]]*:[[:space:]]*(.*)$';
 status_modifier constant text:=status_word||'[ \t]+([a-z]+)\M';
 status_link constant text:='[[:space:]]+(?:and|or)[[:space:]]+'||status_word;
 -- Require the full status list even though the subject capture is non-greedy.
 status_claim constant text:='(.*?)\m(?:is|are|stays?|remains?)[[:space:]]+(?:marked[[:space:]]+)?('||status_word||
   '(?:'||status_link||')*)(?!'||status_link||')';
 content_word constant text:='[A-Za-z]{4,}';
 stop_words constant text[]:=ARRAY[
   'about','after','also','another','because','before','being','both','could','does',
   'each','from','have','into','more','most','only','other','others','over','same',
   'should','some','such','than','that','their','them','then','there','these','they',
   'this','those','through','under','until','very','were','what','when','where','which','while',
   'will','with','without','would','your'
 ];
BEGIN
 RETURN NOT EXISTS (
   WITH source_sentences AS (
     SELECT regexp_replace(sentence COLLATE pg_catalog."C",'^[[:space:]]+|[[:space:]]+$','','g') AS sentence
     FROM regexp_split_to_table(src,'[.!?;\n]+') sentence
     WHERE sentence COLLATE pg_catalog."C" ~ '[^[:space:]]'
   ), source_details AS (
     SELECT lower(label[1]) AS status, label[2] AS detail, false AS modifier
     FROM source_sentences CROSS JOIN LATERAL regexp_matches(sentence,status_label,'i') label
     UNION ALL
     SELECT lower(pair[1]), pair[2], true
     FROM source_sentences CROSS JOIN LATERAL regexp_matches(sentence,status_modifier,'gi') pair
     UNION ALL
     SELECT lower(word[1]), claim[1], false
     FROM source_sentences CROSS JOIN LATERAL regexp_matches(sentence,status_claim,'gi') claim
     CROSS JOIN LATERAL regexp_matches(claim[2] COLLATE pg_catalog."C",status_word,'gi') word
   ), source_words AS (
     SELECT status, modifier, regexp_replace(regexp_replace(lower(token[1]),'sses$','ss'),'([^s])s$','\1') AS stem
     FROM source_details CROSS JOIN LATERAL regexp_matches(detail COLLATE pg_catalog."C",content_word,'g') token
     WHERE lower(token[1] COLLATE pg_catalog."C")<>ALL(stop_words)
       AND token[1] COLLATE pg_catalog."C" !~* status_word
   ), claims AS (
     SELECT is_headline, claim[1] AS subject, lower(word[1] COLLATE pg_catalog."C") AS status
     FROM (
       SELECT headline AS line, true AS is_headline
       UNION ALL SELECT coalesce(b->>'text',b#>>'{}'), false FROM jsonb_array_elements(p_levels->'bullets') b
     ) levels
     CROSS JOIN LATERAL regexp_split_to_table(line,'[.!?;:\n]+') clause
     CROSS JOIN LATERAL regexp_matches(clause COLLATE pg_catalog."C",status_claim,'gi') claim
     CROSS JOIN LATERAL regexp_matches(claim[2] COLLATE pg_catalog."C",status_word,'gi') word
   ), headline_statuses AS (
     SELECT status FROM claims WHERE is_headline
     UNION ALL
     SELECT lower(prefix[1] COLLATE pg_catalog."C")
     FROM regexp_matches(headline COLLATE pg_catalog."C",'^'||status_word,'i') prefix
     WHERE NOT EXISTS (
       SELECT 1 FROM regexp_matches(headline COLLATE pg_catalog."C",'^'||status_modifier,'i') pair
       JOIN source_words ON modifier AND source_words.status=lower(pair[1] COLLATE pg_catalog."C")
         AND stem=regexp_replace(regexp_replace(lower(pair[2] COLLATE pg_catalog."C"),'sses$','ss'),'([^s])s$','\1')
       WHERE length(pair[2])>=4 AND lower(pair[2] COLLATE pg_catalog."C")<>ALL(stop_words)
         AND pair[2] COLLATE pg_catalog."C" !~* status_word
     )
   )
   SELECT 1 FROM headline_statuses h
   WHERE EXISTS (SELECT 1 FROM source_sentences WHERE sentence !~* ('\m'||h.status||'\M'))
   UNION ALL
   SELECT 1 FROM claims
   WHERE NOT EXISTS (
     SELECT 1 FROM regexp_matches(claims.subject COLLATE pg_catalog."C",content_word,'g') token
     JOIN source_words ON source_words.status=claims.status
       AND stem=regexp_replace(regexp_replace(lower(token[1] COLLATE pg_catalog."C"),'sses$','ss'),'([^s])s$','\1')
     WHERE lower(token[1] COLLATE pg_catalog."C")<>ALL(stop_words)
       AND token[1] COLLATE pg_catalog."C" !~* status_word
   )
 );
END $$;
