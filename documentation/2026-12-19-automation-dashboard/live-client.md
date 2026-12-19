# Connect the live Automation dashboard

This checkout adds standalone client files under `app/(main)/settings/automation/`. Connect them once the Settings UI branch and this branch are together. Keep the existing save action, pacing controls, Mac protection and activity sections. The [API handoff](phase-1.md) defines the response.

## Server page

In `page.tsx`, keep the Settings context, tenant host check, access check and identity. Replace the separate configuration and device reads, filtering and report parsing. Import `readAutomationDashboard` from `@/lib/studio/automation-dashboard-read`. Use the following after the access check.

```tsx
const [identity, initial, params] = await Promise.all([
  auth(), readAutomationDashboard(access.locationId), searchParams,
]);
if (!initial) notFound();
const from = params.from === "studio" || params.from === "crm" ? params.from : null;
return <AutomationSettingsView key={access.locationId} locationId={access.locationId}
  locationName={access.locationName} tenantTitle={crmVocabulary(access.app).tenantTitle}
  initial={initial} from={from}
  canEdit={canEditAutomation(access.role, tenantHost, Boolean(identity.actor))} />;
```

Let a thrown initial read reach the page error boundary. Never supply an empty snapshot on failure.

## Client view

Use `"use client"` in `view.tsx`. Replace the separate `config` and `macs` props with `initial: AutomationDashboard`. Keep the Devices and Studio schedules links, including their existing `from` parameter.

```tsx
import type { AutomationDashboard } from "@/lib/studio/automation-dashboard";
import { useAutomationDashboard } from "./use-automation-dashboard";
import { AutomationQueue, SettingsVersionNotice } from "./automation-queue";

// At the top of AutomationSettingsView, before any conditional return
const live = useAutomationDashboard(locationId, initial);
if (!live) return <SettingsPage title="Automation"><AutomationQueue live={null} /></SettingsPage>;
const { snapshot, now, stale } = live;
const { macs, moreMacs } = snapshot;
const config = canEdit ? live.formConfig : snapshot.config;
```

Put `<AutomationQueue live={live} />` first inside the existing SettingsPage. It owns the queue, stale state, last successful time, retry and access warning. A healthy empty queue renders nothing. The first three rows stay visible. A native disclosure holds the remaining rows of the server page.

Keep the following in the pacing section. The disabled fieldset prevents edits while a successful save awaits the normalized document. Keep the original values and hidden version together. Never key the page or form by the live snapshot version.

```tsx
{canEdit && <SettingsVersionNotice live={live} />}
<fieldset className="min-w-0" disabled={live.awaitingSave}>
  <legend className="sr-only">Pacing and hourly limits</legend>
  <PacingForm key={locationId} locationId={locationId} config={config}
    canEdit={canEdit} onSavedAction={live.onSaved} />
</fieldset>
```

In `pacing-form.tsx`, add the `onSavedAction: () => void` prop. Keep the existing pending and result UI. Import the `AutomationFormState` type from `./actions`. Replace the direct `useActionState` call with this wrapper.

```tsx
const [state, action, pending] = useActionState(
  async (previous: AutomationFormState, data: FormData) => {
    const result = await saveAutomationAction(previous, data);
    if (result.message && !result.error) onSavedAction();
    return result;
  }, {},
);
```

This covers Save and Restore. Key the editable field group by `config.version` so it resets after readback. Keep pending controls disabled. An external update leaves an editor's baseline intact and shows a notice. Read-only viewers use the latest snapshot. Preserve the existing optimistic conflict check.

## Paired Macs

Use `AutomationDashboardMac` from `@/lib/studio/automation-dashboard` in `mac-status.tsx`. Use the snapshot fields directly. Pass `device`, `now`, `stale`, `devicesHref` and, if needed, `version={snapshot.config.version}` from the view. Keep the existing empty and paired states. Add `{moreMacs && <p className="fm-meta">Showing the first {macs.length} paired Macs.</p>}` after the list.

Set `id={"automation-mac-" + device.id}` and `tabIndex={-1}` on the existing outer Mac row. This is the target of each queue Mac link. Keep it outside any closed disclosure. Add this child in the existing row before the activity disclosure.

```tsx
import { MacDelayEvidence } from "./mac-delay";
import { AutomationTime } from "./dashboard-time";

// Inside the Mac row
<MacDelayEvidence device={device} now={now} stale={stale} />
```

Use `<AutomationTime at={timestamp} />` for other Mac timestamps. Show history as history. When stale, label the Mac state as last known. Suppress current holds, countdowns and verification instructions until a fresh report arrives. Show the verification command only for a live, online Mac with an active verification hold. Keep one activity list and one protection section.

## Verification

Run the focused tests from the checkout.

```sh
TSX_TSCONFIG_PATH=tsconfig.jsx-test.json node --import tsx --experimental-test-module-mocks --test \
  'app/(main)/settings/automation/'{actions.test.ts,dashboard-*.test.*} \
  lib/studio/{automation-policy,automation-settings,automation-dashboard}.test.ts
```

The standalone Chrome fixture used synthetic responses, Form styles, a draft input and the actual hook, queue and evidence components. It passed at 1280 × 800, 820 × 1024, 390 × 844 and 320 × 720. Checks covered overflow in both themes, long names, reduced motion, Tab, Enter, Space, local times, external changes, save readback, failure and retry, tenant switch, empty state and denial.

After integration, check the real shell in both apps. Verify Mac anchor navigation, save and reset, conflict handling, hidden tab recovery and verification guidance with a paired Mac. The fixture did not exercise the signed-in page, the actual save action or a real Companion.
