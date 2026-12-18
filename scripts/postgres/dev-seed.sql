SET search_path = public, extensions;
INSERT INTO public."Location" (id, name, "authRealm", "updatedAt")
VALUES
  ('local-estio', 'Local Estio', 'estio', CURRENT_TIMESTAMP),
  ('local-substo', 'Local Substo', 'substo', CURRENT_TIMESTAMP);

COMMENT ON DATABASE estio_dev IS :'receipt';
