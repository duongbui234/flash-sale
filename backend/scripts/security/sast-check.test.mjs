import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const source = dirname(fileURLToPath(import.meta.url));
const backend = resolve(source, '../..');
function run(t, files, auditExit = 0) {
  const root = mkdtempSync(join(tmpdir(), 'sast-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'backend/src'), { recursive: true });
  mkdirSync(join(root, 'backend/scripts/security'), { recursive: true });
  cpSync(source, join(root, 'backend/scripts/security'), { recursive: true });
  symlinkSync(join(backend, 'node_modules'), join(root, 'backend/node_modules'), 'dir');
  mkdirSync(join(root, 'bin'));
  writeFileSync(join(root, 'bin/pnpm'), `#!/bin/sh\necho 'Audit fixture result'\nexit ${auditExit}\n`, { mode: 0o755 });
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  }
  spawnSync('git', ['init', '-q'], { cwd: root });
  return spawnSync('bash', [join(root, 'backend/scripts/security/sast-check.sh')], {
    cwd: root, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH },
  });
}

test('Redis Lua eval is not JavaScript eval', (t) => {
  const r = run(t, { 'backend/src/safe.ts': 'client.eval(lua, 1, key);' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /eval\(\) usage/);
});
test('JavaScript eval fails the gate', (t) => {
  const r = run(t, { 'backend/src/unsafe.ts': 'eval(input);' });
  assert.notEqual(r.status, 0, r.stdout);
});
test('private key header fails the gate', (t) => {
  const header = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  assert.notEqual(run(t, { 'backend/src/key.ts': `const key = ${JSON.stringify(header)};` }).status, 0);
});
test('an audit command error fails closed', (t) => {
  assert.notEqual(run(t, { 'backend/src/safe.ts': 'export {};' }, 2).status, 0);
});
test('credential findings do not print credentials', (t) => {
  const credential = ['postgresql:', '//person:never-print-this-value@remote.invalid/production'].join('');
  const r = run(t, { 'backend/src/leak.ts': `const url = ${JSON.stringify(credential)};` });
  assert.notEqual(r.status, 0);
  assert.ok(!(r.stdout + r.stderr).includes('never-print-this-value'));
});
test('only the exact disposable CI database fixture is allowed', (t) => {
  const fixture = ['postgresql:', '//postgres:postgres@localhost:5432/flash_sale_test?schema=public'].join('');
  assert.equal(run(t, { '.github/workflows/ci.yml': `DATABASE_URL: ${fixture}` }).status, 0);
  const altered = fixture.replace('postgres@', 'changed-password@');
  assert.notEqual(run(t, { '.github/workflows/ci.yml': `DATABASE_URL: ${altered}` }).status, 0);
});
