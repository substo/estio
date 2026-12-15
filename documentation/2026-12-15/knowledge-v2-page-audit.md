# Knowledge page audit and reader checks

15 December 2026. Production web release `a023f872`. Signed-in Substo checks used the existing fictional Harbour Library subject. No live record was changed. No summary, learning, publication or deletion action ran.

## Two reader failures

**Reading levels.** A direct visit with `?level=3` showed Full text. Clicking Headlines changed the address to `?level=1`. The selection and body stayed on Full text. Direct visits to levels 1 and 2 rendered Headlines and Bullets correctly. From Bullets, clicking Full text or using shortcut 1 also changed only the address. The same issue occurred at 360 px. All three views were available.

The [reader](../../app/%28main%29/studio/%28tenant%29/knowledge/subjects/%5BsubjectId%5D/reading-level.tsx) passed the router's own history state to replaceState. Next 15.5.10 treats that marker as an internal update and skips notifying useSearchParams. The candidate uses the external history path. A level change replaces the current entry and keeps the filters and fragment.

**Repeated actions.** At 390 px a direct visit to Services showed one Refresh summary and one Edit knowledge card. Switching reading levels alone left one pair. Reading room opened its parent Buildings and showed two pairs. Returning to Services showed three. A fresh run using only topic links reproduced exactly the same sequence. Reloading cleared the extra pairs. This shows a rendering fault. It gives no evidence that the underlying cards were duplicated.

The [subject page](../../app/%28main%29/studio/%28tenant%29/knowledge/subjects/%5BsubjectId%5D/page.tsx) assigned the same active-topic key to the summary controls and reading-level editor. They are siblings in the [outline](../../app/%28main%29/studio/%28tenant%29/knowledge/subjects/%5BsubjectId%5D/subject-outline.tsx). Distinct keys preserve the reset when the topic changes and remove the old controls.

## Independent browser regression

I used the installed Next.js App Router with Chrome on loopback. The fixture used the actual provider, reading-level helpers, subject outline and server-rendered control fragment. It used synthetic topics, inert action buttons carrying the target ID, and stand-ins for unrelated components. It contained no account, database, model or production settings. This checks navigation and control identity. It does not submit real edits.

| Check | Release code | Local candidate |
|---|---|---|
| Open Full text and choose Headlines | URL 1, selection 3 | URL 1, selection 1, headlines only |
| Services → Reading room → Services | 1, 2, 3 action pairs | 1, 1, 1 |
| Five topic changes | Failed by second change | One pair at every step, correct targets |
| Duplicate-key warnings | Present | Zero |

Chrome passed at 360, 390, 430 and 1280 px on the candidate. Tests used touch at phone widths, clicks on desktop, and keyboard shortcuts 1–3. Each view rendered the expected text. Switching views made zero page or server component requests and added no history entry. Filters, page and fragment survived. Back, Forward and reload restored the expected levels. A section could expand separately and a global change cleared its override. The 360 and 430 checks also verified that global Full text hides the redundant section toggle.

## Inventory and other usability gaps

| Surface | Inspection | Finding on the serving release |
|---|---|---|
| Knowledge home | Signed in and code | Six cards, no action buttons and no direct Bin link in the page content. Search checks subject names and only five recent changes. “Nothing in Knowledge matches” overstates its coverage. |
| Subject, topic rail, Review and Ask AI | Signed in, code and [earlier Review checks](knowledge-v2-signed-in-substo.md) | The root menu offers Rename. The topic menu offers organization actions but cannot remove an empty topic. More lacks subject deletion. Review is in place. |
| Topic learning | Screenshot and code | “Never learned” refers to the project or conversation learning timestamp. It can appear above populated Statements. Name the source in the label or omit the idle status. |
| All takeaways | Signed in and code | The initial filter is Needs review even though the entry link says All takeaways. No text search appears here. Open all results or name the filter explicitly. |
| Statement detail, History and saved evidence | Signed in and code | The saved routes opened at 390 px. Retain the exact version and access checks. Explain where to manage the source without offering destructive controls on every citation. |
| Settings and paste viewer | Signed in and code | Settings has removal, Bin and permanent controls for individual pastes and watches. The original paste links to Settings without focusing its matching row. Direct Library references have no separate unlink action in the list. |
| Hosted extractions | List signed in, detail by code | List and detail provide history and provenance. No disposable extraction detail was opened live. Removing an extraction and deleting a Library original need distinct consequences. |
| Website publication | Signed in and code | Preview, approval and withdrawal are separate. A subject deletion preview must identify an approved public page before changes are allowed. |
| Studio Bin | Signed in and code | The existing retention is 30 days. The serving version lists sources and pasted originals but cannot restore a whole subject. |

The most useful follow-ups after the reader and deletion work are accurate search scope, a clear learning label, and an All takeaways view that opens all results. Empty-topic removal and unlinking shared Library references need different safeguards from whole-subject deletion.

## Subject removal acceptance

Verify a named impact preview in the subject list and inside the subject. Check access again at confirmation. Verify cancellation, changes after preview, restoration, expiry, permanent removal, late jobs, shared assets and published content using disposable data. Verify that search, direct links and saved reader access cannot expose a binned subject. Distinguish owned attachments from independent originals and shared records. Keep privacy erasure disabled. This audit does not establish that subject deletion has shipped.

## Combined release checks

The owner requested all five improvements in the same release as the two reader fixes and subject removal. The following cases define acceptance. They are pending until each result has evidence.

| Scope | Required observation |
|---|---|
| Populated subject | Start with six current Statements, a corrected revision, historical citations, a pending proposal, saved Ask AI, a completed job and a shared reference. The preview identifies the subject and affected records. Cancel changes nothing. Bin hides the subject and stops work. Restore recovers its saved links and evidence. Permanent deletion and expiry remove subject-owned data and prevent late writes. Independent records survive. |
| Empty topic | Cancel leaves the topic intact. Remove a genuinely empty child. A new child or Statement created after the preview blocks the stale confirmation. A restricted dependency cannot be mistaken for an empty topic. |
| Library reference | Link the same Library file to two subjects. Unlink it from one. The second subject, original file, and previously authorized citations survive. Reattaching cannot create a duplicate link. |
| Knowledge search | Use distinct words that appear only in a subject name, topic name, headline, bullet or full text. Include older items outside Latest changes. Verify the destination of each result. A member must see no private terms, source labels or count differences. Exclude binned material. |
| All takeaways | The default list includes all permitted statuses. Explicit Needs review, Approved and Rejected filters stay selected through pagination. Member visibility is checked before pagination. |
| Learning label | A populated topic without a project or conversation run has no “Never learned” warning. A completed run identifies the source of the date. |
| Reader | Repeat the router checks above on the combined candidate. A short signed-in check after release must avoid submitting real edits or jobs. |

## Search destination review

At `7ef8e55b`, [search](../../lib/studio/knowledge-home-search.ts) reads the effective revision for today. The [detail query](../../lib/studio/knowledge.ts) selects the latest revision. The link carries only the Statement ID. These values can differ when a correction takes effect next month. The [existing dated fixture](../../studio/tests/knowledge-phase6-effective-consumers-fixture.sql) already distinguishes current revision 4 and scheduled revision 5.

Check a current search hit through its destination, including paged evidence. Verify the current text and its citations. Exclude expired, future-only and restricted results. Keep authorized historical links and pending Review access intact.

The [populated subject checks](knowledge-subject-bin-verification.md) cover the first local candidate. Regenerating the 11 Next.js browser fixture modules from the committed candidate produced identical hashes to the tested files.

## Attachment and restore review

[File and recovery tests](knowledge-subject-owned-files-verification.md) cover the initial blocked cases in [the first subject test](knowledge-subject-bin-verification.md). In local commit `383172f4`, the preview separates subject-owned files from shared files. The Bin keeps a reservation for each owned file. Delete forever and expiry check each address and wait for storage acknowledgement. A failed deletion remains in the Bin with a retry option. Restore leaves watches paused.

The change covers verified Knowledge attachments. Studio still blocks removal when it cannot verify ownership, or a running job, paid attempt or independent dependency needs the data. A public page must first be withdrawn. Active coding access must expire or be revoked. Billing records, shared originals and backups remain. A short-lived download link can work until it expires. Privacy erasure remains disabled.

The read-only database check confirmed the application connection can select the current facts view, call the code-revision check and read the membership and Statement views. This checks permissions only. It does not establish that a search link opens the correct revision.

## Build preparation

The normal cache inventory found no eligible compiler cache that could meet the startup reserve. Five older detached Next.js previews were idle and matched their original manifests, build IDs and recorded checkout. Each contained 4,200 entries. Each was compressed and checked against the source tree, including every file digest, before releasing the expanded copy. The compressed archives and checksums remain in the corresponding private scratch directories. No active preview, checkout, dependency or canonical artifact changed. Free space increased from about 22.46 to 23.10 GB. Companion 93 reported a 10 GB reserve and no active work.
