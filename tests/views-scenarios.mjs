// node tests/views-scenarios.mjs --app <an app with Playwright>
// Checks tools/dis-views.mjs and the drawings of tools/dis-guide.mjs in a real browser, against a small server of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { guide } from '../tools/dis-guide.mjs';
import { page as viewsPage, verdicts, views } from '../tools/dis-views.mjs';

const app = process.argv[process.argv.indexOf('--app') + 1];
if (!process.argv.includes('--app') || !app) {
  console.error('Usage: node tests/views-scenarios.mjs --app <an app with Playwright>');
  process.exit(2);
}

const html = (style, body) => `<!doctype html><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><style>body{margin:0;font:1rem sans-serif;background:#fff;color:#222}p{margin:0;padding:12px}${style}</style>${body}`;
const PAGES = {
  // Every trap a clean screen can set: nothing here is a fault.
  '/fine': html(
    `.bar{display:flex;overflow-x:auto}.bar span{flex:0 0 300px}.dots{width:80px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.off{position:fixed;left:100%;top:0;width:200px}
     .sr{position:absolute;width:1px;height:1px;overflow:hidden}.under{color:#ddd}.cover{position:absolute;top:0;left:0;width:100%;height:44px;background:#fff}button:disabled{color:#ccc;background:#eee}`,
    `<div style="position:relative"><p class="under">Covered text</p><div class="cover"></div></div><div class="bar"><span>One</span><span>Two</span><span>Three</span></div><p class="dots">A long name with an ellipsis</p>
     <div class="off">Closed drawer</div><span class="sr">Only for screen readers</span><button disabled>Not now</button><p style="color:#ddd;visibility:hidden">Hidden</p>`
  ),
  '/bad': html(
    `:root{color-scheme:light dark}body{background:light-dark(#fff,#111);color:light-dark(#222,#eee)}.pale{color:light-dark(#595959,#444)}.row{display:flex}.row b{white-space:nowrap;padding:12px}.cut{height:14px;overflow:hidden;line-height:20px}`,
    `<div class="row"><b>Orders for today</b><b>Prepare the delivery</b></div><p class="pale">Pending</p><div class="cut">Cut in half</div>`
  ),
  // Dark from the start; the light theme is an attribute, not the system setting.
  '/dark-first': html(`html[data-theme=light] body{background:#fff;color:#bbb}html:not([data-theme=light]) body{background:#111;color:#eee}`, `<p>Words</p>`),
  // What a screen can hide: a list with its own scroll, content that takes its time, another screen, or nothing.
  '/shell': html('body{height:100vh;overflow:hidden;display:grid;grid-template-rows:auto 1fr}main{overflow:auto}.pale{color:#ccc}', `<p>Orders</p><main>${'<p>One more order</p>'.repeat(40)}<p class="pale">Not paid</p></main>`),
  '/slow': html('.pale{color:#ccc}', `<div id="list"></div><script>fetch('/data').then((r) => r.text()).then((t) => { list.innerHTML = '<p class="pale">' + t + '</p>'; })</script>`),
  '/empty': html('', `<script>throw new Error('orders is not defined')</script>`),
  '/moves': html('', `<p>One moment</p><script>setTimeout(() => location.replace('/px'), 60)</script>`),
  '/stream': html('', `<p>Live orders</p><script>fetch('/live')</script>`),
  '/sizes': html('p{color:#aaa}.big{font-size:30px}', '<p>Small</p><p class="big">Large</p>'),
  '/px': html(`p{font-size:14px}`, `<p>Fixed size</p>`),
  '/parts': html(`button{padding:8px 16px}`, `<div id="root"><button class="main">Save</button><button class="quiet">Cancel</button><button class="main">Save again</button></div>
    <script>for(const b of document.querySelectorAll('button'))b.__svelte_meta={loc:{file:'src/lib/components/Button.svelte'}};root.__svelte_meta={loc:{file:'src/A.svelte'}}</script>`),
};
const server = http.createServer((req, res) => {
  if (req.url === '/data') return setTimeout(() => res.end('Late order'), 1500);
  if (req.url === '/live') return res.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n');
  if (!PAGES[req.url]) return res.writeHead(404).end();
  res.setHeader('content-type', 'text/html;charset=utf-8');
  res.end(PAGES[req.url]);
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const base = `http://127.0.0.1:${server.address().port}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dis-views-'));
const look = (url) => views({ app, url: base + url, wait: 50 });

try {
  const fine = await look('/fine');
  assert.deepEqual(fine.faults.map((f) => `${f.kind} ${f.text}`), []);
  console.log('PASS  scrolling rows, ellipses, drawers, covered, hidden and disabled text are not faults');

  const { faults } = await look('/bad');
  const of = (kind, text) => faults.find((f) => f.kind === kind && f.text === text) ?? assert.fail(`${kind} ${text} in ${JSON.stringify(faults.map((f) => [f.kind, f.text, f.in]))}`);
  assert.ok(of('out', 'Prepare the delivery').in.includes('large'));
  assert.ok(!of('out', 'Prepare the delivery').in.includes('desktop'));
  assert.deepEqual(of('contrast', 'Pending').in, ['dark'], 'grey is readable on white and not on black');
  assert.equal(of('cut', 'Cut in half').in.length, 6);
  console.log('PASS  what goes off the screen, is cut or is hard to read is found, and only in the versions where it happens');

  const nothing = assert.rejects(look('/empty'), /shows no text.*orders is not defined/); // the slowest: it goes on beside the others
  const [shell, slow, sizes, moved, stream] = await Promise.all(['/shell', '/slow', '/sizes', '/moves', '/stream'].map(look));
  assert.ok(!stream.views.some((v) => v.notes.includes('loading')), 'a connection left open on purpose is not a slow screen');
  assert.deepEqual(shell.faults.map((f) => f.text), ['Not paid'], 'the end of a list that scrolls on its own');
  assert.deepEqual(slow.faults.map((f) => [f.text, f.in.length]), [['Late order', 6]]);
  assert.deepEqual(sizes.faults.map((f) => [f.text, f.count, f.limit]), [['Small', 2, 4.5]], 'one colour is one thing to fix, whatever the size');
  assert.match(viewsPage(moved, { lang: 'en', url: `${base}/moves` }), /The app went to \/px/);
  assert.match(verdicts(moved, `${base}/moves`).contrast, /seen on \/px/);
  assert.match(verdicts({ ...moved, views: moved.views.map((v) => ({ ...v, texts: 0 })) }, `${base}/px`).contrast, /^unverified/);
  await nothing;
  console.log('PASS  a list with its own scroll and a slow screen are seen whole, and what was not seen does not pass');

  const dark = await look('/dark-first');
  assert.equal(dark.views[1].id, 'light');
  assert.deepEqual(dark.faults.map((f) => [f.kind, f.in]), [['contrast', ['light']]]);
  assert.ok((await look('/px')).views[2].notes.includes('noGrow'));
  await assert.rejects(look('/missing'), /answers 404/);
  console.log('PASS  a theme turned on by an attribute is found, and text that cannot grow is noted');

  const own = path.join(dir, 'app');
  for (const [file, text] of [['src/lib/components/Button.svelte', '<button><slot /></button>'], ['src/A.svelte', '<Button>a</Button>'], ['src/B.svelte', '<Button>b</Button>']]) {
    fs.mkdirSync(path.dirname(path.join(own, file)), { recursive: true });
    fs.writeFileSync(path.join(own, file), text);
  }
  fs.symlinkSync(path.join(path.resolve(app), 'node_modules'), path.join(own, 'node_modules'), 'junction');
  const { drawing, html: page } = await guide({ app: own, lang: 'en', urls: [`${base}/parts`], wait: 50 });
  assert.equal(drawing.parts.get('Button').length, 2, 'one drawing for each look');
  assert.match(page, /<img alt="Button"/);
  console.log('PASS  the guide draws a shared component once for each look');
} finally {
  server.closeAllConnections();
  server.close();
  fs.rmSync(path.join(dir, 'app/node_modules'), { force: true }); // only the link: its target is the app under test
  fs.rmSync(dir, { recursive: true, force: true });
}
