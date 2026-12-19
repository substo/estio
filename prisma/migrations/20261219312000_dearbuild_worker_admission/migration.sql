BEGIN;
SET LOCAL lock_timeout = '5s';

-- Old clients have DML on the original Build tables only. Give the trigger,
-- never those clients, access to the project row. No dynamic SQL or caller paths.
CREATE FUNCTION public.build_guard_project_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $guard$
DECLARE
    locked integer;
BEGIN
    -- AFTER sees the final keys. A move participates in both scopes, in ID order.
    -- Repeated writes in one transaction share the same project row lock.
    PERFORM 1 FROM public."BuildProject"
      WHERE id IN (OLD."projectId", NEW."projectId")
      ORDER BY id COLLATE "C" FOR KEY SHARE;
    GET DIAGNOSTICS locked = ROW_COUNT;
    IF locked <> (CASE WHEN TG_OP = 'UPDATE' AND OLD."projectId" <> NEW."projectId" THEN 2 ELSE 1 END) THEN
        RAISE EXCEPTION 'Missing Build project guard';
    END IF;
    RETURN NULL;
END;
$guard$;
REVOKE ALL ON FUNCTION public.build_guard_project_write() FROM PUBLIC;

CREATE TRIGGER build_guard_write AFTER INSERT OR UPDATE OR DELETE ON public."BuildControl"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guard_write AFTER INSERT OR UPDATE OR DELETE ON public."BuildJob"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guard_write AFTER INSERT OR UPDATE OR DELETE ON public."BuildTalk"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guard_write AFTER INSERT OR UPDATE OR DELETE ON public."BuildNode"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guard_write AFTER INSERT OR UPDATE OR DELETE ON public."BuildEdge"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();

COMMIT;
