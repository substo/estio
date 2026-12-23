# Rehearse one Estio Library decision

Run this command on the pilot Mac from any directory.

```sh
python3 /Users/martingreen/.t3/worktrees/Estio/plan/dearbuild/scripts/dearbuild-owner-trial.py --decision
```

Wait for **Offline · Disposable sample data · Local approvals only**. Use invented text. The sample starts with one private comment filed under **Add source** and no approved rule. All project and production labels refer to the sample. Nothing leaves the Mac.

1. Open **Saved comments**. Choose **Library page**, then **Project guidance**.
2. Choose **Write project submission**. Write new feedback, a proposed decision and a reason for each. For example, describe split notes. Propose “Reuse the existing source for a duplicate video URL. Keep all human notes.”
3. Choose **Preview submission**. Check the Estio audience and all four fields. Choose **Share with project** to save them in the sample. The rule stays pending.
4. Expand **Add source · Pending**. Choose **Review proposal**, then **Accept proposal**. Write a review reason. Choose **Preview review**. Check the rule and reason. Choose **Confirm acceptance** within ten minutes of this preview.
5. Wait for **Acceptance saved**. Press Escape. Choose **Switch to lookup only**. This closes writing for this session.
6. Open **Product**. Choose **Estio**. Ask “What should happen if I add the same video URL twice?” Choose **Preview guidance**. If the match is weak, select **Add source** and preview again.
7. Expand **Reason and citations**. Open **Accepted revision** 2. Choose **Close history**. Open **Original feedback** 1. Check your project text. The private Library comment stays out of guidance.

Close the window or press Control-C to discard the database and browser profile. The window closes after 20 minutes. Reloading clears unfinished text. Start a new trial to try another decision.

## Check the pilot

From the checkout root, run `python3 scripts/dearbuild-owner-trial.py --check-decision` for focused strict TypeScript and the headless journey. Run `python3 scripts/dearbuild-owner-trial.py --check` for the separate [read-only trial](local-owner-trial.md). Both use committed files, existing dependencies, local Chrome and PostgreSQL 17.

The launcher waits for the local gate and uses a private archive, generated client, browser profile and Unix socket. The macOS sandbox blocks IP connections and listeners. The trial uses simulated sign-in, synthetic release evidence and separate database roles. The real owner handlers run in process. There is no live Review capture, web server, worker, Talk, routing, provider call or deployment.
