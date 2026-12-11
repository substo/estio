-- Match the same platform in Library browsing and in search candidates.
CREATE FUNCTION studio.studio_library_platform(p_payload jsonb, p_source_url text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 select case
      when lower(trim(p_payload->>'platform')) = 'twitter' then 'x'
      when lower(trim(p_payload->>'platform')) in ('youtube','instagram','tiktok','facebook','linkedin','x','other') then lower(trim(p_payload->>'platform'))
      when lower(coalesce(nullif(p_source_url,''),p_payload->>'url',p_payload->>'sourceUrl',p_payload->>'source_url','')) ~ '^https?://([^/@]+[.])?(youtube[.]com|youtu[.]be)([:/]|$)' then 'youtube'
      when lower(coalesce(nullif(p_source_url,''),p_payload->>'url',p_payload->>'sourceUrl',p_payload->>'source_url','')) ~ '^https?://([^/@]+[.])?(twitter[.]com|x[.]com)([:/]|$)' then 'x'
      when lower(coalesce(nullif(p_source_url,''),p_payload->>'url',p_payload->>'sourceUrl',p_payload->>'source_url','')) ~ '^https?://([^/@]+[.])?(facebook[.]com|fb[.]watch)([:/]|$)' then 'facebook'
      else coalesce(substring(lower(coalesce(nullif(p_source_url,''),p_payload->>'url',p_payload->>'sourceUrl',p_payload->>'source_url','')) from '^https?://(?:[^/@]+[.])?(instagram|tiktok|linkedin)[.]com(?:[:/]|$)'), 'other') end
$$;

CREATE FUNCTION studio.studio_search_platform(p_location_id text, p_actor_app text, p_clerk_user_id text, p_query text, p_scopes text[], p_kinds text[],
  p_since timestamptz, p_include_archived boolean, p_limit integer, p_platform text) RETURNS jsonb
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
      and ($10::text is null or (r.kind <> 'content' and studio.studio_library_platform(r.payload, r.source_url) = $10))
      and d.tsv @@ $4)
   union all
   (select d.id, d.record_id, s.sim * 0.4 as score, false as fts
    from studio.studio_search_docs d join studio.studio_records r on r.location_id = d.location_id and r.id = d.record_id
    cross join lateral (select %1$I.word_similarity($7, d.body) as sim) s
    where $8 and d.location_id = $1 and d.scope = any ($2) and r.kind = any ($3) and r.deleted_at is null and ($5 or not r.archived) and ($6::timestamptz is null or r.updated_at >= $6)
      and ($10::text is null or (r.kind <> 'content' and studio.studio_library_platform(r.payload, r.source_url) = $10))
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
 $sql$, ext) into out using p_location_id, scopes, kinds, q, p_include_archived, p_since, term, char_length(term) >= 4, lim, p_platform;
 return out;
end $$;

REVOKE ALL ON FUNCTION studio.studio_search_platform(text, text, text, text, text[], text[], timestamptz, boolean, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.studio_search_platform(text, text, text, text, text[], text[], timestamptz, boolean, integer, text) TO service_role;
