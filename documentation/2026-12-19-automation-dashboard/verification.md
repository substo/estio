# Automation dashboard verification

The Phase 3 dashboard uses the existing Automation document and validated Companion report. It reads no provider API. The Mac status clock uses the Location time zone for retry times and ends the countdown when either the hold or the check-in expires. Refresh status reads the latest report. The live queue has an insertion point above Paired Mac protection in the Automation settings view.

The Recommended preset uses the existing defaults. The Conservative preset leaves manual comments uncapped, permits one background job and one media job per rolling hour, and uses a 30–120 second interval. Select a preset to change the default draft. Editing its fields selects Custom. Save limits writes the draft. The YouTube override stays independent. Restore recommended settings clears that override after confirmation.

## Reproduce the checks

Run the dashboard suite with installed Google Chrome and the local dependencies.

```sh
node_modules/.bin/tsx --test studio/tests/automation-dashboard-browser.test.ts
node --experimental-test-module-mocks --import tsx --test 'app/(main)/settings/automation/actions.test.ts' lib/studio/automation-policy.test.ts lib/studio/automation-settings.test.ts lib/studio/companion/automation-guard.test.ts
```

The Chrome suite bundles the actual Automation page, server action, Devices setup and Form CSS. It replaces services that require a signed-in session or a database with local fixtures. It rejects unexpected network requests. Desktop (1440×900), tablet (820×1024) and mobile (390×844) screenshots use this fixture and omit the app shell. Set `AUTOMATION_BROWSER_EVIDENCE_DIR` to change the screenshot directory from `/tmp/estio-automation-dashboard-review`.

The fixture checks the admin and member views, keyboard disclosure, the restore dialog, the Devices setup fragment and focus, active and expired holds, time zone formatting, settings acknowledgment and save failure. The action and storage tests cover permission enforcement, version conflicts and preservation of the legacy combined cap.

Signed-in app shell and paired Mac acknowledgment remain release checks.
