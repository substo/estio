# DearBuild Phase 4 — Route work and verify releases

[Implementation plan](../dearbuild-implementation-plan.md) · [Review flow](phase-3.md) · [Release procedure](../release-workflow.md)

## 4.4 — Check release evidence before relying on delivery labels

**Finding at `8f233abc`.** The [existing helper](../../lib/build/release.ts) accepts a release timestamp later than a merge as proof of deployment. The [progress view](../../app/(main)/dearbuild/progress.tsx) uses that result for the task label. [Needs you](../../app/(main)/dearbuild/workspace.tsx) also uses it to filter workflow controls. The new owner briefing and Product overview keep release status unknown.

A disposable local Git repository contained a base commit, a feature child and an independent hotfix child of the same base. Each example used a merge time of 13:00 UTC and a publication time of 13:30 UTC. The check used the actual helper and compared it with Git ancestry. These were synthetic examples.

| Selected release | Contains the feature commit | Existing label |
| --- | --- | --- |
| Feature commit itself | Yes | Merged and deployed |
| Independent hotfix | No | Merged and deployed |
| Earlier base published again | No | Merged and deployed |

### Implementation order

1. **4.4a.** Remove time as proof of inclusion or exclusion. Distinguish an earlier successful deploy action from the current serving state. Keep unknown results neutral. Verify that uncertainty alone cannot offer a new deployment, hide an explicit blocker or trigger work. Preserve manual approvals and all existing action checks.
2. **4.4b.** Read a minimal projection of the committed release on the server. The [release guard](../../scripts/deploy-server-guard.py) publishes revision, build ID, source fingerprint, slot, time and previous identity. It writes history before publishing current state. A history file alone cannot prove publication. Exclude lease tokens and raw manifests from client responses, model input, logs and fixtures.
3. **4.4c.** Compare current publication with the actual web process and artifact. The [deployment script](../../deploy-local-build.sh) publishes after the soak and writes the local marker afterward. The [update check](../../app/api/app-update/route.ts) already compares the marker and process revision. Test missing markers, an old draining slot, a stale browser, a failed switch and a changed manifest during the read. Hold Review on uncertainty. Never change deployment scripts or Caddy to satisfy a read.
4. **4.4d.** Verify ancestry in an authorized complete checkout of the registered repository. Bind the result to the exact merge and release identities. Handle a missing commit, shallow history, unknown repository, timeout or changed release as unknown. Do not fetch, switch or merge as a side effect of a read. Cover repeated publication, hotfix, rollback, external changes and a revert that preserves ancestry.
5. **4.5.** Link release observations to affected Product features and their old and new consumers. Code inclusion alone cannot prove behavior. Record the test or runtime observation separately. Preserve owner decisions when the release changes. Request review of contradictions.

## 4.1–4.3 — Route one observation once

- Use an accepted feedback receipt and the verified project, edition, subject and intended outcome. A shared page alone cannot identify a discussion. Keep comments and ideas separate from permission to implement.
- Preview a destination with a short reason. Show competing matches for owner selection. Reuse an eligible discussion or queue a reply while it is busy. Check [destination support](talk-destination.md) before any history access or delivery.
- Bind a dispatch attempt to the event, destination, policy and current worker. Reconcile uncertain sends before any retry. Test duplicate reports, late receipts and loss of the Mac. Pilot only after the owner can inspect, correct and stop routing.

### Repeat after the fix

The local candidate includes [4.4a](release-status.md) from `1b7b1065` as `947d1c88`. A repeat used a fresh Git repository, the same later publication time and the actual status helper. Git verified ancestry independently.

| Recorded revision | Git contains the feature | Task label after the fix |
| --- | --- | --- |
| Feature commit | Yes | Commit matches the recorded release |
| Independent hotfix | No | Release inclusion unknown |
| Earlier base published again | No | Release inclusion unknown |
| Later descendant | Yes | Release inclusion unknown |

The descendant requires 4.4d. Even a match cannot prove that the reviewer saw the feature. Task history preserves earlier successful actions. An unknown result does not add a deployment reminder. Explicit blockers and owner controls remain available.

The offline confirmation check also found that Escape returned focus to the document body. The same issue occurred on the unchanged starting revision. Track focus restoration separately from release status.
