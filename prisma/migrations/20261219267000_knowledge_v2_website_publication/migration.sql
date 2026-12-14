-- ContentPage owns slug allocation. The reservation is always an unpublished,
-- empty page, so older Website readers cannot serve a snapshot during rollback.
CREATE TABLE studio.studio_knowledge_website_pages (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL,
  page_id text NOT NULL UNIQUE REFERENCES public."ContentPage"(id) DEFERRABLE INITIALLY DEFERRED,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (location_id,subject_id)
);

CREATE TABLE studio.studio_knowledge_website_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id text NOT NULL REFERENCES studio.studio_knowledge_website_pages(page_id) ON DELETE CASCADE,
  location_id text NOT NULL,
  app text NOT NULL CHECK (app IN ('estio','substo')),
  address text NOT NULL,
  slug text NOT NULL,
  title text NOT NULL,
  paragraphs text[] NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX studio_knowledge_website_active ON studio.studio_knowledge_website_versions(location_id,slug) WHERE active;
CREATE INDEX studio_knowledge_website_version_page ON studio.studio_knowledge_website_versions(page_id);
CREATE INDEX studio_knowledge_website_version_location ON studio.studio_knowledge_website_versions(location_id);

-- Keep private evidence and approval data outside the public projection.
CREATE TABLE studio.studio_knowledge_website_pins (
  version_id uuid PRIMARY KEY REFERENCES studio.studio_knowledge_website_versions(id) ON DELETE CASCADE,
  pins jsonb NOT NULL
);
CREATE TABLE studio.studio_knowledge_website_previews (
  location_id text NOT NULL REFERENCES public."Location"(id) ON DELETE CASCADE,
  subject_id uuid NOT NULL,
  token uuid NOT NULL DEFAULT gen_random_uuid(),
  actor jsonb NOT NULL,
  site jsonb NOT NULL,
  generation uuid,
  slug text NOT NULL,
  title text NOT NULL,
  pins jsonb NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
  PRIMARY KEY (location_id,subject_id)
);

ALTER TABLE studio.studio_knowledge_website_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_website_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_website_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.studio_knowledge_website_previews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON studio.studio_knowledge_website_pages,studio.studio_knowledge_website_versions,
  studio.studio_knowledge_website_pins,studio.studio_knowledge_website_previews FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION studio.studio_knowledge_website_reservation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF left(OLD.id,18)='knowledge-website-' OR (
    left(NEW.id,18)='knowledge-website-' AND (TG_OP='UPDATE' OR NEW.published OR NEW.title<>'Knowledge publication'
      OR coalesce(NEW.content,NEW.blocks::text,NEW."headerStyle",NEW."heroImage",NEW."metaTitle",NEW."metaDescription",
        NEW."aiImportSourceUrl",NEW."aiModelUsed") IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'Knowledge publication owns this page' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_knowledge_website_reservation BEFORE INSERT OR UPDATE ON public."ContentPage"
  FOR EACH ROW EXECUTE FUNCTION studio.studio_knowledge_website_reservation();

CREATE FUNCTION studio.studio_lock_knowledge_website(p_location text) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
    RAISE EXCEPTION 'Publication requires a current read-committed snapshot' USING ERRCODE='25001';
  END IF;
  PERFORM studio.studio_lock_knowledge_erasure(p_location);
END $$;

CREATE FUNCTION studio.studio_knowledge_website_actor(p_location text,p_app text,p_user text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE actor jsonb;
BEGIN
  PERFORM studio.studio_lock_knowledge_actor(p_location,p_app,p_user,true);
  -- Check connected CRM Website administration, including the connection row.
  SELECT jsonb_build_array(u.id,r.id,r.xmin::text,r.ctid::text,connection.xmin::text,connection.ctid::text) INTO actor
  FROM public."UserLocationRole" r
  JOIN public."User" u ON u.id=r."userId"
  JOIN public."_LocationToUser" connection ON (connection."A",connection."B")=(r."locationId",u.id)
  WHERE (r."locationId",u."authRealm"::text,u."clerkId")=(p_location,p_app,p_user) AND r.role='ADMIN'
  FOR SHARE OF r,u,connection;
  IF actor IS NULL THEN RAISE EXCEPTION 'Website administration required' USING ERRCODE='42501'; END IF;
  RETURN actor;
END $$;

CREATE FUNCTION studio.studio_knowledge_website_site(p_location text,p_app text,p_lock boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE site jsonb;
BEGIN
  IF p_lock THEN
    PERFORM FROM public."Location" WHERE id=p_location FOR SHARE NOWAIT;
    IF p_app='estio' THEN
      PERFORM FROM public.public_site_domains
      WHERE "locationId"=p_location AND role='CANONICAL' AND status='ACTIVE' FOR SHARE NOWAIT;
    END IF;
  END IF;
  SELECT CASE WHEN p_app='substo' AND l."websitePublished"
      AND l."websiteSlug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(l."websiteSlug")>=3
    THEN jsonb_build_array(l."websiteSlug",l.xmin::text,l.ctid::text)
    WHEN p_app='estio' AND d.id IS NOT NULL THEN jsonb_build_array(d.hostname,l.xmin::text,l.ctid::text,d.xmin::text,d.ctid::text)
    END INTO site
  FROM public."Location" l
  LEFT JOIN public.public_site_domains d ON d."locationId"=l.id AND d.hostname=l.domain
    AND d.role='CANONICAL' AND d.status='ACTIVE'
  WHERE l.id=p_location AND l."authRealm"::text=p_app;
  RETURN site;
END $$;

CREATE FUNCTION studio.studio_knowledge_website_item(
  p_location text,p_app text,p_user text,p_subject uuid,p_statement uuid,p_revision bigint,p_evidence uuid
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF NOT studio.studio_knowledge_code_revision_current(p_location,p_statement,p_revision) THEN RETURN NULL; END IF;
  RETURN studio.studio_subject_creation_item(p_location,p_app,p_user,p_subject,p_statement,p_revision,p_evidence);
END $$;

CREATE FUNCTION studio.studio_knowledge_website_items(
  p_location text,p_app text,p_user text,p_subject uuid,p_pins jsonb,p_compare boolean
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE pin jsonb; item jsonb; items jsonb:='[]';
BEGIN
  IF NOT studio.studio_subject_creation_root(p_location,p_subject) THEN RETURN NULL; END IF;
  FOR pin IN SELECT value FROM jsonb_array_elements(p_pins) LOOP
    item:=studio.studio_knowledge_website_item(p_location,p_app,p_user,p_subject,
      (pin->>'statementId')::uuid,(pin->>'revision')::bigint,(pin->>'evidenceId')::uuid);
    IF item IS NULL OR (p_compare AND item->>'digest' IS DISTINCT FROM pin->>'digest') THEN RETURN NULL; END IF;
    items:=items||jsonb_build_array(item);
  END LOOP;
  RETURN items;
END $$;

CREATE FUNCTION studio.studio_knowledge_website_pins_for(p_items jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT jsonb_agg(jsonb_build_object('statementId',item->'statementId','revision',item->'revision',
      'evidenceId',item->'evidenceId','digest',item->'digest') ORDER BY position)
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS i(item,position)
$$;

CREATE FUNCTION studio.studio_read_knowledge_website(p_location text,p_app text,p_user text,p_subject uuid,p_query text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE site text; page studio.studio_knowledge_website_pages; version studio.studio_knowledge_website_versions;
  reserved_slug text; subject_name text; pins jsonb; candidate record; item jsonb; options jsonb:='[]'; available boolean;
BEGIN
  PERFORM studio.studio_knowledge_website_actor(p_location,p_app,p_user);
  SELECT * INTO page FROM studio.studio_knowledge_website_pages WHERE (location_id,subject_id)=(p_location,p_subject);
  SELECT t.payload->>'name' INTO subject_name FROM studio.studio_knowledge_topics t
  WHERE (t.location_id,t.id,t.subject_id)=(p_location,p_subject,p_subject) AND t.payload ? 'subject';
  IF p_subject IS NULL OR length(p_query)>120 OR (page.page_id IS NULL AND subject_name IS NULL) THEN RETURN NULL; END IF;
  site:=studio.studio_knowledge_website_site(p_location,p_app,false)->>0;
  SELECT slug INTO reserved_slug FROM public."ContentPage" WHERE id=page.page_id;
  SELECT * INTO version FROM studio.studio_knowledge_website_versions WHERE page_id=page.page_id AND active;
  SELECT p.pins INTO pins FROM studio.studio_knowledge_website_pins p WHERE p.version_id=version.id;
  available:=studio.studio_subject_creation_root(p_location,p_subject);
  IF site IS NOT NULL AND available THEN
    FOR candidate IN
      SELECT f.id,f.version FROM studio.studio_knowledge_current_facts f
      WHERE (f.location_id,f.subject_id)=(p_location,p_subject) AND f.status='approved' AND f.superseded_by IS NULL
        AND (coalesce(p_query,'')='' OR f.statement_search @@ websearch_to_tsquery('pg_catalog.english',p_query))
      ORDER BY EXISTS (SELECT FROM jsonb_array_elements(pins) pin WHERE pin->>'statementId'=f.id::text) DESC,
        f.valid_from DESC NULLS LAST,f.id LIMIT 40
    LOOP
      item:=studio.studio_knowledge_website_item(p_location,p_app,p_user,p_subject,candidate.id,candidate.version,NULL);
      IF item IS NOT NULL THEN options:=options||jsonb_build_array(item-ARRAY['quote','source','quoteSha256','byteRange','digest']); END IF;
      EXIT WHEN jsonb_array_length(options)>=20;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('subjectName',subject_name,'site',site,'available',available,'slug',reserved_slug,'generation',page.generation,'options',options,
    'current',CASE WHEN version.id IS NOT NULL THEN jsonb_build_object(
      'title',version.title,'selection',(SELECT jsonb_agg(pin->'statementId') FROM jsonb_array_elements(pins) pin),
      'live',site IS NOT DISTINCT FROM version.address,
      'outOfDate',site IS DISTINCT FROM version.address OR
        studio.studio_knowledge_website_items(p_location,p_app,p_user,p_subject,pins,true) IS NULL
    ) END);
END $$;

CREATE FUNCTION studio.studio_preview_knowledge_website(
  p_location text,p_app text,p_user text,p_subject uuid,p_slug text,p_title text,p_selection jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor jsonb; site jsonb; items jsonb; pins jsonb; page studio.studio_knowledge_website_pages; prior jsonb; key uuid;
BEGIN
  PERFORM studio.studio_lock_knowledge_website(p_location);
  actor:=studio.studio_knowledge_website_actor(p_location,p_app,p_user);
  site:=studio.studio_knowledge_website_site(p_location,p_app,true);
  IF p_subject IS NULL OR site IS NULL THEN RAISE EXCEPTION 'Active website required' USING ERRCODE='P0002'; END IF;
  IF p_slug IS NULL OR length(p_slug) NOT BETWEEN 1 AND 63 OR p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    OR p_slug IN ('home','search','property','properties','blog','api','dashboard','sign-in','sign-up','sign-out',
      'favorites','submissions','admin','studio','settings','sites','account','robots','sitemap')
    OR p_title IS NULL OR length(btrim(p_title)) NOT BETWEEN 1 AND 120 OR p_title ~ '[[:cntrl:]]'
    OR jsonb_typeof(p_selection) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid title, slug or selection' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(p_selection) NOT BETWEEN 1 AND 10 OR EXISTS (
    SELECT FROM jsonb_array_elements(p_selection) p
    WHERE p->>'statementId' IS NULL OR p->>'revision' IS NULL OR p->>'evidenceId' IS NULL
  ) OR (SELECT count(DISTINCT p->>'statementId') FROM jsonb_array_elements(p_selection) p)<>jsonb_array_length(p_selection) THEN
    RAISE EXCEPTION 'Select one to ten distinct statements' USING ERRCODE='22023';
  END IF;
  SELECT * INTO page FROM studio.studio_knowledge_website_pages WHERE (location_id,subject_id)=(p_location,p_subject);
  IF page.page_id IS NOT NULL AND NOT EXISTS (SELECT FROM public."ContentPage" WHERE id=page.page_id AND slug=p_slug) THEN
    RAISE EXCEPTION 'Keep the existing page slug' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT FROM public."ContentPage" WHERE ("locationId",slug)=(p_location,p_slug) AND id IS DISTINCT FROM page.page_id) THEN
    RAISE EXCEPTION 'A Website page already uses this slug' USING ERRCODE='23505';
  END IF;
  items:=studio.studio_knowledge_website_items(p_location,p_app,p_user,p_subject,p_selection,false);
  IF items IS NULL THEN RAISE EXCEPTION 'Review changed or unavailable evidence' USING ERRCODE='40001'; END IF;
  pins:=studio.studio_knowledge_website_pins_for(items);
  SELECT jsonb_build_object('title',title,'paragraphs',paragraphs) INTO prior
  FROM studio.studio_knowledge_website_versions WHERE page_id=page.page_id AND active;
  DELETE FROM studio.studio_knowledge_website_previews WHERE (location_id,subject_id)=(p_location,p_subject);
  INSERT INTO studio.studio_knowledge_website_previews(location_id,subject_id,actor,site,generation,slug,title,pins)
  VALUES (p_location,p_subject,actor,site,page.generation,p_slug,btrim(p_title),pins) RETURNING token INTO key;
  RETURN jsonb_build_object('token',key,'site',site->>0,'slug',p_slug,'title',btrim(p_title),'items',items,'current',prior);
END $$;

CREATE FUNCTION studio.studio_approve_knowledge_website(p_location text,p_app text,p_user text,p_subject uuid,p_token uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor jsonb; site jsonb; draft studio.studio_knowledge_website_previews;
  page studio.studio_knowledge_website_pages; items jsonb; version_id uuid;
BEGIN
  PERFORM studio.studio_lock_knowledge_website(p_location);
  actor:=studio.studio_knowledge_website_actor(p_location,p_app,p_user);
  site:=studio.studio_knowledge_website_site(p_location,p_app,true);
  SELECT * INTO draft FROM studio.studio_knowledge_website_previews WHERE (location_id,subject_id,token)=(p_location,p_subject,p_token);
  SELECT * INTO page FROM studio.studio_knowledge_website_pages WHERE (location_id,subject_id)=(p_location,p_subject);
  IF draft.token IS NULL OR draft.expires_at<=clock_timestamp() OR draft.generation IS DISTINCT FROM page.generation
    OR actor IS DISTINCT FROM draft.actor OR site IS DISTINCT FROM draft.site THEN
    RAISE EXCEPTION 'Preview expired or changed' USING ERRCODE='40001';
  END IF;
  items:=studio.studio_knowledge_website_items(p_location,p_app,p_user,p_subject,draft.pins,true);
  IF items IS NULL THEN RAISE EXCEPTION 'Review changed or unavailable evidence' USING ERRCODE='40001'; END IF;
  IF page.page_id IS NULL THEN
    page.page_id:='knowledge-website-'||gen_random_uuid();
    INSERT INTO public."ContentPage"(id,"locationId","updatedAt",slug,title)
      VALUES (page.page_id,p_location,clock_timestamp(),draft.slug,'Knowledge publication');
    INSERT INTO studio.studio_knowledge_website_pages(location_id,subject_id,page_id) VALUES (p_location,p_subject,page.page_id);
  END IF;
  UPDATE studio.studio_knowledge_website_versions SET active=false WHERE page_id=page.page_id AND active;
  INSERT INTO studio.studio_knowledge_website_versions(page_id,location_id,app,address,slug,title,paragraphs)
    VALUES (page.page_id,p_location,p_app,site->>0,draft.slug,draft.title,
      ARRAY(SELECT item->>'text' FROM jsonb_array_elements(items) WITH ORDINALITY AS i(item,position) ORDER BY position))
    RETURNING id INTO version_id;
  INSERT INTO studio.studio_knowledge_website_pins VALUES (version_id,draft.pins);
  UPDATE studio.studio_knowledge_website_pages SET generation=gen_random_uuid() WHERE page_id=page.page_id;
  DELETE FROM studio.studio_knowledge_website_previews WHERE (location_id,subject_id)=(p_location,p_subject);
END $$;

CREATE FUNCTION studio.studio_withdraw_knowledge_website(p_location text,p_app text,p_user text,p_subject uuid,p_generation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reservation text;
BEGIN
  PERFORM studio.studio_lock_knowledge_website(p_location);
  PERFORM studio.studio_knowledge_website_actor(p_location,p_app,p_user);
  UPDATE studio.studio_knowledge_website_pages SET generation=gen_random_uuid()
    WHERE (location_id,subject_id,generation)=(p_location,p_subject,p_generation) RETURNING page_id INTO reservation;
  IF reservation IS NULL THEN RAISE EXCEPTION 'Publication changed' USING ERRCODE='40001'; END IF;
  UPDATE studio.studio_knowledge_website_versions SET active=false WHERE page_id=reservation AND active;
  DELETE FROM studio.studio_knowledge_website_previews WHERE (location_id,subject_id)=(p_location,p_subject);
END $$;

-- Anonymous route adapters get only published Website fields and the current
-- address check. They never consult Statements, citations or approval data.
CREATE FUNCTION studio.studio_public_knowledge_website(p_location text,p_app text,p_address text,p_slug text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(page) ORDER BY page.slug),'[]')
  FROM (
    SELECT v.slug,v.title,v.paragraphs,v.approved_at AS "updatedAt"
    FROM studio.studio_knowledge_website_versions v
    WHERE v.active AND (v.location_id,v.app,v.address)=(p_location,p_app,p_address)
      AND (p_slug IS NULL OR v.slug=p_slug)
      AND (studio.studio_knowledge_website_site(p_location,p_app,false)->>0)=p_address
    ORDER BY v.slug LIMIT 100
  ) page
$$;

CREATE FUNCTION studio.studio_erase_knowledge_website() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  -- Apply on both the live erasure command and ledger replay after a restore.
  WITH dependencies AS MATERIALIZED (
    SELECT kind,address FROM studio.studio_knowledge_erasure_dependencies
    WHERE (location_id,request_id)=(NEW.location_id,NEW.id) AND kind IN ('revision','citation')
  ), erased AS (
    DELETE FROM studio.studio_knowledge_website_versions v
    USING studio.studio_knowledge_website_pins p
    WHERE v.location_id=NEW.location_id AND v.id=p.version_id AND EXISTS (
      SELECT FROM jsonb_array_elements(p.pins) pin JOIN dependencies d ON
        (d.kind='revision' AND d.address=concat_ws('/',pin->>'statementId',pin->>'revision')) OR
        (d.kind='citation' AND d.address=concat_ws('/',pin->>'statementId',pin->>'revision',pin->>'evidenceId'))
    ) RETURNING v.page_id,v.active
  )
  UPDATE studio.studio_knowledge_website_pages p SET generation=gen_random_uuid()
  FROM erased e WHERE p.page_id=e.page_id AND e.active;
  -- A preview is disposable. Invalidate all previews for this Location.
  DELETE FROM studio.studio_knowledge_website_previews WHERE location_id=NEW.location_id;
  RETURN NEW;
END $$;
CREATE TRIGGER studio_erase_knowledge_website AFTER UPDATE OF database_applied_at ON studio.studio_knowledge_erasure_requests
  FOR EACH ROW WHEN (OLD.database_applied_at IS NULL AND NEW.database_applied_at IS NOT NULL)
  EXECUTE FUNCTION studio.studio_erase_knowledge_website();

REVOKE ALL ON FUNCTION studio.studio_knowledge_website_reservation(),studio.studio_knowledge_website_actor(text,text,text),
  studio.studio_lock_knowledge_website(text),studio.studio_knowledge_website_site(text,text,boolean),studio.studio_knowledge_website_item(text,text,text,uuid,uuid,bigint,uuid),
  studio.studio_knowledge_website_items(text,text,text,uuid,jsonb,boolean),studio.studio_knowledge_website_pins_for(jsonb),
  studio.studio_read_knowledge_website(text,text,text,uuid,text),
  studio.studio_preview_knowledge_website(text,text,text,uuid,text,text,jsonb),
  studio.studio_approve_knowledge_website(text,text,text,uuid,uuid),studio.studio_withdraw_knowledge_website(text,text,text,uuid,uuid),
  studio.studio_public_knowledge_website(text,text,text,text),studio.studio_erase_knowledge_website()
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION studio.studio_read_knowledge_website(text,text,text,uuid,text),
  studio.studio_preview_knowledge_website(text,text,text,uuid,text,text,jsonb),
  studio.studio_approve_knowledge_website(text,text,text,uuid,uuid),studio.studio_withdraw_knowledge_website(text,text,text,uuid,uuid),
  studio.studio_public_knowledge_website(text,text,text,text) TO service_role;
