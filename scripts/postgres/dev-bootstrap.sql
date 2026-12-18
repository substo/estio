CREATE ROLE estio_dev LOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE authenticator NOLOGIN;
CREATE ROLE service_role NOLOGIN;

ALTER DATABASE estio_dev OWNER TO estio_dev;
ALTER DATABASE estio_dev SET search_path = public, extensions;
REVOKE CONNECT ON DATABASE estio_dev FROM PUBLIC;
CREATE SCHEMA studio AUTHORIZATION estio_dev;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION vector WITH SCHEMA public;
CREATE EXTENSION pg_trgm WITH SCHEMA public;
GRANT USAGE ON SCHEMA extensions TO estio_dev;

SET ROLE estio_dev;
