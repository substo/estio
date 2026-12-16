-- Complete can wait behind a heartbeat that writes seen_at with clock_timestamp().
-- Check freshness when the completion trigger routes the next stage.
-- Use a fresh snapshot and a single wall-clock sample for both bounds.
CREATE OR REPLACE FUNCTION studio.studio_video_synthesis_route(o studio.studio_knowledge_outlines, actor text) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path='' AS $$
  WITH route_time AS MATERIALIZED (SELECT clock_timestamp() AS checked_at), steps AS (
    SELECT DISTINCT ON (s.step->>'kind') s.step
    FROM studio.studio_devices d CROSS JOIN route_time t
    CROSS JOIN LATERAL jsonb_array_elements(studio.studio_device_local_ai_route(d,'summaries')->'candidates') AS s(step)
    WHERE (d.location_id,d.app,d.created_by)=(o.location_id,o.actor_app,actor)
      AND d.revoked_at IS NULL AND NOT d.paused AND d.processing_enabled AND 'studio.text_run'=ANY(d.allowed_kinds)
      AND d.desired_config#>>'{features,text}'='true' AND d.config_version=d.applied_config_version AND d.config_status='applied'
      AND d.seen_at BETWEEN t.checked_at-interval '90 seconds' AND t.checked_at
      AND coalesce(d.report->>'draining','false')='false' AND coalesce(d.report->'processingBlocked','[]')='[]'
      AND d.report->'handlers' ? 'studio.text_run'
      AND d.report->>'videoSynthesisVersion'='1' AND d.report->>'textRouteVersion'='1'
      AND d.report#>>ARRAY[substring(s.step->>'kind' from 8),'ready']='true'
      AND d.report#>>ARRAY[substring(s.step->>'kind' from 8),'authenticated']='true'
      AND d.report#>>ARRAY[substring(s.step->>'kind' from 8),'loginMethod']=
        CASE s.step->>'kind' WHEN 'device_codex' THEN 'chatgpt' ELSE 'claudeai' END
      AND d.report#>>ARRAY['capacity',substring(s.step->>'kind' from 8)]='true'
    ORDER BY s.step->>'kind',d.seen_at DESC,d.id
  ), ordered AS (
    SELECT jsonb_agg(step ORDER BY array_position(studio.studio_location_ai_chain(o.location_id),step->>'kind')) AS candidates
    FROM steps
  )
  SELECT jsonb_build_object('requested',(candidates->0)-'deviceId','candidates',candidates) FROM ordered
  WHERE candidates IS NOT NULL
$$;
