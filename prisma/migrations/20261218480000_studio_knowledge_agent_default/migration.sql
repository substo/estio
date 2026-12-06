-- Agent mode is the default for every Location. A Location without a ready paired Mac still falls back to the earlier path,
-- so enabling the row changes nothing until a Mac is ready. The gate stays for now.
INSERT INTO studio.studio_knowledge_agent_locations(location_id)
SELECT id FROM public."Location" ON CONFLICT DO NOTHING;

CREATE FUNCTION studio.studio_enable_knowledge_agent_for_location() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO studio.studio_knowledge_agent_locations(location_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION studio.studio_enable_knowledge_agent_for_location() FROM PUBLIC;

CREATE TRIGGER studio_knowledge_agent_default AFTER INSERT ON public."Location"
 FOR EACH ROW EXECUTE FUNCTION studio.studio_enable_knowledge_agent_for_location();
