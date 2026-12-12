BEGIN;
DO $$
DECLARE
  subject uuid;
  submission uuid := gen_random_uuid();
  saved_version uuid;
BEGIN
  SELECT id INTO STRICT subject FROM studio.studio_knowledge_topics
  WHERE location_id = 'discovery-fixture' AND id = subject_id AND payload->>'name' = 'Discovery subject';

  BEGIN
    PERFORM studio.studio_queue_knowledge_intake('discovery-fixture', 'substo', 'discovery-owner',
      subject, NULL, submission, convert_to(repeat('x', 5000001), 'UTF8'));
    RAISE EXCEPTION 'SQL accepted an oversized paste';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  BEGIN
    PERFORM studio.studio_queue_knowledge_intake('discovery-fixture', 'substo', 'discovery-owner',
      subject, gen_random_uuid(), submission, convert_to('fixture', 'UTF8'));
    RAISE EXCEPTION 'SQL accepted an unrelated topic';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  PERFORM studio.studio_queue_knowledge_intake('discovery-fixture', 'substo', 'discovery-owner',
    subject, NULL, submission, convert_to('fixture', 'UTF8'));
  SELECT id INTO STRICT saved_version FROM studio.studio_knowledge_paste_versions
  WHERE location_id = 'discovery-fixture' AND submission_id = submission;

  BEGIN
    UPDATE studio.studio_knowledge_paste_versions SET byte_length = 1
    WHERE location_id = 'discovery-fixture' AND id = saved_version;
    RAISE EXCEPTION 'SQL allowed a paste version edit';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;

  BEGIN
    DELETE FROM studio.studio_knowledge_paste_units u
    WHERE u.location_id = 'discovery-fixture' AND u.version_id = saved_version;
    RAISE EXCEPTION 'SQL allowed a paste unit deletion';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
END $$;
ROLLBACK;
