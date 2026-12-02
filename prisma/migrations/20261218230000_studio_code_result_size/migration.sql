-- A living-code batch (up to ~74 KB of features plus changes) may exceed 64 KB. The device complete path accepts it up to
-- 115000 bytes of jsonb text, so the stored result must allow the same bound (conversation results stay at 650000).
ALTER TABLE studio.studio_jobs DROP CONSTRAINT studio_jobs_result_check,
  ADD CONSTRAINT studio_jobs_result_check CHECK (result IS NULL OR (jsonb_typeof(result)='object' AND octet_length(result::text)
    <= (CASE WHEN jsonb_typeof(result->'turns')='array' AND jsonb_typeof(result->'positions')='object' THEN 650000
             WHEN result->>'codeChanges'='true' THEN 115000
             ELSE 65536 END))) NOT VALID;
ALTER TABLE studio.studio_jobs VALIDATE CONSTRAINT studio_jobs_result_check;
