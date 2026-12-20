BEGIN;
SET LOCAL lock_timeout = '5s';

-- Match JavaScript trim and UTF-16 length without changing the saved text.
-- A supplementary code point occupies two UTF-16 units. PostgreSQL uses UTF8.
CREATE FUNCTION public.build_review_prose(value text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
    SELECT char_length(value) + regexp_count(value COLLATE "C", U&'[\+010000-\+10FFFF]') <= 4000
       AND btrim(value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
$$;

-- The note itself is the durable receipt. No default project, mutable assignment,
-- ticket reference, raw request or approval state.
CREATE TABLE public."BuildReviewNote" (
    "projectId" text NOT NULL,
    "eventId" text NOT NULL,
    "reviewerId" text NOT NULL,
    "editionKey" text NOT NULL CHECK ("editionKey" IN ('estio', 'substo')),
    origin text NOT NULL CHECK (origin COLLATE "C" ~ '^https://[a-z0-9-]+([.][a-z0-9-]+)+$'),
    environment text NOT NULL CHECK (environment = 'production'),
    "releaseRevision" text NOT NULL CHECK ("releaseRevision" COLLATE "C" ~ '^[0-9a-f]{40}$'),
    "buildId" text NOT NULL CHECK ("buildId" COLLATE "C" ~ '^[A-Za-z0-9_-]{1,128}$'),
    "sourceFingerprint" text NOT NULL CHECK ("sourceFingerprint" COLLATE "C" ~ '^[0-9a-f]{64}$'),
    "captureBinding" text NOT NULL CHECK ("captureBinding" COLLATE "C" ~ '^[0-9a-f]{64}$'),
    "requestFingerprint" text NOT NULL CHECK ("requestFingerprint" COLLATE "C" ~ '^[0-9a-f]{64}$'),
    "recordedAt" timestamptz(3) NOT NULL DEFAULT clock_timestamp() CHECK (isfinite("recordedAt")),
    comment text NOT NULL CHECK (public.build_review_prose(comment)),
    goal text CHECK (public.build_review_prose(goal)),
    "routeTemplate" text NOT NULL CHECK ("routeTemplate" = '/studio/library'),
    "viewportClass" text NOT NULL CHECK ("viewportClass" IN ('narrow', 'wide')),
    kind text NOT NULL,
    "placementKey" text,
    "placementVersion" integer,
    "pointX" integer,
    "pointY" integer,
    frame text,
    "regionLeft" integer,
    "regionTop" integer,
    "regionRight" integer,
    "regionBottom" integer,

    PRIMARY KEY ("projectId", "eventId"),
    FOREIGN KEY ("projectId", "editionKey") REFERENCES public."BuildEdition" ("projectId", key)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    FOREIGN KEY ("reviewerId") REFERENCES public."User" (id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "BuildReviewNote_event" CHECK (
        "eventId" COLLATE "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    ),
    -- Both normalized element ratios and region edges use integer thousandths.
    CONSTRAINT "BuildReviewNote_target" CHECK ((
        kind IN ('element', 'region', 'page')
        AND CASE WHEN kind = 'element' THEN
            "placementKey" IN ('studio.library.add-source', 'studio.library.add-source-empty', 'studio.library.search')
            AND "placementVersion" = 1 AND "pointX" BETWEEN 0 AND 1000 AND "pointY" BETWEEN 0 AND 1000
        ELSE num_nonnulls("placementKey", "placementVersion", "pointX", "pointY") = 0 END
        AND CASE WHEN kind = 'region' THEN
            frame = 'library-root-v1'
            AND 0 <= "regionLeft" AND "regionLeft" < "regionRight" AND "regionRight" <= 1000
            AND 0 <= "regionTop" AND "regionTop" < "regionBottom" AND "regionBottom" <= 1000
        ELSE num_nonnulls(frame, "regionLeft", "regionTop", "regionRight", "regionBottom") = 0 END
    ) IS TRUE)
);
CREATE INDEX "BuildReviewNote_reviewerId_idx" ON public."BuildReviewNote" ("reviewerId");

-- Membership and origin registration must match at insertion. Neither is a
-- durable parent. Lock them without granting the note writer UPDATE privileges.
-- Session, administrator, Studio and serving artifact checks belong to the caller.
CREATE FUNCTION public.build_check_review_note() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    PERFORM 1 FROM public."BuildProjectMember" m
    JOIN public."BuildOrigin" o ON o."projectId" = m."projectId"
    WHERE m."projectId" = NEW."projectId" AND m."userId" = NEW."reviewerId"
      AND m.role IN ('OWNER', 'REVIEWER') AND m."revokedAt" IS NULL
      AND o."editionKey" = NEW."editionKey" AND o.origin = NEW.origin AND o.environment = NEW.environment
    FOR SHARE OF m, o;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid review scope' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;

CREATE FUNCTION public.build_reject_review_note_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
    RAISE EXCEPTION 'Review notes are append only' USING ERRCODE = '23514';
END $$;

REVOKE ALL ON public."BuildReviewNote" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_check_review_note() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.build_reject_review_note_mutation() FROM PUBLIC;
CREATE TRIGGER build_check_review_note AFTER INSERT ON public."BuildReviewNote"
    FOR EACH ROW EXECUTE FUNCTION public.build_check_review_note();
CREATE TRIGGER build_guard_write AFTER INSERT ON public."BuildReviewNote"
    FOR EACH ROW EXECUTE FUNCTION public.build_guard_project_write();
CREATE TRIGGER build_review_note_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public."BuildReviewNote"
    FOR EACH STATEMENT EXECUTE FUNCTION public.build_reject_review_note_mutation();

COMMIT;
