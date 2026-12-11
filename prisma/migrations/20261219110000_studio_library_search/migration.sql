-- Studio search: titles, descriptions, summaries and notes, saved transcripts (with their timestamps), slide text and scripts.
-- One small index table of short passages, each pointing at its record and, where it has one, a transcript time or slide.
-- Postgres full text (generated tsvector + GIN, websearch_to_tsquery, ts_rank_cd) with a pg_trgm word-similarity fallback for typos and short queries.
-- Supabase's migration role cannot SET pg_trgm parameters in function definitions, so the fallback compares word_similarity() against an explicit threshold.
-- Additive: a new table, new functions and triggers; nothing existing is changed or removed.

CREATE TABLE studio.studio_search_docs (
  location_id text NOT NULL REFERENCES "Location"(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  record_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('title', 'description', 'summary', 'script', 'transcript', 'slide')),
  at_seconds integer CHECK (at_seconds IS NULL OR at_seconds BETWEEN 0 AND 100000),
  slide_index integer CHECK (slide_index IS NULL OR slide_index >= 0),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, body)) STORED,
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, record_id) REFERENCES studio.studio_records(location_id, id) ON DELETE CASCADE
);
ALTER TABLE studio.studio_search_docs ENABLE ROW LEVEL SECURITY;
CREATE INDEX studio_search_docs_record_idx ON studio.studio_search_docs (location_id, record_id, scope);
CREATE INDEX studio_search_docs_tsv_idx ON studio.studio_search_docs USING gin (tsv);
DO $$
DECLARE ext text;
BEGIN
  SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm';
  EXECUTE format('CREATE INDEX studio_search_docs_trgm_idx ON studio.studio_search_docs USING gin (body %I.gin_trgm_ops)', ext);
END $$;

-- Splits free text into passages of at most p_max characters, breaking at line ends first.
CREATE FUNCTION studio.studio_search_chunks(p_text text, p_max integer DEFAULT 900) RETURNS SETOF text
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
declare buf text := ''; piece text; part text; pos integer;
begin
 for piece in select regexp_split_to_table(coalesce(p_text, ''), E'\n+') loop
  pos := 1;
  while pos <= char_length(piece) loop
   part := substr(piece, pos, p_max); pos := pos + p_max;
   if buf <> '' and char_length(buf) + char_length(part) + 1 > p_max then return next buf; buf := ''; end if;
   buf := case when buf = '' then part else buf || ' ' || part end;
  end loop;
 end loop;
 if btrim(buf) <> '' then return next buf; end if;
end $$;

-- Rebuilds the text passages of one record (title, description, summary/notes, script).
CREATE FUNCTION studio.studio_search_reindex_details(p_location_id text, p_record_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare r studio.studio_records%rowtype; piece text; field text; n integer := 0;
begin
 delete from studio.studio_search_docs where location_id = p_location_id and record_id = p_record_id and scope in ('title', 'description', 'summary', 'script');
 select * into r from studio.studio_records where location_id = p_location_id and id = p_record_id;
 if not found then return; end if;
 insert into studio.studio_search_docs(location_id, record_id, scope, body) values (p_location_id, p_record_id, 'title', left(r.title, 4000));
 n := 0;
 for piece in select studio.studio_search_chunks(coalesce(nullif(r.payload->>'description', ''), r.payload->>'sourceDescription'), 900) loop
  exit when n >= 40; n := n + 1;
  insert into studio.studio_search_docs(location_id, record_id, scope, body) values (p_location_id, p_record_id, 'description', piece);
 end loop;
 n := 0;
 foreach field in array array['aiSummary', 'summary', 'research', 'notes'] loop
  for piece in select studio.studio_search_chunks(r.payload->>field, 900) loop
   exit when n >= 40; n := n + 1;
   insert into studio.studio_search_docs(location_id, record_id, scope, body) values (p_location_id, p_record_id, 'summary', piece);
  end loop;
 end loop;
 n := 0;
 for piece in select studio.studio_search_chunks(r.payload->>'script', 900) loop
  exit when n >= 120; n := n + 1;
  insert into studio.studio_search_docs(location_id, record_id, scope, body) values (p_location_id, p_record_id, 'script', piece);
 end loop;
end $$;

-- Rebuilds the saved transcript's passages. Timed lines look like "[00:01:23] text"; each passage keeps the time of its first line.
CREATE FUNCTION studio.studio_search_reindex_transcript(p_location_id text, p_record_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare t text; line text; m text[]; buf text := ''; start_at integer; n integer := 0; seconds integer;
begin
 delete from studio.studio_search_docs where location_id = p_location_id and record_id = p_record_id and scope = 'transcript';
 select payload->>'transcript' into t from studio.studio_records where location_id = p_location_id and id = p_record_id;
 if t is null or btrim(t) = '' then return; end if;
 for line in select l from regexp_split_to_table(left(t, 600000), E'\n') l loop
  m := regexp_match(line, '^\[(\d\d):(\d\d):(\d\d)\]\s?(.*)$');
  if m is not null then
   seconds := least(m[1]::integer * 3600 + m[2]::integer * 60 + m[3]::integer, 100000); line := m[4];
  else seconds := null; end if;
  line := btrim(left(line, 1500));
  if line = '' then continue; end if;
  if buf <> '' and char_length(buf) + char_length(line) + 1 > 700 then
   exit when n >= 800; n := n + 1;
   insert into studio.studio_search_docs(location_id, record_id, scope, at_seconds, body) values (p_location_id, p_record_id, 'transcript', start_at, buf);
   buf := ''; start_at := null;
  end if;
  if buf = '' then start_at := seconds; buf := line; else buf := buf || ' ' || line; end if;
 end loop;
 if buf <> '' and n < 800 then
  insert into studio.studio_search_docs(location_id, record_id, scope, at_seconds, body) values (p_location_id, p_record_id, 'transcript', start_at, buf);
 end if;
end $$;

-- Rebuilds the slide-text passages from the newest processing run that saved slides.
CREATE FUNCTION studio.studio_search_reindex_slides(p_location_id text, p_record_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare tid uuid;
begin
 delete from studio.studio_search_docs where location_id = p_location_id and record_id = p_record_id and scope = 'slide';
 if not exists (select 1 from studio.studio_records where location_id = p_location_id and id = p_record_id) then return; end if;
 select t.id into tid from studio.studio_video_transcriptions t
  where t.location_id = p_location_id and t.record_id = p_record_id and exists (select 1 from studio.studio_video_frames f where f.location_id = t.location_id and f.transcription_id = t.id)
  order by t.created_at desc limit 1;
 if tid is null then return; end if;
 insert into studio.studio_search_docs(location_id, record_id, scope, at_seconds, slide_index, body)
  select p_location_id, p_record_id, 'slide', floor(f.time_seconds)::integer, f.frame_index, left(btrim(f.ocr_text), 4000)
  from studio.studio_video_frames f where f.location_id = p_location_id and f.transcription_id = tid and char_length(btrim(f.ocr_text)) >= 3
  order by f.frame_index limit 400;
end $$;

CREATE FUNCTION studio.studio_search_reindex_record(p_location_id text, p_record_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 perform studio.studio_search_reindex_details(p_location_id, p_record_id);
 perform studio.studio_search_reindex_transcript(p_location_id, p_record_id);
 perform studio.studio_search_reindex_slides(p_location_id, p_record_id);
end $$;

CREATE FUNCTION studio.studio_search_record_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
begin
 if TG_OP = 'INSERT' then perform studio.studio_search_reindex_record(NEW.location_id, NEW.id); return NEW; end if;
 if NEW.title is distinct from OLD.title or NEW.payload->'description' is distinct from OLD.payload->'description' or NEW.payload->'sourceDescription' is distinct from OLD.payload->'sourceDescription'
  or NEW.payload->'aiSummary' is distinct from OLD.payload->'aiSummary' or NEW.payload->'summary' is distinct from OLD.payload->'summary'
  or NEW.payload->'research' is distinct from OLD.payload->'research' or NEW.payload->'notes' is distinct from OLD.payload->'notes' or NEW.payload->'script' is distinct from OLD.payload->'script' then
  perform studio.studio_search_reindex_details(NEW.location_id, NEW.id);
 end if;
 if NEW.payload->'transcript' is distinct from OLD.payload->'transcript' then perform studio.studio_search_reindex_transcript(NEW.location_id, NEW.id); end if;
 return NEW;
end $$;
CREATE TRIGGER studio_search_record_insert AFTER INSERT ON studio.studio_records FOR EACH ROW EXECUTE FUNCTION studio.studio_search_record_changed();
CREATE TRIGGER studio_search_record_update AFTER UPDATE ON studio.studio_records FOR EACH ROW
  WHEN (OLD.title IS DISTINCT FROM NEW.title OR OLD.payload IS DISTINCT FROM NEW.payload) EXECUTE FUNCTION studio.studio_search_record_changed();

-- Slides change in bulk; one pass per statement refreshes each record once.
CREATE FUNCTION studio.studio_search_frames_inserted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare x record;
begin
 for x in select distinct t.location_id, t.record_id from new_rows n join studio.studio_video_transcriptions t on t.location_id = n.location_id and t.id = n.transcription_id loop
  perform studio.studio_search_reindex_slides(x.location_id, x.record_id);
 end loop;
 return null;
end $$;
CREATE FUNCTION studio.studio_search_frames_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare x record;
begin
 for x in select distinct t.location_id, t.record_id from new_rows n join studio.studio_video_transcriptions t on t.location_id = n.location_id and t.id = n.transcription_id loop
  perform studio.studio_search_reindex_slides(x.location_id, x.record_id);
 end loop;
 return null;
end $$;
CREATE FUNCTION studio.studio_search_frames_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare x record;
begin
 for x in select distinct t.location_id, t.record_id from old_rows o join studio.studio_video_transcriptions t on t.location_id = o.location_id and t.id = o.transcription_id loop
  perform studio.studio_search_reindex_slides(x.location_id, x.record_id);
 end loop;
 return null;
end $$;
CREATE TRIGGER studio_search_frames_insert AFTER INSERT ON studio.studio_video_frames REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_search_frames_inserted();
CREATE TRIGGER studio_search_frames_update AFTER UPDATE ON studio.studio_video_frames REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_search_frames_changed();
CREATE TRIGGER studio_search_frames_delete AFTER DELETE ON studio.studio_video_frames REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION studio.studio_search_frames_deleted();

-- Index what is already saved.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT location_id, id FROM studio.studio_records LOOP
    PERFORM studio.studio_search_reindex_record(r.location_id, r.id);
  END LOOP;
END $$;

-- Search one Location. p_scopes limits where to look, p_kinds the record types, p_since the last-updated date.
-- Returns up to p_limit records, best first, each with up to three passages. Passages mark matches with U+E000 and U+E001; at_seconds / slide_index say where to open the source.
CREATE FUNCTION studio.studio_search(p_location_id text, p_actor_app text, p_clerk_user_id text, p_query text, p_scopes text[] DEFAULT NULL, p_kinds text[] DEFAULT NULL,
  p_since timestamptz DEFAULT NULL, p_include_archived boolean DEFAULT false, p_limit integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
declare ext text; q tsquery; term text := btrim(coalesce(p_query, '')); scopes text[]; kinds text[]; lim integer := least(greatest(coalesce(p_limit, 30), 1), 50); out jsonb;
begin
 perform studio.studio_lock_location_member(p_location_id, p_actor_app, p_clerk_user_id);
 if char_length(term) < 2 or char_length(term) > 200 then raise exception 'Search needs 2 to 200 characters' using errcode = '22023'; end if;
 scopes := coalesce(p_scopes, array['title', 'description', 'summary', 'script', 'transcript', 'slide']);
 kinds := coalesce(p_kinds, array['reference', 'channel', 'content']);
 if not scopes <@ array['title', 'description', 'summary', 'script', 'transcript', 'slide'] or not kinds <@ array['reference', 'channel', 'content'] then raise exception 'Invalid search filter' using errcode = '22023'; end if;
 SELECT n.nspname INTO STRICT ext FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm';
 q := websearch_to_tsquery('english'::regconfig, term);
 execute format($sql$
  with passed as (
   (select d.id, d.record_id, ts_rank_cd(d.tsv, $4, 32) * case d.scope when 'title' then 3.0 when 'description' then 1.5 else 1.0 end as score, true as fts
    from studio.studio_search_docs d join studio.studio_records r on r.location_id = d.location_id and r.id = d.record_id
    where d.location_id = $1 and d.scope = any ($2) and r.kind = any ($3) and r.deleted_at is null and ($5 or not r.archived) and ($6::timestamptz is null or r.updated_at >= $6)
      and d.tsv @@ $4)
   union all
   (select d.id, d.record_id, s.sim * 0.4 as score, false as fts
    from studio.studio_search_docs d join studio.studio_records r on r.location_id = d.location_id and r.id = d.record_id
    cross join lateral (select %1$I.word_similarity($7, d.body) as sim) s
    where $8 and d.location_id = $1 and d.scope = any ($2) and r.kind = any ($3) and r.deleted_at is null and ($5 or not r.archived) and ($6::timestamptz is null or r.updated_at >= $6)
      and not (d.tsv @@ $4) and $7 OPERATOR(%1$I.<%%) d.body and s.sim >= 0.6)
  ), ranked as (
   select p.*, row_number() over (partition by p.record_id order by p.score desc, p.id) as rn, max(p.score) over (partition by p.record_id) as best
   from passed p
  ), top_records as (
   select record_id, best from ranked where rn = 1 order by best desc, record_id limit $9
  )
  select coalesce(jsonb_agg(jsonb_build_object('recordId', g.record_id, 'kind', g.kind, 'title', g.title, 'archived', g.archived, 'updatedAt', g.updated_at, 'score', g.best, 'hits', g.hits) order by g.best desc, g.record_id), '[]'::jsonb)
  from (
   select t.record_id, r.kind, r.title, r.archived, r.updated_at, t.best,
     jsonb_agg(jsonb_build_object('scope', d.scope, 'atSeconds', d.at_seconds, 'slideIndex', d.slide_index,
       'snippet', case when k.fts then ts_headline('english'::regconfig, d.body, $4, 'StartSel=' || chr(57344) || ', StopSel=' || chr(57345) || ', MaxWords=32, MinWords=10, MaxFragments=1, FragmentDelimiter=" … "')
                       else left(d.body, 200) end,
       'fuzzy', not k.fts) order by k.score desc, k.id) as hits
   from top_records t join ranked k on k.record_id = t.record_id and k.rn <= 3
     join studio.studio_search_docs d on d.location_id = $1 and d.id = k.id
     join studio.studio_records r on r.location_id = d.location_id and r.id = t.record_id
   group by t.record_id, r.kind, r.title, r.archived, r.updated_at, t.best
  ) g
 $sql$, ext) into out using p_location_id, scopes, kinds, q, p_include_archived, p_since, term, char_length(term) >= 4, lim;
 return out;
end $$;

REVOKE ALL ON FUNCTION studio.studio_search_chunks(text, integer), studio.studio_search_reindex_details(text, uuid), studio.studio_search_reindex_transcript(text, uuid),
  studio.studio_search_reindex_slides(text, uuid), studio.studio_search_reindex_record(text, uuid), studio.studio_search_record_changed(),
  studio.studio_search_frames_inserted(), studio.studio_search_frames_changed(), studio.studio_search_frames_deleted(),
  studio.studio_search(text, text, text, text, text[], text[], timestamptz, boolean, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_search(text, text, text, text, text[], text[], timestamptz, boolean, integer) TO service_role;
