BEGIN;
SET LOCAL lock_timeout = '5s';

-- The immutable observation already IS the save receipt. A recovered inbox
-- marker alone says nothing about earlier sends.
CREATE TABLE public."BuildRoutingInbox" (
    "projectId" text NOT NULL CHECK ("projectId" = 'estio-pilot'),
    "eventId" text NOT NULL,
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("recordedAt")),
    PRIMARY KEY ("projectId", "eventId"),
    FOREIGN KEY ("projectId", "eventId") REFERENCES public."BuildReviewNote" ("projectId", "eventId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

-- No lease or executable payload. An attempt without a terminal receipt
-- remains uncertain indefinitely. Only a proven rejection can have a successor.
CREATE TABLE public."BuildRoutingAttempt" (
    "projectId" text NOT NULL,
    "eventId" text NOT NULL,
    sequence integer NOT NULL CHECK (sequence > 0),
    "attemptId" uuid NOT NULL,
    "classificationRevision" integer NOT NULL,
    "talkId" text NOT NULL CHECK ("talkId" COLLATE "C" ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$'
        AND "talkId" COLLATE "C" !~* '^(execution-|job:|external-t3:|thread:)|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'),
    "threadDigest" text NOT NULL CHECK ("threadDigest" COLLATE "C" ~ '^[a-f0-9]{64}$'),
    "workerId" text NOT NULL CHECK ("workerId" COLLATE "C" ~ '^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$'),
    "policyRevision" integer NOT NULL CHECK ("policyRevision" > 0),
    "historyProofId" uuid NOT NULL,
    "previousReceiptId" uuid,
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("recordedAt")),
    PRIMARY KEY ("projectId", "eventId", sequence),
    UNIQUE ("projectId", "attemptId"),
    UNIQUE ("projectId", "historyProofId"),
    CHECK (("previousReceiptId" IS NULL) = (sequence = 1)),
    CHECK ("attemptId"::text ~ '^.{14}4...-[89ab]' AND "historyProofId"::text ~ '^.{14}4...-[89ab]'),
    FOREIGN KEY ("projectId", "eventId") REFERENCES public."BuildRoutingInbox" ("projectId", "eventId")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("projectId", "eventId", "classificationRevision")
        REFERENCES public."BuildReviewNoteAssociation" ("projectId", "eventId", revision)
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE public."BuildRoutingReceipt" (
    "projectId" text NOT NULL,
    "attemptId" uuid NOT NULL,
    "receiptId" uuid NOT NULL CHECK ("receiptId"::text ~ '^.{14}4...-[89ab]'),
    outcome text NOT NULL CHECK (outcome IN ('rejected','confirmed')),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("recordedAt")),
    PRIMARY KEY ("projectId", "attemptId"),
    UNIQUE ("projectId", "receiptId"),
    FOREIGN KEY ("projectId", "attemptId") REFERENCES public."BuildRoutingAttempt" ("projectId", "attemptId")
        ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE FUNCTION public.build_check_routing_insert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    IF TG_TABLE_NAME = 'BuildRoutingInbox' THEN
        IF NOT EXISTS (SELECT FROM public."BuildReviewNote" n
            WHERE (n."projectId", n."eventId") = (NEW."projectId", NEW."eventId")
              AND n."editionKey" = 'estio' AND n.origin = 'https://estio.co'
              AND n.environment = 'production' AND n."routeTemplate" = '/studio/library') THEN
            RAISE EXCEPTION 'Invalid routing scope' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
    END IF;

    -- Wait for participating writers, then use a fresh statement snapshot.
    -- The unique sequence also arbitrates competing successors of one receipt.
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Routing requires read committed' USING ERRCODE = '23514';
    END IF;
    PERFORM 1 FROM public."BuildProject" WHERE id = NEW."projectId" FOR UPDATE;
    IF NEW.sequence > 1 AND NOT EXISTS (
        SELECT FROM public."BuildRoutingAttempt" a
        JOIN public."BuildRoutingReceipt" r USING ("projectId", "attemptId")
        WHERE (a."projectId", a."eventId", a.sequence) = (NEW."projectId", NEW."eventId", NEW.sequence - 1)
          AND r."receiptId" = NEW."previousReceiptId" AND r.outcome = 'rejected'
    ) THEN
        RAISE EXCEPTION 'Missing routing rejection' USING ERRCODE = '23514';
    END IF;

    -- Talk is mutable. Check and lock its local binding on insert, retaining
    -- the historical reference even if the discussion later moves or closes.
    PERFORM 1 FROM public."BuildReviewNoteAssociation" j
    JOIN public."BuildReviewNote" n USING ("projectId", "eventId")
    JOIN public."BuildTalk" t ON t."projectId" = j."projectId" AND t.id = NEW."talkId"
    JOIN public."BuildNode" f ON f."projectId" = j."projectId" AND f.id = j."featureId"
    JOIN public."BuildNode" p ON p."projectId" = j."projectId" AND p.id = j."pageId"
    JOIN public."BuildEdge" e ON e."projectId" = j."projectId" AND e.id = j."edgeId"
    JOIN public."BuildControl" c ON c."projectId" = j."projectId" AND c.id = 'build'
    WHERE (j."projectId", j."eventId", j.revision) = (NEW."projectId", NEW."eventId", NEW."classificationRevision")
      AND NOT EXISTS (SELECT FROM public."BuildReviewNoteAssociation" newer
          WHERE (newer."projectId", newer."eventId") = (j."projectId", j."eventId") AND newer.revision > j.revision)
      AND j."authorId" = n."reviewerId" AND j."editionKey" = 'estio' AND j.disposition = 'request'
      AND f.revision = j."featureRevision" AND p.revision = j."pageRevision"
      AND p.spec->>'sourceRevision' = j."pageSourceRevision" AND c.worker->>'head' = j."inventoryHead"
      AND (e."fromId", e."toId", e.kind) = (p.id, f.id, 'contains')
      AND e.evidence = jsonb_build_object('coverage','confirmed','source',j."edgeSource",'revision',j."edgeRevision")
      AND t.state = 'idle' AND NOT t.plan ?| ARRAY['executionJobId','archived','subjectReview']
      AND t.plan->'subject' = jsonb_build_object('id', f.id, 'app', j."editionKey", 'revision', f.revision)
      AND t."threadId" COLLATE "C" ~ '^[a-zA-Z0-9:._-]{1,120}$'
      AND encode(sha256(convert_to(t."threadId", 'UTF8')), 'hex') = NEW."threadDigest"
      AND NOT EXISTS (SELECT FROM public."BuildTalk" other WHERE other."projectId" = j."projectId"
          AND (other."threadId" = t.id OR (other."threadId" = t."threadId" AND other.id <> t.id)))
    FOR SHARE OF t, f, p, e, c;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid routing destination' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

REVOKE ALL ON public."BuildRoutingInbox", public."BuildRoutingAttempt", public."BuildRoutingReceipt" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_check_routing_insert() FROM PUBLIC;
CREATE TRIGGER build_check_routing BEFORE INSERT ON public."BuildRoutingInbox"
    FOR EACH ROW EXECUTE FUNCTION public.build_check_routing_insert();
CREATE TRIGGER build_check_routing BEFORE INSERT ON public."BuildRoutingAttempt"
    FOR EACH ROW EXECUTE FUNCTION public.build_check_routing_insert();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildRoutingInbox"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildRoutingAttempt"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildRoutingReceipt"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_routing_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildRoutingInbox"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
CREATE TRIGGER build_routing_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildRoutingAttempt"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();
CREATE TRIGGER build_routing_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildRoutingReceipt"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();

COMMIT;
