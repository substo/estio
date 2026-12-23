# Try DearBuild with sample Library decisions

Run this command in Terminal on the pilot Mac. It works from any directory while the candidate stays at this path.

```sh
python3 /Users/martingreen/.t3/worktrees/Estio/plan/dearbuild/scripts/dearbuild-owner-trial.py --interactive
```

From another checkout that includes the trial, use `python3 scripts/dearbuild-owner-trial.py --interactive` at its root. The launcher reads the latest local commit in its own checkout. It excludes uncommitted changes.

Wait for a private Chrome window labelled **Offline · Sample data · Read only**. Setup waits for other Estio builds. The trial uses the existing checkout dependencies, local Chrome and PostgreSQL 17 tools. It needs no sign-in, service or credentials.

1. Open **Product**. Choose **Estio**. Leave the feature unselected.
2. Enter **What should happen if I add the same video URL twice?** Choose **Preview guidance**.
3. Check the suggestion for **Import video**. The Estio sample asks to reuse the source and preserve human notes.
4. Expand **Reason and citations**. Open the accepted decision at revision 4. Choose **Close history**. Open the original feedback at revision 1.
5. Switch to **Substo**. Preview the same question. The Substo sample asks for a separate source for each import. Check decision 2 and feedback 1.
6. Try your own question. A weak match can need clarification. Choose **Select suggested product** to confirm a suggestion. Alternatively, enter **Add source** under **Name, alias or subject link** and choose **Find product**. Preview again with **Import video** selected.

The answers come from approved sample decisions. The [local Studio test](library-import-observation.md) reused the source in both editions. The Substo sample illustrates a conflict. Live behavior remains unknown. The full Estio history also contains an unapproved draft at revision 5.

Close the trial window or press Control-C in Terminal to finish. The window closes automatically after 20 minutes. Reloading discards the question. The trial keeps questions in memory and removes its temporary database and browser profile on exit.

## Local verification

Replace `--interactive` with `--check` for focused strict TypeScript and the headless trial. With no arguments the launcher only prints usage.

The launcher follows the [isolated setup](../2026-12-19-dearbuild/combined-checks.md). It resolves the committed tree once and extracts it to a temporary directory. The [lookup-only Workspace](owner-lookup.md) uses simulated sign-in, real read handlers and disposable PostgreSQL over a private Unix socket. Chrome requests stay inside the fixture. The trial starts no web server, model, worker or delivery.

## Headless checks on 20 December 2026

Source tree `518a3d25993cf3a3753aea0dff406c51d6b7a4fd` passed strict focused TypeScript, the new trial and 45 existing lookup tests. No test skipped. At 390 × 844 and 1440 × 844, the trial checked the question, both answers, four citations, a weak match, explicit selection and the alias. Reload cleared the draft. The trial blocked a write request. All fixture tables stayed unchanged during lookup.

Closing the headless page ended the visit. Separate runs sent `SIGINT` and `SIGALRM` to the launcher while Chrome and PostgreSQL were present. Both removed the scratch directory and left no matching process. The checks did not open a visible window or wait 20 minutes.

## Combined launcher check

At `445bc8f4`, the absolute command with `--check` ran from the separate project root. It selected candidate tree `85aa494c`. The trial and all 45 related tests passed. Focused strict TypeScript passed. Prisma showed the existing `SetNull` warning.

A second run exercised interactive startup with two changes in the disposable copy. It kept Chrome headless and shortened the browser timer to seven seconds. The launcher reported readiness and exited after the timeout. Both runs removed their temporary directories and left no matching processes. The visible window and the full 20-minute wait remain unverified.
