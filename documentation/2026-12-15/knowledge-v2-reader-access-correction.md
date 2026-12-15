# Knowledge 2.7 reader access correction

15 December 2026. This change addresses the [disposable member access failure](knowledge-v2-evidence-access-check.md) in Statement Full text and History.

## Reader behavior

- The subject outline and Statement detail use the saved evidence resolver for the current actor, app, Location and exact Statement revision. They also check the source binding against the Statement's subject.
- Evidence counts, page boundaries, independent support, code verification and frame link data use readable evidence. Full text and bullets receive only readable evidence data and permitted citation IDs. The shared Statement remains visible when its supporting evidence is restricted.
- A member sees the permitted source and published review event metadata. Private source metadata, draft events and internal receipt fields stay server-side.
- Historical citation addresses still reopen the saved revision. A readable quote stays available after removal of its original. Bullet links can reach an authorized citation beyond the Full text preview.

## Verification

- The combined routing run passed 137 tests and the SQL assertions on disposable PostgreSQL 17.10 with pgvector. Both live flags were off. The routing script also ran the independent marker check. It returned zero restricted preview rows, detail rows and bullet targets.
- All 76 focused tests passed. Strict TypeScript passed for the changed files with the repository's `types/*.d.ts` declarations. `git diff --check` passed.

- The committed regression reads as the owner and as a member with a stale elevated request role. The restricted evidence leads a mixed list. The member sees 51 authorized citations, a 20-item preview, and one item on the second History citation page.
- The regression checks both serialized results for the evidence-only marker, source metadata, restricted IDs and frame name. It verifies the owner can see the verified frame link and that a source permission change removes the affected citation and its page.
- The regression checks the retained original, the exact older revision, an unpublished Statement and the wrong app. The render test checks numbering when an unresolved ID precedes a visible citation.
- Test inputs were fictional. Verification covered the server readers, render tests and disposable PostgreSQL. Signed-in browser and release acceptance remain open.

Code tree under test: `36407353e6beedabf2674794f3d3f0520bbdd763`. The two commits after the requested base `661a686c` contain release evidence only.
