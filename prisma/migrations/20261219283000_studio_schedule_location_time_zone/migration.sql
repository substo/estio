-- Studio schedules run in a chosen IANA time zone instead of always Asia/Nicosia.
-- Forward-only. Existing rows keep their stored zone; a schedule takes the
-- Location's zone the next time it is saved.

-- The old check pinned every row to Asia/Nicosia. Zone names are now validated
-- against pg_timezone_names by the save function and the due-time function, so
-- the table keeps only a shape check (a CHECK cannot read a catalog view).
ALTER TABLE studio.studio_schedules DROP CONSTRAINT studio_schedules_time_zone_check;
ALTER TABLE studio.studio_schedules ADD CONSTRAINT studio_schedules_time_zone_check
  CHECK (char_length(time_zone) BETWEEN 1 AND 64 AND time_zone ~ '^[A-Za-z0-9_+./-]+$');

-- The runner computes the next daily run in the schedule's own zone.
CREATE OR REPLACE FUNCTION studio.studio_next_schedule_due(p_after timestamp with time zone, p_interval integer, p_time text, p_zone text) RETURNS timestamp with time zone
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
declare candidate timestamptz; d date;
begin
  if p_after is null or p_interval is null or p_interval not in (24,168)
    or p_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_zone)
    or p_time is null or p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Invalid cadence' using errcode='22023'; end if;
  if p_interval=168 then return p_after+interval '168 hours'; end if;
  d := (p_after at time zone p_zone)::date;
  candidate := (d+p_time::time) at time zone p_zone;
  if candidate<=p_after then candidate := ((d+1)+p_time::time) at time zone p_zone; end if;
  return candidate;
end; $_$;

-- New overload with a time zone argument.
CREATE FUNCTION studio.studio_save_schedule(p_location_id text, p_id uuid, p_expected_version bigint, p_actor_app text, p_clerk_user_id text, p_preset_id text, p_focus text, p_interval_hours integer, p_daily_time text, p_time_zone text) RETURNS studio.studio_schedules
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_app text;
  v_row studio.studio_schedules%rowtype;
begin
  perform studio.platform_require_active_profile(p_actor_app,p_clerk_user_id);
  if p_location_id is null or p_id is null or p_expected_version is null or p_expected_version < 0
    or p_actor_app is null or p_actor_app not in ('estio','substo')
    or p_clerk_user_id is null or btrim(p_clerk_user_id) = ''
    or p_preset_id is null or p_preset_id not in ('youtube-discovery','idea-review','script-brief')
    or p_focus is null or char_length(p_focus) > 160 or p_focus ~ '[[:cntrl:]]'
    or p_interval_hours is null or p_interval_hours not in (24,168)
    or p_daily_time is null or p_daily_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or p_time_zone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'Invalid schedule definition' using errcode = '22023';
  end if;
  select app into v_app from studio.studio_locations where location_id = p_location_id;
  if v_app is null or v_app <> p_actor_app then
    raise exception 'Schedule location access denied' using errcode = '42501';
  end if;
  -- Estio authority resides in Business and must be checked by the server.
  -- Lock Substo membership so revocation cannot race the write.
  if v_app = 'substo' then
    perform 1 from studio.studio_location_members
      where location_id = p_location_id and location_app = 'substo' and clerk_user_id = p_clerk_user_id for share;
    if not found then
      raise exception 'Schedule membership denied' using errcode = '42501';
    end if;
  end if;
  if p_expected_version = 0 then
    insert into studio.studio_schedules(location_id,id,preset_id,focus,interval_hours,daily_time,time_zone,updated_by)
      values(p_location_id,p_id,p_preset_id,p_focus,p_interval_hours,p_daily_time,p_time_zone,p_clerk_user_id)
      on conflict (location_id,id) do nothing returning * into v_row;
  else
    update studio.studio_schedules set preset_id = p_preset_id, focus = p_focus,
      interval_hours = p_interval_hours, daily_time = p_daily_time, time_zone = p_time_zone,
      version = version + 1, updated_at = clock_timestamp(), updated_by = p_clerk_user_id
      where location_id = p_location_id and id = p_id and version = p_expected_version
      returning * into v_row;
  end if;
  if v_row.id is null then
    raise exception 'Schedule changed or is no longer available' using errcode = '40001';
  end if;
  return v_row;
end;
$_$;

REVOKE ALL ON FUNCTION studio.studio_save_schedule(p_location_id text, p_id uuid, p_expected_version bigint, p_actor_app text, p_clerk_user_id text, p_preset_id text, p_focus text, p_interval_hours integer, p_daily_time text, p_time_zone text) FROM PUBLIC;
GRANT ALL ON FUNCTION studio.studio_save_schedule(p_location_id text, p_id uuid, p_expected_version bigint, p_actor_app text, p_clerk_user_id text, p_preset_id text, p_focus text, p_interval_hours integer, p_daily_time text, p_time_zone text) TO service_role;

-- The old nine-argument function stays for a release that still calls it
-- during blue/green. It keeps the row's current zone (Asia/Nicosia for a new row).
-- Same signature and return type, so its owner, security mode and grants stay.
CREATE OR REPLACE FUNCTION studio.studio_save_schedule(p_location_id text, p_id uuid, p_expected_version bigint, p_actor_app text, p_clerk_user_id text, p_preset_id text, p_focus text, p_interval_hours integer, p_daily_time text) RETURNS studio.studio_schedules
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_zone text;
begin
  select time_zone into v_zone from studio.studio_schedules where location_id = p_location_id and id = p_id;
  return studio.studio_save_schedule(p_location_id,p_id,p_expected_version,p_actor_app,p_clerk_user_id,p_preset_id,p_focus,p_interval_hours,p_daily_time,coalesce(v_zone,'Asia/Nicosia'));
end;
$_$;
