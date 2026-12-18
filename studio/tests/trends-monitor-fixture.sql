-- Studio Trends phase 3 monitoring fixture: Locations, people, channel records and one YouTube profile connection.
-- Applied after crm-fixture.sql, every Studio migration through 20261219297000_studio_trends_monitoring, and crm-fixture-writes.sql.
-- Estio A (mon-est-a): two admins, a member, an admin who is removed during the tests, a platform admin without a role.
-- Estio B (mon-est-b), Substo A (mon-sub-a), and mon-conc for the concurrency script.
\o /dev/null
select public.test_location('mon-est-a', 'estio', 'Monitor Estio A');
select public.test_location('mon-est-b', 'estio', 'Monitor Estio B');
select public.test_location('mon-sub-a', 'substo', 'Monitor Substo A');
select public.test_location('mon-conc', 'estio', 'Monitor concurrency');

select public.test_member('mon-est-a', 'mn_admin_a', 'admin');
select public.test_member('mon-est-a', 'mn_admin_a2', 'admin');
select public.test_member('mon-est-a', 'mn_member_a', 'member');
select public.test_member('mon-est-a', 'mn_removed', 'admin');
select public.test_member('mon-est-b', 'mn_admin_b', 'admin');
select public.test_member('mon-est-b', 'mn_member_b', 'member');
select public.test_member('mon-sub-a', 'mn_sub_admin', 'admin');
-- The same Clerk id: a plain member in Estio A, an admin in Substo A. Realms never mix.
select public.test_member('mon-est-a', 'mn_dual', 'member');
select public.test_member('mon-sub-a', 'mn_dual', 'admin');
insert into public."User"(id, "authRealm", "clerkId", email) values ('estio:mn_platform', 'estio', 'mn_platform', 'mn_platform@test.invalid');
insert into public."User"(id, "authRealm", "clerkId", email) values ('substo:mn_platform', 'substo', 'mn_platform', 'mn_platform_s@test.invalid');

select public.test_member('mon-conc', 'mc_admin', 'admin');
select public.test_member('mon-conc', 'mc_admin2', 'admin');
select public.test_member('mon-conc', 'mc_member', 'member');

-- Channel records (Library "Watched channels"): fixed ids, so tests can name them. kind 'channel'.
select studio.studio_save_record('mon-est-a', ('b0000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'channel', 'Watched channel ' || n,
  jsonb_build_object('url', 'https://www.youtube.com/channel/UC' || lpad(n::text, 22, 'a'), 'platform', 'youtube', 'format', 'channel'), 0, 'mn_admin_a')
  from generate_series(1, 12) n;
select studio.studio_save_record('mon-est-b', 'b0000000-0000-4000-8000-000000000101', 'channel', 'Estio B channel',
  jsonb_build_object('url', 'https://www.youtube.com/channel/UC' || repeat('b', 22), 'platform', 'youtube', 'format', 'channel'), 0, 'mn_admin_b');
select studio.studio_save_record('mon-sub-a', 'b0000000-0000-4000-8000-000000000201', 'channel', 'Substo channel',
  jsonb_build_object('url', 'https://www.youtube.com/channel/UC' || repeat('c', 22), 'platform', 'youtube', 'format', 'channel'), 0, 'mn_sub_admin');
select studio.studio_save_record('mon-conc', ('b0000000-0000-4000-8000-0000000003' || lpad(n::text, 2, '0'))::uuid, 'channel', 'Concurrency channel ' || n,
  jsonb_build_object('url', 'https://www.youtube.com/channel/UC' || lpad((100 + n)::text, 22, 'd'), 'platform', 'youtube', 'format', 'channel'), 0, 'mc_admin')
  from generate_series(1, 8) n;

-- A YouTube profile connection owned by mn_admin_a (the existing table; the row version is the connection version).
insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
  values ('estio', 'mn_admin_a', 'client-1', '{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}', array['https://www.googleapis.com/auth/youtube.readonly']);
insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
  values ('estio', 'mc_admin', 'client-1', '{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}', array['https://www.googleapis.com/auth/youtube.readonly']);
\o
