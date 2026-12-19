# Automation dashboard integration and release checks

The task branch combines the dashboard API, the live client and the Settings UI at `0016cc30`. It includes release `36f50829`. Both apps share the page. No migration or provider call is required for this change.

## What the page shows

The server checks the active Location and reads one dashboard for Settings → Automation. A denied read stops the page. A failed read reaches the error boundary. The queue stays hidden when it is empty and current. Three rows appear first. A disclosure shows the rest of the returned page.

The browser uses the server clock and displays local times with a time zone. The Mac can report three different deadlines. Spacing covers the interval after the last network job. A YouTube cooldown can last longer. The job retry also respects the server delay and any other guard limits. None of these times guarantees a start.

The client refreshes on visible tab focus, after a save, at deadlines and every ten seconds. A failed poll retains the last counts, marks the report stale and hides live instructions. An access error clears the dashboard. Each Mac has one protection card with its own working hours, check-in, settings status and available history.

Recommended uses the existing defaults. Conservative leaves manual comments uncapped, permits one background job and one media job per rolling hour, and uses a 30–120 second interval. Select a preset to change the default draft. Editing its fields selects Custom. The YouTube override stays independent. Restore recommended settings clears the override after confirmation. The editor keeps its original version until a successful write and readback. Members see the latest saved values.

## Local verification

Run these checks from the task checkout with Google Chrome and the shared dependencies.

```sh
TSX_TSCONFIG_PATH=tsconfig.jsx-test.json node --import tsx --experimental-test-module-mocks --test --test-concurrency=3 \
  lib/studio/{route-context,devices-policy,video-transcription-policy,source-details-readiness,automation-settings,automation-policy,automation-dashboard,companion/{automation-guard,companion,video-transcribe,source-details}}.test.ts \
  'app/(main)/settings/automation/'{actions.test.ts,dashboard-*.test.*} lib/auth/host-routing-policy.test.ts lib/settings/schemas.test.ts
AUTOMATION_BROWSER_EVIDENCE_DIR=/tmp/estio-automation-dashboard-integrated \
  node_modules/.bin/tsx --test studio/tests/automation-dashboard-browser.test.ts
bash scripts/test-studio-character-sheet.sh
git diff --check origin/release/studio-go-live
```

- All 229 focused tests passed. They cover permissions, timers, hidden tabs, stale data, readback, settings, the guard, Companion and queue behavior.
- All seven Chrome scenarios passed. The fixture runs the page, dashboard reader, GET handler, live hook, form, save action, normalization and Devices setup. It substitutes identity, storage, SQL rows, navigation and framework transport. It uses FormScope, Settings padding and a reserved desktop sidebar column. It rejects unexpected network requests.
- Chrome checks covered both editions, admin, member, impersonation, empty and populated views, keyboard disclosure, focus return, Mac links, time zones, holds and expiry. Tests also covered defaults, overrides, validation, legacy caps, failed writes, lost replies, delayed readback, external conflicts and Location changes. The 320×720 check included long names, reduced motion and a dark theme.
- The disposable PostgreSQL 17 suite passed. It exercised the real query for both apps, membership permissions, source changes, private and deleted records, lease expiry and bounded results. The focused fixture supplies the two bin columns from outside its migration set.
- The scoped TypeScript check passed with incremental output off. It used the phase 1 scope plus the Automation page and tests, Devices settings, Jobs page and browser fixture. Run `python3 scripts/local-heavy-work.py status` before `npm run typecheck -- --project /tmp/automation-integrated-tsconfig.json` on this checkout.
- No full build, deployment, signed-in session, physical paired Mac or provider request ran. Companion 113 and 114 checks used synthetic reports and local guard tests.

## Screenshot evidence

Chrome intermittently repeated the first viewport during Playwright full-page capture. The original mobile fixture had one heading and a 2,483 px document. A real scroll moved 1,639 px and exposed the form and footer. The regression test now scrolls and checks both landmarks and offsets before capturing each viewport. It also checks horizontal overflow. The images stay outside Git under `/tmp/estio-automation-dashboard-integrated/`.

| Viewport | Queue and controls | Further evidence |
| --- | --- | --- |
| 1440×900 | `desktop-admin-holds-top.png`, `desktop-admin-holds-bottom.png` | `desktop-activity.png`, `desktop-presets.png`, `failed-save-bottom.png` |
| 820×1024 | `tablet-activity-top.png`, `tablet-activity-bottom.png` | `tablet-activity.png`, `tablet-presets.png` |
| 390×844 | `mobile-admin-holds-top.png`, `mobile-admin-holds-bottom.png` | `mobile-activity.png`, `mobile-presets.png`, `mobile-restore.png`, `mobile-member-empty-top.png`, `mobile-stale-top.png` |

## Keeper smoke checks after an authorized release

1. Open Settings → Automation from CRM and Studio in each app. Check the signed-in layout and the Jobs, Devices and Studio Schedules return paths.
2. Check a member and an admin in a test Location. Confirm that only the admin can change limits. Check that the enabled Discovery, Trends and connection links match access.
3. Use a paired Mac with a fresh heartbeat. Follow a queued job to its Mac. Open Working hours and verify focus in the correct Setup. Check that a hidden tab refreshes when visible.
4. Save the original policy separately. Change a test limit and confirm pending status until the Mac acknowledges it. Edit in two tabs and verify that a conflict preserves the draft. Restore the original policy.
5. Check Companion 113 first. Expect no historical interval without completion evidence. Update an idle authorized Mac separately to 114 after the server release. Verify its next heartbeat and compare measured work, credited time and the recorded settings after an approved job.
6. Use fixtures for rate limiting and verification. Do not trigger a provider restriction or clear protection history. Confirm that stale data hides the resume command.
