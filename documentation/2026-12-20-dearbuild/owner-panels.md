# DearBuild owner panels

Home shows saved proposals, results to review and blockers. Open a row to inspect the expected outcome, acceptance criteria and saved work story. The Work board also shows queued work, recorded progress and recent results. Each board group shows up to 16 recent items. Home shows up to four items in each of its two groups.

The edition filter uses the job's linked records. Work without links stays visible as project work. All editions shows work that has links across editions. A selected edition shows linked work only when every link belongs to the project and applies to that edition.

Playbook shows current approved decisions and goals. It verifies the complete journal for each included scope before showing guidance. It displays the current saved agent instructions or their shipped defaults. Reported repository guidance lists the recorded paths. The original comments, raw reports and previous instructions stay within their existing source views.

Settings shows the stored project, editions and repository. The confirmed record count follows the selected edition. Open **App architecture** to check the source map for the current build. Opening Settings alone does not fetch the map.

Expand **Build worker and queue** for the saved worker contact and inventory. Ask AI uses a separate relay. A saved queue switch can be enabled while worker claims are off in lookup mode. Daily review and Autopilot show their stored settings. Pilot setup availability follows its separate opt-in.

`GET /api/build/owner-panels?view=home|work|playbook|settings` accepts an optional `app=estio|substo`. It requires an active Estio platform administrator session and pilot owner membership. The authority check runs before and after the read. The query runs in a read-only database transaction. A 401 or 403 removes the whole private workspace, even if the request started on an earlier panel.

## Local verification

- Contract checks reject unexpected fields, wrong edition and view, and invalid work statuses.
- Disposable PostgreSQL 17 checks used the actual handler with simulated Clerk context. They covered owner and host checks, concurrent revocation, edition filtering, and ledger preservation.
- Chrome fixtures checked the panel components at 390 × 844 and 1440 × 844. They covered keyboard disclosure, empty and populated panels, retry and late denial. Signed-in production acceptance remains open.
