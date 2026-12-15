# Knowledge subject Bin verification

The disposable PostgreSQL 17 and pgvector fixture exercised the final Knowledge schema plus the subject Bin migration. It used two subjects in one Location, an independent Library reference shared by both, and another Location for the access check.

- The populated subject contained six current Statements, seven revisions and citations, a paste, a pending proposal, two completed jobs, a saved Ask AI answer, and a watch.
- Moving the subject removed its live topics, Statements, lexical rows, paste, proposal, chat, and operational job data. The sibling subject and Library record stayed available. A native usage receipt stayed attached to a redacted job row.
- Restore reopened the old citation and restored the pending proposal, saved answer and original source address. Watches and weekly discovery require re-enabling after restore.
- The fixture checked the 30-day cutoff, manual permanent removal from the Bin, wrong app, wrong Location, member restrictions, a stale preview, action-specific confirmation, replay, and a late job.
- An active website page, active reader grant, running job, and cross-subject excerpt each blocked removal. Explicit withdrawal left the independent website reservation and its inactive version in place.
- The Knowledge screen and Studio Bin tests passed. The owner’s integration fixture separately exercised reading-level switching and the summary controls at four screen widths.

The command blocks unreviewed dependencies. These include legacy findings and outlines, file attachments, running jobs, and jobs with paid attempts. It preserves independent Library originals and does not remove external files, backup copies, or privacy-erasure records.

## Page controls and additional checks

- The empty-topic command rejected a root topic, a different subject, a member, a replay, and a topic that gained a private child after preview.
- The Library unlink command kept the original and an existing citation. It stopped only the selected binding’s queued job. Relink kept the same binding and left the cancelled job stopped.
- Search matched subject and topic names and current Statement content. Results paged after database access checks. A member with a stale admin role could see 51 permitted findings across two pages, never the restricted Statement or source label. The fixture also checked pending and rejected filters as the owner and found no results after moving the subject to the Bin.
- A second PostgreSQL session held the Knowledge writer lock. Permanent removal returned a retryable database error until that session released the lock.
- The browser fixture used the actual controls and styles with synthetic data and mocked actions. At 360 and 390 px, it checked search focus, subject preview, the separate permanent confirmation, Library unlink, the topic menu, and focus after Escape. The fixture made no account, provider, or production requests.
- An evidence attachment blocked removal and its registered object stayed. Subject removal also blocks unsupported legacy dependents, independent records that reference the subject, and linked paid attempts that need accounting preservation. A missing original Library record can block restoration while the archived subject remains recoverable from the Bin.
