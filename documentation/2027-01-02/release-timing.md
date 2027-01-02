# Estio and Substo live deployment · 2 January 2027

The verified prebuilt release reached both public checks in **6 minutes 49 seconds**. The first cold build and interruption extended the full test to **40 minutes 23 seconds** from the start of the build log. A one-minute release remains out of reach on this path.

The clean canonical revision `77856be6c` includes [Studio voice readiness](voice-enhancement.md) and the incremental release workflow. The previous green slot ran `cffcc7161`. Production used the existing M1 and Hetzner host. No cloud builder or preview host participated.

## Timeline in UTC

| Event | Time | Evidence |
| --- | --- | --- |
| Build log opened | 14:39:58 | Includes the quiet-Mac wait |
| Release build | 14:41:02 to 15:05:50 | Cold, 1,487.4 seconds from the build timer |
| Request 12 stopped before upload | After compilation | 29,266,255,872 bytes free. The operator applied the 32,884,901,888-byte build estimate again after compilation. The artifact survived. |
| Request 13 started | 15:13:32 | Same build ID and source fingerprint. Mac disk alert recorded. |
| Upload to blue | 15:14:34 to 15:15:46 | 72 seconds, 1,541 files transferred, 10,938,439 bytes sent at the existing bandwidth limit |
| First dependency install and verification | 15:16:21 to 15:18:49 | 148 seconds including Prisma generation. This slot had no prior certificate. |
| Migration check complete | 15:19:02 | Migrate-only, 378 migrations found, none pending |
| Publication after soak | 15:20:18 | 406 seconds from deployment start |
| Estio and Substo verified | 15:20:21 | 409 seconds. Estio health and version plus the Substo sign-in page matched build `hxXD_Wo2uki6TbmM7fSbZ`. |
| Service phase complete | 15:20:48 | 436 seconds. PM2 and the release ledger passed. |
| Green retired | 15:20:50 | Only blue served traffic. |
| Both healthy samples complete | 15:27:04 | The keeper recorded acceptance at 15:27:21, 13 minutes 49 seconds after deploy start. |

The previous release sent 61,840,137 bytes. This upload sent 82.3% fewer bytes. The two releases had different source changes. The previous build log spanned 499.4 seconds. The first full webpack cache build regressed under swap pressure on the 8 GiB M1. The server compiler pack alone occupied 3.57 GB.

Mac free space changed from 29.25 GB to 29.23 GB during request 13. Cleanup removed no worktrees or compiler packs.

## Verification and follow-up

The guarded manifest matched the blue build. Both paired Mac profiles were fresh. Substo reported RE-USE installed and ready. Estio reported subscription-only access. The Studio worker passed readiness. Both domains redirected signed-out document requests for voice enhancement to their own sign-in pages. The local synthetic microphone test and three readiness cases passed. No signed-in production recording or paid processing ran.

The [recovery procedure](../release-workflow.md#incremental-deployment-and-recovery) covers memory pressure, interrupted transfers, dependency changes, rollback and public mismatches. The [disk policy](../mac-disk-pressure.md#mac-disk-alerts-during-a-release) keeps local alerts separate from server admission. A test reproduced the original disk reading and a second case below the Companion processing floor. Neither delayed the prebuilt path.

The follow-up limits release caching to the client on machines with up to 8 GiB of RAM. A disposable Next.js app used the project configuration and produced the changed page after a warm rebuild. Only the client pack remained. The small test took 2.4 seconds cold and 1.9 seconds warm. It cannot predict a full Estio build. Measure that on the next source release. Measure dependency reuse when returning to a certified slot with unchanged inputs.
