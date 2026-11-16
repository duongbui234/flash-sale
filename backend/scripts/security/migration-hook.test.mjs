import assert from 'node:assert/strict';
import { copyFileSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
function fixture(t, lintExit = 0, historicalSql = 'CREATE TABLE users(id INT);') {
  const root = mkdtempSync(join(tmpdir(), 'migration-hook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['.husky', 'bin', 'backend/src', 'backend/prisma/migrations/old', 'backend/scripts/migration']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  copyFileSync(join(repo, '.husky/pre-commit'), join(root, '.husky/pre-commit'));
  const script = 'backend/scripts/migration/check-safe-migration.sh';
  // Hook kiểm tra executable trước khi gọi bash.
  writeFileSync(join(root, script), readFileSync(join(repo, script)), { mode: 0o755 });
  writeFileSync(join(root, 'bin/npx'), `#!/bin/sh\nexit ${lintExit}\n`, { mode: 0o755 });
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  git('init', '-q');
  writeFileSync(join(root, 'backend/prisma/migrations/old/migration.sql'), historicalSql);
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'baseline');
  return {
    stage(sql) {
      mkdirSync(join(root, 'backend/prisma/migrations/new'));
      writeFileSync(join(root, 'backend/prisma/migrations/new/migration.sql'), sql);
      git('add', 'backend/prisma/migrations/new');
    },
    run: () => spawnSync('bash', ['.husky/pre-commit'], {
      cwd: root, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH },
    }),
  };
}

test('a commit without migration changes does not recheck historical SQL', (t) => {
  const result = fixture(t, 0, 'CREATE INDEX old_index ON users(id);').run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
test('staged dangerous migration still fails the hook', (t) => {
  const f = fixture(t);
  f.stage('ALTER TABLE users DROP COLUMN name;');
  assert.notEqual(f.run().status, 0);
});
test('when migrations change the original full safety scan is retained', (t) => {
  const f = fixture(t, 0, 'CREATE INDEX old_index ON users(id);');
  f.stage('ALTER TABLE users ADD COLUMN nickname TEXT;');
  assert.notEqual(f.run().status, 0);
});

test('a lint-staged failure fails closed even without migration changes', (t) => {
  assert.equal(fixture(t, 2).run().status, 2);
});
