# Phase 7.1 selected-subject creation

## Owner workflow

Open **Use a Knowledge subject** in the Studio Assistant. Select a subject and enter a research phrase. Expand a matched passage to inspect its complete quote. Choose **Generate outline and brief** to run one text job. Use **Check result** or reopen the run from **Saved Knowledge work**. Choose **Attach to draft** to keep a private reference on the original draft. A run started without a saved draft creates a standalone draft in Content.

The model selects facts by index and chooses creative directions for the opening, middle and close. Studio displays the pinned Statements verbatim. It labels creative directions and gaps separately. Saved results reopen their exact Statement, revision and evidence IDs through the existing evidence viewer.

## Runtime interfaces

- [Assistant command and result endpoint](../../app/(main)/studio/(tenant)/assistant/subject-creation/api/route.ts). Research is read-only. Generation and attachment require separate commands.
- [Database contract](../../prisma/migrations/20261219266000_knowledge_v2_subject_creation/migration.sql). It locks the Account and membership, selects effective accepted evidence, and pins its addresses and digests. Dispatch, completion, reopening and attachment recheck those inputs. The application stores a reference to the reviewed run. It stores no copied source text in draft fields.
- [Text result contract](../../lib/studio/subject-creation-policy.ts). A result has three sections and a coverage status. Citation indexes select complete server-owned pairs. The provider has no read tools or write tools. The input bound is six pairs. Large or unverifiable pairs are withheld whole.
- The script brief route retains the Location AI order, Mac subscription checks and hosted budget holds. Companion 84 reports `subjectCreationVersion: 1`. The current creation routes skip restricted evidence and withhold subjects with local-only paste data.

## Verification

- Restored the disposable PostgreSQL 17 and pgvector skeleton. Applied migrations 57000 through 66000, including 59500. Both the [effective validity checks](../../studio/tests/knowledge-phase6-validity-assertions.sql) and [Phase 7.1 checks](../../studio/tests/knowledge-phase7-subject-creation-assertions.sql) passed. The Phase 7.1 checks cover two subjects in one Location, another Location, another Account, missing and substituted scope, visibility loss before claim and completion, membership revocation, local-only data, fake citations, and a repeated quote at a newer revision.
- Passed 52 focused tests and a TypeScript check of the changed entry points. The [provider tests](../../lib/studio/subject-creation.test.ts) capture the Mac request and exercise the hosted adapter with a fake response. They also verify release of a hosted budget hold when evidence changes before dispatch.
- The [synthetic capture](phase7-subject-creation/synthetic-payloads.json) contains the actual database claim, captured Mac request and reopened result. The quote contains a multibyte character near the old 350-unit cutoff. The request keeps the final qualifier and complete 372-byte quote.
- Headless Chromium rendered the production dialog and saved-evidence components in a synthetic Assistant shell with fixture HTTP responses. The 1280 × 800 and 390 × 720 checks covered a subject switch, no matches, pending status, attachment, reload, exact evidence, and the empty state. Keyboard checks covered initial focus, focus containment, disclosure, Escape, and return to the opener. The signed-in app and a real companion run remain unverified.

[Desktop outline and brief](phase7-subject-creation/desktop-outline-brief.png) · [Mobile evidence](phase7-subject-creation/mobile-exact-citation.png) · [Reopened citation](phase7-subject-creation/saved-citation.png) · [Mobile empty state](phase7-subject-creation/mobile-empty.png)

## Independent check on d5a6a8d3

I restored the disposable PostgreSQL 17 fixture and replayed the saved-draft assertions. I then used the same two subjects and second Location with a version-zero request for a new draft. Orchard had separate facts about the basket cap, ticket price and gate hours. I also kept the expired, future and other-subject controls.

Repeating the request returned the same review. The device claim contained exactly three current facts and no excluded marker. A synthetic three-part plan selected a different fact for each section. I attached the result, reopened the new draft's saved run and compared all three citation addresses with their saved quotes. All matched. The first archive simulation tried to write PostgreSQL's generated column. After I set the underlying payload flag, opening the saved run returned stale. Both fixtures rolled back.

These checks cover the database path. The current model contract selects evidence and one of five creative directions per section. The displayed facts are the exact accepted Statements. No production model generated a script in this check.
