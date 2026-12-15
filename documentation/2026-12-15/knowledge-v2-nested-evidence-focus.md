# Knowledge 2.7 nested evidence focus

The disposable Chrome fixture reproduced the defect on base `4bc1ff56` at 1280 × 800 and 360 × 800. Selecting Loans in the rail opened Services with `?topic=loans`. Three links named **Open saved evidence 2** opened the same saved revision. Back restored the remembered opener, then the nested topic effect moved focus to `knowledge-section-loans`.

The subject outline now restores a visible opener before applying its default topic and Review focus. At both widths, Back restored each of the three exact links. Rail navigation, direct entry and a missing opener still focused and scrolled to Loans. Review focused the proposal on entry, restored its evidence link on Back, and focused the Services heading on close.

The [browser fixture](../../studio/tests/knowledge-subject-layout-browser.test.ts) used synthetic data and intercepted all requests. The subject layout and Review toolbar browser tests also passed. All 69 focused render and policy tests, strict TypeScript for the three changed entries and their imports, and `git diff --check` passed. Signed-in acceptance remains with the release coordinator.

## Coordinator check

I inspected the selection effect and the shared evidence opener on `f557d4e8`. A successful return takes precedence over section navigation. An absent opener still allows direct topic focus. The helper leaves an opener outside the outline available for the chat panel.

I ran a temporary copy of the nested Chrome test with dark styling, normal motion, and mobile widths of 390 and 430 pixels. The fixture intercepted all traffic. I waited two animation frames after focus restoration and checked that the document width matched each viewport. Both widths passed the three repeated-link cases, the missing opener, Review evidence and Close review. The live build still uses the previous behavior.
