const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

for (const { status, cleanupError = false, wrongOwner = false, expected = status } of [
  { status: 0 }, { status: 23 }, { status: 137 },
  { status: 0, cleanupError: true, expected: 1 },
  { status: 0, wrongOwner: true, expected: 1 },
]) {
  test(`wrapper exit=${status} cleanupError=${cleanupError} wrongOwner=${wrongOwner}`, (t) => {
    const fixture = mkdtempSync(path.join(tmpdir(), 'realtime-runner-'));
    t.after(() => rmSync(fixture, { recursive: true, force: true }));
    const scripts = path.join(fixture, 'backend/test/realtime');
    const bin = path.join(fixture, 'bin');
    mkdirSync(scripts, { recursive: true });
    mkdirSync(bin);
    writeFileSync(path.join(scripts, 'run.sh'), readFileSync(path.join(__dirname, 'run.sh')));
    const trace = path.join(fixture, 'trace');
    for (const [name, body] of Object.entries({
      node: 'printf "node\\n" >> "$TRACE"\nexit "$FIXTURE_EXIT"',
      timeout: 'printf "timeout %s\\n" "$*" >> "$TRACE"\nif [[ "$1" == "--signal=KILL" ]]; then\n  shift 2\n  if [[ "$FIXTURE_EXIT" == 137 ]]; then exit 137; fi\nelse\n  shift\nfi\nexec "$@"',
      docker: 'printf "docker %s\\n" "$*" >> "$TRACE"\ncase "$1" in\n  inspect) if [[ "$WRONG_OWNER" == true ]]; then echo unrelated; else printf "%s\\n" "${@: -1}"; fi;;\n  logs) printf "fixture Redis log\\n";;\n  rm) if [[ "$CLEANUP_ERROR" == true ]]; then exit 1; fi;;\n  *) exit 99;;\nesac',
    })) {
      writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\nset -eu\n${body}\n`, { mode: 0o755 });
    }
    const run = spawnSync('bash', [path.join(scripts, 'run.sh')], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TRACE: trace, FIXTURE_EXIT: String(status), CLEANUP_ERROR: String(cleanupError), WRONG_OWNER: String(wrongOwner) },
      encoding: 'utf8', timeout: 10000,
    });
    assert.equal(run.status, expected, run.stderr);
    const calls = readFileSync(trace, 'utf8').trim().split('\n');
    assert.equal(calls.filter((line) => line.startsWith('timeout --signal=KILL 150s node ')).length, 1);
    assert.equal(calls.filter((line) => line === 'node').length, status === 137 ? 0 : 1);
    const removals = calls.filter((line) => line.startsWith('docker rm --force '));
    assert.equal(removals.length, wrongOwner ? 0 : 1);
    if (!wrongOwner) assert.match(removals[0], /^docker rm --force flash-sale-realtime-socketio-redis-ci\.[\w]+$/);
  });
}
