-- The Knowledge chat no longer uses the turn-keyed Ask AI contract (studio.agent.v5 setup and v6 to v10).
-- One Knowledge agent answers, sets up subjects, learns threads and projects, and records pasted text
-- through studio_ask_knowledge, studio_start_knowledge_setup and the conversation-learning requests.
-- These three functions were reachable only from that contract. No other function calls them
-- (checked against pg_depend and prosrc in production and in the migration chain).
-- Kept on purpose: the setup_application column, which studio_build_selected_text_snapshot still reads
-- for old setup snapshots, and every stored turn, record, source, excerpt, takeaway, citation and topic.
DROP FUNCTION IF EXISTS studio.studio_apply_knowledge_setup(text, text, text, uuid, uuid, uuid, integer, boolean);
DROP FUNCTION IF EXISTS studio.studio_prepare_knowledge_setup(text, text, text, uuid);
DROP FUNCTION IF EXISTS studio.studio_record_owner_statement(text, text, text, uuid, uuid, uuid, text);
