# Review historical Atlas observations

Local candidate on `test/dearbuild-phase-1` from `d103256fd`. This extends the [read-only preview](../2026-12-19-dearbuild/atlas-preview.md). No live import has run.

## Owner steps

1. Open **Settings → Review Atlas history**. This option requires the owner setup and Atlas switches.
2. Open one source. Check the original route, observation date and age at comparison. Check the possible match and its confidence. Expand **Files and revisions** for the two commits.
3. Select **Save observation** only for a record you want to retain permanently. Leave the others unselected.
4. Open **Saved observations** and check the source ID. If the reply is lost, reload the history before trying again.

A missing page or a possible move can be useful historical evidence. Neither changes the active map. An ambiguous identity, conflicting source evidence, missing revision, missing date, future analysis or absent route and path prevents import. Confidence describes the comparison at its recorded time. It cannot establish current deployment or behavior.

The archive has no effect on Product rules, feature associations, agent guidance, queue state or work. It retains one observation per source ID in the Estio project. Later packages cannot replace earlier observations. To correct a mistaken import, retain the evidence and escalate for a separate reviewed correction.

## Prepare a private comparison

Use only reviewed, metadata-only exports. Do not start the old Skills Hub queue, open the legacy database or reuse its permissions. Verify the export's project, repository, original IDs, dates and digest independently. Keep the approved metadata and receipt private. Reject any customer identifiers, page text or credentials.

The input JSON contains only the `atlas` object and `selectedSourceIds` from the [preview format](../2026-12-19-dearbuild/atlas-preview.md#input). Supply the full set of reviewed page identities to detect collisions. Select up to 100 IDs per package. The input limit is 1 MiB. The total archive limit is 500 sources.

Use a clean checkout of the reviewed Estio commit with the verified Estio origin. Run the following in a private directory with the package path outside the repository. Set the script path to the reviewed candidate. Supply the approved commit and SHA-256 digest from the review record.

```sh
umask 077
node --import tsx "$SCRIPT_DIR/atlas-package.ts" "$CHECKOUT" "$REVIEWED_HEAD" "$METADATA_SHA256" \
  < "$PRIVATE_EXPORT" > "$NEW_PACKAGE" &&
  shasum -a 256 "$NEW_PACKAGE"
```

Run with the repository's installed Node dependencies available. Use a fresh output name. The [command](../../scripts/atlas-package.ts) checks the input digest, reads the pinned Git tree and checks the checkout. It writes one private JSON document. The document includes the supplied metadata, scan paths, file hashes, imports and comparison time. It contains no file contents. Protect it as repository information. The trusted operator must verify the export and resulting package. A digest alone cannot establish the origin of the export.

## Activation and recovery

Keep activation separate from deployment. Apply [the additive migration](../../prisma/migrations/20261223020000_dearbuild_atlas_observation/migration.sql) through the canonical migrate-only release. Verify backup and restore, table permissions and the serving release first. The reader needs SELECT and the writer needs INSERT. The service locks the repository and owner records using the existing project authority. The migration grants no new privileges.

Only the pilot lookup and setup path can offer this operation. The independent switch is `DEARBUILD_ATLAS_REVIEW_ENABLED=1`. Without it the action returns 404. Mount the approved package as a private regular file outside public paths. Set all three values consistently across serving processes before opening a review.

| Setting | Value |
| --- | --- |
| `DEARBUILD_ATLAS_PACKAGE` | Absolute server path to the private package. No symlink or group or world write access. |
| `DEARBUILD_ATLAS_SHA256` | Exact approved SHA-256 of the package including its final newline. |
| `DEARBUILD_ATLAS_REVISION` | Full reviewed Git commit used for the scan. |

Remove all three settings to offer saved history without new imports. A partial configuration or altered file blocks review. Remove the independent switch to close both operations. Retain the table and package receipts through rollback.

The private setup handler accepts `review-atlas` and `import-atlas`. The latter accepts only the selected source ID and the fingerprint from the review. The [service](../../lib/build/pilot/atlas-store.ts) checks the current session, owner membership, account, pilot repository, package and exact observation. It repeats authorization before commit. The same confirmation can return its earlier receipt. A different package or session requires a fresh review. The database rejects update, delete and truncate. Saved records retain the reviewing owner and package digest. The browser receives neither value.

## Verification

Run the [browser and database journey](../../app/%28main%29/dearbuild/atlas-review.browser.test.ts) from the committed candidate with the isolated runner.

```sh
python3 -B scripts/local-heavy-work.py run typecheck nice -n 10 python3 -B scripts/test-dearbuild-combined.py 'app/(main)/dearbuild/'{atlas-review,pilot-setup,owner-dashboard,owner-lookup,owner-lookup-journey}.browser.test.ts lib/build/{atlas-preview,atlas-inventory,worker-diagnostics,access,owner-lookup.db}.test.ts
```

All 94 checks passed with zero skips. Strict TypeScript passed on 136 changed inputs and imports. The run used a temporary combination with the unpublished Home shortcut. All five private Prisma clients passed validation and generation. Prisma retained the existing `SetNull` warning.

The 390 px Chrome journey used the real middleware and setup handler, simulated Clerk sessions, synthetic Git history and disposable PostgreSQL. It rejected a wrong export digest, dirty checkout, wrong revision, changed file, changed session, revoked membership and swapped source ID. The owner recovered one saved record after a lost reply. Two concurrent confirmations of another record returned one receipt. A failed insert left the first record intact. All other database tables stayed unchanged during import. A private dump and restore preserved both records and the write restrictions.

No live service, Atlas export, model, full production build, permission change or deployment participated. Real source provenance, production privileges and signed-in acceptance remain unverified.
