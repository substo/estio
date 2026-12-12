# Knowledge v2 cutover run

Date: 2026-12-12 (times UTC). Owner approved each step. Counts, timestamps and IDs only.

## Step 1: disk space

Free space on the Mac volume: 10,705,784 KiB before, 38,136,768 KiB after (+27.4 GiB).

T3 keeps every sub-agent thread bound to its worktree. The closeout script refuses to retire a bound checkout, and no available tool releases a binding. So no checkout was retired. Each finished worktree got a `keep` decision with `--clear-next`, which removed its regenerable `.next` build (about 3.9 to 4.2 GB each). All branches and checkouts stay. Registry records for 13 worktrees were re-registered with the correct branch, path and owning thread. A backup of the old registry stayed outside the repository.

| Worktree | Owning thread | Result |
| --- | --- | --- |
| t3-e28c123d (1.1a) | kv2-p1-1.1a-r1 | `.next` cleared, checkout kept |
| t3-1f671a07 (1.1b) | kv2-p1-1.1b-r1 | `.next` cleared, checkout kept |
| t3-c5d30150 (1.2) | kv2-p1-1.2-r1 | `.next` cleared, checkout kept |
| t3-cc445cee (1.3) | kv2-p1-1.3-r1 | `.next` cleared, checkout kept |
| t3-909f7c9d (1.4a) | kv2-p1-1.4a-r1 | `.next` cleared, checkout kept |
| t3-f067046b-… (1.5a) | kv2-p1-1.5a-r1 | `.next` cleared, checkout kept |
| t3-78afdd5f-… (1.6) | kv2-p1-1.6-r1 | `.next` cleared, checkout kept |
| t3-40d9808d-… (1.5b) | kv2-p1-1.5b-r2 | deferred: an `ssh` control connection (PID 96397) has the checkout as its working directory |
| t3-4e1c41c3, t3-afbe475f-…, t3-9d80504f-…, t3-a0c47a24, t3-fd13e53a | various | no `.next`; registered; checkout (about 237 MB each) kept, bound to its thread |

A separate `next-server` (PID 870, another project) makes the script's cache-only mode defer for all candidates. It was left running.

## Step 2: dismissal and cutover

- 20 open legacy proposals (17 add, 3 revise, one subject) were dismissed through `studio_dismiss_knowledge_update` as the Location owner. Result: 20 dismissed, 0 proposed, no row deleted.
- Queues before cutover: 0 queued or running `studio.knowledge%` jobs, 0 unsettled takeaway reading levels, 0 open cascade steps.
- Dry run: 18:07:36. Real run (`-v commit=1`): 18:07:43 to 18:07:46, committed.
- After: gate on; 308 Statements; 308 revisions; 347 evidence; 347 verified anchors, 0 unverified; 10 entity links; 0 takeaway links; 0 non-baseline changes.
- Status split: approved 50, pending 200, rejected 44, superseded 14. This matches the rehearsal. The dismissals only touched the update table, not insights.
- Reader parity, one subject, `list_outline`: 10 items before and after, same titles, topic count 44, approved count 35.
- https://estio.co returns 200 and serves build `VeiHDPiv-nCBUc-YFE7_e`. `/studio/knowledge` unauthenticated returns 404. No 5xx.
- Rollback used: no.

## Step 3: companion restart

- Before: PID 878, started 2026-12-12 13:33Z, device release `studio-companion-70`. No queued, running or leased jobs. No child job processes.
- Restart at 18:08:23 with `scripts/studio-companion-launchagent.sh restart`. New PID 17852.
- Device row after restart: release `studio-companion-71`, started 18:08:31, config applied (version 13), last heartbeat 18:08:32, report has `knowledgeAgentPasteVersion: 2`.
- Jobs lost: none.
- C.1: no jobs ran after the restart. No claim or heartbeat timing to report.
- C.3: CLI self-test admission ran at 13:37Z. `codex` 0.177.3 and `claude` 2.1.346 are both admitted, and these match the installed versions. The cache file `knowledge-cli-admission.json` is present, and the device report lists both.
