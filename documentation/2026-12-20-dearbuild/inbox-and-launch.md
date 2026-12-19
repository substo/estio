# Library filing and delivery checks

**20 December 2026 · Local integration**. The [routing inbox](routing-inbox.md) entered the test candidate at `505e9ea5` from `6f05ba95`. The [launch experiment](review-delivery-path.md) followed at `b4bc9c48` from `8abba387`. Both changes remain unpublished. Neither starts a worker or enables Review.

## What happens after a correction

A temporary extension to the [filing API test](../../lib/build/review-note-association-api.db.test.ts) used the real middleware, private handler, routing reader and inbox service. The test supplied synthetic authority, history proof, policy and destination evidence. It simulated a receipt without sending a message.

| Owner action | Current filing | Delivery evidence |
| --- | --- | --- |
| Save an idea for Import video | Revision 1 | Recovery created one inbox entry. The idea could not start an attempt. |
| Change it to a request for Search saved sources | Revision 2 | One attempt remained uncertain. A competing attempt failed. |
| Remove the feature and retry the original filing command | Revision 3, unfiled | The pending attempt still referred to revision 2. Neither feature could start a new attempt. |
| Receive a late confirmation for the search discussion | Revision 3, unfiled | The confirmation matched revision 2. The database held one inbox entry, one attempt and one receipt. |

All seven checks in this temporary fixture passed. The owner screen should show the latest choice separately from earlier delivery. A save receipt confirms the note. A delivery receipt concerns one attempt. Neither grants permission to implement the request.

## Database verification

All **164 combined tests passed with zero skips**. Focused strict TypeScript and Git whitespace checks passed. For the [inbox rehearsal](routing-inbox.md#local-rehearsal), include the [older clients](../2026-12-19-dearbuild/review-note-association-storage.md#local-rehearsal) and the pre-inbox schema at `070dc1f5`. Add the owner filing API, feature comparison API, owner history API and Product middleware suites.

All six Prisma clients validated and generated inside a temporary source archive. Each schema retained its earlier warning about `SetNull` on a required field. The empty, populated, repeated and restored migration checks passed on disposable PostgreSQL 17.10. The pre-inbox client read the original and appended an owner correction. The temporary source copies and databases were removed.

## Library launch

The first combined run of the [offline Next.js and Chrome experiment](review-delivery-path.md#offline-evidence) failed. One popup received no render ID. The concurrent launch and later privacy subtests failed, as did their parent. The failure output did not identify which privacy assertion failed. The experiment requires a minimum number of credentials from earlier launches. An incomplete launch can invalidate that check.

A separate diagnostic copy recorded only presence flags and counts. All four pointer launches carried the activation header in that run. No window retained a name or exposed script-readable cookies or storage. The scan found none of the 20 test values on the checked surfaces. The diagnostic copy collected these measurements in place of two assertions. It cannot certify a failed run.

The unchanged [original suite](../../tests/dearbuild-ingress/delivery/delivery.test.ts) passed all six checks on repeat. Focused strict TypeScript passed. Pointer admission remains intermittent. The keyboard probe also found that Chrome omitted the activation header for Enter and Space. Keep the existing gates closed.

### Next acceptance

1. Test an authenticated, single-use launch reservation with keyboard and pointer input. Reject mismatched tabs, replay, changed authority, cancellation and navigation. Verify ordinary Library visits load no Review code.
2. Keep the first-party browser responsible for reporting the selection in the prototype. Require independent server checks of identity, the original render, current publication and session. The server cannot verify continuous visibility after submission. Keep this distinction explicit before any live rollout.
3. Show the owner which filing revision a receipt concerns. Check the latest revision again before any action. Rehearse simultaneous consumers, worker loss, late confirmation and restart with a simulated harness. Require independent proof before any live delivery.

Both clean task checkouts remain registered and retained for integration. Neither had application build output. The launch test used disposable Next.js pages, loopback TLS and Chrome. No live credentials, shared database, full Estio build, worker activation, release merge, push or deployment occurred.


## Local pilot update

The [one-use launch experiment](review-accessible-launch.md) entered the test candidate at `1897d7f3` from `4fcacd9c`. Use the same reservation for pointer and keyboard input. Chrome omitted the activation header for every tested keyboard form and some pointer forms. The prototype required a separate authorized request before opening the Library document. The existing application gate stayed unchanged.

Keep Review disabled until the server can preserve a single launch across restarts, reject replay and verify the opening publication. The first-party client reports the selected control and gesture. The server cannot independently confirm continuous tab visibility. The [pilot decisions](review-delivery-path.md#decision-for-the-pilot) remain open for live use.

The [filing proxy](filing-proxy.md) entered at `26c33475` from `a231d16b`. Both focused Caddy contracts and all 18 deployment guard checks passed on the candidate. The broader contract still expects a redirect without the existing legacy site exclusion on www. The original Caddyfile at `3b7c7ee7` already contains that exclusion. Preserve both the legacy 404 and the normal 308.

The [combined listener check](association-next-route.md#saved-comments-through-the-same-listener) also found that the owner needs correct forwarding to read the saved note. Verify all four reads through both local slots before the signed-in test. Keep delivery disabled. The [owner status reader](routing-owner-status.md) keeps the current filing separate from the revision that received a delivery receipt.

The combined candidate passed all 33 [launch and ingress tests](review-accessible-launch.md#reproduce) with zero skips. This included six consecutive launches for each of Enter, Space, a click and a held pointer. Swapped targets, canceled launches and changed authority or publication failed as expected. The checks used disposable Next applications and simulated authority. Both clean, unpublished task checkouts remain registered for integration. Neither checkout had application build output.
