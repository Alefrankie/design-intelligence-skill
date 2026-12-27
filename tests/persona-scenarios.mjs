// node tests/persona-scenarios.mjs --app <an app with Playwright>
// Checks tools/dis-persona.mjs and tools/dis-people.mjs in a real browser, against a small server of its own on this machine.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
  if (req.url === '/px') return res.end(page('<p style="font-size:14px">This text never grows</p><b style="font-size:1rem">Hi</b>'));
  if (req.url === '/panel') return res.end(page('<main style="height:100vh;overflow:auto"><div style="height:400vh;width:200vw">x</div><h2 style="margin:0;height:20px">Total</h2></main>'));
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

  const reader = await persona('reader', { settle: 50, largeText: true });
  await reader.go('/px');
  await reader.page.evaluate(() => document.body.append('More text that grows, so the share changes'));
  await reader.snap('px');
  await reader.go('/panel');
  await reader.page.evaluate(() => document.querySelector('main').scrollTo(0, 500));
  const { screens, overflowsSideways, target } = await reader.measure('h2');
  assert.deepEqual([screens > 4, overflowsSideways, target.screensDown], [true, true, 4], 'a page that scrolls inside a panel is measured whole');
  await reader.page.context().browser().close();
  const seen = await reader.done();
  assert.match(seen[1], /large text: \d+% of the text on \/px stays the same size/);
  assert.match(seen[0], /the browser closed before the visit ended/);
  assert.equal(seen.length, 2, 'one line for each screen');
  assert.deepEqual(await reader.done(), seen, 'asking twice is harmless');
  console.log('PASS  text that ignores the large size is reported, inner panels are measured and a closed browser does not stop the run');

  // Someone unsatisfied: fails, is fixed, repeats the visit in fewer taps, and leaves.
  const own = path.join(dir, 'app');
  const people = path.join(own, '.design-intelligence/people');
  fs.mkdirSync(people, { recursive: true });
  fs.symlinkSync(path.join(path.resolve(app), 'node_modules'), path.join(own, 'node_modules'), 'junction');
  const tool = fileURLToPath(new URL('../tools/dis-people.mjs', import.meta.url));
  const run = (...args) =>
    new Promise((done) => {
      const child = spawn(process.execPath, [tool, '--app', own, ...args]);
      let text = '';
      child.stdout.on('data', (d) => (text += d));
      child.stderr.on('data', (d) => (text += d));
      child.on('close', (code) => done({ code, text }));
    });
  const steps = (wanted, taps) => fs.writeFileSync(path.join(people, 'pedro.mjs'), `export default { who: 'Pedro, 34', goal: 'See page two', left: 'He could not find it', settle: 50,
    async visit(p) { await p.go('/'); await p.page.getByText('${wanted}').click({ timeout: 500 }); await p.snap('two'); return { taps: ${taps} }; } };`);
  steps('Three', 1);
  const failed = await run('visit', '--base', base);
  assert.equal(failed.code, 1, failed.text);
  assert.match(failed.text, /did not reach the goal/);
  steps('Two', 3);
  assert.equal((await run('visit', 'pedro', '--base', base)).code, 0);
  steps('Two', 1);
  assert.match((await run('happy', 'pedro')).text, /changed after they last made it/);
  const again = await run('visit', 'pedro', '--base', base);
  assert.match(again.text, /reached the goal\n {2}taps 3 → 1 \(better\)/);
  const shots = again.text.match(/screenshots: (.+)/)[1];
  assert.ok(fs.readdirSync(shots).some((f) => f.endsWith('two.png')));
  assert.match((await run('happy', 'pedro')).text, /someone new takes their place/);
  assert.ok(!fs.existsSync(people) && !fs.existsSync(shots), 'nothing is left of someone satisfied');
  console.log('PASS  someone unsatisfied repeats the visit after the fix, is compared with the first one and leaves nothing behind');
} finally {
  server.close();
  fs.rmSync(path.join(dir, 'app/node_modules'), { force: true }); // only the link: its target is the app under test
  fs.rmSync(dir, { recursive: true, force: true });
}
