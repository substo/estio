# Knowledge subject layout verification

15 December 2026. Local candidate `4962f9c7`.

A disposable Chrome fixture used the Substo AppShell, real Knowledge components and compiled application CSS. It supplied four synthetic topics and one pending proposal for Loans, the last shortcut. Server actions and signed-in widgets used local substitutes. The fixture intercepted requests and blocked external traffic.

| Viewport width | Before, header actions right edge | Before, pending Review document width | After, pending Review document width |
| ---: | ---: | ---: | ---: |
| 320 | 412 | 717 | 320 |
| 360 | 414 | 719 | 360 |
| 390 | 415 | 720 | 390 |
| 430 | 417 | 722 | 430 |
| 768 | 737 | 768 | 768 |
| 1280 | 1235 | 1280 | 1280 |

All dimensions are CSS pixels. Viewport height was 800. The synthetic topic labels account for the difference from the signed-in measurements. Before the fix, the pending hint sat outside the rail's clipping bounds. The More panel also exceeded the viewport when opened.

The header now wraps within its gutter. More stays visible and its panel fits when opened. Each rail link contains its hidden hint. Loans keeps the pending marker and accessible name. The rail reveals Loans on entry and when keyboard focus reaches it. Review fills its content column.

Chrome passed at all six widths in light and dark mode for the subject, pending Review and empty Review. Checks covered the More panel and its keyboard focus, the Maintenance dialog, the mobile Topics sheet and the selected desktop topic. The mobile Ask AI sheet kept its composer in view and returned focus on Escape. Opening the saved evidence link preserved viewport width.

Both browser tests, 58 focused render tests, strict TypeScript for changed entries and `git diff --check` passed. The release owner still has the full build and read-only signed-in acceptance.

## Category controls

The [signed-in subject](knowledge-v2-signed-in-substo.md) had one category and correctly hid its filter. To check several categories, I used the [intercepted Chrome fixture](../../studio/tests/knowledge-subject-layout-browser.test.ts) with the actual CategoryChips and ReadingLevelProvider components. The two fictional categories had three and two takeaways. No external traffic or account was involved.

All six widths passed with both light and dark styling. Tab moved from All to the first category. Enter selected it, cleared the previous page number, and retained the Loans topic and reading level 2. Activating the selected category cleared the filter. With an unavailable category, Clear filter preserved level 3. The controls stayed within the viewport and Chrome reported no page errors. This verifies navigation and URL state in the fixture. The database category assertions and signed-in checks remain separate.
