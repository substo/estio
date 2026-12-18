# Trends import and process

## Scope and rollout

Set `STUDIO_TRENDS_PROCESSING_ENABLED=1` to admit Trends processing. The existing `STUDIO_TRENDS_ENABLED=1`, Location allowlist and Location Trends setting must also allow it. The processing switch defaults off for both apps. The server checks it when it reads the plan, confirms consent and handles device leases.

**Import link** stays available through the existing import route. **Import and process** saves an authorized transcript and requests a Library summary. It can use the current saved transcript, including an applicable correction, or paste a transcript if the source has none. A pasted transcript and its summary intent commit with the existing Library link and team decision. Studio sends at most the first 10,000 characters of the selected transcript. Pasted input is limited to 16,000 characters.

The Trends capability register provides no verified linked-media download route. The user can upload authorized footage in Content, use the existing local Mac transcription action, then paste that transcript into the Library source. A valid URL, an observation, a Trend device grant and a completed cloud visit supply no transcript or media rights.

The summary runs on one explicitly selected Mac, subscription and model. The Location's summary order supplies the available choices. The requester supplies the content rights and uses their own subscription. The existing hosted worker skips these jobs. A capacity rejection before generation waits on the same route. An uncertain execution stops. The source and its evidence remain available.

Open the Library record to review the saved transcript and summary. Open its Knowledge tab to choose an existing Knowledge v2 action. Import and process creates zero Knowledge jobs, approvals, subject links or publication actions.

## T6 API

Use `GET` and `POST /api/studio/trends/contenders/{contenderId}/processing`. Send the active `X-Studio-Tenant` header. On POST, send JSON from the verified app Origin. The routes return `Cache-Control: no-store`. The app, Location and Account come from the server session. Impersonation and accounts without direct membership receive 403.

### Preview

GET returns `{ enabled: false }` when the processing switch is off for an eligible Trends Location. With the switch on it returns the following.

| Field | Value |
| --- | --- |
| `enabled` | `true` |
| `expectedVersion` | Current version of the team review |
| `source` | `null` or `{ recordId, recordVersion, evidenceVersion, archived, reference, pending }`. `evidenceVersion` is an opaque 64-character fingerprint or `null`. `pending` means an existing Library operation can change the evidence or summary. |
| `intent` | The requester's latest intent for the source or contender, or `null`. See status below. |
| `actions.importLink` | `{ allowed: true }`. Use the separate link-only endpoint. |
| `actions.linkedMedia` | `{ allowed: false, reason: "linked_media_unsupported" }` |
| `actions.summarizeTranscript` | `{ allowed, reason, evidenceModes, route, funding, paidApi, rights, maxEvidenceCharacters, maxPasteCharacters, routes }` |
| `actions.pasteTranscript` | `{ href }`, with the Library paste disclosure link when a source exists |
| `actions.authorizedUpload` | `{ href: "/studio/content", route: "requester_paired_mac_local_transcription", funding: "local" }`. Use the existing Content upload and Mac transcription controls. |
| `actions.reviewSource` | `{ href }`, with the Library source link when available |
| `actions.knowledgeReview` | `{ href, explicit: true }`, with the source's Knowledge tab link when available |

The summary action uses `route: "requester_paired_mac"`, `funding: "personal_subscription"`, `paidApi: false`, and `rights: "authorized_transcript"`. Show these details before confirmation. `reason` is `null`, `post_required`, `source_unavailable`, `evidence_pending` or `mac_route_unavailable`.

Each route contains `{ kind, deviceId, model, deviceLabel, readiness }`. `kind` is `device_codex` or `device_claude`. A `null` model means the provider's native default. Readiness is `ready`, `mac_offline`, `mac_unavailable` or `subscription_unavailable`. A known offline route can accept consent and wait for its Mac. If the route list is empty, the user can still import the link, open the source and supply evidence.

### Explicit confirmation

Send this body after the requester confirms the right to use the transcript for the proposed summary.

```ts
type Confirm = {
  expectedVersion: number;
  requestId: string; // Client-generated UUID. Keep it for a repeat of this exact confirmation.
  confirmRights: true;
  route: {
    deviceId: string;
    kind: "device_codex" | "device_claude";
    model: string | null;
  };
  evidence:
    | { type: "saved_transcript"; recordId: string; recordVersion: number; evidenceVersion: string }
    | { type: "paste_transcript"; recordId: string | null; recordVersion: number | null; transcript: string };
};
```

Copy the route fields and versions from GET. Copy the saved evidence fingerprint as supplied. For a new source, set both record fields in `paste_transcript` to `null`. Send the transcript for a source with no saved transcript. Use a fresh request UUID when a person reviews and confirms different inputs. Repeat the same request UUID and body after a lost response.

HTTP 200 returns `{ recordId, reused, state: "imported", version, intent }`. It confirms that Studio saved the source and the intent. Use `intent.state` for processing status. A replay returns the same job. Two accepted requests of the same source and evidence use one job and one authority. A request from a different owner or for a different route receives `already_requested` while that operation key exists.

Errors return `{ reason, error }`. Refresh the plan on 409. Conflict reasons include `conflict`, `source_changed`, `route_changed`, `evidence_pending`, `already_requested`, `request_key_reused` and `post_required`. A 403 can report `processing_disabled`, `trends_disabled`, `trends_unavailable`, `not_member`, `forbidden` or `origin_blocked`. Invalid fields or absent consent return 400. A body above 100,000 bytes returns 413. A missing contender returns 404. Treat 503 as an unknown outcome and preserve the original request for retry.

### Processing status

`intent` is `{ jobId, recordId, sourceAvailable, evidenceCurrent, evidenceVersion, selectedRoute, state, reason }`. `selectedRoute` has the same three fields as the confirmed route. Request status comes from GET. Use `sourceAvailable` to decide if the Open source link is usable. A finished intent applies to its recorded evidence version. Check `evidenceCurrent` before presenting a result as current.

| State | Meaning |
| --- | --- |
| `queued` | Saved and waiting for the selected Mac to claim. |
| `waiting_for_mac` | The selected Mac or saved route is unavailable, offline or paused. |
| `waiting_for_subscription` | The selected subscription is waiting for sign-in or capacity. |
| `waiting_for_evidence` | An existing Library operation is working on the source. |
| `running` | The selected Mac has a current lease. |
| `ready` | The summary completed. Review it on the Library source. |
| `failed` | Processing stopped after a failed or uncertain run. The saved source remains available. |
| `stopped` | The actor, source, route or switch failed a lease fence. Review the current source and options. |

Use the typed reasons in `lib/studio/trends/processing-policy.ts` for specific copy. A transient wait resumes through the existing device queue. Do not send a new confirmation to force replay of a failed or uncertain generation for the same evidence. Offer Open source, paste and authorized upload as applicable.

## Verification

- `LC_ALL=C bash scripts/test-studio-trends-processing.sh` passed seven runtime tests as `estio_app`. It applied 219 migrations after the Studio schema on PostgreSQL 17. The rehearsal applied 14 Trends migrations in a second cluster without the legacy roles or `estio_app`. Both clusters used private sockets and explicit local database URLs.
- The runtime tests cover both apps, concurrent confirmations and claims, alias replay, saved edits, offline reconnect, capacity retry, route changes, stale text and corrections, feature switch, member removal, expiry, link-only import and direct Library summary.
- The focused Node run passed 151 tests. Strict TypeScript passed for the changed modules and `git diff --check` passed.
- Signed-in UI, a real companion and real provider execution remain acceptance gaps. The switch is off. No live service or device was used.

```sh
LC_ALL=C node_modules/.bin/tsx --test \
  lib/studio/trends/{processing-route-handlers,inbox-service,route-handlers,capability-register,capability-policy}.test.ts \
  lib/studio/{devices-policy,devices-http,library-import-route,library-import}.test.ts \
  lib/studio/companion/library-summary.test.ts lib/ai/knowledge-agent-admission.test.ts
```
