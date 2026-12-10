-- The retired Ask AI Knowledge contract leaves no database entry point, and the single agent entries remain.
DO $$
BEGIN
 ASSERT NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio'
   AND p.proname IN ('studio_apply_knowledge_setup','studio_prepare_knowledge_setup','studio_record_owner_statement'));
 ASSERT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio' AND p.proname='studio_ask_knowledge');
 ASSERT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio' AND p.proname='studio_start_knowledge_setup');
 ASSERT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='studio' AND p.proname='studio_request_conversation_learning');
 ASSERT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='studio' AND table_name='studio_knowledge_topics' AND column_name='setup_application');
END $$;
