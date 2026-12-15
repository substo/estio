# Knowledge 2.16 search destination verification

Local checkpoint based on `383172f4`. Search results carry the effective Statement revision. Citation paging keeps that revision and the return address. The saved-evidence link checks that the same revision is still current.

- The three PostgreSQL search tests passed. They exercised the actual search and detail pages with synthetic data. Headline-only, bullet-only and full-text searches opened revision 4 while revision 5 remained scheduled. Expired and future-only Statements stayed out of current search.
- The member received 50 authorized citations on page one and one on page two. The private source and quote did not appear. Changing source access, topic visibility or code freshness changed the next read. The owner could still open restricted evidence. The checks also covered pending, rejected and historical reads, subject and topic links, and search results on page two.
- The focused screen, policy and presenter tests passed 84 of 84. The changed-module TypeScript check passed with `types/*.d.ts`. `git diff --check ae735daa` passed.
- [The Studio AI routing suite](../../scripts/test-studio-ai-routing.sh) exited 0 on disposable PostgreSQL 17.10 with pgvector 0.8.0. All 139 reported Node tests and the SQL assertions passed. The script's existing test-name filter and disabled live flags applied.

The UI evidence comes from server-rendered markup. Phone layout and keyboard interaction remain unverified.
