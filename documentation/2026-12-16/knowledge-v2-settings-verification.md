# Knowledge settings verification

The local candidate starts from `a317abe4`. Knowledge settings use `/settings/knowledge` in Estio and Substo. Both the Settings menu and Knowledge home link there. Estio satellite hosts do not offer the route.

The shared page uses the existing Location review rules. Admins can add or remove a rule directly. Members and impersonating sessions see read-only rules. The save action checks the active Location and admin role before calling the existing rule service. Research models, search indexing, run limits, and subscription permissions link to their existing AI controls.

Subject settings retain the existing subject URL. The breadcrumb names the subject and identifies Subject settings as the current page. The Sources tab links to Accepted sources. Subject review rules and collection controls stay on the subject page.

## Local checks

- 82 focused tests pass. They cover both editions, settings navigation, role checks, stale Location, the subject heading, and the existing AI controls.
- Strict TypeScript passed for the changed entries and their imports. The full-project TypeScript run stopped before completion.
- Disposable Chrome checks passed at 360 × 800 and 1280 × 800. The fixture used the actual Knowledge home route and settings components with synthetic records, route stubs, and a session-local save stub. It covered empty and populated views, keyboard disclosure, focus return, save and error feedback, reload, and no horizontal overflow.
- The fixture made no database or provider requests. It did not exercise signed-in Next.js navigation or production persistence. The full build and signed-in checks remain for integration.
