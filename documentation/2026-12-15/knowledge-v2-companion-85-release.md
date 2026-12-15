# Companion 85 release verification

15 December 2026, Cyprus time. The release base was `a228ea1e5a1cc569f03425290335a7516a3e8064`. The build candidate was `9562c098cd00875b3df45cf96de89f7fcb136d79`. Application code matches implementation `0b0b15c4`.

## Checks

- Reused the disposable PostgreSQL 17.10 and pgvector 0.8.0 routing run at `0b0b15c4`. It passed 134 tests and the SQL assertions. All 91 focused tests and strict changed-module TypeScript passed. [Comparison budget evidence](knowledge-v2-conversation-comparison-budget.md)
- Repeated 40 focused tests, strict changed-module TypeScript, and both standalone startup tests. The hosted worker and Companion entry points passed. The Git whitespace check passed.
- Added a disposable database replay of a failed 33-turn Companion 84 comparison. The failed job and its evidence remained in place. Companion 85 restarted from the saved position and compared 18, 15 and 2 turns in order. Each batch ended at a whole exchange. The hosted watch advanced the position only after successful comparison. The unchanged replay created zero comparison jobs or duplicate proposals.
- The replay restored the response shape of the existing server, including its repeated read head on every page. All three comparisons finished under the unchanged allowance. They retained 24,403, 34,461 and 8,340 context bytes. The fixture used a fake Codex CLI and recorded zero paid usage.
- The migration tree `0aa2e3e2485697ba13618bea72c227e7b509fc42` and Prisma schema blob `faebd4de41e4f1586bb1a96be3250dded0b2fd42` match the release base. The disposable Studio schema dump had the same SHA-256 before and after the replay.

## Startup order

The existing server admits Companion 85 through the same capability fields used by 84. The PostgreSQL contract and job payloads are unchanged. The old server page format passed the disposable comparison. The existing server still reports failures through its generic watch message.

For the coordinated release, confirm the prior conversation watch lease cleared and the paired Mac is idle. Have the release owner start 85 with its existing pairing and confirm its ready heartbeat before the first schedule sweep on the new server revision. The sweep can wake the watch immediately after cutover. A collection created by 84 can still carry the old, larger batch. A failed comparison keeps its saved position for the next check.

## Build and handoff

One full `npm run build` passed in 7 minutes 19 seconds from a clean, committed checkout. It used release public settings and a loopback database placeholder. Build `V-fFMbORYdyWwccBwpqTt` generated 110 static pages. Next skipped type validation. The separate TypeScript check passed. The build reported the existing protobuf, browser data and webpack cache warnings.

The build and companion home share one volume. The 10 decimal GB floor and 12 GiB of headroom required 22,884,901,888 free bytes at startup.

| Sample (UTC+02) | Free bytes on both paths |
| --- | ---: |
| 08:54:55 before the build | 26,971,860,992 |
| 09:00:35 minimum sampled | 18,279,518,208 |
| 09:02:14 after the build | 19,814,522,880 |

The previous watch preview `SVqWN-wnP8UvNmQsUAJia` remains at `/private/tmp/estio-companion85-integration.hlWEko/previous-watch-next`. Its build ID and file identity matched after the move. Both older previews remain at their recorded paths. No protected build output was deleted. The task worktree remains active for the release owner. The verification used no production operations, live imports or provider calls.
