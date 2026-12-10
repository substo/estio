-- The old connector, local-project, Learn project and update-triage objects are gone. The Library-import path stays.
DO $$
DECLARE gone text[]:=ARRAY['studio_knowledge_local_project_job','studio_save_knowledge_local_project','studio_learn_project_command','studio_learn_project_answer',
  'studio_learn_project_device_command','studio_record_learn_effects','studio_record_learn_takeaway','studio_ensure_learn_source','studio_knowledge_learn_source_name',
  'studio_open_knowledge_discrepancy','studio_curator_discrepancy_question','studio_record_owner_knowledge','studio_clear_knowledge_update_triage',
  'studio_record_knowledge_update_triage','studio_queue_knowledge_intake_stages'];
BEGIN
 ASSERT NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio' AND p.proname=ANY(gone));
 ASSERT NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='studio'
   AND c.relname IN ('studio_knowledge_learn_projects','studio_knowledge_learn_areas','studio_knowledge_learn_questions','studio_knowledge_learn_core','studio_knowledge_update_triage'));
 ASSERT NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='studio' AND table_name='studio_knowledge_topics' AND column_name='setup_application');
 ASSERT NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='studio_curator_discrepancy_question');
 -- Kept on purpose: the Library import chain, outline triage and the single agent entries.
 ASSERT (SELECT count(DISTINCT p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio' AND p.proname IN
   ('studio_queue_import_knowledge','studio_start_import_knowledge','studio_queue_knowledge_curate','studio_prepare_knowledge_curator','studio_apply_knowledge_extraction_findings',
    'studio_request_knowledge_triage','studio_record_knowledge_agent_triage','studio_start_knowledge_learn_project','studio_ask_knowledge','studio_queue_knowledge_intake'))=10;
 ASSERT to_regclass('studio.studio_knowledge_triage_sweep') IS NOT NULL AND to_regclass('studio.studio_knowledge_agent_triage') IS NOT NULL;
 ASSERT pg_get_functiondef('studio.studio_request_knowledge_triage(text,text,text,text,uuid,text,jsonb,jsonb,bigint,text)'::regprocedure) NOT LIKE '%updates%';
 ASSERT pg_get_functiondef('studio.studio_knowledge_agent_device_command(text,text,text,jsonb,text,jsonb)'::regprocedure) NOT LIKE '%learn_project%';
END $$;
