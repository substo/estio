# Independent project service

The [console](../../scripts/build/projects/desktop.ts) runs in its own local Chrome window. The [service](../../scripts/build/projects/service.ts) has four modes. It never uses the Estio operator endpoint. A browser cannot select a database, checkout path or user. A connector cannot request administration or execute code.

## Isolation and access

1. Use a separate PostgreSQL 17 installation. Create a new empty database named dearbuild_projects. Use a trusted operator role that owns the database. Keep Estio data and logins out of this installation.
2. Provision dearbuild_console and dearbuild_connector as separate LOGIN NOINHERIT roles without memberships or elevated privileges. Use private Unix sockets with peer authentication for the respective service accounts. Do not give these database logins to end users or models. Each service is trusted across its projects. The application enforces project access.
3. Run psql with -X -v ON_ERROR_STOP=1 and [isolated.sql](../../scripts/build/projects/isolated.sql) as the operator. Supply the dedicated database and socket explicitly. Do not add this script to Estio migrations. The bootstrap rejects a different database, privileged logins or existing application relations. This check cannot prove the physical host is separate.
4. Maintain build_directory.account with stable internal IDs and labels. For each owner, add the approved GitHub repository, canonical checkout, exact commit and optional HTTPS origin to build_directory.source. Use build_directory.reviewer for eligible invitations. A directory entry grants no project membership. Use trusted local checkouts. Registration reads committed page names without fetching or executing the application.
5. The trusted host verifies the user before issuing a short-lived session. Generate 32 random bytes. Write their lowercase hexadecimal form to a new private file with mode 0600. Insert only the SHA-256 digest of the 64 ASCII characters into build_directory.login with the account ID and expiry. Never put this value in logs, command arguments, a URL or the browser. Deleting the login ends the session. Setting the account inactive also revokes memberships. Re-enabling the account does not restore them.

Set DEARBUILD_PROJECT_SOCKET to the absolute socket directory. DEARBUILD_PROJECT_PORT defaults to 5432. Run the required mode from the candidate root with its dependencies and generated client. These commands start separate processes.

```sh
node --import tsx scripts/build/projects/service.ts console
node --import tsx scripts/build/projects/service.ts http
node --import tsx scripts/build/projects/service.ts mcp
node --import tsx scripts/build/projects/service.ts sweep
```

- **console** requires DEARBUILD_PROJECT_LOGIN_FILE with the absolute private file path. Chrome receives local HTML, JavaScript and CSS. The process checks access on every command and locks the directory through each registration or management write. It checks the session and selected membership every 15 seconds. The window closes on failed verification. The host must also clear the file on sign-out.
- **http** listens on IPv4 loopback only. DEARBUILD_CONNECTOR_PORT selects the port. The default assigns a free port. Send signed JSON to the printed endpoint. Web origins, cookies, authorization headers and messages above 8192 bytes are refused.
- **mcp** serves dearbuild_project_v1 over standard input and output. A harness must sign the same versioned requests as HTTP. A signature identifies the enrolled device. It cannot certify code behavior.
- **sweep** redacts expired event payloads, including on paused projects. Schedule it separately under the console service account. It preserves receipt IDs and digests. Nothing installs a system schedule.

Use the [owner checklist](project-rehearsal.md#owner-checklist) for preview, confirmation, device pairing, policy, evidence and disconnect. The first registration is paused. Real device enrollment, directory custody and operator approval remain external.

## Recovery

Stop clients and block both service logins before restore. Use a complete private dump with --exclude-table-data=build_directory.login. Restore into an isolated empty database using the original object owners and grants. Keep network and device access closed.

Run [recover.sql](../../scripts/build/projects/recover.sql) **only on the restored copy**. This invalidates current sessions, directory assignments, memberships, devices and policy generations. The script preserves project maps, features, receipts and audit history. Compare the restored evidence with the last trusted directory, project memberships and external receipts. Grant only verified current access. Reissue sessions and re-pair devices. Resume one project only after its owner checks limits and history.

## Verification

```zsh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/projects/{connector.db,console.browser}.test.ts
```

Both tests passed with zero skips. The fixture uses two databases on one disposable socket-only PostgreSQL instance. The pilot constraint remained intact. The tests used real restricted roles, a loopback HTTP listener, a separate MCP process and headless Chrome. They verified rejection of unauthorized initialization, repeat initialization and recovery with connected clients. These expected refusals print PostgreSQL errors. A restored active device became unusable. A new approved session reopened only the original owner's renamed feature. The second project stayed private. The scoped TypeScript check passed. The visible desktop window, live account provider, a physical second device and a separate production cluster remain unverified.
