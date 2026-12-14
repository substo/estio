# Knowledge Phase 3 routing and subscription permission

Migration: `20261219241000_knowledge_v2_route_permissions`.

## Verified on 14 December 2026

- `bash scripts/test-studio-ai-routing.sh` passed on disposable PostgreSQL 17.10 with pgvector. Live evaluation flags were off.
- The [route permission fixture](../../studio/tests/knowledge-route-permission-assertions.sql) exercised separate requester and subscription owner accounts. It covered default denial, grant, current membership, rejoining, cross-Location reads, old companions, provider order, and capacity fallback.
- The fixture rejected reads, renewal, failure, and completion after revocation. A fresh grant left the old lease invalid. An eligible retry used the changed order and kept the original requester. The fixture also exercised a requester-owned Ask AI claim and rejected paid-only paste and unattended synthesis routes.
- 135 targeted TypeScript, rendered UI, and runtime prompt tests passed. These included `routing.test.ts`, `knowledge-agent-admission.test.ts`, `crm-routing.test.ts`, `subscription-permission.test.ts`, `location-ai-settings.test.tsx`, `text-run.test.ts`, `knowledge-agent.test.ts`, `knowledge-curator-policy.test.ts`, `knowledge-analysis-route-policy.test.ts`, and `knowledge-screens.test.tsx`.
- TypeScript passed for the changed files and their imports. The whole-project check exhausted the Node heap.

## Integration boundaries

- Team permission applies to saved Knowledge paste leases. Other operations retain their requesting account, recorded authorizer, and source or device boundaries.
- The existing E5, transcription, voice, image, video, and realtime adapters keep their operation-specific controls. Estio-global calls keep their own configuration. Discovery and feature cards use the Research order on their selected Mac. A hosted synthesis attempt still uses the hosted candidates in its admitted route.
- Phase 3.2 owns recovery between execution targets. Phase 3.3 owns additional adapters. Phase 3.4 owns new usage and budget controls. Phases 3.5 and 3.6 own CLI and resource checks.
- Signed-in browser and physical Mac acceptance remain for the integrated phase gate. Verification used disposable data and simulated providers.
