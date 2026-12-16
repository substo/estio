# Estio local heavy work gate

Run `python3 scripts/local-heavy-work.py status` from an Estio checkout that includes the gate. The command shows the task, PID, elapsed time and checkout. Run `npm run typecheck` for the guarded full TypeScript check.

On macOS, the full web build, full typecheck and owned deploy share a private lock for the current user. The deploy takes it before local preflight and the server lease. It keeps its original PID. The embedded build checks for a live deploy ancestor that owns the gate in the same checkout. The native editor is a separate application. The repository has one full Estio web build command.

## Offline verification

| Check | Result |
| --- | --- |
| `python3 -B scripts/local-heavy-work.test.py -v` | 8 passed. Tests covered contention across checkouts, status, exit codes, cancellation with a surviving child, legacy detection, and the nested build. |
| `python3 -B scripts/deploy-wait-quiet.test.py` | 5 passed. |
| `python3 -B scripts/deploy-lease-client.test.py` | 15 passed on a serial rerun. The first run failed one heartbeat timing test while other focused tests ran. |
| `python3 -B scripts/deploy-server-guard.test.py` | 11 passed. |
| `node --test scripts/deploy-build-fingerprint.test.cjs scripts/ops/deploy-studio-env.test.mjs` | 4 passed. |
| Bash syntax, package JSON and Git whitespace checks | Passed. |

The tests used private scratch locks, subprocess fixtures and simulated legacy inventory. No live process inventory, full build, full typecheck, deploy, network call or database operation ran. Legacy detection checks common invocations at startup and can miss unusual commands or commands started after that check. Child processes retain the gate while they hold the inherited descriptor.
