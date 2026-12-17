# Studio 04 · Shared Mac status

Local work based on `2e082c33`. The shared header has one Mac control immediately before AI usage in Estio and Substo. CRM passes a null Studio navigation key. The control now uses the authorized active Location in CRM and checks the matching Studio key in Studio.

## Behavior

- The control is available to signed-in Location admins with their own membership on the app host. This follows the video command's AI-manager requirement. Impersonation and platform-only access are excluded.
- Opening the control or choosing **Recheck** reads a saved report. The control makes no requests on mount, focus, or a timer. It starts no jobs or diagnostics. Closing a pending check cancels it. Hiding the tab clears its report. An online result expires with the remaining 90-second heartbeat window.
- The API requires the rendered Location header and resolves access on the server. It filters by Location, edition, account and revocation. It prefers the Mac selected by basic video assembly. Denial, stale selection and storage failure are distinct from an empty device list. Responses disable caching.
- **Mac video ready** covers basic video assembly tools, processing permission, local restrictions, the handler, Claude subscription sign-in and reported capacity. Media, voice, source clips and web research stay with each task. Text work describes the applied Setup switch. It makes no claim that a specific provider or chat request will run.
- The control shows errors in its popover. **Open Devices** keeps the originating product. Both buttons remain accessible at phone widths. The Location selector can shrink, and platform selection actions can wrap.

## Local verification

All 104 focused tests passed. The shell fixture now supplies the host and request headers that the shell already reads. Tests used mock sessions and device storage. They inspected the bound SQL filters without connecting to a database.

```sh
node_modules/.bin/tsx --test components/app-shell/app-shell.test.ts components/tenant-header-selector.test.tsx lib/studio/workspace/{mac-status,workspace}.test.ts lib/studio/{route-context,devices-policy,text-readiness}.test.ts lib/auth/{active-location-contract,tenant-context,host-routing-policy}.test.ts lib/branding/product-switch-actions.test.ts lib/ai/usage-summary-scope.test.ts
git diff --check
```

An offline Playwright fixture bundled the real header, selectors, Mac control, usage button, Radix popover and Form styles. It stubbed auth, usage data, Mac responses, notifications, navigation and Live Assist. It used installed Chrome in a temporary profile.

- All 44 layout cases passed. The four combinations were Estio Studio with multiple Locations, Estio CRM with the platform selector, Substo Studio with multiple Brands and Substo CRM with one Brand. Each used long names and widths of 320, 375, 390, 639, 640, 768, 899, 900, 1024, 1280 and 1440 pixels. The initial platform selector overlapped other controls at six widths. The final run found one Mac control, no overlap and no horizontal page overflow.
- At 320×240, 390×680 and 1440×900, Enter opened the popover. Focus started on Recheck. Tab and Shift+Tab stayed inside. Escape restored trigger focus. The popover fit each viewport, with scrolling on the shortest screen. The AI usage dialog fit 320×480.
- Space opened a pending check. Repeated activation made no extra request. A late response after closing or changing Location could not replace the new state. The fixture covered empty, success, expired, malformed, 403, 409 and 503 responses, retry, visibility changes and the CRM Devices link.

## Integration handoff

The Shoot page still imports and calls `getMacVideoStatus` in `app/(main)/studio/(tenant)/content/[recordId]/shoot/page.tsx`. Its `mac` result is unused. It renders no second control. The parent can remove that import, promise, destructuring entry and the compatibility re-export in `lib/studio/video-assembly.ts` together. This task left Studio pages and chat unchanged.

No full build, typecheck, live session, provider request, real device check, push or deployment ran. Signed-in acceptance and database execution remain unverified.
