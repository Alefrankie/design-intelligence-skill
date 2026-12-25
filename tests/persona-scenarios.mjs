// node tests/persona-scenarios.mjs --app <an app with Playwright>
// Checks tools/dis-persona.mjs in a real browser, against a small server of its own on this machine.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { simulation } from '../tools/dis-persona.mjs';

const app = process.argv[process.argv.indexOf('--app') + 1];
if (!process.argv.includes('--app') || !app) {
  console.error('Usage: node tests/persona-scenarios.mjs --app <an app with Playwright>');
  process.exit(2);
}

const page = (body) => `<!doctype html><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><style>body{margin:0}</style>${body}`;
const server = http.createServer((req, res) => {
  if (req.url === '/code.js') return res.end(' '.repeat(300_000));
  if (req.url === '/leave') return res.writeHead(302, { location: 'http://outside.invalid/' }).end();
  res.setHeader('content-type', 'text/html');
  res.end(page(`<p>Hi</p><a href="https://example.com/">Out</a> <a href="/two">Two</a>
    <button style="visibility:hidden">No</button><button style="position:absolute;left:-500px">No</button><script src="/code.js"></script>`));
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const base = `http://127.0.0.1:${server.address().port}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dis-persona-'));

try {
  const { persona, sheet } = simulation({ app, base, dir });
  const size = (p) => p.page.evaluate(() => getComputedStyle(document.querySelector('p')).fontSize);

  const visits = await Promise.all([
    (async () => {
      const p = await persona('fast', { settle: 50 });
      const ms = await p.go('/');
      assert.equal((await p.measure()).controlsInView, 2, 'hidden and off-screen controls do not count');
      await assert.rejects(p.go('https://example.com/'), /not part of the local test instance/);
      await p.page.getByText('Out').click();
      await p.page.waitForTimeout(300);
      await p.page.evaluate(() => fetch('https://example.invalid/post', { method: 'POST', mode: 'no-cors' }).catch(() => {}));
      await p.go('/leave').catch(() => {}); // the address does not exist: only the attempt matters
      const problems = await p.done();
      assert.ok(problems.some((x) => x === 'blocked, outside the test app: https://example.com/'), problems.join('\n'));
      assert.ok(problems.some((x) => x === 'sent outside the test app: POST https://example.invalid/post'), problems.join('\n'));
      assert.ok(problems.some((x) => x === 'redirected outside the test app: http://outside.invalid/'), problems.join('\n'));
      return ms;
    })(),
    (async () => {
      const p = await persona('slow', { settle: 50, slow: true });
      const ms = await p.go('/');
      await p.done();
      return ms;
    })(),
    (async () => {
      const p = await persona('large', { settle: 50, largeText: true });
      await p.go('/');
      assert.equal(await size(p), '32px');
      await p.page.getByText('Two').click();
      await p.page.waitForURL('**/two');
      await p.page.waitForTimeout(200);
      assert.equal(await size(p), '32px', 'the next page keeps the large text');
      const shot = await p.snap('two');
      assert.deepEqual(await p.done(), []);
      assert.ok(fs.existsSync(await sheet('all', [shot])));
    })(),
  ]);
  assert.ok(visits[1] > 1500 && visits[1] > visits[0], `300 kB take ${visits[1]} ms on a slow connection, ${visits[0]} ms on a fast one`);
  console.log(`PASS  a person stays on this machine, keeps large text between pages and can have a slow connection (${visits[0]} ms, slow ${visits[1]} ms)`);
} finally {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
