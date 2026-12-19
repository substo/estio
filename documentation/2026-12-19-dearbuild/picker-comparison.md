# DearBuild 3.1b — Studio Library picker comparison

Use the first-party picker for the pilot. It recovered a pin after resize, reload and rename. It requested reattachment when the unique key, route or semantic version failed verification. SitePing attached an existing note to the wrong control when that control reused the original label. Loupe kept its original document coordinates when the control moved. [Phase 3 plan](../dearbuild-implementation-plan.md#phase-3--comment-on-the-running-app) · [First-party prototype](picker-prototype.md)

The [pilot decision and repeat checks](phase-3.md) include the subsequent DearBuild selection fix. The measurements below describe the original comparison.

## Candidates and source evidence

| Candidate | Verified identity and version | Relevant license |
| --- | --- | --- |
| First-party | Estio fixture from commit `587c86ca75272dc10c4fa626e29dc3277ca099e8`. Both upstream candidates use the same synthetic Library. | Existing Estio code. The picker adds no runtime dependency. [Prototype](../../tests/dearbuild-picker/picker.test.prototype.ts) |
| SitePing | `NeosiaNexus/SitePing` redirects to `siteping/siteping`. The product site links to that project and names `@siteping/widget`. The tested npm release is **0.12.7**. The npm `gitHead` is `f8d403f60b2323e9505ae51eed765091ce743707`. [Product site](https://siteping.dev/) · [Repository redirect](https://github.com/NeosiaNexus/SitePing) · [npm release metadata](https://registry.npmjs.org/@siteping%2fwidget/0.12.7) | MIT in the package and at the pinned source revision. The widget includes `@medv/finder` 4.0.2. Its optional screenshot engine uses `html2canvas-pro` 2.5.2. Their published packages include MIT licenses. [Widget license](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/LICENSE) · [Finder 4.0.2](https://registry.npmjs.org/@medv%2ffinder/4.0.2) · [html2canvas-pro 2.5.2](https://registry.npmjs.org/html2canvas-pro/2.5.2) |
| Loupe | The product's Chrome install link names extension ID `emedhhhgfalgbpkniijapegmagjdllic`. The Chrome Web Store and the downloaded manifest both report **1.0.1**. The linked GitHub repository and release page returned 404 during the review. The Chrome package includes source maps. Its Git revision remains unknown. The separate `@useloupe/mcp-server` release **0.9.2** lists `79339edffcf00dac075011f2660b8580e6a39dd8` as its npm `gitHead`. [Vendor install page](https://useloupe.dev/install) · [Chrome listing](https://chromewebstore.google.com/detail/loupe-%E2%80%94-visual-qa-for-ai/emedhhhgfalgbpkniijapegmagjdllic) · [Linked repository](https://github.com/useloupe/loupe) · [MCP npm metadata](https://registry.npmjs.org/@useloupe%2fmcp-server/0.9.2) | The vendor and Mozilla's listing identify the extension as MIT. The Chrome archive has no standalone license file. The MCP tarball includes an MIT license. The Chrome content bundle's source map identifies the same MIT Finder 4.0.2 dependency. [Vendor install page](https://useloupe.dev/install) · [Mozilla listing](https://addons.mozilla.org/en-US/firefox/addon/loupe-visual-qa-for-ai/) · [MCP package](https://registry.npmjs.org/@useloupe/mcp-server/-/mcp-server-0.9.2.tgz) |

## Offline Chrome results

These are observed results unless the row says otherwise. The comparison used the released SitePing widget with an in-process store and Loupe's released Chrome content script with a local message stub. The harness opened the two widget shadow roots for Playwright. Loupe's extension worker, popup and MCP server were outside the browser run.

| Case | First-party | SitePing 0.12.7 | Loupe 1.0.1 content script |
| --- | --- | --- | --- |
| Explicit key and nested icon | The nested icon selects the declared parent button. The record carries its key, version and a relative point. | The nested icon captures a `SPAN` and stores its ancestor's `data-feedback-anchor`. A direct button click captures a `BUTTON` with that key. The tested click uses a full-element rectangle. | A direct button click captures the unique `data-testid` as a CSS selector. The nested icon captures the `SPAN` and a structural selector. The selector identifies the nested icon. |
| Keyboard | At 390 px, Tab moves between review targets. Enter and Space select a control. Escape cancels and restores focus. | Enter opens the menu. Arrow Down reaches the annotation action. Enter on the overlay opens the note for the previously focused Library control. Escape closes it. Tab can still reach a Library button during selection. | With the overlay active, Enter on the focused Library button activates that button and creates zero annotations. The published shortcuts document comment and pin commands. Full extension shortcut activation was outside the run. [Chrome listing](https://chromewebstore.google.com/detail/loupe-%E2%80%94-visual-qa-for-ai/emedhhhgfalgbpkniijapegmagjdllic) |
| Emulated phone and action prevention | A nested icon tap selects the button. The Library counters stay at zero for review pointer, touch, click, input and submit. | A 390 px nested icon tap creates the same `SPAN` capture as a click. Both keep Library counters at zero. Tab and Space can still activate the underlying Add source button during annotation mode. | A 390 px nested icon tap creates a pin. Mouse and touch selections keep Library counters at zero. Keyboard activation reaches Add source as described above. |
| Resize, rerender, reload and rename | Recomputes the pin from the current button bounds. Restores the same key and position after a document reload with JSON replay. **Import video** keeps its note. | The direct button pin moves with the control after resize. In-memory store replay after reload and the **Import video** rename keep it on button 1. | The active-session pin retains its original document coordinates and captured DOM context. The icon moves away from that point after resize. Same-page rename leaves the original capture in place. Reload starts with zero in-page pins under the content stub. Reload from saved extension or MCP data was outside the run. |
| Duplicate label or ambiguous key | A second button with the same label and a distinct key leaves the pin on the original. Duplicate keys hide the pin and require explicit reattachment. | Duplicate labels with distinct keys keep the pin on button 1. Two visible controls with one key still give a visible pin on button 1. Making their labels identical also leaves that pin visible. | Same-page duplicates leave the original in-memory capture unchanged. No reattachment decision appears in the exercised overlay. |
| Missing target or reused label | Removing the target and reusing its label on a different key hides the pin. The note text stays available for explicit reattachment. | Removing the target while the remaining button reuses **Add source** attaches the pin to that replacement with no approximate warning. Removing both controls leaves the pin hidden. | Removing the target or both controls leaves the original in-memory capture unchanged. The downloaded source stores document coordinates for the active overlay. |
| Wrong route | Changing the route template hides the pin and requests reattachment. | Changing the pathname hides the marker even when the in-process store returns the old record. The widget filters on pathname by default. | A live URL change clears the in-page pins. The content script watches the full URL. Recovery from persisted annotations on a different route remains unverified. |
| Stale semantic version | Changing the declared version hides the pin and requests reattachment. | The pin remains visible when the fixture changes the control's semantic version. The inspected anchor contract has a key and matching signals, with no semantic version check. | A semantic version change in the same page leaves the captured pin unchanged. The exercised content data carries selector and DOM context. Stored-version recovery remains unverified. |

The SitePing rename and missing-target cases use the captured direct button record. The marker appears at button 1 in both cases. The fixture identifies button 1 as the original after a rename and as the other control after removal. SitePing's ranked resolver can accept a strong match from CSS, XPath or DOM evidence when a key is missing. A product rule that requires unique keys and rejects stale versions would need a separate check before drawing a pin. [SitePing capture](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/src/dom/anchor.ts) · [SitePing resolver](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/src/dom/resolver.ts) · [SitePing page filter](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/src/page-markers.ts)

## Capture, storage and network

| Candidate | Observed in the fixture | Source or documentation evidence |
| --- | --- | --- |
| First-party | A comment, optional goal, declared key, semantic version, route template, viewport class and relative point. The note excludes the decoy form value, title, record ID, token, query and fragment. The note stays in page memory. Local and session storage were empty after reload. Request counts matched the intercepted document loads. | The fixture has no production submit path. The note editor uses plain text. [First-party browser tests](../../tests/dearbuild-picker/picker.browser.test.ts) |
| SitePing | The store received comment, category, client ID, project, pathname, viewport, user agent and synthetic author name and email. The anchor held CSS, XPath, text signals, fingerprint, tag, key, rectangle, scroll, viewport and pixel ratio. A note on the source row included its decoy title. The tested record excluded decoy URL query and fragment, form value, record ID and token. Screenshot and diagnostics fields were null. Local storage held the feedback ID under the project's own-feedback key. Session storage stayed empty. No requests beyond the fixture document loads. | Screenshot and diagnostics are off by default at this revision. HTTP mode uses the configured endpoint and retries transient failures. It can keep queued payloads in local storage. The widget can save locally entered identity there. A host-supplied identity avoids that identity write. An injected store manages its own persistence. The pinned source sets a zero minimum viewport width. Older public docs describe a 768 px default. [Launcher](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/src/launcher.ts) · [API client](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/src/api-client.ts) · [Viewport constant](https://github.com/siteping/siteping/blob/f8d403f60b2323e9505ae51eed765091ce743707/packages/widget/src/constants.ts) · [Widget docs](https://siteping.dev/docs/widget) |
| Loupe | Content data included the full URL with the synthetic query and fragment, title, viewport, page context and annotations. The source-row pin included decoy record attributes and the decoy title in outer HTML. It also collected styles, parent HTML, ancestor data and coordinates. Page local and session storage stayed empty. The stub saw requests for console capture, account tier and project information. Request counts matched the intercepted document loads. | Published content and worker source maps show console capture and send-time screenshots. The worker stores annotation data and an outbox in extension storage. The local send probes loopback and posts to the MCP server at `127.0.0.1:19532`. MCP writes to `~/.loupe/annotations/`. Cloud send requires a connected and enabled account in the inspected path. Voice, hosted feedback and AI paths have additional data flows. These routes were outside the run. [Loupe docs](https://useloupe.dev/docs) · [Privacy policy](https://useloupe.dev/privacy) · [Chrome package identity](https://chromewebstore.google.com/detail/loupe-%E2%80%94-visual-qa-for-ai/emedhhhgfalgbpkniijapegmagjdllic) |

## Browser asset sizes

Sizes use file bytes and Node gzip. For multiple files, the gzip column sums separately compressed bytes. The table excludes source maps, synthetic Library code and browser tooling.

| Asset boundary | Minified bytes | Gzip bytes |
| --- | ---: | ---: |
| First-party picker JavaScript | 4,218 | 1,820 |
| First-party picker CSS | 679 | 359 |
| SitePing ESM startup JavaScript and shared chunk | 186,902 | 51,703 |
| SitePing standalone browser build used in the test | 534,338 | 146,309 |
| Loupe Chrome content entry and its three static imports | 211,943 | 52,065 |

SitePing's ESM row measures the published startup files and excludes lazy panel, locale and screenshot paths. Its widget styles ship inside JavaScript. Loupe's content row includes inline CSS and excludes the extension loader, worker, popup, media capture outside the content entry and MCP server. The Chrome Store lists 584 KiB for the whole extension. The content row measures one part of that extension and gives no drop-in Estio integration cost. [SitePing widget docs](https://siteping.dev/docs/widget) · [Loupe Chrome listing](https://chromewebstore.google.com/detail/loupe-%E2%80%94-visual-qa-for-ai/emedhhhgfalgbpkniijapegmagjdllic)

## Repeat the checks

Run from the checkout root with the existing dependency link. The comparison command takes two scratch paths. It builds the local fixture and rebundles only the Loupe content entry with its static imports. SitePing runs from its published standalone browser asset. The tests use Node 26.6.0, esbuild 0.27.4 and Google Chrome 159.0.8154.108. The targeted check uses TypeScript 5.9.3.

Fetch and inspect the artifacts before running the browser checks. The Chrome update URL can advance to a new version. Stop if its digest differs. Review SitePing's launcher, annotator, DOM resolver, marker, store and transport paths at the pinned commit. Review Loupe's `assets/index.ts-cNkMbHOJ.js.map` for the overlay, selector and DOM capture. Review `assets/index.ts-BMk1Sy5W.js.map` and the manifest for the separate extension worker boundary.

```zsh
picker_scratch=$(mktemp -d /tmp/dearbuild-picker-comparison.XXXXXXXX)
trap 'rm -rf -- "$picker_scratch"' EXIT
curl -fsSL https://registry.npmjs.org/@siteping/widget/-/widget-0.12.7.tgz -o "$picker_scratch/siteping.tgz"
curl -fsSL https://codeload.github.com/siteping/siteping/tar.gz/f8d403f60b2323e9505ae51eed765091ce743707 -o "$picker_scratch/siteping-source.tgz"
curl -fsSL 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=159.0.8154.108&acceptformat=crx3&x=id%3Demedhhhgfalgbpkniijapegmagjdllic%26uc' -o "$picker_scratch/loupe.crx"
curl -fsSL https://registry.npmjs.org/@useloupe/mcp-server/-/mcp-server-0.9.2.tgz -o "$picker_scratch/loupe-mcp.tgz"
(
  cd "$picker_scratch" || exit 1
  shasum -a 256 -c <<'DIGESTS' || exit 1
02493d9a3cb6b7baa1328130e2f5682de89498e65d3c24f3c856d2d33735b008  siteping.tgz
bd4ec1a3a39fd79b9e9fb5d87e5e8a21765c4c51436f936824923357f7218fe1  siteping-source.tgz
3d2b92ec72bfb2658aa7db2cadb4934fd38a0c1cf33f14897794a594f5e37042  loupe.crx
4770c0963f6cffad491b6760a282018f9638e5e8713e813e041d91f08b0bcd70  loupe-mcp.tgz
DIGESTS
  mkdir widget source loupe
  tar -xzf siteping.tgz -C widget || exit 1
  tar -xzf siteping-source.tgz --strip-components=1 -C source || exit 1
  tar -xOzf loupe-mcp.tgz package/LICENSE || exit 1
  python3 -c 'import struct,sys; f=open("loupe.crx","rb"); magic,version,size=struct.unpack("<4sII",f.read(12)); assert (magic,version)==(b"Cr24",3); f.seek(size,1); sys.stdout.buffer.write(f.read())' > loupe.zip || exit 1
  unzip -q loupe.zip -d loupe || exit 1
) || exit 1
```

Keep the next commands in the same shell. Chrome runs in fresh offline contexts with service workers blocked, DNS disabled for page requests, a restrictive content security policy and request interception. The harness checks page errors, policy violations and requests. The content message stub supplies no extension storage, screenshot, send or account access.

```zsh
python3 scripts/local-heavy-work.py status
nice -n 18 node --v8-pool-size=2 --import tsx --test --test-concurrency=1 --test-reporter=tap tests/dearbuild-picker/picker.browser.test.ts
nice -n 18 node --v8-pool-size=2 --test-reporter=tap tests/dearbuild-picker/compare-upstream.mjs "$picker_scratch/widget/package/dist" "$picker_scratch/loupe/assets"
nice -n 18 node --v8-pool-size=2 node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --target es2017 --module esnext --moduleResolution bundler tests/dearbuild-picker/*.ts
git diff --check
```

All six baseline picker tests and five comparison checks passed with zero skips. Strict targeted TypeScript and Git whitespace checks passed. The comparison checks reproduce the observed behavior, including the candidate failures in the matrix.

## Pilot decision and remaining evidence

Keep the first-party key, route and semantic-version contract. Add explicit release and edition identity before using real review notes. Check one-time grant exchange, session expiry, project and origin isolation, enablement limited to authorized review sessions and persistence with safe retry. Verify that normal sessions load zero review code. Confirm the declared anchor against the serving release and cover reattachment after an edition change. Check physical phones, screen readers and supported browser engines. Add separate acceptance for page and region feedback. [Phase 3 acceptance](../dearbuild-implementation-plan.md#phase-3--comment-on-the-running-app)

SitePing's HTTP mode, retry replay and optional capture features were inspected in source. Their runtime behavior remains unverified. Loupe's Chrome worker, browser permissions, filesystem retention, persisted note restoration, loopback and hosted services were outside the run. Their behavior in an installed extension remains unverified. The Chrome artifact and MCP package have separate version histories.
