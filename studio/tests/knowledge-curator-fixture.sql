CREATE FUNCTION pg_temp.lease_curator_fixture(p_job uuid,p_lease uuid) RETURNS void LANGUAGE sql AS $$
 UPDATE studio.studio_jobs SET status='running',attempts=1,lease_owner='curator-fixture',lease_token=p_lease,
   lease_expires_at=clock_timestamp()+interval '2 minutes' WHERE id=p_job
$$;
