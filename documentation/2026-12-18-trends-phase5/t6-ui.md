# Trends Phase 5 T6 UI evidence

Estio and Substo use the same components. The Location or Brand vocabulary comes from the current app. Review controls, filters and cards retain their place in Trends.

## User paths

- In Trends, open a post and choose **Import link** to save a source. This path still starts no processing. Imported sources also keep their existing direct Library workflow.
- Choose **Import and process** to preview the current transcript and summary options. Select a Mac, subscription and model. Confirm transcript rights before requesting a summary. An offline route can accept the request and wait for that Mac.
- Use **Retry same request** if Studio loses the confirmation response. The page keeps the exact request ID and body in memory, including across dialog closures. A full reload clears the local retry data. Reopen the post and read the saved request status after a reload.
- Use **Refresh status** to check the request and its evidence. Review a ready summary on the Library source. Use **Review Knowledge in Library** to open its Knowledge tab. Each Knowledge action still requires its own selection and confirmation.
- Use **Get a transcript from authorized footage** for the separate Content workflow. Open a Content piece and use **Edit → Add footage**. Save a script to access **Storyboard → Transcribe on my Mac**. Copy the completed transcript from **Details → Footage transcripts**. Paste it into the processing dialog or in Library. Completing a Content upload also queues its existing hosted transcription job. That job uses the Location or Brand OpenAI key when configured.
- Use **Trends device settings**, or open **Settings → Computer → Trends devices**. Give a compatible Mac that you paired permission to share a link from selected platforms. The dedicated companion commands still open its profile and send the selected link. Use **Disconnect Send to Trends** to revoke that permission. The existing Computers and Mobile tabs own full-device removal.
- Admins can choose the Location or Brand permission scope. Current sessions show device status and usage with a stop control. Existing permissions can still be stopped or revoked when the switches are off. The UI offers no remote start. The capability policy denies the bounded document visit.

## Local verification

Installed Google Chrome 159.0.8154.108 ran the real components in the controlled Playwright fixture. The fixture used 1280 × 800 and 390 × 844 for each edition. It used the real T5 processing handlers, the Trends device request handlers and synthetic stores. It blocked requests outside the synthetic origin.

The three focused cases passed. They exercised empty and populated views, switches on and off, denied reads, offline routes, missing routes and older companions. They also exercised keyboard disclosure, focus containment, Escape, return focus and recovery across dialog closures. Recovery replayed the same body after both HTTP 503 and a dropped response. A conflict refreshed the saved transcript versions and cleared consent. The fixture checked stale and missing evidence, uncertain execution, a separate Knowledge link, admin scope, active usage, stop and revoke. It also checked the Content transcript disclosure and original Mobile navigation.

```sh
LC_ALL=C STUDIO_TRENDS_BROWSER_EVIDENCE_DIR=/tmp/estio-trends-t6-browser \
  node_modules/.bin/tsx --test --test-name-pattern='Phase 5 T6' studio/tests/trends-inbox-browser.test.ts
python3 scripts/local-heavy-work.py status
NODE_OPTIONS=--max-old-space-size=4096 node_modules/.bin/tsc -p "$config_path"
git diff --check
```

The temporary `config_path` extended the checkout’s `tsconfig.json` with `strict: true`, `target: ES2022`, `incremental: false`, and an empty `include`. Its explicit files were the changed TS and TSX files and `next-env.d.ts` when present. TypeScript followed their imports and passed with zero diagnostics. The local gate reported no active heavy work before the final targeted check. No full build or T1–T5 suite was run.

The screenshots in `/tmp/estio-trends-t6-browser` contain synthetic data. They show processing and device controls at all four edition and viewport combinations. This report is the durable evidence record.

## T7 smoke paths and open checks

1. Open `/studio/library?view=trends` in each signed-in edition. Check the first viewport and open a fixture post by keyboard. Check the switches off and the authorized switches on. Confirm link-only import from the same review path.
2. Open `/studio/library?view=trends&post=<post-id>`. Check a permitted transcript with an approved test Mac and subscription. Use a disconnected Mac to observe the waiting state, reconnect it and verify completion on the selected route. Check the source’s current transcript and summary in `/studio/library/<record-id>`. Edit the transcript and verify that the previous summary is marked as earlier evidence. Verify `/studio/library/<record-id>#knowledge` opens Knowledge review without starting a job.
3. Open `/studio/content` and check the authorized footage path through a test Content piece. Verify the Storyboard Mac result can be copied from Details. Check hosted upload transcription funding separately before any signed-in upload.
4. Open `/settings/computer?from=studio&trends=1#trends-devices`. Check direct membership, Mac ownership and admin scope. Check selected route and offline status. Grant and revoke Send to Trends on an approved test Mac. Confirm `trends-send` reaches the correct inbox and leaves the Library intact. Check legacy companion jobs and the existing Mac removal control.
5. Open `/settings/computer?type=mobile&from=studio`. Check existing WhatsApp and SMS controls with approved test devices. Check that the bounded cloud visit remains denied and remote execution remains disabled.

Signed-in Next.js rendering and authenticated route wiring need T7 verification. The local settings fixture replaced the bodies of the existing Computers and Mobile components. The Content fixture rendered the transcript disclosure with a synthetic transcript. It did not upload footage or run a transcription. Real Mac reconnect, device pairing, subscription generation, native Send to Trends, existing phone controls and live provider permissions remain open. No account, external service, production environment or paired device was used.
