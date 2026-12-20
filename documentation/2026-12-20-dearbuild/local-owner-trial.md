# Try DearBuild with sample Library decisions

On this Mac, run the following command from the candidate checkout.

```sh
python3 scripts/dearbuild-owner-trial.py --interactive
```

Wait for a private Chrome window labelled **Offline · Sample data · Read only**. Setup waits for other Estio builds. The trial uses the existing checkout dependencies, local Chrome and PostgreSQL 17 tools. It needs no sign-in, service or credentials.

1. Choose **Estio**. Leave the product closed.
2. Enter **What should happen if I add the same video URL twice?** Choose **Preview guidance**.
3. Check the suggestion for **Import video**. Estio reuses the source and preserves human notes.
4. Expand **Reason and citations**. Open the accepted decision at revision 4. Choose **Close history**. Open the original feedback at revision 1.
5. Switch to **Substo**. Preview the same question. Substo creates a separate source for each import. Check decision 2 and feedback 1.
6. Try your own question. A weak match can need clarification. Choose **Select suggested product** to confirm a suggestion. Alternatively, enter **Add source** under **Name, alias or subject link** and choose **Find product**. Preview again with **Import video** selected.

The answers come from approved sample decisions. They do not establish live product behavior. The full Estio history also contains an unapproved draft at revision 5.

Close the trial window or press Control-C in Terminal to finish. The window closes automatically after 20 minutes. Reloading discards the question. The trial keeps questions in memory and removes its temporary database and browser profile on exit.

## Local verification

Run `python3 scripts/dearbuild-owner-trial.py --check` for strict focused TypeScript and the headless trial. With no arguments the launcher only prints usage.

The launcher uses the [isolated setup](../2026-12-19-dearbuild/combined-checks.md) with base `d1d2f4e257f3d5980046e44225ea6b707cafef9a` and the local trial and offline browser files. A temporary Git index excludes other work. The [lookup-only Workspace](owner-lookup.md) uses simulated sign-in, real read handlers and disposable PostgreSQL over a private Unix socket. Chrome requests stay inside the fixture. The trial starts no web server, model, worker or delivery.

## Headless checks on 20 December 2026

Source tree `518a3d25993cf3a3753aea0dff406c51d6b7a4fd` passed strict focused TypeScript, the new trial and 45 existing lookup tests. No test skipped. At 390 × 844 and 1440 × 844, the trial checked the question, both answers, four citations, a weak match, explicit selection and the alias. Reload cleared the draft. The trial blocked a write request. All fixture tables stayed unchanged during lookup.

Closing the headless page ended the visit. Separate runs sent `SIGINT` and `SIGALRM` to the launcher while Chrome and PostgreSQL were present. Both removed the scratch directory and left no matching process. The checks did not open a visible window or wait 20 minutes.
