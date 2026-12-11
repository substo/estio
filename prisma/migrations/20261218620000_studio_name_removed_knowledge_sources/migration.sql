-- The evidence-store migration gave every source whose watch had already been deleted the placeholder name
-- "Removed source", which the Knowledge screens showed as a real source name. Give each a name that says what
-- it holds. The name is display text only; nothing else reads it.
UPDATE studio.studio_knowledge_subject_sources
SET name = CASE kind
  WHEN 'coding_threads' THEN 'Earlier coding threads'
  WHEN 'local_project' THEN 'Earlier project changes'
  WHEN 'website' THEN 'Earlier web page'
  ELSE 'Earlier source'
END
WHERE name = 'Removed source' AND watch_id IS NULL AND library_record_id IS NULL;
