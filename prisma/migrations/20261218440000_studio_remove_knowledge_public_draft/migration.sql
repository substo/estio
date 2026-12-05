-- The Website area owns public pages. Keep the existing Knowledge drafts for recovery.
DROP FUNCTION studio.studio_save_knowledge_public_draft(text, text, text, uuid, integer, text, uuid[]);
