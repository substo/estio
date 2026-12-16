# Knowledge settings and Library unlink

The local merge retains parents `1cc370b6` and `7815b4a8`. Subject settings retain the named heading, Form styles and Accepted sources anchor. Estio and Substo share the general Knowledge settings page. Location admins can edit review rules. Members and impersonating sessions have read-only access.

The reader fixture includes a previously revoked video destination, a legacy import row and an enabled subject registration. The Library and Accepted sources omit that destination, and the subject source count excludes it. Unlink keeps the Library item, saved Knowledge and citations. A fresh picker confirmation can link the video again. Replays of the old confirmation or an old Unlink dialog cannot restore or revoke the new link. Admins can still relink detached non-video items from the collapsed list below Accepted sources.

Video takeaways use the selected saved text, including the full saved transcript when selected. The summary and slide text are outside this extraction. Takeaways stay on the Library item. Add to Knowledge compares saved transcript and slide text with shared Knowledge.

## Verification

- 97 focused tests passed. Strict TypeScript passed for 37 changed entries and their imports.
- Chrome checked the Library, Subject settings and general settings components at 1280 × 800 and 360 × 667. It covered keyboard use, focus return, stale previews, retry and allowance renewal, picker confirmation, retained results, takeaway evidence choices, admin editing and member access. The subject layout fixture also passed at its six widths and restored repeated citation focus on desktop and phone.
- Disposable PostgreSQL 17 applied migration `20261219284000_knowledge_library_unlink` in one transaction on the preceding schema. The upgrade fixture preserved an earlier subject detachment. SQL and reader checks covered the old revoked link, cancelled queued and leased jobs, saved citations, permissions, replay and fresh confirmation. The cluster used 16 MB of shared buffers and synthetic data. Live provider flags were off.
- The migration needs a table lock to add the confirmation column. The backfill can stop on a busy comparison lock. The transaction then leaves the old schema and data in place. The browser fixtures use stubbed commands. Full build, signed-in acceptance and release gates remain with the coordinator.
