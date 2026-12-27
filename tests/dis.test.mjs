// node --test tests/
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { checkReply, findSiblings, ruleNames } from '../tools/dis-reply.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const HOOK = path.join(ROOT, 'tools', 'dis-hook.mjs');

// Every temporary folder of a run, removed at the end.
const temporary = [];
function tempDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `dis-${name}-`));
  temporary.push(dir);
  return dir;
}
/** A session id for the hook, whose state file is removed at the end too. */
function newSession() {
  const id = `test-${process.pid}-${temporary.length}`;
  temporary.push(path.join(os.tmpdir(), `dis-touched-${id}.json`));
  return id;
}
test.after(() => temporary.forEach((p) => fs.rmSync(p, { recursive: true, force: true })));

/** A small initialized app: a button component, two screens that use it, one that does not. */
function makeApp() {
  const app = tempDir('app');
  const w = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(app, rel)), { recursive: true });
    fs.writeFileSync(path.join(app, rel), text);
  };
  w('docs/decisions/DR-0001-direction.md', '---\nstatus: accepted\n---\n');
  w('.design-intelligence/direction.md', '---\ndecision: DR-0001\naccepted: 2026-01-01\ncomponents: components.md\n---\n# Direction\n');
  w('.design-intelligence/components.md', '# Components\n');
  w('src/theme.css', ':root {\n  --accent: #f59e0b;\n}\n');
  w('src/PrimaryButton.svelte', '<button class="primary">{label}</button>\n<style>\n  .primary { color: var(--accent); }\n</style>\n');
  w('src/Checkout.svelte', '<script>import PrimaryButton from "./PrimaryButton.svelte";</script>\n<PrimaryButton label={payLabel} />\n');
  w('src/Signup.svelte', '<script>import PrimaryButton from "./PrimaryButton.svelte";</script>\n<PrimaryButton label={joinLabel} />\n');
  w('src/About.svelte', '<p>{aboutText}</p>\n');
  return app;
}

/** Runs the installer against a throwaway home folder, never the real one. */
function installer(home, ...args) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
  return spawnSync(process.execPath, [path.join(ROOT, 'tools', 'install.mjs'), ...args], { env, encoding: 'utf8' });
}

function hook(input, args = []) {
  const r = spawnSync(process.execPath, [HOOK, ...args], { input: JSON.stringify(input), encoding: 'utf8' });
  return r.stdout ? JSON.parse(r.stdout) : null;
}

const GOOD = (file) => `Done.

DIS checklist:
- Tokens, not values: satisfied, ${file}:3 takes the colour from var(--accent).
- Complete language: not applicable, the edit adds no visible text.
- Same component, same look: unverified, no capture tool in this session to compare screens.
Siblings checked: Checkout.svelte and Signup.svelte render PrimaryButton unchanged.
Runtime evidence: none gathered, there is no way to run the app in this environment.`;

test('rule names come from rules.md', () => {
  const names = ruleNames();
  for (const n of ['Tokens, not values', 'Complete language', 'Whole system', 'Anchored input', 'Motion evidence']) assert.ok(names.includes(n), n);
});

test('a complete, verifiable checklist passes', () => {
  const app = makeApp();
  const problems = checkReply(GOOD('src/PrimaryButton.svelte'), { bases: [app], required: ['Tokens, not values', 'Complete language'], siblings: [path.join(app, 'src/Checkout.svelte'), path.join(app, 'src/Signup.svelte')] });
  assert.deepEqual(problems, []);
});

test('grouped inverted-pyramid DIS report passes in English and Spanish and enforces evidence', () => {
  const app = makeApp();
  fs.writeFileSync(path.join(app, 'src/+layout.svelte'), '<slot />\n<style>\n  div { color: var(--accent); }\n</style>\n');
  const en = `Done.

### DIS — 1 ok · 1 unverified · Action required

**Needs attention**
- **Same component, same look (unverified):** no capture tool in this session to compare screens → *run dis-capture or accept unverified*.

**Satisfied (1)**
- **Tokens, not values:** colour comes from \`var(--accent)\` (\`+layout.svelte:3\`).

**Not applicable (1)**
- **Complete language:** the edit adds no visible text.

**Siblings checked (2):** both render PrimaryButton unchanged — \`Checkout.svelte\`, \`Signup.svelte\`.
**Runtime evidence:** none gathered, there is no way to run the app in this environment.`;
  assert.deepEqual(checkReply(en, { bases: [app, path.join(app, 'src')], required: ['Tokens, not values', 'Complete language'], siblings: [path.join(app, 'src/Checkout.svelte'), path.join(app, 'src/Signup.svelte')] }), []);

  const es = `Listo.

### DIS — Todo bien (2/2) · Sin acciones pendientes

**Cumplidas (2)**
- **Tokens, not values:** solo usa tokens de color (\`PrimaryButton.svelte:3\`).
- **Complete language:** textos tomados del catálogo de traducciones (\`PrimaryButton.svelte:1\`).

**Hermanos revisados (2):** sin regresiones en móvil ni desktop — \`Checkout.svelte\`, \`Signup.svelte\`.
**Evidencia:** ninguna recogida, no hay forma de ejecutar la app en este entorno.`;
  assert.deepEqual(checkReply(es, { bases: [app, path.join(app, 'src')], required: ['Tokens, not values', 'Complete language'], siblings: [path.join(app, 'src/Checkout.svelte'), path.join(app, 'src/Signup.svelte')] }), []);

  // Needs attention still requires an inline status, and Satisfied still requires verifiable evidence.
  const bad = `### DIS — 1 ok · 1 sin verificar · Acción requerida

**Qué requiere tu atención**
- **Grouped peers:** falta revisar esto en móvil.

**Cumplidas (1)**
- **Tokens, not values:** todo usa tokens correctamente.

**Evidencia:** ninguna recogida, no se pudo abrir la app en este entorno.`;
  const p = checkReply(bad, { bases: [app] });
  assert.ok(p.some((x) => /Grouped peers: no status/.test(x)));
  assert.ok(p.some((x) => /Tokens, not values: satisfied without verifiable evidence/.test(x)));
});

test('a failures-only report passes; a rule dis-lint still flags must be listed', () => {
  assert.deepEqual(checkReply('### DIS — All good · No action needed', { bases: [], siblings: ['x/Checkout.svelte'] }), []);
  const p = checkReply('DIS checklist: all good\nRuntime evidence: none', { bases: [], required: ['Tokens, not values'] });
  assert.ok(p.some((x) => /without saying why/.test(x)));
  assert.ok(p.some((x) => /still reports "Tokens, not values": fix it/.test(x)));
});

test('a Fixed group passes in English and Spanish; a fix needs file:line or a capture', () => {
  const app = makeApp();
  const en = `### DIS — 1 fixed · No action needed

**Fixed**
- **Tokens, not values (fixed):** a literal colour became theme accent (src/PrimaryButton.svelte:1).`;
  assert.deepEqual(checkReply(en, { bases: [app] }), []);
  const es = `### DIS — 1 corregido · Sin acciones pendientes

**Corregido**
- **Complete language:** el tooltip estaba fijo en el código; ahora sale del catálogo (src/PrimaryButton.svelte:1).`;
  assert.deepEqual(checkReply(es, { bases: [app] }), []);
  const bare = checkReply('### DIS — 1 fixed\n\n**Fixed**\n- **Tokens, not values (fixed):** colours now use the theme tokens.', { bases: [app] });
  assert.ok(bare.some((x) => /fixed needs the file:line/.test(x)));
  // A rule dis-lint still flags cannot be reported as fixed.
  const lie = checkReply(en, { bases: [app], lintOpen: [{ rule: 'Tokens, not values', file: path.join(app, 'src/PrimaryButton.svelte'), line: 1 }] });
  assert.ok(lie.some((x) => /marked fixed, but dis-lint still reports/.test(x)));
});

test('satisfied needs evidence, and cited files and lines must exist', () => {
  const app = makeApp();
  const reply = `DIS checklist:
- Tokens, not values: satisfied, everything uses tokens.
- Complete language: satisfied, src/Nope.svelte:4 uses the catalog.
- Whole system: satisfied, src/PrimaryButton.svelte:999 covers it.
- Made up rule: satisfied, src/PrimaryButton.svelte:1.
- Grouped peers: fine.
Runtime evidence: none gathered, no runtime is available here at all.`;
  const p = checkReply(reply, { bases: [app] });
  assert.ok(p.some((x) => /Tokens, not values: satisfied without verifiable evidence/.test(x)));
  assert.ok(p.some((x) => /Nope\.svelte:4, which does not exist/.test(x)));
  assert.ok(p.some((x) => /past the end of the file/.test(x)));
  assert.ok(p.some((x) => /does not start with a rule name/.test(x)));
  assert.ok(p.some((x) => /Grouped peers: no status/.test(x)));
});

test('runtime claims need runtime evidence', () => {
  const reply = `DIS checklist:
- Tokens, not values: satisfied, seen in the screenshot of the running app.
- Complete language: not applicable, no visible text changed.
Runtime evidence: none gathered, the app cannot be launched here.`;
  const p = checkReply(reply, { bases: [] });
  assert.ok(p.some((x) => /says none was gathered/.test(x)));
  const withShot = reply.replace('Runtime evidence: none gathered, the app cannot be launched here.', 'Runtime evidence: captura C:/nowhere/shot.png of the window.');
  assert.ok(checkReply(withShot, { bases: [] }).some((x) => /shot\.png, which does not exist/.test(x)));
});

test('a rule dis-lint still reports cannot be satisfied', () => {
  const app = makeApp();
  const p = checkReply(GOOD('src/PrimaryButton.svelte'), { bases: [app], lintOpen: [{ rule: 'Tokens, not values', file: path.join(app, 'src/PrimaryButton.svelte'), line: 3 }] });
  assert.ok(p.some((x) => /still reports PrimaryButton\.svelte:3/.test(x)));
});

test('siblings are the untouched files that share what the edit used', () => {
  const app = makeApp();
  const ui = ['PrimaryButton.svelte', 'Checkout.svelte', 'Signup.svelte', 'About.svelte'].map((f) => path.join(app, 'src', f));
  const sib = findSiblings(ui, [ui[0]], ['PrimaryButton']).map((f) => path.basename(f)).sort();
  assert.deepEqual(sib, ['Checkout.svelte', 'Signup.svelte']);
  // Passing siblings are not reported, so leaving one out is fine.
  const p = checkReply(GOOD('src/PrimaryButton.svelte').replace(' and Signup.svelte', ''), { bases: [app], siblings: ui.slice(1, 3) });
  assert.deepEqual(p, []);
});

test('hook: reports only findings the edit added, then validates the reply and finds siblings', () => {
  const app = makeApp();
  const file = path.join(app, 'src/PrimaryButton.svelte');
  const session = newSession();
  const edit = { tool_name: 'Edit', tool_input: { file_path: file, new_string: '.primary { color: #ff0000; }' } };
  // An older finding exists before the edit; it must not be reported as new.
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('</style>', '  .old { background: #000000; }\n</style>'));
  const pre = hook({ hook_event_name: 'PreToolUse', session_id: session, cwd: app, ...edit });
  assert.match(pre.hookSpecificOutput.additionalContext, /DIS applies/);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('var(--accent)', '#ff0000'));
  const post = hook({ hook_event_name: 'PostToolUse', session_id: session, cwd: app, ...edit });
  const ctx = post.hookSpecificOutput.additionalContext;
  assert.match(ctx, /#ff0000/);
  assert.doesNotMatch(ctx, /#000000/);
  assert.match(ctx, /1 older finding/);

  const stop = hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: GOOD('src/PrimaryButton.svelte') });
  assert.equal(stop.decision, 'block');
  assert.match(stop.reason, /Tokens, not values: marked satisfied, but dis-lint still reports/);
  assert.match(stop.reason, /Checkout\.svelte/);

  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('#ff0000', 'var(--accent)'));
  const ok = hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: GOOD('src/PrimaryButton.svelte') });
  assert.match(ok.reason, /no "User visit:" line/);
  const visited = `${GOOD('src/PrimaryButton.svelte')}\n\n**User visit:** Rosa, 61, wanted to pay from her phone; she found the button and paid at the first try.`;
  assert.equal(hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: visited }), null);
});

test('hook: gives up after three blocks and tells the user', () => {
  const app = makeApp();
  const file = path.join(app, 'src/Checkout.svelte');
  const session = newSession();
  hook({ hook_event_name: 'PostToolUse', session_id: session, cwd: app, tool_input: { file_path: file, new_string: 'x' } });
  for (let i = 1; i <= 3; i++) assert.equal(hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: 'done' }).decision, 'block');
  const last = hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: 'done' });
  assert.match(last.systemMessage, /still fails its checklist/);
});

test('hook: Codex apply_patch is tracked without PreToolUse context', () => {
  const app = makeApp();
  const session = newSession();
  const patch = { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src/About.svelte\n+<p>{aboutText}</p>\n*** End Patch' } };
  assert.equal(hook({ hook_event_name: 'PreToolUse', session_id: session, cwd: app, ...patch }, ['--agent', 'codex']), null);
  hook({ hook_event_name: 'PostToolUse', session_id: session, cwd: app, ...patch }, ['--agent', 'codex']);
  assert.equal(hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: 'done' }, ['--agent', 'codex']).decision, 'block');
});

test('hook: edits made at the same time are all remembered, with what each file had before', async () => {
  const app = makeApp();
  const session_id = newSession();
  const files = Array.from({ length: 8 }, (_, i) => path.join(app, `src/Screen${i}.svelte`));
  for (const f of files) fs.writeFileSync(f, '<p>{x}</p>\n<style>\n  p { color: #123456; }\n</style>\n');
  for (const hook_event_name of ['PreToolUse', 'PostToolUse'])
    await Promise.all(files.map((file_path) => new Promise((done) => {
      const p = spawn(process.execPath, [HOOK]);
      p.stdout.resume();
      p.on('close', done);
      p.stdin.end(JSON.stringify({ hook_event_name, session_id, cwd: app, tool_input: { file_path, new_string: 'x' } }));
    })));
  const state = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), `dis-touched-${session_id}.json`), 'utf8'));
  assert.equal(state.files.length, 8);
  assert.equal(Object.values(state.baseline).filter((b) => b.length === 1).length, 8);
});

test('hook: a lock left behind by a stopped hook does not stop the next one', () => {
  const app = makeApp();
  const session_id = newSession();
  const lock = path.join(os.tmpdir(), `dis-touched-${session_id}.json.lock`);
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(0), new Date(0));
  assert.ok(hook({ hook_event_name: 'PreToolUse', session_id, cwd: app, tool_input: { file_path: path.join(app, 'src/About.svelte') } }));
  assert.ok(!fs.existsSync(lock));
});

test('dis-lint: with a draft already written, it asks to finish it and not to write it again', () => {
  const app = makeApp();
  fs.renameSync(path.join(app, '.design-intelligence/direction.md'), path.join(app, '.design-intelligence/direction.draft.md'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/dis-lint.mjs'), '--app', app], { encoding: 'utf8' });
  assert.match(r.stdout, /direction\.draft\.md is waiting/);
});

test('installer: --help explains itself and touches nothing', () => {
  const home = tempDir('home');
  const r = installer(home, '--help');
  assert.equal(r.status, 0);
  assert.match(r.stdout, /--uninstall +remove what DIS added/);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('installer: settings that are a link stay a link, and nothing half written is left', (t) => {
  const home = tempDir('home');
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, 'mine.json'), '{"model":"x"}\n');
  try {
    fs.symlinkSync(path.join(home, 'mine.json'), path.join(home, '.claude/settings.json'));
  } catch {
    return t.skip('this Windows does not allow links to files');
  }
  assert.equal(installer(home).status, 0);
  assert.ok(fs.lstatSync(path.join(home, '.claude/settings.json')).isSymbolicLink());
  assert.ok(JSON.parse(fs.readFileSync(path.join(home, 'mine.json'), 'utf8')).hooks.Stop);
  assert.deepEqual(fs.readdirSync(home).filter((n) => n.endsWith('.dis-new')), []);
});

test('hook: ignores non-UI files', () => {
  const app = makeApp();
  assert.equal(hook({ hook_event_name: 'PreToolUse', session_id: newSession(), cwd: app, tool_input: { file_path: path.join(app, 'README.md') } }), null);
});

/** A fake dis-capture manifest with one image, as the capture tool writes it. */
function manifest(dir, name, verdicts, capturedAt = new Date().toISOString()) {
  const img = path.join(dir, `${name}.png`);
  fs.writeFileSync(img, 'png');
  const file = path.join(dir, `dis-capture-${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ tool: 'dis-capture', mode: 'frames', captured_at: capturedAt, files: [img], verdicts }));
  return file.replace(/\\/g, '/');
}

const reply = (entries, evidence) => `DIS checklist:\n${entries.map((e) => `- ${e}`).join('\n')}\nRuntime evidence: ${evidence}`;

test('the line about the panel of judges is not read as a finding', () => {
  const app = makeApp();
  const judges = fs.readFileSync(path.join(ROOT, 'judges.md'), 'utf8').match(/^\*\*Judges:\*\*.*$/m)[0];
  const text = (panel) => `### DIS — 1 fixed · No action needed

**Fixed**
- **Tokens, not values (fixed):** the colour was a literal; it now comes from the token (src/PrimaryButton.svelte:3).

${panel}
**User visit:** Rosa, 61, large text, wanted to pay; she found the button at the first look and it worked.`;
  assert.deepEqual(checkReply(text(judges), { bases: [app], visit: true }), []);
  // The panel does not hide a finding that lacks its evidence.
  const p = checkReply(text(judges).replace(' (src/PrimaryButton.svelte:3)', ''), { bases: [app], visit: true });
  assert.ok(p.some((x) => /fixed needs the file:line/.test(x)));
});

test('runtime and motion rules are tagged in rules.md', async () => {
  const { ruleTags } = await import('../tools/dis-reply.mjs');
  const tags = ruleTags();
  assert.equal(tags.get('Interaction transitions'), 'motion');
  assert.equal(tags.get('Anchored input'), 'runtime');
  assert.equal(tags.get('Tokens, not values'), undefined);
});

test('a runtime rule is not satisfied by source code alone', () => {
  const app = makeApp();
  const p = checkReply(reply(['Anchored input: satisfied, src/PrimaryButton.svelte:1 caps the queue height.'], 'none gathered, nothing could be launched here.'), { bases: [app] });
  assert.ok(p.some((x) => /runtime rule is satisfied only by a dis-capture manifest/.test(x)));
  const ok = checkReply(reply(['Anchored input: unverified, the app was not launched so the short window was not exercised.'], 'none gathered, nothing could be launched here.'), { bases: [app] });
  assert.deepEqual(ok, []);
});

test('a motion rule needs an animated verdict in its own entry', () => {
  const app = makeApp();
  const animated = manifest(app, 'anim', { motion: 'animated: 14 changing frames over 268 ms' });
  const cut = manifest(app, 'cut', { motion: 'cut: the change happened in 1 frame(s) over 0 ms' });
  const good = checkReply(reply([`Interaction transitions: satisfied, the panel eases open in ${animated}.`], `${animated}`), { bases: [app] });
  assert.deepEqual(good, []);
  const bad = checkReply(reply([`Interaction transitions: satisfied, the panel opens, see ${cut}.`], `${cut}`), { bases: [app] });
  assert.ok(bad.some((x) => /verdict is "animated"/.test(x)));
  assert.ok(bad.some((x) => /motion verdict is "cut/.test(x)));
});

test('capture evidence must be from this session and must not contradict the claim', () => {
  const app = makeApp();
  const old = manifest(app, 'old', { stability: 'stable: nothing moved' }, '2020-01-01T00:00:00Z');
  const edge = manifest(app, 'edge', { motion: 'animated: 6 changing frames over 120 ms', edges: "the change reaches the window's right edge: an overlay there may be cut" });
  const p1 = checkReply(reply([`Layout stability: satisfied, idle capture ${old}.`], old), { bases: [app], since: Date.now() - 1000 });
  assert.ok(p1.some((x) => /captured before this session/.test(x)));
  const p2 = checkReply(reply([`Overlays are never covered or cut: satisfied, the menu opens in ${edge}.`], edge), { bases: [app] });
  assert.ok(p2.some((x) => /may be cut/.test(x)));
  const p3 = checkReply(reply(['Layout stability: satisfied, see dis-capture-missing.json.'], 'dis-capture-missing.json'), { bases: [app] });
  assert.ok(p3.some((x) => /dis-capture-missing\.json, which does not exist/.test(x)));
  const blank = manifest(app, 'blank', { contrast: 'unverified: no text to check in phone' });
  const p4 = checkReply(reply([`Contrast: satisfied, measured in ${blank}.`], blank), { bases: [app] });
  assert.ok(p4.some((x) => /no text to check in phone/.test(x)), 'what was not seen does not pass');
});

test('capture analysis turns frames into verdicts', async () => {
  const { analyse } = await import('../tools/dis-capture.mjs');
  const base = { mode: 'frames', window: { rect: [0, 0, 400, 300], client: [0, 0, 400, 300] }, trigger_ms: 100 };
  const frames = (changes) => changes.map(([t, c, box = [10, 10, 50, 20]]) => [t, c, ...box]);
  assert.match(analyse({ ...base, frame_stats: frames([[120, 0.01], [140, 0.01], [160, 0.01], [220, 0.01]]) }).motion, /^animated/);
  assert.match(analyse({ ...base, frame_stats: frames([[120, 0.2]]) }).motion, /^cut/);
  assert.match(analyse({ ...base, frame_stats: frames([[120, 0]]) }).motion, /^none/);
  assert.match(analyse({ ...base, frame_stats: frames([[120, 0.05, [300, 50, 100, 80]]]) }).edges, /right edge/);
  assert.match(analyse({ ...base, frame_stats: frames([[120, 0]]) }, { key: '{TAB}' }).focus, /^no visible focus/);
  assert.match(analyse({ ...base, trigger_ms: undefined, frame_stats: frames([[50, 0.01]]) }).stability, /^changed/);
  // A spinner that was already turning is not an answer to the key; a change somewhere else is.
  const spinner = (t) => [t, 0.01, [10, 10, 20, 20]];
  const busy = analyse({ ...base, frame_stats: frames([spinner(40), spinner(80), spinner(120), spinner(160), spinner(240)]) }, { key: '{TAB}' });
  assert.match(busy.motion, /^unproven: only the area that already moved/);
  assert.match(busy.focus, /^unproven/);
  assert.match(analyse({ ...base, frame_stats: frames([spinner(40), [120, 0.02, [10, 10, 200, 90]], spinner(160)]) }, { key: '{TAB}' }).focus, /^focus indicator visible/);
  assert.match(analyse({ ...base, blank: true, frame_stats: [] }).render, /blank/);
});

/** A PNG whose rows use filters 0-4 in turn, so the decoder meets every filter. */
function encodePng(width, height, channels, pixel) {
  const stride = width * channels;
  const rows = [];
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixel(x, y).forEach((v, c) => { raw[y * stride + x * channels + c] = v; });
  for (let y = 0; y < height; y++) {
    const filter = y % 5;
    const line = Buffer.alloc(stride + 1);
    line[0] = filter;
    for (let x = 0; x < stride; x++) {
      const v = raw[y * stride + x];
      const a = x >= channels ? raw[y * stride + x - channels] : 0;
      const b = y ? raw[(y - 1) * stride + x] : 0;
      const c = y && x >= channels ? raw[(y - 1) * stride + x - channels] : 0;
      const e = a + b - c, pa = Math.abs(e - a), pb = Math.abs(e - b), pc = Math.abs(e - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      line[x + 1] = (v - pred) & 0xff;
    }
    rows.push(line);
  }
  const chunk = (kind, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    return Buffer.concat([len, Buffer.from(kind, 'latin1'), body, Buffer.alloc(4)]); // the decoder does not check CRCs
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = { 3: 2, 4: 6 }[channels];
  return { raw, png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]) };
}

test('capture: PNG decoding and blank detection work on every platform', async () => {
  const { decodePng, isBlank } = await import('../tools/dis-capture.mjs');
  for (const channels of [3, 4]) {
    const { raw, png } = encodePng(37, 23, channels, (x, y) => [(x * 7 + y * 3) & 255, (x * y) & 255, (255 - x * 5) & 255, 255].slice(0, channels));
    const img = decodePng(png);
    assert.deepEqual([img.width, img.height, img.channels], [37, 23, channels]);
    assert.ok(img.data.equals(raw), `RGB${channels === 4 ? 'A' : ''} pixels round-trip through all five filters`);
    assert.equal(isBlank(img), false);
  }
  assert.equal(isBlank(decodePng(encodePng(40, 30, 4, () => [245, 245, 245, 255]).png)), true, 'one flat colour shows no UI');
  assert.equal(isBlank(decodePng(encodePng(40, 30, 4, (x, y) => (x > 10 && x < 20 && y > 5 && y < 15 ? [20, 20, 20, 255] : [245, 245, 245, 255])).png)), false);
  assert.throws(() => decodePng(Buffer.from('not an image at all')), /not a PNG/);
});

test('capture: asks which window instead of guessing', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-capture.mjs'), 'shot'], { encoding: 'utf8' });
  if (!['win32', 'darwin'].includes(process.platform)) return assert.match(r.stdout, /not implemented/);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /--pid <pid> or --window/);
});

test('dis-lint applies the same checks to every UI technology', async () => {
  const { lintRust, lintCode } = await import('../tools/dis-lint.mjs');
  const cfg = { rust: { motionCalls: ['Animation::new'], textCalls: ['child'] } };
  const allowed = () => false;
  const rules = (found) => [...new Set(found.map((f) => f.rule))].sort();
  const rust = 'div().p(px(12.)).rounded(px(12.)).child("Hola mundo")\n  .with_animation("x", Animation::new(Duration::from_millis(200)), f)\ndeferred(anchored().child(menu))\n.bg(rgb(0xff0000))';
  assert.deepEqual(rules(lintRust(rust, 'a.rs', cfg, allowed)), ['copy', 'hex', 'menu', 'motion', 'radius', 'spacing']);
  const tsx = `<div style={{ padding: 12, color: '#ff0000', transition: 'opacity 200ms' }}>Save changes</div>\n<ul role="menu"></ul>`;
  assert.deepEqual(rules(lintCode(tsx, 'A.tsx', cfg, allowed)), ['copy', 'hex', 'menu', 'motion', 'spacing']);
  const swift = 'Text("Guardar").padding(12).foregroundColor(Color(red: 1, green: 0, blue: 0))\n.animation(.easeInOut(duration: 0.3))\n.contextMenu { }';
  assert.deepEqual(rules(lintCode(swift, 'A.swift', cfg, allowed)), ['copy', 'hex', 'menu', 'motion', 'spacing']);
  const kotlin = 'Text("Guardar", modifier = Modifier.padding(12.dp), color = Color(0xFFFF0000))\nanimateFloatAsState(1f, tween(durationMillis = 300))\nDropdownMenu(expanded) { }';
  assert.deepEqual(rules(lintCode(kotlin, 'A.kt', cfg, allowed)), ['copy', 'hex', 'menu', 'motion', 'spacing']);
  const dart = "Text('Guardar'), Padding(padding: EdgeInsets.all(12)), Color(0xFFFF0000)\nAnimatedOpacity(duration: Duration(milliseconds: 300))\nshowMenu(context: c)";
  assert.deepEqual(rules(lintCode(dart, 'a.dart', cfg, allowed)), ['copy', 'hex', 'menu', 'motion', 'spacing']);
  const tokens = "export const ACCENT = '#f59e0b';\nconst SPACE_3 = 12;";
  assert.deepEqual(lintCode(tokens, 'tokens.tsx', cfg, allowed), []);
});

test('the full procedure loads once, at the first UI edit, and never for backend work', () => {
  const app = makeApp();
  const session = newSession();
  fs.writeFileSync(path.join(app, 'server.py'), 'print(1)\n');
  const backend = { hook_event_name: 'PreToolUse', session_id: session, cwd: app, tool_input: { file_path: path.join(app, 'server.py') } };
  assert.equal(hook(backend), null);
  assert.equal(hook({ ...backend, hook_event_name: 'PostToolUse' }), null);
  const ui = { session_id: session, cwd: app, tool_input: { file_path: path.join(app, 'src/About.svelte'), new_string: 'x' } };
  const first = hook({ hook_event_name: 'PreToolUse', ...ui }).hookSpecificOutput.additionalContext;
  assert.match(first, /DIS procedure for this UI task/);
  const second = hook({ hook_event_name: 'PreToolUse', ...ui }).hookSpecificOutput.additionalContext;
  assert.doesNotMatch(second, /DIS procedure for this UI task/);
  assert.match(second, /DIS applies to this UI edit/);
});

test('Codex is briefed after its first UI edit', () => {
  const app = makeApp();
  const session = newSession();
  const patch = { session_id: session, cwd: app, tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: src/About.svelte\n+<p>{aboutText}</p>\n*** End Patch' } };
  const first = hook({ hook_event_name: 'PostToolUse', ...patch }, ['--agent', 'codex']);
  assert.match(first.hookSpecificOutput.additionalContext, /DIS procedure for this UI task/);
  assert.equal(hook({ hook_event_name: 'PostToolUse', ...patch }, ['--agent', 'codex']), null);
});

test('the always-loaded instruction stays small', () => {
  const words = fs.readFileSync(path.join(ROOT, 'global.md'), 'utf8').split(/\s+/).length;
  assert.ok(words < 110, `global.md has ${words} words`);
});

test('installer: install is idempotent, repairs a dangling link and uninstall restores every file', () => {
  const home = tempDir('home');
  const w = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    fs.writeFileSync(path.join(home, rel), text);
  };
  const userMd = '# My rules\n\nBe brief.\n';
  const userSettings = JSON.stringify({ model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }, null, 2) + '\n';
  w('.claude/CLAUDE.md', userMd);
  w('.claude/settings.json', userSettings);
  fs.mkdirSync(path.join(home, '.codex'));
  // A link left behind by a clone that was moved away.
  const gone = tempDir('gone');
  fs.mkdirSync(path.join(home, '.agents', 'skills'), { recursive: true });
  const homeLink = path.join(home, '.agents', 'skills', 'design-intelligence-skill');
  fs.symlinkSync(gone, homeLink, 'junction');
  fs.rmSync(gone, { recursive: true });

  const first = installer(home);
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.match(first.stdout, /relinked/);
  assert.equal(fs.realpathSync(homeLink).toLowerCase(), fs.realpathSync(ROOT).toLowerCase());
  assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', 'design-intelligence-skill', 'SKILL.md')));
  const md = fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8');
  assert.ok(md.startsWith(userMd.trim()) && md.includes('<!-- design-intelligence:global -->'));
  assert.match(fs.readFileSync(path.join(home, '.codex', 'AGENTS.md'), 'utf8'), /design-intelligence:global/);
  const settings = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
  assert.equal(settings.hooks.Stop.length, 2);
  assert.ok(settings.hooks.PreToolUse[0].hooks[0].command.includes('dis-hook.mjs'));

  const again = installer(home);
  assert.doesNotMatch(again.stdout, /created|updated|linked/);
  // Claude Code may save settings.json with its keys in another order: that is not an outdated install.
  const sorted = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().reverse().map((k) => [k, sorted(v[k])])) : Array.isArray(v) ? v.map(sorted) : v);
  const settingsFile = path.join(home, '.claude', 'settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify(sorted(JSON.parse(fs.readFileSync(settingsFile, 'utf8'))), null, 2) + '\n');
  const check = installer(home, '--check');
  assert.equal(check.status, 0);
  assert.doesNotMatch(check.stdout, /missing|outdated|broken/);

  const removed = installer(home, '--uninstall');
  assert.equal(removed.status, 0, removed.stderr + removed.stdout);
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8'), userMd);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')), JSON.parse(userSettings));
  assert.ok(!fs.existsSync(path.join(home, '.codex', 'AGENTS.md')));
  assert.ok(!fs.existsSync(path.join(home, '.codex', 'hooks.json')) || !/dis-hook/.test(fs.readFileSync(path.join(home, '.codex', 'hooks.json'), 'utf8')));
  assert.ok(!fs.lstatSync(homeLink, { throwIfNoEntry: false }));
  assert.ok(!fs.existsSync(path.join(home, '.claude', 'skills', 'design-intelligence-skill')));
  assert.ok(fs.existsSync(path.join(ROOT, 'SKILL.md')), 'uninstall must never touch the clone');
});

test('installer: says so when no agent is installed', () => {
  const home = tempDir('empty');
  const r = installer(home);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /No agent configuration found/);
});

test('a user simulation only runs against this machine', async () => {
  const { isLocal, simulation } = await import('../tools/dis-persona.mjs');
  for (const base of ['http://localhost:5199', 'http://127.0.0.1:3000', 'http://app.localhost', 'http://[::1]:80']) assert.ok(isLocal(base), base);
  for (const base of ['https://example.com', 'http://localhost.example.com', 'http://127.example.com', 'http://192.168.1.5']) assert.ok(!isLocal(base), base);
  assert.throws(() => simulation({ app: '.', base: 'https://example.com', dir: '.' }), /not a local test instance/);
});

test('the simulation guide points at files that exist', () => {
  const guide = fs.readFileSync(path.join(ROOT, 'simulation.md'), 'utf8');
  for (const [, link] of guide.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) assert.ok(fs.existsSync(path.join(ROOT, link)), link);
});

test('reply: a user visit says who, what they wanted and what happened', () => {
  const ctx = { bases: ['.'], visit: true };
  const report = '### DIS — All good · No action needed\n\n';
  assert.match(checkReply(report, ctx).join(), /no "User visit:"/);
  assert.match(checkReply(`${report}**User visit:** done, fine.`, ctx).join(), /must say who/);
  assert.deepEqual(checkReply(`${report}**Visita de usuario:** Luis, con prisa, quería guardar un plato desde el móvil; lo guardó y seguía ahí al volver.`, ctx), []);
  assert.deepEqual(checkReply(report, { bases: ['.'] }), []);
});

test('reply: cites real paths with route groups, parameters, spaces and accents', () => {
  const app = makeApp();
  const files = ['src/routes/(app)/[id]/+page.svelte', 'src/app/[slug]/page.tsx', 'src/My Screen.svelte', 'src/Botón.svelte'];
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
    fs.writeFileSync(path.join(app, f), 'one\ntwo\n');
  }
  const fixed = (ref) => checkReply(`### DIS — 1 fixed · No action needed\n\n**Fixed**\n- **Tokens, not values (fixed):** a literal colour became the accent token ${ref}.`, { bases: [app] });
  for (const f of files) {
    for (const ref of [`(${f}:2)`, `(\`${f}:2\`)`, `([the screen](${f}:2))`, `(src/theme.css:1, ${f}:2)`]) assert.deepEqual(fixed(ref), [], ref);
    assert.match(fixed(`(${f}:99)`).join(), /past the end of the file/, f);
  }
  assert.match(fixed('(src/routes/(app)/[id]/+error.svelte:2)').join(), /cites src\/routes\/\(app\)\/\[id\]\/\+error\.svelte:2, which does not exist/);
  // An address with a port is not a file reference.
  assert.deepEqual(fixed('at http://127.0.0.1:5199 (src/theme.css:2)'), []);
  const shot = path.join(app, 'evidencia móvil 1.png');
  fs.writeFileSync(shot, 'png');
  assert.deepEqual(checkReply(`### DIS — All good\n\n**Runtime evidence:** captura ${shot} de la pantalla.`, { bases: [app] }), []);
});

test('hook: SvelteKit route files get their reply checked', () => {
  const app = makeApp();
  const file = path.join(app, 'src/routes/+page.svelte');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '<PrimaryButton label={x} />\n');
  const session = newSession();
  hook({ hook_event_name: 'PostToolUse', session_id: session, cwd: app, tool_input: { file_path: file, new_string: '<PrimaryButton label={x} />' } });
  const stop = hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: 'done' });
  assert.equal(stop?.decision, 'block');
  assert.match(stop.reason, /Checkout\.svelte/);
});

test('hook: a broken lint.json is reported and never stops the checks', () => {
  const app = makeApp();
  const file = path.join(app, 'src/About.svelte');
  const post = () => hook({ hook_event_name: 'PostToolUse', session_id: newSession(), cwd: app, tool_input: { file_path: file, new_string: 'x' } });
  const config = path.join(app, '.design-intelligence/lint.json');
  for (const [text, why] of [['{ "src": "src", }', /lint\.json is not valid/], ['{ "ignore": "routes" }', /"ignore" must be a list of text/]]) {
    fs.writeFileSync(config, text);
    assert.match(post()?.hookSpecificOutput.additionalContext ?? '', why);
  }
  fs.writeFileSync(config, '\uFEFF{ "src": "src" }');
  assert.doesNotMatch(post()?.hookSpecificOutput.additionalContext ?? '', /lint\.json/);
});

test('hook: the procedure is not injected again after a reply passes', () => {
  const app = makeApp();
  const session = newSession();
  const ui = { session_id: session, cwd: app, tool_input: { file_path: path.join(app, 'src/About.svelte'), new_string: 'x' } };
  const brief = () => hook({ hook_event_name: 'PreToolUse', ...ui }).hookSpecificOutput.additionalContext;
  assert.match(brief(), /DIS procedure for this UI task/);
  hook({ hook_event_name: 'PostToolUse', ...ui });
  const message = '### DIS — All good · No action needed\n\n**User visit:** Rosa, 61, wanted to read about the shop; she found it at the first look.';
  assert.equal(hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: message }), null);
  assert.equal(hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: 'A turn without UI edits.' }), null);
  assert.doesNotMatch(brief(), /DIS procedure for this UI task/);
});

test('hook: a file renamed by a Codex patch is checked under its new name', () => {
  const app = makeApp();
  fs.writeFileSync(path.join(app, 'src/Info.svelte'), '<style>\n  p { color: #ff0000; }\n</style>\n');
  const command = '*** Begin Patch\n*** Update File: src/Old.svelte\n*** Move to: src/Info.svelte\n+  p { color: #ff0000; }\n*** End Patch';
  const post = hook({ hook_event_name: 'PostToolUse', session_id: newSession(), cwd: app, tool_name: 'apply_patch', tool_input: { command } }, ['--agent', 'codex']);
  assert.match(post.hookSpecificOutput.additionalContext, /Info\.svelte:2 hex/);
});

test('installer: keeps the hooks a user added next to DIS, and the way each file is written', () => {
  const home = tempDir('home');
  const settings = path.join(home, '.claude', 'settings.json');
  const md = path.join(home, '.claude', 'CLAUDE.md');
  const read = () => JSON.parse(fs.readFileSync(settings, 'utf8'));
  const commands = (event) => (read().hooks?.[event] ?? []).flatMap((g) => g.hooks.map((h) => h.command));
  const mine = { type: 'command', command: 'echo mine' };
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(settings, '\uFEFF{ "model": "x" }'); // as Windows PowerShell saves it
  fs.writeFileSync(md, '# Mine\r\n\r\nBe brief.\r\n');
  const first = installer(home);
  assert.equal(first.status, 0, first.stderr);
  assert.doesNotMatch(fs.readFileSync(md, 'utf8'), /[^\r]\n/, 'one line ending per file');

  // The user adds a hook to a DIS group, and puts DIS next to one with another matcher.
  const data = read();
  data.hooks.Stop[0].hooks.push(mine);
  data.hooks.PostToolUse[0].matcher = 'Bash';
  data.hooks.PostToolUse[0].hooks.unshift(mine);
  fs.writeFileSync(settings, JSON.stringify(data, null, 4));
  installer(home);
  assert.deepEqual(commands('Stop').map((c) => /dis-hook/.test(c)), [true, false]);
  assert.deepEqual(read().hooks.PostToolUse.map((g) => [g.matcher, g.hooks.length]), [['Bash', 1], ['Edit|Write|MultiEdit', 1]]);

  fs.writeFileSync(settings, JSON.stringify(read(), null, 4)); // another spacing is not an outdated install
  assert.doesNotMatch(installer(home, '--check').stdout, /outdated/);

  assert.equal(installer(home, '--uninstall').status, 0);
  assert.deepEqual(commands('Stop'), ['echo mine']);
  assert.deepEqual(commands('PostToolUse'), ['echo mine']);
  assert.equal(fs.readFileSync(md, 'utf8'), '# Mine\r\n\r\nBe brief.\r\n');
});

test('the simulation report names every cell, so its tables can stack on a phone', () => {
  const html = fs.readFileSync(path.join(ROOT, 'templates/simulation-report.html'), 'utf8');
  const tables = [...html.matchAll(/<table>[\s\S]*?<\/table>/g)].map((m) => m[0]);
  assert.equal(tables.length, 3);
  for (const table of tables) {
    const [, ...columns] = [...table.matchAll(/<th scope="col">([^<]+)</g)].map((m) => m[1]);
    for (const [row] of table.matchAll(/<tr><th scope="row">.*?<\/tr>/g)) assert.deepEqual([...row.matchAll(/<td data-label="([^"]+)"/g)].map((m) => m[1]), columns);
    assert.doesNotMatch(table, /<td>/);
  }
});

/** The findings of one file of an app, as "line rule". */
async function lintText(name, text, { catalog = true, tokens = ':root { --space-2: 8px; }' } = {}) {
  const { globalClasses, lintFile, loadConfig } = await import('../tools/dis-lint.mjs');
  const app = tempDir('app');
  fs.mkdirSync(path.join(app, 'src'));
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "my-shop" }');
  fs.writeFileSync(path.join(app, 'src/app.css'), tokens);
  if (catalog) fs.mkdirSync(path.join(app, 'messages'));
  const file = path.join(app, 'src', name);
  fs.writeFileSync(file, text);
  const cfg = loadConfig(app);
  return lintFile(file, app, cfg, globalClasses(app, cfg)).map((f) => `${f.line} ${f.rule}`);
}

test('dis-lint reads values, not selectors, comments, addresses or token definitions', async () => {
  for (const css of ['#cafe, .a #fade:hover { color: var(--x); }', ':root{--a:#fff;--b:linear-gradient(\n#000,\n#111)}', '/* #fff */ a { background: url(#abc123); content: "#fff"; }', 'a { border-radius: 999px; transition: opacity var(--fast, 200ms); }']) {
    assert.deepEqual(await lintText('a.css', css), [], css);
  }
  assert.deepEqual(await lintText('a.css', 'a {\n  color: rgb(0 0 0 / .4);\n  border: 1px solid #123456;\n}'), ['2 hex', '3 hex']);
  assert.deepEqual(await lintText('a.scss', '$brand: #fff;\na { // color: #fff\n  &:hover { color: #abcdef; }\n}'), ['3 hex']);
  assert.deepEqual(await lintText('a.less', '@brand: #fff;\n.a { color: #abc; }'), ['2 hex']);
  assert.deepEqual(await lintText('a.sass', '.a\n  color: #abc\n  transition: color 200ms'), ['2 hex', '3 motion']);
});

test('dis-lint asks for a token or a catalog only in an app that has one', async () => {
  const css = 'a { padding: 0 12px; margin: var(--space-2) 1px; gap: .5rem; }';
  assert.deepEqual(await lintText('a.css', css), ['1 spacing', '1 spacing']);
  assert.deepEqual(await lintText('a.css', css, { tokens: '' }), []);
  assert.deepEqual(await lintText('a.svelte', '<p>Hello there</p>'), ['1 copy']);
  assert.deepEqual(await lintText('a.svelte', '<p>Hello there</p>', { catalog: false }), []);
});

test('dis-lint finds the text people read in Svelte, Vue, Astro and HTML, and only that', async () => {
  const svelte = '{#if a > b}\n<p>Hello {name}</p>\n{:else}{"Text"}{/if}\n<button aria-label="Close" onclick={() => x("<p>no</p>")}>×</button>\n<code>npm run dev</code> <b>&nbsp;My Shop</b>';
  assert.deepEqual(await lintText('a.svelte', svelte), ['2 copy', '4 copy']);
  assert.deepEqual(await lintText('a.vue', `<template>\n<p :title="'x' > y" title="Hello">{{ t("a") }}</p>\n</template>\n<script>const a = "<p>Hello</p>"</script>`), ['2 copy']);
  assert.deepEqual(await lintText('a.astro', '---\nconst t = "<p>Hello</p>";\n---\n<h1>Welcome</h1>'), ['4 copy']);
  assert.deepEqual(await lintText('a.html', '<!doctype html>\n<!-- <select> Hello -->\n<div style="color:#fff">%app.body%</div>'), ['3 hex']);
});

test('dis-lint reads the text of React code, not its operators or types', async () => {
  const code = [
    'const ok = (a: Promise<void> | Set<string>) => a > 1 && total < 3;',
    'const pick = <T,>(items: T[]): Promise<T> => load(items);',
    'function App() {',
    '  return items.length > 0 && <List<Item> items={items} render={(x) => <b title="Remove">{x}</b>}>',
    '    <p>',
    '      Don\'t lose your work',
    '    </p>',
    '    {open ? <i>Open now</i> : null} {/* Not this */} {"Or this"} {t("not.this")}',
    '    <code>npm run dev</code><Trans>Already translated</Trans> <b>My Shop</b> &nbsp;',
    '  </List>;',
    '}',
  ].join('\n');
  assert.deepEqual(await lintText('A.tsx', code), ['4 copy', '6 copy', '8 copy', '8 copy']);
  assert.deepEqual(await lintText('A.tsx', code, { catalog: false }), [], 'an app in one language has no catalog to use');
  assert.deepEqual(await lintText('A.tsx', 'return <div><p>Half written'), [], 'an unfinished file is not an error');
  const nested = '{a && <div>'.repeat(40);
  const start = performance.now();
  await lintText('A.tsx', `const x = <div>${nested}`);
  assert.ok(performance.now() - start < 1000, 'nor does it take long');
});

test('dis-lint asks React for spacing tokens only in an app that has them, and skips block comments', async () => {
  const code = '/* color: "#fff"\n   padding: 12 */\n<i accept="image/*" style={{ padding: 12, color: "#fff" }} />; /* "#000" */ // api/*\nconst c = "red"; /* */';
  assert.deepEqual(await lintText('A.jsx', code), ['3 hex', '3 spacing']);
  assert.deepEqual(await lintText('A.jsx', code, { tokens: '' }), ['3 hex']);
});

test('dis-lint finds loose values inside Tailwind classes and corners in every technology', async () => {
  const classes = 'class="bg-[#fafafa] hover:text-[#333]/80 rounded-t-[14px] rounded-[4px] duration-[250ms] w-[320px] px-[13px]"';
  for (const [name, text] of [['a.svelte', `<p ${classes}></p>`], ['A.tsx', `<p ${classes} />`]]) {
    assert.deepEqual((await lintText(name, text)).sort(), ['1 hex', '1 hex', '1 motion', '1 radius', '1 spacing'], name);
  }
  for (const [name, text] of [['A.tsx', '<p style={{ borderRadius: 14 }} />'], ['A.swift', 'card.cornerRadius(14)'], ['A.kt', 'RoundedCornerShape(14.dp)'], ['a.dart', 'BorderRadius.circular(14)']]) {
    assert.deepEqual(await lintText(name, text), ['1 radius'], name);
    assert.deepEqual(await lintText(name, text.replace('14', '4')), [], name);
  }
});

test('what a build writes is not read, and source in a folder called build is', async () => {
  const { walk } = await import('../tools/dis-lint.mjs');
  const app = tempDir('app');
  for (const f of ['package.json', 'dist/a.css', 'target/b.html', 'src/build/Panel.svelte', 'src/app.css']) {
    fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
    fs.writeFileSync(path.join(app, f), '');
  }
  assert.deepEqual(walk(app).map((f) => path.relative(app, f).replace(/\\/g, '/')).sort(), ['src/app.css', 'src/build/Panel.svelte']);
  assert.deepEqual(walk(path.join(app, 'none')), []);
});

test('dis-lint: a stylesheet with thousands of findings stays well inside the hook limit', async () => {
  const css = Array.from({ length: 8000 }, () => 'a {\n  color: #ff0000;\n}\n').join('');
  const start = performance.now();
  assert.equal((await lintText('a.css', css)).length, 8000);
  assert.ok(performance.now() - start < 2000, 'the hook has 5 s before a UI edit');
});

test('dis-lint --all finds the shared components nothing uses, in every web technology', () => {
  const app = tempDir('app');
  const write = (file, text) => (fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true }), fs.writeFileSync(path.join(app, file), text));
  write('.design-intelligence/lint.json', '{ "componentsDir": "src/ui" }');
  for (const f of ['Button.tsx', 'Lonely.tsx', 'date-picker.tsx', 'UserCard.vue', 'Orphan.vue', 'Hero.astro', 'Field.svelte', 'Alone.svelte']) write(`src/ui/${f}`, '');
  write('src/ui/index.ts', "export * from './Button';");
  write('src/ui/Lonely.tsx', 'export const Lonely = () => <Lonely />;');
  write('src/App.tsx', "const DatePicker = lazy(() => import('./ui/date-picker'));");
  write('src/Page.vue', "<template><p>Don't</p><user-card /></template>");
  write('src/index.astro', "---\nimport Hero from './ui/Hero.astro';\nimport Field from './ui/Field.svelte';\n---\n");
  write('src/node_modules/x/a.js', "import './Orphan.vue'");
  const out = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-lint.mjs'), '--app', app, '--all'], { encoding: 'utf8' }).stdout;
  assert.deepEqual([...out.matchAll(/src\/ui\/([\w-]+\.\w+):1$/gm)].map((m) => m[1]), ['Alone.svelte', 'Lonely.tsx', 'Orphan.vue'], out);
});

test('dis-lint command: help, wrong use and a readable report', () => {
  const app = makeApp();
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-lint.mjs'), ...args], { cwd: app, encoding: 'utf8' });
  assert.match(run('--help').stdout, /^Usage:/);
  for (const [args, why] of [[['--app', 'nowhere'], /there is no folder at .*nowhere/], [['--app'], /--app needs a folder/], [['--al'], /unknown option --al/], [['src/Nope.svelte'], /there is no file at .*Nope\.svelte/]]) {
    const r = run(...args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, why);
  }
  assert.match(run().stdout, /^dis-lint: no findings, 5 files checked/);
  fs.writeFileSync(path.join(app, 'src/About.svelte'), '<style>\n  p { color: #ff0000; }\n  b { color: #00ff00; }\n</style>\n');
  const r = run();
  assert.equal(r.status, 1);
  assert.equal(r.stdout.match(/Raw colour/g).length, 1, 'each explanation once');
  assert.match(r.stdout, /^hex \(2\)/m);
  assert.match(r.stdout, /^ {2}src\/About\.svelte\n {4}:2 {2}#ff0000 → no token is close\n {4}:3 {2}#00ff00 → no token is close$/m);
  assert.match(r.stdout, /2 findings in 1 file, 5 files checked/);
  fs.writeFileSync(path.join(app, 'src/About.svelte'), '<style>\n  p { color: #ff0000; }\n  b { color: #ff0000; }\n</style>\n');
  assert.match(run().stdout, /^ {2}src\/About\.svelte:2, 3 {2}#ff0000 → no token is close$/m, 'the same problem is said once per file');
  const away = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-lint.mjs'), '--app', app], { cwd: ROOT, encoding: 'utf8' }).stdout;
  assert.match(away, /^In .+\n[\s\S]*^ {2}src\/About\.svelte:2, 3 /m, 'the folder is said once');
});

test('compare: frames what changed and tells the expected from the unexpected', async () => {
  const { changedZones, compare, encodePng: encode } = await import('../tools/dis-compare.mjs');
  const { decodePng } = await import('../tools/dis-capture.mjs');
  const dir = tempDir('app');
  const image = (name, rects, width = 200) => {
    const data = Buffer.alloc(width * 120 * 3, 0xf0);
    for (const [x, y, w, h] of rects) for (let r = y; r < y + h; r++) data.fill(0x20, (r * width + x) * 3, (r * width + x + w) * 3);
    const file = path.join(dir, name);
    fs.writeFileSync(file, encode({ width, height: 120, data }));
    return file;
  };
  const before = image('antes.png', [[10, 10, 40, 10]]);
  const after = image('después.png', [[10, 10, 60, 10], [150, 90, 12, 12]]);
  const { share, zones } = changedZones(decodePng(fs.readFileSync(before)), decodePng(fs.readFileSync(after)));
  assert.deepEqual(zones, [[50, 10, 20, 10], [150, 90, 12, 12]]);
  assert.equal(share, (200 + 144) / (200 * 120));

  const m = compare({ before, after, out: dir, expect: [[0, 0, 100, 40]], lang: 'es' });
  assert.match(m.verdicts.change, /^1\.4|^1% of the screen in 2 area/);
  assert.match(m.verdicts.outside, /^1 area\(s\) changed outside what was expected: 150,90,12,12$/);
  const html = fs.readFileSync(m.page, 'utf8');
  assert.match(html, /<html lang="es">[\s\S]*en 2 zonas\.[\s\S]*1 zona cambió fuera de lo previsto\./);
  assert.equal(html.match(/data:image\/png/g).length, 2, 'each capture is embedded once');
  const side = decodePng(fs.readFileSync(m.files[0]));
  assert.deepEqual([side.width, side.height], [416, 120]);

  // A zone inside the frame of another is part of it, and a tiny one shows enough around it to be recognized.
  const ring = image('ring.png', [[10, 10, 40, 10], [60, 20, 120, 2], [60, 90, 120, 2], [60, 20, 2, 72], [178, 20, 2, 72], [110, 55, 8, 8]]);
  assert.deepEqual(changedZones(decodePng(fs.readFileSync(before)), decodePng(fs.readFileSync(ring))).zones, [[60, 20, 120, 72]]);
  assert.match(html, /<a href="#area-1" aria-label="Zona 1, no prevista"/);
  assert.match(html, /<section id="area-1">[\s\S]*?aspect-ratio:200\/120/);

  assert.match(compare({ before, after: before, out: dir }).verdicts.change, /^none/);
  assert.throws(() => compare({ before, after: image('wide.png', [], 210), out: dir }), /different widths \(200 and 210 px\)/);
});

test('compare: a misspelled option, an unknown language or a file that is not a picture stops it', () => {
  const dir = tempDir('compare');
  const file = path.join(dir, 'page.png');
  fs.writeFileSync(file, '<!doctype html>');
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools/dis-capture.mjs'), 'compare', file, file, '--out', dir, ...args], { encoding: 'utf8' });
  assert.match(run('--expet', '0,0,9,9').stdout, /^cannot use --expet/);
  assert.match(run('--lang', 'fr').stdout, /^cannot use fr/);
  assert.match(run().stdout, /is not a PNG image/);
  assert.equal(run('--help').status, 0);
});

test('compare: tells what changed from what only moved', async () => {
  const { changedZones } = await import('../tools/dis-compare.mjs');
  // A page of rows, each with a mark of its own, beside a column that stays put.
  const page = (rows, height = 40 + rows.length * 30) => {
    const [width, data] = [256, Buffer.alloc(256 * height * 3, 0xf0)];
    const fill = (x, y, w, h, c) => { for (let r = y; r < Math.min(y + h, height); r++) data.fill(c, (r * width + x) * 3, (r * width + x + w) * 3); };
    fill(0, 0, 64, height, 0xd0);
    fill(10, 10, 30, 8, 0x20);
    rows.forEach((n, i) => { for (let b = 0; b < 10; b++) if ((n * 37 + b * b) % 3) fill(70 + ((n * 13 + b * 7) % 90), 44 + i * 30 + b, 20 + ((n + b) % 9), 1, 0x20); });
    return { width, height, channels: 3, data };
  };
  const all = [1, 2, 3, 4, 5, 6, 7, 8];
  const near = ([x, y, w, h], [X, Y, W, H]) => x >= X - 2 && y >= Y - 2 && x + w <= X + W + 2 && y + h <= Y + H + 2;

  const added = changedZones(page(all), page([1, 2, 30, 3, 4, 5, 6, 7, 8]));
  assert.ok(added.zones.length && added.zones.every((z) => near(z, [64, 104, 192, 12])), JSON.stringify(added.zones));
  assert.deepEqual(added.moved.map((m) => m.by), [30], 'the rows below are the same ones, lower');

  const removed = changedZones(page(all), page([1, 2, 4, 5, 6, 7, 8]));
  assert.deepEqual(removed.moved.map((m) => m.by), [-30]);
  assert.ok(removed.zones.length && removed.rows.every((row) => row >= 104 && row < 116), 'what is gone is shown where it was');

  const both = changedZones(page(all), page([30, 1, 2, 3, 4, 5, 31, 7, 8]));
  assert.deepEqual(both.moved.map((m) => m.by), [30]);
  assert.ok(both.zones.some((z) => near(z, [64, 44, 192, 12])) && both.zones.some((z) => near(z, [64, 224, 192, 12])), 'a change inside what moved is still a change');

  // Nothing moved: what was erased is a change, however empty its place is now.
  const erased = changedZones(page(all), page([1, 2, 3, 4, 5, 6, 7], 280));
  assert.deepEqual(erased.moved, []);
  assert.ok(erased.zones.length > 0);
  assert.deepEqual(changedZones(page(all), page(all)), { share: 0, zones: [], rows: [], moved: [], hairlines: 0 });
});

test('capture: every PNG filter is read the same way', async () => {
  const { decodePng } = await import('../tools/dis-capture.mjs');
  const { encodePng } = await import('../tools/dis-compare.mjs');
  const [width, height] = [7, 11];
  const data = Buffer.from(Array.from({ length: width * height * 3 }, (_, i) => (i * i * 31 + i * 7) & 255));
  const plain = encodePng({ width, height, data });
  // The same picture, each row written with another filter: none, sub, up, average, Paeth, the first row included.
  const stride = width * 3;
  for (let first = 0; first < 5; first++) {
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
      const filter = (first + y) % 5;
      raw[y * (stride + 1)] = filter;
      for (let x = 0; x < stride; x++) {
        const at = (dx, dy) => (x - dx < 0 || y - dy < 0 ? 0 : data[(y - dy) * stride + x - dx]);
        const [a, b, c] = [at(3, 0), at(0, 1), at(3, 1)];
        const p = a + b - c;
        const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
        raw[y * (stride + 1) + 1 + x] = data[y * stride + x] - [0, a, b, (a + b) >> 1, paeth][filter];
      }
    }
    const body = zlib.deflateSync(raw);
    const at = plain.indexOf('IDAT') - 4;
    const chunk = Buffer.alloc(body.length + 12);
    chunk.writeUInt32BE(body.length, 0);
    chunk.write('IDAT', 4, 'latin1');
    body.copy(chunk, 8);
    assert.ok(decodePng(Buffer.concat([plain.subarray(0, at), chunk, plain.subarray(at + 12 + plain.readUInt32BE(at))])).data.equals(data), `first row with filter ${first}`);
  }
});

test('capture: refuses input that would never reach the window', () => {
  if (!['win32', 'darwin'].includes(process.platform)) return;
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-capture.mjs'), ...args], { encoding: 'utf8' });
  for (const [args, why] of [[['--key', 'a', '--duration', '100'], /must be longer than --at/], [['--click', '12'], /--click is x,y/], [['--duration', 'long'], /are milliseconds/]]) {
    const r = run('frames', '--pid', '1', ...args);
    assert.equal(r.status, 2);
    assert.match(r.stdout, why);
  }
});

test('installer: --check ends by saying where things stand', () => {
  const home = tempDir('home');
  fs.mkdirSync(path.join(home, '.claude'));
  assert.match(installer(home, '--check').stdout, /[1-9]\d* to fix: run the installer/);
  installer(home);
  assert.match(installer(home, '--check').stdout, /Everything is installed and up to date\./);
});

test('dis-lint says which token to use for a loose value', async () => {
  const app = makeApp();
  const w = (rel, text) => fs.writeFileSync(path.join(app, rel), text);
  w('src/app.css', `:root {
  --accent: #f59e0b;
  --brand: var(--accent);
  --surface: light-dark(#ffffff, #171518);
  --radius-card: 16px; --time-fast: 120ms; --space-2: 8px;
}
.card { --local: #00ff00; }
`);
  w('src/About.svelte', `<style>
  a { color: #f59e0b; }
  b { color: rgb(245 158 10); }
  i { color: #171518; }
  p { color: #00ff00; }
  u { border-radius: 15px; }
  s { transition: opacity 0.12s; }
  em { padding: 9px 40px; }
  q { color: rgb(255 255 255 / 0.5); }
</style>
`);
  w('src/Card.tsx', 'export const Card = () => <p style={{ color: "#f59e0b" }} />;\n');
  const { globalClasses, lintFile, loadConfig } = await import('../tools/dis-lint.mjs');
  const cfg = loadConfig(app);
  const lint = (rel) => lintFile(path.join(app, rel), app, cfg, globalClasses(app, cfg)).map((f) => f.msg.slice(f.msg.indexOf(').') + 3));
  assert.deepEqual(lint('src/About.svelte'), [
    '(#f59e0b → var(--accent) or var(--brand), same value; choose by meaning)',
    '(rgb(245 158 10) → var(--accent) or var(--brand), same value; choose by meaning)',
    '(#171518 → var(--surface) in the dark theme, same value)',
    '(#00ff00 → no token is close)',
    '(15px → var(--radius-card), the closest)',
    '(0.12s → var(--time-fast), same value)',
    '(padding: 9px 40px; 9px → var(--space-2), the closest; 40px → no token is close)',
    '(rgb(255 255 255 / 0.5) → no token is close)',
  ]);
  assert.match(lint('src/Card.tsx')[0], /var\(--accent\)/);
});

test('colours are compared as people see them, however they are written', async () => {
  const { parseColour } = await import('../tools/dis-tokens.mjs');
  for (const same of ['#f00', '#ff0000ff', 'rgb(255, 0, 0)', 'rgb(100% 0% 0%)', 'hsl(0 100% 50%)', 'hsl(1turn, 100%, 50%)', 'oklch(62.8% 0.2577 29.23)']) {
    parseColour('#ff0000').forEach((v, i) => assert.ok(Math.abs(parseColour(same)[i] - v) < 0.002, same));
  }
  for (const other of ['red', 'rgb(var(--x))', 'rgb(from red r g b)', '#12345', 'oklch(none 0 0)', '']) assert.equal(parseColour(other), null, other);
});

test('dis-init drafts the design record, and only the user can make it count', async () => {
  const app = makeApp();
  fs.rmSync(path.join(app, '.design-intelligence'), { recursive: true });
  fs.writeFileSync(path.join(app, 'src/About.svelte'), '<select><option>{one}</option></select>\n<style>\n  p { color: #f59e0a; font-family: "Inter", sans-serif; }\n</style>\n');
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-init.mjs'), '--app', app, ...args], { encoding: 'utf8' });
  const dir = path.join(app, '.design-intelligence');

  assert.match(run('--dry-run', '--lang', 'es').stdout, /1 color con nombre \(`--accent`\); 1 color suelto en 1 archivo\./);
  assert.ok(!fs.existsSync(dir), 'a dry run writes nothing');

  assert.equal(run().status, 0);
  const draft = fs.readFileSync(path.join(dir, 'direction.draft.md'), 'utf8');
  assert.match(draft, /`#f59e0a` × 1: var\(--accent\), same value/);
  assert.match(draft, /`"Inter", sans-serif`/);
  assert.match(draft, /native selects:\*\* `src\/About\.svelte`/);
  assert.match(draft, /"globalsCss": "src\/theme\.css"/);
  assert.match(fs.readFileSync(path.join(dir, 'components.draft.md'), 'utf8'), /\[`PrimaryButton`\]\(\.\.\/src\/PrimaryButton\.svelte\) \| 2 files/);

  const { findApp } = await import('../tools/dis-lint.mjs');
  assert.equal(findApp(path.join(app, 'src/About.svelte')), null, 'a draft is not an accepted direction');
  const again = run();
  assert.equal(again.status, 2);
  assert.match(again.stderr, /direction\.draft\.md already exists and is never overwritten/);
  assert.equal(run('--lang', 'fr').status, 2);
});

test('dis-init counts the font sizes written as Tailwind classes', () => {
  const app = makeApp();
  fs.writeFileSync(path.join(app, 'src/About.svelte'), '<p class="text-sm md:text-lg text-center">a</p>\n<b class="text-sm text-[13px] text-red-500">b</b>\n');
  const draft = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-init.mjs'), '--app', app, '--dry-run'], { encoding: 'utf8' }).stdout;
  assert.match(draft, /3 font sizes in Tailwind classes \(`text-sm`, `text-lg`, `text-\[13px\]`\)/);
});

test('dis-init drafts say only what is there, in few words', () => {
  const app = makeApp();
  fs.writeFileSync(path.join(app, 'src/theme.css'), `@theme { --color-a: #111111; --color-b: #111111; --color-c: #111111; --color-d: #111111; --font-body: "Flag Emoji", "Fig Tree", sans-serif; --font-title: "Flag Emoji", Gloock, serif; }
    :root { --tw-ring-color: #f59e0b; font-family: "Fig Tree"; }\n`);
  fs.writeFileSync(path.join(app, 'src/About.svelte'), '<style>p { color: #111111; } b { color: #f59e0b; }</style>\n');
  const draft = (lang) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-init.mjs'), '--app', app, '--dry-run', '--lang', lang], { encoding: 'utf8' }).stdout;
  const en = draft('en');
  assert.match(en, /4 colour tokens/);
  assert.doesNotMatch(en, /--tw-/, "Tailwind's own switches are not tokens to use");
  assert.match(en, /`#111111` × 1: var\(--color-a\) or var\(--color-b\) or 2 more, same value; choose by meaning$/m);
  assert.match(en, /\*\*Type:\*\* `"Flag Emoji", "Fig Tree", sans-serif`; `"Flag Emoji", Gloock, serif`; no font sizes written\.$/m, 'each typeface once');
  assert.match(en, /\*\*Spacing, corners and motion:\*\* no tokens; no loose values\.$/m);
  assert.match(draft('es'), /var\(--color-a\) o var\(--color-b\) o 2 más, mismo valor; elige por significado$/m);
});

test('dis-init takes the folder with most components as the shared one, never the tests', async () => {
  const { survey } = await import('../tools/dis-init.mjs');
  const app = tempDir('app');
  for (const f of ['tests/components/a.tsx', 'web/auth/components/Login.tsx', 'web/modules/shared/components/Button.tsx', 'web/modules/shared/components/ui/Card.tsx']) {
    fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true });
    fs.writeFileSync(path.join(app, f), 'export default () => null;');
  }
  assert.equal(survey(app).cfg.componentsDir, 'web/modules/shared/components');
});

test('reply: valid reports are accepted however their list and headings are written', () => {
  const app = makeApp();
  const git = (...a) => spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', ...a], { cwd: app });
  fs.writeFileSync(path.join(app, 'src/Old.svelte'), '<p>{x}</p>\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-qm', 'x');
  fs.rmSync(path.join(app, 'src/Old.svelte'));
  const visit = 'Rosa, 61, wanted to pay from her phone and she paid at the first try.';
  const check = (entry, end = `**User visit:** ${visit}`) => checkReply(`### DIS — 1 fixed · No action needed\n\n**Fixed**\n${entry}\n\n${end}`, { bases: [app], visit: true });
  const entry = (detail) => `- **Tokens, not values (fixed):** ${detail}`;
  const good = entry('the colour is now a token (src/About.svelte:1).');
  assert.deepEqual(check(`${good}\n  - It follows the dark theme too.`), []);
  assert.deepEqual(check(good.replace('- ', '1. ')), []);
  assert.deepEqual(check(good, `**User visit:**\n\n${visit}`), []);
  assert.deepEqual(check(good, `#### User visit\n${visit}`), []);
  assert.deepEqual(check(entry('the colour is now a token ([About](src/About.svelte#L1)).')), []);
  assert.deepEqual(check(entry('the unused copy was deleted (src/Old.svelte:1).')), []);

  assert.match(check(entry('colours now use tokens.').replace('- ', '1. '))[0], /needs the file:line/, 'numbered entries are checked too');
  assert.match(check(entry('the unused copy was deleted (src/Never.svelte:1).'))[0], /does not exist/);
  assert.match(check(entry('the colour is now a token (src/Old.svelte:1).'))[0], /does not exist/);
  assert.match(check(good, '**User visit:**\n\n').join(), /visit/i);
});

test('hook: a repeated block does not repeat the instructions', () => {
  const app = makeApp();
  const session = newSession();
  hook({ hook_event_name: 'PostToolUse', session_id: session, cwd: app, tool_input: { file_path: path.join(app, 'src/Checkout.svelte'), new_string: 'x' } });
  const stop = () => hook({ hook_event_name: 'Stop', session_id: session, cwd: app, last_assistant_message: 'done' }).reason;
  const [first, second] = [stop(), stop()];
  assert.match(first, /<rule name> \(fixed\)/);
  assert.match(second, /attempt 2\/3/);
  assert.ok(second.length < first.length / 2, `${second.length} of ${first.length}`);
});

test('the direction record is read as the documentation writes it', async () => {
  const { checkDirection } = await import('../tools/dis-lint.mjs');
  const app = makeApp();
  const example = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').match(/```yaml\n([\s\S]*?)```/)[1];
  fs.writeFileSync(path.join(app, 'docs/decisions/DR-0012-visual-direction.md'), '---\nstatus: accepted\n---\n');
  const check = (text) => {
    fs.writeFileSync(path.join(app, '.design-intelligence/direction.md'), text);
    return checkDirection(app).map((f) => f.msg).join();
  };
  assert.equal(check(example), '', 'the example in the README, comments included');
  assert.match(check('---\ndecision:\naccepted:\ncomponents: components.md\n---\n'), /once the user accepts the direction/, 'an empty value is not the next line');
});

test('dis-check stops a commit only for the findings it adds', () => {
  const repo = makeApp();
  const env = { ...process.env, GITHUB_ACTIONS: '' };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]; // the tests may run inside a commit hook
  const git = (...a) => spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', ...a], { cwd: repo, encoding: 'utf8', env });
  const check = (args = [], more = {}) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-check.mjs'), ...args], { cwd: repo, encoding: 'utf8', env: { ...env, ...more } });
  const about = path.join(repo, 'src/About.svelte');
  const style = (...lines) => fs.writeFileSync(about, `<style>\n${lines.join('\n')}\n</style>\n`);
  git('init', '-q', '-b', 'main');
  git('config', 'core.hooksPath', path.join(repo, '.git/hooks')); // whatever this machine uses for every repository
  style('p { color: #111111; }');
  git('add', '.');
  git('commit', '-qm', 'before DIS');

  assert.match(check(['--install']).stderr, /already manages its commit hooks/, 'a shared hooks folder is left alone');
  git('config', '--unset', 'core.hooksPath');
  assert.equal(check(['--install']).status, 0);

  style('', 'p { color: #111111; }');
  git('add', '.');
  assert.equal(git('commit', '-qm', 'older finding').status, 0);

  style('', 'p { color: #111111; }', 'b { color: #f59e0b; }');
  git('add', '.');
  fs.writeFileSync(about, 'not staged');
  const stopped = git('commit', '-qm', 'new finding');
  assert.equal(stopped.status, 1);
  assert.match(stopped.stdout + stopped.stderr, /About\.svelte:4 {2}#f59e0b → var\(--accent\)[\s\S]*1 new finding[\s\S]*1 older one does not count/);

  git('switch', '-qc', 'feature');
  assert.equal(git('commit', '-qnm', 'skipped').status, 0);
  const ci = check(['--base', 'main'], { GITHUB_ACTIONS: 'true' });
  assert.equal(ci.status, 1);
  assert.match(ci.stdout, /^::error file=src\/About\.svelte,line=4,title=DIS::/m);

  git('checkout', '-q', '--', '.');
  git('mv', 'src/About.svelte', 'src/Año nuevo.svelte');
  assert.match(check().stdout, /nothing new in 1 UI file/, 'a renamed file keeps its older findings');
  assert.equal(check(['--base', 'nowhere']).status, 2, 'a check that cannot run is not a finding');

  assert.equal(check(['--uninstall']).status, 0);
  const own = path.join(repo, '.git/hooks/pre-commit');
  assert.ok(!fs.existsSync(own));
  fs.writeFileSync(own, '#!/bin/sh\necho mine\n');
  assert.equal(check(['--install']).status, 2);
  check(['--uninstall']);
  assert.equal(fs.readFileSync(own, 'utf8'), '#!/bin/sh\necho mine\n', 'a hook of the user is never touched');
});

test('dis-check: moved code and the other side of a merge are not new findings', () => {
  const repo = makeApp();
  const env = { ...process.env, GITHUB_ACTIONS: '' };
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  const git = (...a) => spawnSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'core.hooksPath=none', ...a], { cwd: repo, encoding: 'utf8', env });
  const check = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-check.mjs'), ...args], { cwd: repo, encoding: 'utf8', env });
  const put = (name, ...colours) => fs.writeFileSync(path.join(repo, 'src', name), `<style>\n${colours.map((c, i) => `  .c${i} { color: ${c}; }`).join('\n')}\n</style>\n`);
  const save = () => (git('add', '-A'), git('commit', '-qm', 'x'));
  git('init', '-q', '-b', 'main');
  put('Big.svelte', '#111111', '#222222');
  fs.writeFileSync(path.join(repo, 'note'), 'start');
  save();

  fs.writeFileSync(path.join(repo, 'src/Part.svelte'), '<style>\n  .c1 { color: #222222; }\n</style>\n');
  put('Big.svelte', '#111111');
  git('add', '-A');
  assert.match(check().stdout, /nothing new in 2 UI files/, 'a component split in two');
  fs.writeFileSync(path.join(repo, 'src/Part.svelte'), '<style>\n  .c1 { color: #222222; }\n  .c1 { color: #222222; }\n</style>\n');
  git('add', '-A');
  assert.match(check().stdout, /1 new finding in/, 'moved once, copied once');
  git('reset', '-q', '--hard');

  git('switch', '-qc', 'other');
  put('Theirs.svelte', '#333333');
  fs.writeFileSync(path.join(repo, 'note'), 'theirs');
  save();
  git('switch', '-q', 'main');
  fs.writeFileSync(path.join(repo, 'note'), 'mine');
  save();
  assert.notEqual(git('merge', 'other').status, 0, 'the note is in conflict');
  fs.writeFileSync(path.join(repo, 'note'), 'both');
  git('add', '-A');
  assert.match(check().stdout, /nothing new in 1 UI file/, 'what the other branch brings');
  put('Theirs.svelte', '#333333', '#444444');
  git('add', '-A');
  assert.match(check().stdout, /1 new finding in/, 'what is added while merging');

  assert.match(check('--base', 'nowhere').stderr, /nowhere and this branch cannot be compared.*fetch-depth: 0/);
});

test('dis-lint: in component code, a link or a selector is not a colour', async () => {
  const { lintCode, loadConfig } = await import('../tools/dis-lint.mjs');
  const found = (line) => lintCode(line, 'src/Nav.tsx', loadConfig(tempDir('none')), () => false, { catalog: false }).filter((f) => f.rule === 'hex').length;
  for (const line of ['<a href="#add">x</a>', "<Link to={'#fade'}>x</Link>", 'document.querySelector("#feed")', "el.closest('#cafe')", '<b title="#faded">x</b>']) assert.equal(found(line), 0, line);
  for (const line of ['<i style={{ color: "#add" }} />', "colours.push('#fade12')", "animate({ to: '#feedaa' })", "fill('#12345678')"]) assert.equal(found(line), 1, line);
});

test('dis-people: someone leaves only after repeating their visit with success, and leaves nothing behind', () => {
  const app = makeApp();
  const people = path.join(app, '.design-intelligence/people');
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-people.mjs'), '--app', app, ...args], { encoding: 'utf8' });
  assert.match(run().stdout, /Nobody is waiting/);
  fs.mkdirSync(people);
  fs.writeFileSync(path.join(people, 'pedro.mjs'), "export default { who: 'Pedro, 34', goal: 'Post a recipe', left: 'The photo was gone', async visit() {} };\n");
  assert.match(run().stdout, /pedro {2}Pedro, 34\n {2}wants {4}Post a recipe\n {2}annoyed {2}The photo was gone/);

  const edit = { hook_event_name: 'PreToolUse', session_id: newSession(), cwd: app, tool_input: { file_path: path.join(app, 'src/About.svelte'), new_string: 'x' } };
  assert.match(hook(edit).hookSpecificOutput.additionalContext, /still waiting for a fix: pedro/);
  assert.doesNotMatch(hook(edit).hookSpecificOutput.additionalContext, /pedro/, 'said once per session');

  assert.match(run('happy', 'pedro').stderr, /has not repeated their visit/);
  const record = (reached) => fs.writeFileSync(path.join(people, 'pedro.json'), JSON.stringify({ visits: 1, reached, why: 'no button' }));
  record(false);
  assert.match(run('happy', 'pedro').stderr, /did not reach their goal/);
  record(true);
  assert.match(run('happy', 'pedro').stdout, /someone new takes their place/);
  assert.ok(!fs.existsSync(people));
  assert.match(run('happy', '../direction').stderr, /is not waiting/);
  assert.match(run('visit', 'pedro').stderr, /needs --base/);
});

test('dis-people: one script that cannot be read does not hide the other people', () => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'dis-'));
  const people = path.join(app, '.design-intelligence', 'people');
  fs.mkdirSync(people, { recursive: true });
  const script = (who) => `export default { who: '${who}', goal: 'Pay', left: 'No total', async visit() {} };`;
  fs.writeFileSync(path.join(people, 'ana.mjs'), script('Ana, 30'));
  fs.writeFileSync(path.join(people, 'beto.mjs'), 'export default {');
  fs.writeFileSync(path.join(people, 'zoe.mjs'), script('Zoe, 50'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'dis-people.mjs'), '--app', app], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stdout, /Ana, 30[\s\S]+beto {2}is waiting, but not readable\n.+beto\.mjs cannot be read[\s\S]+Zoe, 50/);
  fs.rmSync(app, { recursive: true, force: true });
});

test('dis-people: a visit that could not start does not count against the person', async () => {
  const app = makeApp();
  const people = path.join(app, '.design-intelligence/people');
  fs.mkdirSync(people);
  fs.writeFileSync(path.join(people, 'pedro.mjs'), "export default { who: 'Pedro, 34', goal: 'Post a recipe', left: 'The photo was gone', device: 'Nokia 3310', async visit() {} };\n");
  const playwright = path.join(app, 'node_modules/@playwright/test');
  fs.mkdirSync(playwright, { recursive: true });
  fs.writeFileSync(path.join(playwright, 'package.json'), '{"name":"@playwright/test","main":"index.js"}');
  fs.writeFileSync(path.join(playwright, 'index.js'), 'module.exports = { devices: {}, chromium: { launch: async () => ({ close: async () => {} }) } };');
  const visit = (base) => new Promise((done) => execFile(process.execPath, [path.join(ROOT, 'tools', 'dis-people.mjs'), '--app', app, 'visit', 'pedro', '--base', base], (error, _, stderr) => done([error?.code, stderr])));
  const folders = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('dis-people-')).length;
  const before = folders();
  const server = net.createServer((s) => s.on('error', () => {}).end()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const [device, off, wrong] = [await visit(base), await new Promise((r) => server.close(r)).then(() => visit(base)), await visit('5173')];
  assert.equal(device[0], 2);
  assert.match(device[1], /pedro could not open a browser: .*Nokia 3310/);
  assert.doesNotMatch(device[1], /\n\s+at /, 'a message, not a stack');
  assert.equal(off[0], 2);
  assert.match(off[1], /nothing answers at http/);
  assert.match(wrong[1], /5173 is not an address/);
  assert.ok(!fs.existsSync(path.join(people, 'pedro.json')), 'nothing is recorded');
  assert.equal(folders(), before, 'and no empty folder is left');
});
