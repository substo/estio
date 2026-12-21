BEGIN;
SET LOCAL lock_timeout = '5s';

-- Evidence only. A digest cannot be picked up for delivery by a second process.
CREATE TABLE public."BuildRoutingDispatch" (
  "projectId" text NOT NULL CHECK ("projectId" = 'estio-pilot'),
  "attemptId" uuid NOT NULL,
  digest text NOT NULL CHECK (digest COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "previousRunDigest" text NOT NULL CHECK ("previousRunDigest" COLLATE "C" ~ '^[0-9a-f]{64}$'),
  signer text NOT NULL CHECK (signer COLLATE "C" ~ '^[0-9a-f]{64}$'),
  "expiresAt" timestamptz(3) NOT NULL CHECK (isfinite("expiresAt")),
  PRIMARY KEY ("projectId","attemptId"),
  FOREIGN KEY ("projectId","attemptId") REFERENCES public."BuildRoutingAttempt" ("projectId","attemptId")
    ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE FUNCTION public.build_check_dispatch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM public."BuildRoutingAttempt" a
    WHERE a."projectId" = NEW."projectId" AND a."attemptId" = NEW."attemptId"
      AND a.xmin = pg_current_xact_id()::xid AND a.sequence = 1
      AND NEW."expiresAt" > clock_timestamp()
      AND NEW."expiresAt" <= a."recordedAt" + interval '60 seconds'
  ) THEN
    RAISE EXCEPTION 'Dispatch requires a fresh attempt in this transaction' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON public."BuildRoutingDispatch" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_check_dispatch() FROM PUBLIC;
CREATE TRIGGER build_check_dispatch BEFORE INSERT ON public."BuildRoutingDispatch"
  FOR EACH ROW EXECUTE FUNCTION public.build_check_dispatch();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildRoutingDispatch"
  FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_routing_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildRoutingDispatch"
  FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
COMMIT;
