# Local PostgreSQL 17 development on macOS

Estio and Substo use one local database named `estio_dev`. CRM uses `public`, and Studio uses `studio`.
The development cluster, socket and environment file live under `~/.config/estio/postgres-dev`.
The server accepts Unix socket connections only. Peer authentication maps your macOS account to the local database roles.

## Prepare the database

1. Use Homebrew `postgresql@17` and a pgvector build for PostgreSQL 17.
   Check the installed extension files with the PostgreSQL 17 `pg_config --sharedir` and `pg_config --pkglibdir`.
   Confirm that the extension directory contains `vector.control` and the library directory contains `vector.dylib`.
   Some Homebrew pgvector releases build for other PostgreSQL majors only.
2. Use a trusted custom-format archive containing only the `public` and `studio` schemas.
   Use an archive created with `pg_dump -Fc --schema-only --no-privileges -n public -n studio`.
   Use only a reviewed local file. The bootstrap script rejects archive entries that carry table data, sequence values or large objects.
3. Run this command from the Estio checkout with the path to the archive.

   ```bash
   scripts/postgres/dev.sh bootstrap /path/to/structure.dump
   ```

The script restores the schema and inserts `local-estio` and `local-substo` in one transaction.
Both tenants appear in `studio.studio_locations`. The fixtures have no users, credentials or provider integrations.
The `estio_dev` login owns the development database. The compatibility roles `anon`, `authenticated`,
`authenticator` and `service_role` have no login. The snapshot omits the production grants and migration history rows.

Re-run bootstrap with the same archive to check the existing database and regenerate the environment file.
A different archive requires a fresh cluster. The script preserves existing local rows and refuses to replace the schema.
Keep a private copy of the approved archive if you need to reproduce the cluster after its temporary copy expires.

## Start, verify and stop offline

```bash
scripts/postgres/dev.sh start
scripts/postgres/dev.sh verify
scripts/postgres/dev.sh stop
```

Start and stop control this cluster only. They do not use Homebrew Services.
Stop closes active local connections and keeps the database on disk.
Verify checks PostgreSQL 17, the socket-only configuration, peer authentication, extension placement, placeholder roles and both tenant mappings.
It runs extension queries and tenant reads through the development login.
The commands use the private socket directly and ignore inherited PostgreSQL connection settings.

If bootstrap reports a restore error, read `~/.config/estio/postgres-dev/bootstrap.log`.
Fix the reported issue and run bootstrap again with the same archive. The failed schema transaction leaves the target database empty.
If a command leaves a stale `lock` directory, confirm that no `dev.sh` command is active before removing the empty directory with `rmdir`.

## Use the database environment

Bootstrap writes `~/.config/estio/postgres-dev/database.env` with mode `0600`.
Load it only in the shell that needs the local database.

```bash
source "$HOME/.config/estio/postgres-dev/database.env"
```

This sets `DATABASE_URL` and `DIRECT_URL` to the same Prisma socket URL.
The URL uses a socket query parameter and contains no password.
The bootstrap does not edit the checkout's environment files.

Use this database for local schema queries and development fixtures. It does not reproduce production grants, data or migration history.
Do not run Prisma migration deployment against the restored snapshot. Its schema exists before any migration history rows.
The database setup does not configure the web app, Clerk, workers or external providers.

## Verification on 18 December 2026

PostgreSQL 17.10 and pgvector 0.8.0 passed bootstrap, repeat bootstrap and stop/start checks.
A second cluster passed bootstrap after an incomplete restore rolled back.
The script rejected a data-bearing archive before restore.
Prisma connected through both URL variables. The server had no TCP listener.
The only application rows were the two synthetic tenants and their trigger-generated Studio rows.
