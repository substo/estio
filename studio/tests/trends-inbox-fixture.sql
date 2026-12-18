-- Studio Trends review inbox fixture: Locations and people for both realms.
-- Applied after crm-fixture.sql, the Studio migrations and crm-fixture-writes.sql.
-- Two Estio Locations (a, b), one Substo Location, and a Location for the concurrency script.
select public.test_location('trends-est-a', 'estio', 'Estio A');
select public.test_location('trends-est-b', 'estio', 'Estio B');
select public.test_location('trends-sub-a', 'substo', 'Substo A');
select public.test_location('trends-conc', 'estio', 'Estio concurrency');

-- Estio A: one admin, two members, one person who is removed during the tests.
select public.test_member('trends-est-a', 'tr_admin_a', 'admin');
select public.test_member('trends-est-a', 'tr_member_a', 'member');
select public.test_member('trends-est-a', 'tr_member_a2', 'member');
select public.test_member('trends-est-a', 'tr_removed', 'member');
-- Estio B: its own admin and member.
select public.test_member('trends-est-b', 'tr_admin_b', 'admin');
select public.test_member('trends-est-b', 'tr_member_b', 'member');
-- Substo A: an admin and a member.
select public.test_member('trends-sub-a', 'tr_sub_admin', 'admin');
select public.test_member('trends-sub-a', 'tr_sub_member', 'member');
-- The same Clerk id is a plain member in Estio A and an admin in Substo A. Realms never mix.
select public.test_member('trends-est-a', 'tr_dual', 'member');
select public.test_member('trends-sub-a', 'tr_dual', 'admin');
-- Platform admin who belongs to no Location: a user row and nothing else.
insert into public."User"(id, "authRealm", "clerkId", email) values ('estio:tr_platform', 'estio', 'tr_platform', 'tr_platform@test.invalid');
insert into public."User"(id, "authRealm", "clerkId", email) values ('substo:tr_platform', 'substo', 'tr_platform', 'tr_platform_s@test.invalid');
-- Concurrency Location: an admin and three members.
select public.test_member('trends-conc', 'tc_admin', 'admin');
select public.test_member('trends-conc', 'tc_member_1', 'member');
select public.test_member('trends-conc', 'tc_member_2', 'member');
select public.test_member('trends-conc', 'tc_member_3', 'member');
