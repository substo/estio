# Independent T3 conversations in DearBuild

## Reproduction on 31 December

The signed-in owner searched Work with All editions, All statuses, All sources and Latest first. The exact navigation title returned zero matches. The owner list lacked the record. Recent changes had a publication from the source graph. The original implementation commit b88d2a788 is an ancestor of a8580d521. The [navigation checks](../2026-12-31-platform/navigation.md) describe that work.

T3 listed two independent conversations with an agent creator, MCP launch source and no parent. The released scanner skipped both. The parser and request schema rejected both links. Changing the Work filter alone would leave the records absent. External reports require a different permission. Changing the UUID keys in place would break existing readers and revision references.

## Design and review

The T3 list and read contracts supply the source ID, environment link, project, message positions and paging cursors. Keep the existing internal UUID. A separate nullable launch ID uses an owner-scoped unique index. PostgreSQL [unique indexes](https://www.postgresql.org/docs/17/indexes-unique.html) allow existing null values. Replays use [ON CONFLICT](https://www.postgresql.org/docs/17/sql-insert.html). Removing a record removes its private pages and knowledge revisions. Ignore subsequent automatic discovery until explicit addition.

Independent review identified late app binding, full tracking slots, legacy readers, privacy, fragment boundaries and stale titles. The scanner checks independent roots. The server checks app ownership across the project outside its recent chat window. New Mac and browser clients advertise launch support separately. A launch has no external settle or reopen action. The existing app task controls retain their original checks. A project can track 50 live launches per owner plus 10 manual slots independently of the 50 legacy slots. Settled history still requires the existing owner grant.

## Owner workflow

Open Home → Recent T3 work or Work. Search the exact title. Latest first uses T3 activity time. Work links use the real T3 ID in a fragment. Opening a link cannot create a record. Use Find older T3 thread for an explicit link or ID. The Mac verifies the environment on pasted links. File project work under a single edition only when the evidence supports it.

1. Open Message history and select Import message history. The owner authorizes a private snapshot at one source revision. The relay follows message cursors and joins truncated fragments before redaction. Source changes or oversized messages interrupt import. Retry after refreshing the source. Stop tracking removes the copy. Open in T3 Code for the original.
2. Check the message counts, omissions, first and last pages and source positions. Tool activity and inherited or child records stay in T3. Redaction removes code blocks and common sensitive patterns. It cannot guarantee removal of all personal information. Only the private detail operation returns messages. Work lists, Product, context and model input do not read this archive.
3. For an agent-created root, choose Analyze outcomes after the run finishes. The Mac uses the existing Sol subscription for selected messages and future completed runs. The bounded prompt can omit details. The launch brief supplies the goal. Only local owner messages can supply decisions. Agent messages never grant approval.
4. Check the reported results in Product. The separate owner link operation accepts an exact commit and references to existing accepted decisions. It checks the release trail and the current journals again on read. A link associates evidence with the record. It creates no rule, task, execution permission or publication.

## Release and verification

Apply the additive migration through the canonical web release. Follow the [idle Mac upgrade](../2026-12-21-dearbuild/relay-rollout.md). Keep the previous launcher. Confirm the accepted build, verified grant, queue, bundle digest, fresh HTTP heartbeat and both signed-in records. Do not roll back to a reader that treats launch rows as user UUIDs.

Focused tests cover real PostgreSQL and browser sessions with synthetic data. See [the import journey](../../app/%28main%29/dearbuild/thread-import.browser.test.ts), [the relay checks](../../scripts/build/thread-import.test.ts), [settled history](../../app/%28main%29/dearbuild/thread-history.browser.test.ts) and [Product delivery](../../app/%28main%29/dearbuild/outcome-delivery.browser.test.ts). No private messages, launch IDs or owner records belong in this document.
