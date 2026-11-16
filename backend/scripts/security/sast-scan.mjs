import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

function main() {
  const root = resolve(process.argv[2]);
  const files = [...new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean))];
  const findings = [];
  const rules = [
    ['aws-access-key', /AKIA[0-9A-Z]{16}/g],
    ['api-key', /api[_-]?key["']?\s*[:=]\s*["'][a-zA-Z0-9]{32,}/gi],
    ['github-token', /gh[po]_[a-zA-Z0-9]{36}/g],
    ['private-key', /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/g],
    ['jwt-secret', /jwt[_-]?secret["']?\s*[:=]\s*["'][^"']{16,}/gi],
  ];
  function add(file, text, index, rule) {
    findings.push(`${file}:${text.slice(0, index).split('\n').length}: ${rule}`);
  }
  function disposableCiDatabase(file, value) {
    if (file !== '.github/workflows/ci.yml') return false;
    const url = new URL(value);
    // Chỉ credential công khai của service container test, không bỏ qua cả file.
    return url.protocol === 'postgresql:' && url.username === 'postgres' && url.password === 'postgres'
      && url.hostname === 'localhost' && url.port === '5432' && url.pathname === '/flash_sale_test'
      && url.search === '?schema=public';
  }
  function isGlobalEval(node) {
    if (ts.isIdentifier(node)) return node.text === 'eval';
    if (ts.isPropertyAccessExpression(node)) return ts.isIdentifier(node.expression)
      && ['globalThis', 'global', 'window'].includes(node.expression.text) && node.name.text === 'eval';
    if (ts.isElementAccessExpression(node)) return ts.isIdentifier(node.expression)
      && ['globalThis', 'global', 'window'].includes(node.expression.text)
      && ts.isStringLiteral(node.argumentExpression) && node.argumentExpression.text === 'eval';
    return false;
  }
  for (const file of files) {
    if (!/\.(?:[cm]?jsx?|tsx?|json|ya?ml|pem|key)$/.test(file) || file === 'pnpm-lock.yaml') continue;
    const text = readFileSync(resolve(root, file), 'utf8');
    for (const [rule, regex] of rules) for (const match of text.matchAll(regex)) add(file, text, match.index, rule);
    for (const match of text.matchAll(/\b(?:postgres(?:ql)?|rediss?|amqps?):\/\/[^\s"'`]+/g)) {
      const url = new URL(match[0]);
      if (url.password && !disposableCiDatabase(file, match[0])) add(file, text, match.index, 'credential-url');
    }
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      function visit(node) {
        if (ts.isCallExpression(node) && isGlobalEval(node.expression)) add(file, text, node.getStart(source), 'javascript-eval');
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
  }
  if (findings.length) {
    // Không in nội dung match vì có thể chứa credential thật.
    console.error(findings.join('\n'));
    process.exitCode = 1;
  } else {
    console.log('SAST source scan passed');
  }

}
try {
  main();
} catch (error) {
  console.error(`SAST source scan failed (${error.name})`);
  process.exitCode = 1;
}
