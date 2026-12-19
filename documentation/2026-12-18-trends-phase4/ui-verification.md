# Studio Trends Phase 4 browser verification

The shared Library page ran in installed Chrome with synthetic Estio and Substo data. The fixture ran the Library branch, Trends view, inbox, review dialog and watched-channel controls. It replaced server reads, session data and browser API responses. The harness blocked requests outside the fixture routes.

| Check | Browser evidence |
| --- | --- |
| Populated feed | Estio at 1280 × 800 and Substo at 390 × 844 displayed Proven and Exploration picks. The cards showed the metric definition, observed age, last check, sample count and confidence. The fixture displayed earlier Breakout evidence separately from slowing current pace. Each featured contender appeared once. |
| Patterns | Both editions displayed a growing pattern, a sparse-history New pattern, 72-hour coverage and four prior windows. The known market appeared only on its confirmed pattern. Three independent post links opened the review dialog. Split success and conflict both reloaded a fresh feed. |
| Filters and paging | Platform, creator, language, market, topic and time filters reached the recommendations endpoint. Paging reused the returned cursor and filters. A reset replaced the earlier rows. A cursor conflict started a new visit. The Latest fallback cleared ranked evidence, and a membership denial removed the displayed rows. |
| Expiry | The synthetic browser clock cleared an expired comparison in an open dialog and removed expired picks and patterns. The request count stayed fixed during expiry. The inbox discards expired comparisons and patterns from local state. |
| Watched channels | The normal Manage channels action led to Best recent and Latest. Both routes used the watched Studio record ID. The active tenant stayed in the request header. |
| Keyboard and layout | Arrow keys, Home and End moved between picks. The controls scrolled the row. Dialogs contained Tab and Shift+Tab. Escape returned focus to the card, supporting link or disclosure button. After a split, focus returned to the results heading. The mobile document and viewport both measured 390px. |
| Preferences, review and feedback | Personal preferences used edited confirmed suggestions, exclusions and aliases. The team form accepted admin edits and was read-only for a member. The fixtures covered reload after a preference conflict, feedback correction after a review conflict, Useful, Not useful and Used as an idea. A dismissed featured card left Top picks. Undo restored the review state. Showing it as a pick again requires a fresh read. Earlier shortlist, dismiss, undo, import, source link, intake and monitor consent cases remained covered. |

All 19 Chrome fixtures passed on the serial run, including the 14 earlier inbox and monitoring cases. Set the screenshot path to a scratch directory.

```sh
STUDIO_TRENDS_BROWSER_EVIDENCE_DIR=/tmp/estio-phase4-chrome-final \
  node_modules/.bin/tsx --test --test-concurrency=1 \
  studio/tests/trends-inbox-browser.test.ts studio/tests/trends-monitor-browser.test.ts
```

The focused TypeScript check passed with zero diagnostics. It used the repository settings with the Trends components, Library page and fixture files as entry points. The focused service, ranking and static guard run passed 73 tests.

All results uses Latest arrival order and includes featured links in the list. When paging, earlier cards keep their order and review state. Their comparison explanations clear because later responses do not reissue that evidence. Patterns also clear on a later page. **Show new picks** starts a fresh visit.

The Chrome evidence covers the fixture routes and application components. It leaves live sign-in, provider authorization and production rankings unverified. Screenshots are in `/tmp/estio-phase4-chrome-final`.
