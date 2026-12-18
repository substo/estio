-- Existing Studio API grants are restored separately. These extra calls are
-- made directly by the trusted server, never by browser or provider roles.
ALTER DATABASE :"db" SET search_path = public, extensions;
REVOKE CONNECT ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO estio_app, estio_backup;
SELECT format('GRANT EXECUTE ON FUNCTION %s TO estio_app',oid::regprocedure)
FROM pg_proc WHERE pronamespace='studio'::regnamespace AND prokind='f'
 AND ((NOT prosecdef AND provolatile IN ('i','s')) OR proname IN (
 'platform_require_active_profile','studio_device_local_ai_route','studio_knowledge_snapshot_current',
 'studio_approve_script_template','studio_build_video_template_snapshot','studio_confirm_video_destination',
 'studio_propose_script_template','studio_queue_knowledge_intake','studio_request_import_knowledge',
 'studio_revoke_video_destination','studio_save_content_template_selection',
 'studio_import_knowledge_wait_reason','studio_import_result_changes','studio_import_result_runs',
 'studio_import_result_summary','studio_knowledge_code_revision_current','studio_knowledge_current_topic',
 'studio_knowledge_destination_paths','studio_knowledge_is_library_video','studio_knowledge_raw_source_version',
 'studio_knowledge_topic_key','studio_knowledge_topic_scope','studio_knowledge_video_claim_current',
 'studio_video_destination_current','studio_video_destination_mode')) \gexec

-- Run through psql -f so the relative include resolves on the maintenance host.
\ir dispatch-grants.sql
