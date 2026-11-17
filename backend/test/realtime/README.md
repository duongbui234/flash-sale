# Socket.IO integration with dedicated Redis

Run from the repository root on Linux with Docker, GNU `timeout`, Node 24 and
the installed pnpm workspace dependencies:

```sh
docker pull redis:7-alpine
pnpm --filter backend test:int:realtime
```

The command checks the runner contract first, then executes the integration once.
CI runs it in its own `realtime-integration` job and makes the Docker build depend
on that job. No PostgreSQL, application `.env`, AppModule, dev services or external
Redis endpoint are used. The existing PostgreSQL integration setup is not invoked.

Two separate minimal Nest processes load the current TypeScript FlashSaleGateway
and RedisIoAdapter. Real Socket.IO clients connect over WebSocket. The installed
frontend workspace supplies socket.io-client; no new dependency is needed.

Each run creates its own labeled Redis 7 Alpine container from the local image,
uses an OS-assigned loopback port and random test credentials, and disables Redis
persistence. Only that container may be removed during cleanup. The two workers
also bind OS-assigned loopback ports.
The owned container must pass `redis-cli ping` health checks within ten seconds
before clients connect, including on a cold CI startup.

The five sequential cases assert exact payloads and delivery counts:

| Case | Expected recipients |
| --- | --- |
| Remote-only checkout from A | Two buyer tabs on B; no buyer socket exists on A |
| Remote-only order result from A | Same two buyer tabs on B |
| Checkout from A with split tabs | All three buyer tabs on A and B, once each |
| Order result from B with split tabs | Same three buyer tabs, once each |
| Other-user checkout from B | Only that user's two tabs; zero buyer deliveries |

Each case observes another 300 ms after receiving the expected events to detect
duplicates and delivery to the wrong user. The total must be exactly 12 deliveries,
and Redis must still have zero data keys. A failed assertion aborts all remaining
cases. Readiness polling does not repeat scenario emissions.

The driver has a **120-second deadline** and exits 124 if it expires. A separate
GNU timeout **150-second watchdog** kills the driver process group, including both
workers. There are **no test retries** and client reconnection is disabled. The
shell EXIT trap then removes its own Redis container, including after failure or
watchdog termination. Cleanup commands each have a 10-second bound. Cleanup errors
fail an otherwise green run. CI's four-minute step timeout also bounds cleanup.

Each run prints a fresh artifact directory under
`.superpowers/evidence/socketio-redis-ci.*`. It contains `run.log`, worker logs,
`result.json`, `deliveries.jsonl`, room snapshots, Redis log, `cleanup.log`,
`exit-code.txt`, and `cleanup-exit-code.txt`. A passing run requires exit code 0,
cleanup exit code 0, and `result.json` with `pass: true` and five passing cases.
A watchdog kill may leave a partial result; a partial result is never a pass.
CI uploads the directory with `always()`, including hidden paths, for seven days.

The runner contract tests use fake commands to check one attempt, exact watchdog
invocation, exit-code propagation and owned-container cleanup on success, a failed
gate and a simulated watchdog exit. They do not wait 150 seconds.

This is functional integration coverage. It does not measure load, reconnect,
failover, browser UI, load balancers, Kubernetes, or notification preferences.
