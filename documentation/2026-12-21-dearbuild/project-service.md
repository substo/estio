# Independent project service

The [console](../../scripts/build/projects/desktop.ts) runs in its own local Chrome window. The [service](../../scripts/build/projects/service.ts) has five modes. It never uses the Estio operator endpoint. A browser cannot select a database, checkout path or user. A connector cannot request administration or execute code.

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

## Connect a coding tool

Use the [local device client](../../scripts/build/projects/device.ts) when a tool cannot sign a request itself. Run the device under a dedicated local identity. Isolate that identity and its files from project commands and other devices. A process with unrestricted access to the same account could read the key. An MCP tool call receives neither the key nor a database connection. The project connector and device must run on the same host.

1. Choose a trusted installation outside every managed repository. Run all commands from that installation. Use a protected directory tree for the service and device files.
2. Create a connector-owned directory with mode 0750. Give its group only to authorized devices. Set DEARBUILD_DEVICE_SOCKET to the absolute resolved path ending in /connector.sock. The complete path must fit in 98 ASCII characters. Use the private database socket settings above. Run the connector as the restricted service account.

```sh
node --import tsx scripts/build/projects/service.ts socket
```

3. Create an empty 0700 directory under the device account. Set DEARBUILD_DEVICE_DIR to its absolute resolved path. Run this command once. It creates device.pem with mode 0600. It refuses to overwrite a key.

```sh
node --import tsx scripts/build/projects/device.ts init
```

4. Copy only the printed public key. In the console select the project, harness and required permissions. Review the device and confirm. Check the limits before activating connections. Open **Device setup**. Compare the public key. Save the displayed profile as profile.json in the device directory with mode 0600.
5. Give the trusted launcher DEARBUILD_DEVICE_DIR, DEARBUILD_DEVICE_SOCKET and DEARBUILD_CONNECTOR_UID. Use the connector account's numeric user ID. Never give it a database login. Configure the harness to run the following command over private standard input and output.

```sh
node --import tsx scripts/build/projects/device.ts mcp
```

The client offers only the operations in the profile. The server independently checks every operation. The first call negotiates permissions. A new process or a session older than 14 minutes negotiates again. Each negotiation consumes one budget entry. The client never resends an operation automatically.

Give each event a UUID. Keep its exact input for receipt recovery. For feedback and evidence, supply the event ID from register-work as work. Use a fresh read event after a map change. After a policy change, replace the profile and restart the device. For rotation, create a new directory and key first. Replace the old device in the console. Stop the old process and retire its key under the host's credential policy.

The [device test](../../scripts/build/projects/device.db.test.ts) used two local MCP clients and a private PostgreSQL database. It covered separate repositories with the same work ID, both harness labels, concurrent retries, restart, altered requests, narrower tools, invalid files, pause and revocation. The console test checked the actual profile at phone width. These tests use synthetic owners and one local operating system account. They cannot establish real T3 or external agent enrollment, cross-account isolation or a live operator's trust configuration.

## Carry a decision into another conversation

Select a confirmed feature. Enter one project rule, a reason and a source reference. Review the exact text. Confirm it separately. The source is an owner citation. It does not prove a test passed. Only the owner can approve a replacement or withdrawal. The console keeps the latest 50 records in view and includes the full history in the private export. Event expiry does not remove decisions.

Enable read-guidance separately for each approved device. Existing read-context permissions disclose no rule text. The tool needs the exact feature ID and current feature version. A fresh event should precede an edit. A current answer includes the rule, reason, source and decision number. A feature edit withholds the rule until the owner reviews it again. A withdrawal keeps the history and returns no active rule. A stale selection or changed receipt fails. The application cannot force an outside coding tool to call the reader.

New installations include [the decision schema](../../scripts/build/projects/decisions.sql). For an earlier **independent** installation, stop clients, confirm a recoverable backup, then apply that file once using psql -X -1 -v ON_ERROR_STOP=1 as the operator. Keep it outside Estio migrations. A rollback must retain the rule history. Stop older writers that cannot evaluate it.

Three integration tests passed without skips. The console covered approval, withdrawal, mobile controls and read-only review. The device test covered competing approvals, corrected features, notification of missing review, fresh rules and changed receipts. The restore test recovered both versions of a corrected decision. Two client labels used the same fixture driver. Neither a real external model nor the live T3 client ran.

```sh
NODE_ENV=test DEARBUILD_TEST_PG_BIN=/opt/homebrew/opt/postgresql@17/bin node --import tsx --test --test-concurrency=1 scripts/build/projects/*.test.ts
```
