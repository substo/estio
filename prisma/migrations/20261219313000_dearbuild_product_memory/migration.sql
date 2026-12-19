BEGIN;
SET LOCAL lock_timeout = '5s';

-- One row per 2.3a event. Only content commands carry a body. Reviews
-- inherit it on replay, so there is no mutable head or duplicate payload.
CREATE TABLE public."BuildMemoryEvent" (
    "projectId" text NOT NULL,
    "subjectId" text NOT NULL,
    app text NOT NULL CHECK (app IN ('estio', 'substo', 'both')),
    position bigint NOT NULL CHECK (position > 0),
    "eventId" text NOT NULL,
    "recordId" text NOT NULL,
    revision integer NOT NULL CHECK (revision > 0),
    "expectedRevision" integer NOT NULL CONSTRAINT "BuildMemoryEvent_expectedRevision" CHECK ("expectedRevision" = revision - 1),
    actor text NOT NULL CHECK (actor IN ('owner', 'reviewer', 'agent', 'system')),
    "actorId" text NOT NULL,
    "at" timestamptz(3) NOT NULL CHECK (isfinite("at")),
    source text NOT NULL CHECK (source IN ('feedback', 'conversation', 'story', 'release', 'check', 'review')),
    "sourceId" text NOT NULL,
    action text NOT NULL,
    reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 4000),
    kind text,
    "text" text CHECK (length("text") BETWEEN 1 AND 4000),
    "evidenceSourceId" text,
    "sourceRevision" text,
    "evidenceRecordId" text,
    "evidenceRevision" integer,
    supersedes integer,

    PRIMARY KEY ("projectId", "eventId"),
    FOREIGN KEY ("projectId", "subjectId") REFERENCES public."BuildNode" ("projectId", id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "BuildMemoryEvent_ids" CHECK (
        "eventId" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
        AND "recordId" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
        AND "actorId" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
        AND "sourceId" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$'
        AND ("evidenceSourceId" IS NULL OR "evidenceSourceId" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$')
        AND ("sourceRevision" IS NULL OR "sourceRevision" COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$')
    ),
    CONSTRAINT "BuildMemoryEvent_command" CHECK (
        ((action = 'record' AND kind IN ('feedback', 'observation', 'check') AND revision = 1)
         OR (action = 'draft' AND kind IN ('goal', 'decision') AND revision = 1)
         OR (action IN ('edit', 'accept', 'dismiss', 'supersede') AND kind IS NULL AND revision > 1)) IS TRUE
        AND (source = 'feedback') = (kind IS NOT DISTINCT FROM 'feedback')
        AND (action = 'supersede') = (supersedes IS NOT NULL)
    ),
    CONSTRAINT "BuildMemoryEvent_body" CHECK (
        CASE WHEN action IN ('record', 'draft', 'edit') THEN
            "text" IS NOT NULL AND (
                ("evidenceSourceId" IS NOT NULL AND "sourceRevision" IS NOT NULL
                 AND "evidenceRecordId" IS NULL AND "evidenceRevision" IS NULL)
                OR ("evidenceSourceId" IS NULL AND "sourceRevision" IS NULL
                    AND "evidenceRecordId" IS NOT NULL AND "evidenceRevision" IS NOT NULL)
            )
        ELSE num_nonnulls("text", "evidenceSourceId", "sourceRevision", "evidenceRecordId", "evidenceRevision") = 0 END
    )
);

-- Revision one reserves the record across the project. Every later row must
-- follow that same chain. Position is a separate, exact-scope append cursor.
CREATE UNIQUE INDEX "BuildMemoryEvent_projectId_recordId_revision_key"
    ON public."BuildMemoryEvent" ("projectId", "recordId", revision);
CREATE UNIQUE INDEX "BuildMemoryEvent_projectId_subjectId_app_position_key"
    ON public."BuildMemoryEvent" ("projectId", "subjectId", app, position);
CREATE UNIQUE INDEX "BuildMemoryEvent_original_feedback"
    ON public."BuildMemoryEvent" ("projectId", "sourceId") WHERE kind = 'feedback';
-- One initial acceptance (NULL) and one successor per accepted revision.
CREATE UNIQUE INDEX "BuildMemoryEvent_acceptance_chain"
    ON public."BuildMemoryEvent" ("projectId", "recordId", supersedes) NULLS NOT DISTINCT
    WHERE action IN ('accept', 'supersede');

-- BEFORE sees only earlier inserts, including in a multi-row statement.
-- Immutable targets need no row locks. Unique indexes arbitrate competing
-- appends even if two transactions read the same predecessor.
CREATE FUNCTION public.build_check_memory_append() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $check$
BEGIN
    IF NEW.position > 1 AND NOT EXISTS (
        SELECT FROM public."BuildMemoryEvent" e
        WHERE (e."projectId", e."subjectId", e.app, e.position) =
              (NEW."projectId", NEW."subjectId", NEW.app, NEW.position - 1)
    ) THEN
        RAISE EXCEPTION 'Missing memory position' USING ERRCODE = '23514';
    END IF;
    IF NEW.revision > 1 AND NOT EXISTS (
        SELECT FROM public."BuildMemoryEvent" e
        WHERE (e."projectId", e."recordId", e.revision) =
              (NEW."projectId", NEW."recordId", NEW."expectedRevision")
          AND e."subjectId" = NEW."subjectId" AND e.app = NEW.app
          AND e.position < NEW.position AND e."at" <= NEW."at"
          AND e.action <> 'record'
          AND (NEW.action = 'edit' OR e.action IN ('draft', 'edit'))
    ) THEN
        RAISE EXCEPTION 'Invalid memory predecessor' USING ERRCODE = '23514';
    END IF;
    IF NEW."evidenceRecordId" IS NOT NULL AND NOT EXISTS (
        SELECT FROM public."BuildMemoryEvent" e
        WHERE (e."projectId", e."recordId", e.revision) =
              (NEW."projectId", NEW."evidenceRecordId", NEW."evidenceRevision")
          AND e."subjectId" = NEW."subjectId" AND e.app = NEW.app
          AND e.position < NEW.position AND e."at" <= NEW."at"
    ) THEN
        RAISE EXCEPTION 'Invalid memory citation' USING ERRCODE = '23514';
    END IF;
    IF NEW.supersedes IS NOT NULL AND NOT EXISTS (
        SELECT FROM public."BuildMemoryEvent" e
        WHERE (e."projectId", e."recordId", e.revision) =
              (NEW."projectId", NEW."recordId", NEW.supersedes)
          AND e."subjectId" = NEW."subjectId" AND e.app = NEW.app
          AND e.position < NEW.position AND e.revision < NEW."expectedRevision"
          AND e.action IN ('accept', 'supersede')
    ) THEN
        RAISE EXCEPTION 'Invalid memory supersession' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$check$;

CREATE FUNCTION public.build_reject_memory_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $immutable$
BEGIN
    RAISE EXCEPTION 'Build memory is append only' USING ERRCODE = '23514';
END;
$immutable$;

REVOKE ALL ON FUNCTION public.build_check_memory_append() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_reject_memory_mutation() FROM PUBLIC;

CREATE TRIGGER build_check_memory BEFORE INSERT ON public."BuildMemoryEvent"
    FOR EACH ROW EXECUTE FUNCTION public.build_check_memory_append();
CREATE TRIGGER build_memory_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildMemoryEvent"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_memory_mutation();
-- Participate in the existing project admission fence without locking other projects.
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildMemoryEvent"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();

COMMIT;
