# Knowledge v2 Review and Companion 88 release checks

15 December 2026, Cyprus time. The clean build candidate was `a2a2cdbf7c709f0cb107ec6d4e840a8686284577`. The freshly fetched release base was `e812841ac6a00ad2e146bacfee479938fd032c2f`. The recorded live server revision was `685b7609` with Companion 87 on the Mac.

## Integration and verification

- The release contains CLI notices `c8d7ba4b`, subject Review `bbfb42be`, then the post-write safeguard and `studio-companion-88` in `a2a2cdbf`. Version 88 had no earlier release branch or tag.
- The PostgreSQL regression saved Skip, injected a failure in the subsequent queue read, and confirmed the action still returned the saved outcome. A fresh read showed the dismissed receipt and removed it from the pending count. The client clears the request ID, disables decision controls after success, and uses the existing exit when the successor is unavailable.
- The fixture verified pending, Recent and exact import runs separately. The mixed v2 and legacy queue keeps navigation inside its subject. Pure legacy review retains its existing navigation. Tests also covered a changed successor, access levels, a wrong subject, missing sources and stale links.
- The local PostgreSQL 17 fixture held 205 member-visible proposals. Five metadata queries took **30.3–42.0 ms**. Four selections with one receipt and its evidence took **34.3–40.1 ms**. These measurements include the local database round trip. They exclude page rendering, network transit and signed-in interaction.
- All five CLI notification database tests and 90 focused tests passed. The focused run included the mobile and desktop toolbar fixture, both Settings destinations, and CLI report retention. Both standalone starts, strict TypeScript for 23 changed entries and their imports, shell syntax and `git diff --check` passed. Strict checking included both existing declaration files. The [full routing and 71-test results](knowledge-v2-subject-review-verification.md) on `bbfb42be` cover the unchanged paths. The final candidate reran subject Review against disposable PostgreSQL.
- The 305-file schema and migration manifest matched both the recorded live revision and the fetched release base. Its SHA-256 is `318f70dc4ac67234c57afb2da7c83094795c2b308dd6f4e2120d87a3c4bdd666`. The primary Prisma schema SHA-256 is `d5efc68a221165a7ec6aa81e466771510b25809872754f9511f3d8d98e198e1b`. This check used committed references and the working tree. It made no production connection.

## Build and rollout

One full `npm run build` completed in 5 minutes 35 seconds with release public settings and a loopback database placeholder. Build `_HfXT_r9vUKAFpPfFnOL5` generated 110 static pages. Next skipped its type check. The strict check above ran separately. The build reported the existing protobuf and browser data warnings.

The worktree and companion home share one volume. The 10 decimal GB floor and 12 GiB startup reserve required 22,884,901,888 free bytes. The two-second samples recorded 25,045,585,920 before the build, 16,824,418,304 at minimum, and 18,970,374,144 bytes at completion. The final sample was below the startup reserve. Recheck space before a canonical build. The previous preview `DpXjMGq9JMNRsxrosZPDS` came from `efd191a7`. It is in the private release staging directory. Its build ID, directory identity and manifest hashes matched after the move. Keep this checkout.

The release owner deploys the server from the clean canonical checkout. Schedule the Companion 88 update separately in an idle window after the [scheduled Companion 87 check](knowledge-v2-companion-87-live.md#scheduled-verification). The server delivery changes can process existing heartbeats. Version 88 adds retention of unresolved model failures during the Mac session. Signed-in Review timing and live notification verification remain open. No deployment, restart, provider call or production query ran during this integration.
