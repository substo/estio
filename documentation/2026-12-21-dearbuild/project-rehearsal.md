# Second project rehearsal

Use [the independent service](project-service.md) for the current host and acceptance procedure. The isolated fixture keeps the pilot-only database constraint intact. No production migration is included.

## Private project console

The [console](../../app/%28main%29/dearbuild/project-console.tsx) requires a [session adapter](../../scripts/build/projects/console.ts). The host supplies the approved checkout inventory and reviewer directory. The browser never selects a filesystem path. A five-minute preview token permits one registration attempt. Leaving the preview through All projects discards the token. Each project starts paused. A stale policy cannot reactivate a disconnected project.

The [Chrome journey](../../scripts/build/projects/console.browser.test.ts) uses separate owner and reviewer sessions. It checks the registration state before and after registration, reviewer removal after directory changes, stale policy refusal, public-key pairing and loss of authority before export. The console clears prior content during each request. The desktop host checks current access every 15 seconds and discards the console on revocation.

## Owner checklist

1. Record the audience, intended result and success test. Verify the local repository, approved GitHub identity and commit independently.
2. Select **Preview pages**. [Check the page list](project-service.md#review-the-first-page-map) and resolve duplicate routes. An empty project can start without page links. Select **Register project** to recheck the map and create a paused profile.
3. Open the project in **Projects**. Use **Copy feature link** to share a feature with a member. The recipient can use **Open a feature link**. The console checks membership each time.
4. Use **Reviewers** to invite or remove reviewers. Reviewers cannot change devices, export the work log or run work. Pair one public key per authorized device. Keep private keys on the devices. Select the smallest permission set. Set the request and retention limits. Clear **Pause all devices** and select **Review limits**. Check each device ID and its permissions before **Confirm change**. If the list changes, review the new list before trying again.
5. Negotiate version 1 for each connection. Send signed messages to the isolated HTTP adapter or the MCP tool dearbuild_project_v1. Use the schema order and signingBytes. Each signature covers a fresh timestamp, project, repository, device, harness, generation, negotiation, event ID and body. Never put a private key in a request.
6. Register work before sending its feedback and test evidence. Treat reported evidence as a claim. There is no dispatch or code execution. A fresh timestamp can recover the same event. A changed payload cannot reuse its ID. A policy change invalidates prior negotiations.
7. Rotate a device by replacing its key. Revoke a device to stop new calls. Disconnect to revoke all devices, pause the project and rotate the policy generation. Keep the audit and receipt ledger.
8. Select **View private export** as the owner. [Check each decision against its feature revision](project-service.md#check-a-decision-after-a-feature-changes). Administrative operations clear expired payloads. Digests and event identities remain for deduplication. No background retention job is installed.
9. Back up the entire database before a change. Restore it in isolation. Keep transports closed. Revoke restored devices and reconcile the latest permissions and receipts before reconnecting. Verify that a revoked key fails and that each original work event appears once.
10. On rollback, disable both adapters and keep the data. A failed trial must leave the Estio pilot and its original access constraint intact.

## Test coverage and limits

The fixture creates two repositories with the same Library path, thread name and work event ID. One uses loopback HTTP. The other uses an MCP subprocess. It exercises membership removal, stale signatures, capability restrictions, concurrent repeats, budget exhaustion, rotation, disconnect and a full dump and restore. No job or Talk starts.

The example uses test identities and caller-supplied operator authorization. It does not expose a public route, register the live T3 server, change database permissions or set up domains. Page suggestions belong to the observed revision. Owners can confirm a feature on a selected page or create one without a page. Each correction appends a version under the permanent project and feature ID. The private link uses only those IDs. Each visit checks membership and resolves the latest version. A read-context grant includes the latest confirmed features. A stale correction, unknown route or cross-project locator fails. Real harness enrollment, credential custody and a signed-in project selector remain separate work.

## Retry after a map change

The original connector accepted the same read event after the daily limit was reached and returned newly edited feature data. The regression test reproduced the extra disclosure. Each new read now stores a digest of its result. An exact retry can recover the same authorized content. A changed map, an expired payload or a legacy read without a digest requires a new read event within budget. A repeated negotiation cannot renew an expired grant.

The isolated HTTP and MCP checks covered the two project maps, concurrent work submissions, a rename, new features and expired negotiations. Both the connector and Chrome console tests passed. No public project registration or live connector was enabled.
