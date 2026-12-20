# Owner lookup through Caddy and Next

20 December 2026. Local API rehearsal on base `6f3e10c0`. Keep [lookup](owner-lookup.md) disabled.

## Reproduce

Use the Mac arm64 [Caddy 2.10.2 archive and checksum](filing-proxy.md#local-verification). Verify the SHA-256 before extraction. Set `CADDY_BIN` to the absolute path of the temporary executable. Stage the test files first. The [runner](../../tests/dearbuild-review-runtime/run.py) archives the index and checks private Prisma copies before generation.

```zsh
python3 scripts/local-heavy-work.py status
python3 scripts/local-heavy-work.py run build nice -n 18 python3 tests/dearbuild-review-runtime/run.py --lookup
```

Require exit zero, a successful focused strict TypeScript check and zero skips. The [test](../../tests/dearbuild-review-runtime/lookup.test.ts) skips occupied slots. Leave other listeners alone. Repeat with `--guidance` and then without arguments for the existing routing checks when both slots are free.

## Evidence and limits

The fixture builds five API routes and the middleware. It runs `next start` with `PORT` set to 3001 or 3002. The offline preload restricts the socket bind to IPv4 loopback. Next receives no hostname option. TLS Caddy uses the repository's Estio matcher. Synthetic Clerk supplies ordinary continuation and an identical rewrite. The serving login uses a disposable PostgreSQL 17 socket.

- The exact GET excludes unconfirmed records and workspace data. **Add source** and the typed link resolve to **Import video**. Both editions retain their direct history. Overview and both previews pair Estio decision 4 and Substo decision 2 with their own feedback 1. The pending edit stays out of guidance.
- With conflicting switches, commands, identity changes, memory writes and filing return 403. Sign-out, impersonation and loss of either required role deny reads. Errors contain only the expected message. The root API returns `no-store`. Product and filing routes return `private, no-store`. No response redirects or sets cookies.
- The eligible conversation stays open. The compared records, including messages, jobs, approvals, controls, memory, Review and routing receipts, stay unchanged across requests.

Focused strict TypeScript passed. Staged tree `ed105a79` passed 13 lookup tests. Tree `a4822c59` passed 5 guidance and 16 Review routing tests before the final lookup-only test additions. Counts include parent tests. No failures or skips occurred. Prisma 6.19.2 retained its existing required-field `SetNull` warning.

This check excludes the owner UI, actual Clerk cookies, live forwarding and grants, workers, a full application build and deployment.

## Combined verification

On 20 December, the integrated commit `d6023107` passed the full local fixture runner with `--all`. Focused strict TypeScript passed. All 191 tests passed with zero skips.

| Check | Passed |
| --- | ---: |
| Owner lookup on both slots | 13 |
| Private guidance routes | 5 |
| Review routing and Caddy rules | 16 |
| Offline Chrome Library Review on ports 3001 and 3002 | 28 |
| Release evidence, authorization, launch, admission and note storage | 129 |

The lookup tests used the question “Improve how we add videos.” They checked explicit selection and advisory search. Both returned the approved rule and paired citations for each edition. The fixture lacked complete evidence for open work. Its preview correctly left that status unknown.

Chrome tested the separate Library Review flow. The [first owner trial](../dearbuild-implementation-plan.md#first-owner-trial) still requires a browser check of the lookup interface against the restored records. No shared service or live account took part.
