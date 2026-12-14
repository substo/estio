-- Seed these rows while the original, account-only setter is still installed.
DO $$
DECLARE loc text := 'kb-legacy-grants'; member text; prior_id text;
BEGIN
  PERFORM studio.studio_create_substo_location(loc,'Legacy grants fixture','legacy-requester');
  FOREACH member IN ARRAY ARRAY['legacy-kept','legacy-rejoined','legacy-revoked','legacy-left'] LOOP
    INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
      VALUES(loc,'substo',member,'admin') RETURNING id INTO prior_id;
    PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',member,true);
    IF member='legacy-revoked' THEN
      PERFORM studio.studio_set_knowledge_subscription_optin(loc,'substo',member,false);
    ELSIF member IN ('legacy-rejoined','legacy-left') THEN
      DELETE FROM studio.studio_location_members WHERE id=prior_id;
      IF member='legacy-rejoined' THEN
        INSERT INTO studio.studio_location_members(location_id,location_app,clerk_user_id,role)
          VALUES(loc,'substo',member,'admin');
        ASSERT NOT EXISTS (SELECT FROM studio.studio_location_members WHERE id=prior_id);
      END IF;
    END IF;
  END LOOP;
END $$;
