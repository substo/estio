CREATE FUNCTION public.conversation_outreach_active() RETURNS boolean
LANGUAGE sql VOLATILE AS $$ SELECT false $$;
