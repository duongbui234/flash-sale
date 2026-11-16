const assert = require('node:assert/strict');
const test = require('node:test');

test('MinIO legacy query parser works with the patched URI decoder', () => {
  const path = require.resolve('query-string', { paths: [require.resolve('minio')] });
  const query = require(path);
  assert.equal(query.parse('object=a%20b.txt').object, 'a b.txt');
  assert.equal(query.stringify({ object: 'a b.txt' }), 'object=a%20b.txt');
});

test('patched Nodemailer retains the in-memory transport API', async () => {
  const transport = require('nodemailer').createTransport({ jsonTransport: true });
  const result = await transport.sendMail({ from: 'sender@example.invalid', to: 'receiver@example.invalid', subject: 'test', text: 'offline' });
  assert.equal(JSON.parse(result.message).text, 'offline');
  transport.close();
});
