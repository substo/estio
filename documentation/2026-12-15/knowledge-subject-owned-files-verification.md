# Knowledge subject removal with owned files

15 December 2026. This change uses a forward migration after the two local subject and page-control migrations.

The impact preview counts verified subject-owned evidence files separately from shared files that Studio keeps. It also counts subject-specific legacy findings and outlines. The confirmation still checks current access, the selected action and the data covered by the preview.

## Ownership and recovery

- A frame belongs to the subject when its verified link points to evidence owned by the subject and its media registration matches the exact bucket and key. Migrated prefixes must match the Location's recorded legacy workspace mapping.
- Studio checks registered uploads, legacy Library files and transfers, video frames, and media across Locations. It retains shared files and independently owned Library originals, source units and drafts. Checked shared ownership does not transfer when another reference later disappears.
- Move to Bin hides the subject, its evidence links, and its exclusive media metadata. Studio reserves those addresses for 30 days. Restore returns the original evidence and its links. Watches, queued jobs and weekly discovery require a new start.
- An independent Library original can be permanently deleted during retention. Restore keeps saved quotes, positions, and restrictions, with the original shown as removed. It restores the retired source identity and excerpt address. It leaves the original and the pruned excerpt body absent.
- Delete forever and scheduled expiry record a claim before storage I/O. Studio acknowledges each successful object deletion, retries incomplete work, and finalizes only after all owned objects are acknowledged. It retains address digests to prevent late writes and key reuse.

## Limits

Pending frames, unrecognized addresses, and storage bucket mismatches require a storage administrator to verify the registration or configuration. Withdraw active publication and revoke active coding grants first. Wait for active collectors and jobs to finish. A paid attempt or a dependency owned by another subject, draft, or Location can still block removal. Preserve its accounting record or remove its reference through the owning workflow.

Studio keeps backups, independent source units, remote originals, billing records, and privacy-erasure records. A signed URL issued before removal can remain valid until its existing short expiry. This change does not add privacy erasure. It blocks a privacy operation that would omit an original still held by a recoverable subject archive.

## Verification

- PostgreSQL 17 with pgvector covered the populated subject, a legacy finding and extraction batch, owned and shared attachments, a mapped legacy prefix, an unexpected bucket, unrecognized addresses, a foreign Location FK, a paid attempt, and an active job.
- The SQL fixture checked immediate and Bin-confirmed deletion, the 30-day cutoff, retry receipts, late writes, and restore after the independent Library original was purged. The historical quote stayed available to the owner and unavailable to a member.
- Focused application tests used synthetic storage to check partial deletion, absent storage configuration, acknowledgement failure, and resumable scheduled expiry. The route fixture checked direct access to private evidence and the same frame through Bin and Restore.
- Changed-module TypeScript, all 72 focused Knowledge screen and Bin tests, and the disposable Studio AI routing suite passed. The final subject and topic SQL assertions also passed on the completed migration. Verification used disposable data and synthetic storage.
