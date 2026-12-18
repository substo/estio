# AI subscription usage in Estio and Substo

## Implementation

- The shared desktop header shows each provider’s lowest shared allowance beside estimated spending. Model limits appear separately in the details. The same disclosure opens on desktop and phone.
- The header disclosure and Settings → AI → Usage & limits share one snapshot and one set of window cards. The cards show used and remaining percentages, reset times in UTC, and missing, expired or offline states.
- The server binds each read to the current session, app and active Location. Members see their own paired subscriptions and verified personal ChatGPT connections. Location admins can also see paid spending and saved Location ChatGPT readings. Impersonation sessions cannot see those figures.
- Companion 109 shares the restricted Claude Code allowance reader with System Health. It writes a display-only report during idle maintenance while processing is on. The existing Codex reports and job limits keep their routing behavior.

## Verification

- 119 focused tests passed. They cover synthetic allowance windows, zero, expiry, sign-out, private scope, billing and device policy, the shared shell, AI settings and the System Health reader.
- The wider Substo isolation suite passed 43 of 45 tests, including the header action allowlist test. The two failures also occurred before implementation. They stop at `setGenerationSourceAction` and an absent `./targets` stub in the push subscription test.
- A local synthetic Chromium fixture exercised the shared header and AI settings for both apps at widths of 1440, 1280, 1024, 900, 390 and 320 px. Desktop tests included a 208 px sidebar at widths of at least 1024 px and four subscription sources. It checked the desktop percentages, compact phone header, horizontal overflow, Enter and Space, focus containment, Escape and focus return. It also checked the empty view, member spending restriction and a delayed response after a scope switch.
- The gated TypeScript check passed for all changed TypeScript files and their dependencies. Git whitespace validation passed.

## Limits

Claude readings require companion 109 and a signed-in Claude subscription. Personal and Location ChatGPT use the saved verification snapshot where the integration reports limits. The display expires that data after 30 minutes or the reported reset. Live provider and signed-in app acceptance remain pending.
