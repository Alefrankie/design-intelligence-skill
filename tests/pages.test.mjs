// node --test tests/
// The commands that write a page for the user: palette, options, guide and trend, and the measuring of dis-views.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { withTokens } from '../tools/dis-palette.mjs';
import { hexOf, parseColour } from '../tools/dis-tokens.mjs';
import { encodePng } from '../tools/dis-compare.mjs';
import { contrast, legibility } from '../tools/dis-views.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temporary = [];
test.after(() => temporary.forEach((p) => fs.rmSync(p, { recursive: true, force: true })));

/** A throwaway app with these files: { path: text }. */
function app(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dis-pages-'));
  temporary.push(dir);
  write(dir, files);
  return dir;
}
function write(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
// The pages of an app DIS does not know go to the temporary folder: this run has its own, removed at the end.
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dis-pages-'));
temporary.push(TEMP);
const run = (tool, ...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', `${tool}.mjs`), ...args], { encoding: 'utf8', env: { ...process.env, HOME: TEMP, USERPROFILE: TEMP, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', TEMP, TMP: TEMP, TMPDIR: TEMP } });
const written = (r, what) => r.stdout.match(new RegExp(`^${what}: (.+)$`, 'm'))?.[1] ?? assert.fail(r.stdout + r.stderr);

/** Makes the plan of an app, keeps the groups `choose` says and applies it. */
function palette(dir, choose, ...more) {
  const file = written(run('dis-palette', '--app', dir), 'plan');
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  choose(plan.groups);
  fs.writeFileSync(file, JSON.stringify(plan));
  return { plan, result: run('dis-palette', '--app', dir, '--apply', file, ...more) };
}

test('palette: similar colours are joined, tints of another hue are not, and nothing changes by itself', () => {
  const css = ':root {\n  --accent: #2f5d46;\n}\n.a { color: #686b61; }\n.b { color: #6b6e64; }\n.c { color: #686b61; }\n.d { background: #fbfaf7; }\n.e { background: #fdeeec; }\n';
  const dir = app({ 'src/app.css': css });
  const r = run('dis-palette', '--app', dir, '--lang', 'es');
  const { groups } = JSON.parse(fs.readFileSync(written(r, 'plan'), 'utf8'));
  assert.deepEqual(groups.map((g) => [g.name, g.colours.map((c) => c.value)]), [['--text-1', ['#686b61', '#6b6e64']], ['--background-1', ['#fbfaf7']], ['--background-2', ['#fdeeec']]]);
  assert.ok(groups.every((g) => g.keep === false));
  assert.equal(read(dir, 'src/app.css'), css);
  assert.match(fs.readFileSync(written(r, 'page'), 'utf8'), /La app tiene 4 colores escritos a mano, usados 5 veces/);
  assert.match(fs.readFileSync(written(r, 'page'), 'utf8'), /<\/i>b <code>#6b6e64<\/code> <span class="soft">×1<\/span>/, 'the value of each colour is there to read, not only under the mouse');
  assert.match(run('dis-palette', '--app', dir, '--apply', written(r, 'plan')).stderr, /keeps no group/);
});

test('palette: replaces only where a token works, and says what is left', () => {
  const dir = app({
    'src/app.css': '@import "x.css";\n.a { color: #686b61; }\n',
    'src/A.svelte': '<p class="text-[#686b61] hover:text-[#686b61] dark:text-[#686b61]" style="color: #686b61">x</p>\n<style>\n  .x { border: 1px solid #686b61; }\n  :global(.dark) .x { color: #686b61; }\n</style>\n',
    'src/B.tsx': 'export const B = () => <p className="bg-[#686b61]/50" style={{ color: "#686b61" }}><Chart colour="#686b61" /></p>;\n',
    'src/c.scss': '.c { color: darken(#686b61, 5%); }\n',
    'src/emails/hi.tsx': 'export const M = () => <p style={{ color: "#686b61" }} />;\n',
  });
  const { result } = palette(dir, (g) => Object.assign(g[0], { keep: true, name: '--ink-soft' }));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(dir, 'src/app.css'), '@import "x.css";\n\n:root {\n  --ink-soft: #686b61;\n}\n\n.a { color: var(--ink-soft); }\n');
  assert.equal(read(dir, 'src/A.svelte'), '<p class="text-[color:var(--ink-soft)] hover:text-[color:var(--ink-soft)] dark:text-[#686b61]" style="color: var(--ink-soft)">x</p>\n<style>\n  .x { border: 1px solid var(--ink-soft); }\n  :global(.dark) .x { color: #686b61; }\n</style>\n');
  assert.equal(read(dir, 'src/B.tsx'), 'export const B = () => <p className="bg-[#686b61]/50" style={{ color: "var(--ink-soft)" }}><Chart colour="#686b61" /></p>;\n');
  assert.match(read(dir, 'src/c.scss'), /darken\(#686b61/);
  assert.match(read(dir, 'src/emails/hi.tsx'), /"#686b61"/);
  assert.equal(result.stdout.match(/^by hand: /gm).length, 4);
});

test('palette: a dark theme written over the class names goes into the new tokens', () => {
  const dir = app({
    'src/app.css': ':root {\n  --x: 1px;\n}\n',
    'src/dark.css': "html[data-theme='dark'] .bg-\\[\\#e8e5dc\\] { background-color: #2c3037; }\nhtml[data-theme='dark'] .border-\\[\\#e8e5dc\\] { border-color: #444a55; }\n.text-\\[\\#123456\\] { font-weight: 700; }\n",
    'src/A.svelte': '<p class="bg-[#e8e5dc] border-[#e8e5dc] text-[#123456]">x</p>\n',
  });
  const { plan, result } = palette(dir, (g) => g.forEach((x) => (x.keep = true)));
  assert.deepEqual(plan.groups.map((g) => [g.name, g.dark]), [['--text-1', undefined], ['--background-1', '#2c3037'], ['--border-1', '#444a55']]);
  assert.equal(read(dir, 'src/A.svelte'), '<p class="bg-[color:var(--background-1)] border-[color:var(--border-1)] text-[#123456]">x</p>\n');
  assert.match(read(dir, 'src/app.css'), /html\[data-theme='dark'\] \{\n {2}--background-1: #2c3037;\n {2}--border-1: #444a55;\n\}\n$/);
  assert.match(result.stdout, /by hand: src\/A\.svelte:1 {2}#123456/);
});

test('palette: refuses a name that is taken by another colour and a colour in two groups; --dry-run writes nothing', () => {
  const files = { 'src/app.css': ':root { --ink: #ff0000; }\n.a { color: #686b61; }\n.b { background: #123456; }\n' };
  assert.match(palette(app(files), (g) => Object.assign(g[0], { keep: true, name: '--ink' })).result.stderr, /--ink already exists with another value/);
  assert.match(palette(app(files), (g) => (g.forEach((x) => (x.keep = true)), g[1].colours.push(g[0].colours[0]))).result.stderr, /leave it in one/);
  const dir = app(files);
  assert.match(palette(dir, (g) => (g[0].keep = true), '--dry-run').result.stdout, /would replace 1 colour/);
  assert.equal(read(dir, 'src/app.css'), files['src/app.css']);
});

test('palette: an app without web styles is not called tidy', () => {
  const r = run('dis-palette', '--app', app({ 'src/main.rs': 'fn main() {}\n' }));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /reads the styles of web apps, and there are none/);
});

test('palette: new tokens keep the indentation and the line endings of the stylesheet', () => {
  assert.equal(withTokens('.dark { :root { } }\r\n:root {\r\n\t--a: 1;\r\n}\r\n', [['--b', '#fff']]), '.dark { :root { } }\r\n:root {\r\n\t--b: #fff;\r\n\t--a: 1;\r\n}\r\n');
});

const OPTIONS = {
  question: 'Where does the notice go?', recommend: 'B', why: 'It needs no reading.',
  options: [
    { title: 'On top', good: 'Seen first', bad: 'Pushes the list.', html: '<p style="color:var(--accent)" onclick="alert(1)">One</p><script>alert(1)</script>' },
    { title: 'In the list', good: 'In its place.', bad: 'Quiet.', html: 'b.html' },
  ],
};

test('options: draws each one with the tokens of the app, without running anything', () => {
  const dir = app({ 'src/app.css': ':root { --accent: #2f5d46; }\n.dark { --accent: #9bd6a5; }\n', 'o/options.json': JSON.stringify(OPTIONS), 'o/b.html': '<b>Two</b>' });
  const html = fs.readFileSync(written(run('dis-options', path.join(dir, 'o/options.json'), '--app', dir, '--lang', 'en'), 'page'), 'utf8');
  assert.match(html, /--accent:#2f5d46;/);
  assert.match(html, /I recommend B\. It needs no reading\./);
  assert.match(html, /<b>Two<\/b>/);
  assert.doesNotMatch(html, /alert\(1\)/);
});

test('options: one without its cost, a missing file or no recommendation stops', () => {
  const stops = (change, why) => {
    const spec = structuredClone(OPTIONS);
    change(spec);
    const dir = app({ 'options.json': JSON.stringify(spec) });
    const r = run('dis-options', path.join(dir, 'options.json'), '--app', dir);
    assert.equal(r.status, 2);
    assert.match(r.stderr, why);
  };
  stops((s) => delete s.options[0].bad, /option A has no "bad"/);
  stops(() => {}, /option B: there is no file/);
  stops((s) => delete s.why, /"recommend" \(a letter\) and "why"/);
  stops((s) => (s.options[1].html = s.options[0].html), /drawn the same/);
});

test('options: the choice is kept once under the screen decisions, and nothing else changes', () => {
  const before = '---\r\ndecision: x\r\naccepted: 2026-01-01\r\n---\r\n# D\r\n\r\n## Screen decisions\r\n\r\n- Older one.\r\n\r\n## Notes\r\n\r\nKeep me.\r\n';
  const dir = app({ 'o.json': JSON.stringify(OPTIONS), 'b.html': 'x', '.design-intelligence/direction.md': before });
  const choose = (...a) => run('dis-options', path.join(dir, 'o.json'), '--app', dir, '--lang', 'en', '--choose', ...a);
  assert.equal(choose('a').status, 0);
  assert.equal(choose('B', '--because', 'it is calmer.').status, 0);
  const now = read(dir, '.design-intelligence/direction.md');
  assert.match(now, /- Older one\.\r\n- \*\*Where does the notice go\?\*\* \(\d{4}-\d\d-\d\d\) chose B, "In the list", because it is calmer\. In its place\. Not chosen: On top\.\r\n\r\n## Notes/);
  assert.equal(now.replace(/- \*\*Where.*\r\n/, ''), before);
  assert.match(choose('D').stderr, /one of A, B, not D/);
  fs.rmSync(path.join(dir, '.design-intelligence'), { recursive: true });
  assert.match(choose('A').stderr, /agree on the direction first/);
});

test('guide: says the direction, the colours with their uses and both themes, the components and what is left', () => {
  const dir = app({
    '.design-intelligence/direction.md': '---\ndecision: x\naccepted: 2026-01-31\n---\n# App\n\nPaper and one green leaf.\n\n## Confirmed preferences\n\n- No **pills**.\n',
    '.design-intelligence/components.md': '| Need | Component | Notes |\n| --- | --- | --- |\n| Main action | `src/lib/components/Button.svelte` | One per screen |\n',
    'src/app.css': ':root { --leaf: #2f5d46; --lost: #ff0000; --font-body: "Inter", sans-serif; }\n.dark { --leaf: #9bd6a5; }\n',
    'src/lib/components/Button.svelte': '<button><slot /></button>\n<style>button { background: var(--leaf); }</style>\n',
    'src/A.svelte': '<Button>a</Button><p style="color:#123456">x</p>\n',
    'src/B.svelte': '<Button>b</Button><p class="text-(--leaf)">x</p>\n',
  });
  const r = run('dis-guide', '--app', dir, '--lang', 'en');
  const html = fs.readFileSync(written(r, 'page'), 'utf8');
  for (const part of [/Paper and one green leaf\./, /accepted on January 31, 2026/, /<li>No pills\.<\/li>/, /<b>leaf<\/b><code>#2f5d46 \/ #9bd6a5<\/code><span>(Background, text|Text, background)<\/span><span class="soft">2 uses/, /<i style="background:oklab/, /Main action\. One per screen/, /In 2 files/, /nothing uses: <code>--lost<\/code>/, /1 colour written by hand in 1 file/]) assert.match(html, part);
  assert.equal(run('dis-guide', '--app', dir, '--url', 'https://example.com/').status, 2);
});

test('a colour goes to OKLab and back to the value people write', () => {
  for (const hex of ['#000000', '#ffffff', '#2f5d46', '#fb5072', '#0000ff', '#12345680']) assert.equal(hexOf(parseColour(hex)), hex);
});

test('trend: compares versions with today’s rules, weighs the size and follows renamed files', () => {
  const dir = app({ 'web/src/app.css': ':root { --a: #fff; }\n', 'web/src/Old.svelte': '<p>x</p>\n<style>\n  p { color: #111111; }\n  b { color: #222222; }\n  i { color: #333333; }\n</style>\n' });
  const git = (when, ...args) => {
    const date = new Date(Date.now() - when * 864e5).toISOString();
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=none', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    assert.equal(r.status, 0, r.stderr);
  };
  const web = path.join(dir, 'web');
  assert.match(run('dis-trend', '--app', web).stderr, /not in a git repository/);
  git(0, 'init', '-q');
  git(40, 'add', '.');
  git(40, 'commit', '-qm', 'one');
  assert.match(run('dis-trend', '--app', web).stdout, /only one version/);
  fs.renameSync(path.join(web, 'src/Old.svelte'), path.join(web, 'src/New.svelte'));
  write(web, { 'src/Bad.svelte': `<p>x</p>\n<style>\n${'  p { color: #444444; }\n'.repeat(9)}</style>\n` });
  git(3, 'add', '-A');
  git(3, 'commit', '-qm', 'two');
  const r = run('dis-trend', '--app', web, '--lang', 'en');
  assert.match(r.stdout, /The design is getting messier: 3 → 12 findings/);
  const html = fs.readFileSync(written(r, 'page'), 'utf8');
  assert.match(html, /<code>web\/src\/Bad\.svelte<\/code><\/th><td>0<\/td><td>9<\/td>/);
  assert.doesNotMatch(html, /New\.svelte/);
  // The same findings in an app five times as big are not more disorder.
  write(web, { 'src/Big.svelte': '<p>x</p>\n'.repeat(400) });
  git(0, 'add', '-A');
  git(0, 'commit', '-qm', 'three');
  assert.match(run('dis-trend', '--app', web).stdout, /The app grows and the design is tidier/);
});

test('views: contrast is measured against what is really behind the text', () => {
  assert.equal(contrast([0, 0, 0], [255, 255, 255]), 21);
  const W = 40, H = 10;
  const picture = (at) => ({ width: W, height: H, channels: 3, data: Buffer.from(Array.from({ length: W * H }, (_, i) => at(i % W)).flat()) });
  const text = (over) => ({ colour: [255, 255, 255, 1], limit: 4.5, plain: true, box: [0, 0, W, H], ...over });
  const inked = (bare) => ({ ...bare, data: Buffer.from(bare.data).fill(200, 0, 30) });
  const see = (at, over) => legibility(text(over), inked(picture(at)), picture(at));
  assert.ok(see(() => [20, 20, 20]).ratio > 15);
  assert.ok(see(() => [180, 180, 180]).ratio < 4.5);
  assert.ok(see(() => [20, 20, 20], { colour: [255, 255, 255, 0.2] }).ratio < 4.5, 'transparency counts');
  assert.deepEqual(see((x) => (x < 28 ? [20, 20, 20] : [250, 250, 250])), { unsure: true });
  const flat = picture(() => [20, 20, 20]);
  assert.equal(legibility(text(), flat, flat), null, 'a text that does not show is not judged');
});

test('a new capture removes the ones of DIS older than a month, and nothing else', () => {
  const dir = app({ '.design-intelligence/direction.md': 'x' });
  const at = (name) => path.join(dir, '.design-intelligence/evidence', name);
  const old = ['shot-20261101-101010-001.png', 'frames-20261101-101010-001-peak.png', 'dis-capture-2026-11-01T10-10-10-001Z.json', 'compare-2026-11-01T10-10-10-001Z.html', 'views-2026-11-01T10-10-10-001Z.html'];
  const others = ['shot-1.png', 'mobile-es.png', 'frames-20261101-101010-001-mine.png', 'palette-2026-11-01T10-10-10-001Z.json', 'options-2026-11-01T10-10-10-001Z.html', 'guide.html', '.gitignore', 'board/shot-20261101-101010-001.png'];
  const cited = { 'dis-capture-2026-11-02T10-10-10-001Z.json': JSON.stringify({ files: [at('shot-20261102-101010-001.png')], tool: 'dis-capture', captured_at: '2026-11-02T10:10:10.001Z' }), 'shot-20261102-101010-001.png': encodePng({ width: 40, height: 40, data: Buffer.alloc(40 * 40 * 3, 200) }) };
  const recent = 'shot-20261103-101010-001.png';
  write(path.dirname(at('x')), { ...Object.fromEntries([...old, ...others, recent].map((n) => [n, 'x'])), ...cited });
  const days = (n) => new Date(Date.now() - n * 864e5);
  for (const n of [...old, ...others, ...Object.keys(cited)]) fs.utimesSync(at(n), days(31), days(31));
  fs.utimesSync(at(recent), days(29), days(29));
  const capture = (...more) => spawnSync(process.execPath, [path.join(ROOT, 'tools/dis-capture.mjs'), 'compare', at('dis-capture-2026-11-02T10-10-10-001Z.json'), at('shot-20261102-101010-001.png'), ...more], { encoding: 'utf8', cwd: dir });
  assert.doesNotMatch(capture('--out', path.join(dir, 'elsewhere')).stdout, /removed/, 'a folder the user chose is theirs');
  assert.match(capture().stdout, /^removed: 5 capture files older than 30 days/m);
  assert.deepEqual(old.filter((n) => fs.existsSync(at(n))), []);
  assert.deepEqual([...others, ...Object.keys(cited), recent].filter((n) => !fs.existsSync(at(n))), []);
});

test('status: says how the app is, one next step and every page, whatever is missing', () => {
  let next;
  const page = (dir, lang = 'es') => {
    const r = run('dis-status', '--app', dir, '--lang', lang);
    next = written(r, 'next');
    return fs.readFileSync(written(r, 'page'), 'utf8');
  };
  const css = ':root { --leaf: #2f5d46; }\n.a { color: var(--leaf); }\n';
  assert.match(page(app({ 'src/app.css': css })), /DIS todavía no conoce esta app[\s\S]+Prepara el diseño de esta app con DIS/);
  assert.match(page(app({ 'src/app.css': css, '.design-intelligence/direction.draft.md': 'x' })), /borrador[\s\S]+acordemos la dirección/);
  const files = { 'src/app.css': css, '.design-intelligence/direction.md': '---\ndecision: .design-intelligence/direction.md\naccepted: 2026-01-31\n---\n# App\n\nPaper <and> one green leaf. More words.\n' };
  const dir = app(files);
  let html = page(dir);
  assert.match(html, /Paper &lt;and&gt; one green leaf\.(?! More)/);
  assert.match(html, /Enséñame esta pantalla en todas sus versiones/);
  assert.equal(next, 'views');
  assert.match(html, /no quedan colores sueltos/);
  assert.match(html, /No se ha encontrado ningún agente/);
  write(dir, { '.design-intelligence/people/ana.mjs': 'export default {', '.design-intelligence/evidence/options-2026-01-01T10-10-10-001Z.html': '<title>Old &amp; first?</title>', '.design-intelligence/evidence/options-2026-02-01T10-10-10-001Z.html': '<title>Where?</title>', '.design-intelligence/evidence/options-notes.html': 'mine' });
  html = page(dir, 'en');
  assert.equal(next, 'people', 'who is stopped goes before what was never looked at');
  assert.match(html, /ana is waiting for a fix/);
  assert.match(html, /<a href="options-2026-02-01T10-10-10-001Z\.html">[\s\S]+Where\?[\s\S]+1 older[\s\S]+Old &amp; first\?/);
  assert.doesNotMatch(html, /options-notes/);
  assert.match(page(app({ 'src/main.rs': 'fn main() {}\n', '.design-intelligence/direction.md': files['.design-intelligence/direction.md'] })), /solo para apps web/);
});

test('every page command explains itself and stops at an unknown option', () => {
  for (const tool of ['dis-views', 'dis-options', 'dis-palette', 'dis-guide', 'dis-trend', 'dis-status']) {
    assert.match(run(tool, '--help').stdout, /^Usage: /);
    const r = run(tool, '--colour');
    assert.equal(r.status, 2);
    assert.match(r.stderr, new RegExp(`^${tool}: unknown option --colour`));
  }
  assert.match(run('dis-views', '--url', 'https://example.com/').stderr, /not a local test instance/);
});
