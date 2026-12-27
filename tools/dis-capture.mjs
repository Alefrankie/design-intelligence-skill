#!/usr/bin/env node
// dis-capture: runtime evidence for any UI, whatever it is built with. It captures the composed window from the
// outside, so a GPUI, WinUI, Electron, Flutter, Qt or browser window is measured the same way, and it analyses the
// frames itself instead of leaving the judgement to the agent's eyes.
//
//   node dis-capture.mjs shot   --pid <pid> | --window <title or process text>
//   node dis-capture.mjs frames --pid <pid> [--duration 800] [--key "{TAB}" | --click x,y] [--at 150]
//   node dis-capture.mjs compare <before> <after> [--expect x,y,w,h]... [--lang es]
//
// shot    one capture of the window (check it renders, compare with a board).
// frames  a sequence of captures; with --key or --click it triggers the interaction itself at --at ms
//         (SendKeys syntax: "{TAB}", "{ESC}", "^b"; click coordinates relative to the window).
//         Without a trigger it measures stability: anything that changes on screen while nothing is done
//         (--focus brings the window to the front first; frames are read from the screen, so it must be visible).
// compare before and after of a change, from two manifests or PNGs of the same width, on any platform: a page for
//         the user with what changed framed and what only moved, and a verdict. With --expect (the area meant to change, repeatable) it
//         also says what changed outside it (dis-compare.mjs).
//
// Writes the images and a manifest (dis-capture-<stamp>.json) to --out (default: <app>/.design-intelligence/evidence,
// or the temp folder outside an app) and prints a summary. Cite the manifest in "Runtime evidence:"; the DIS hook
// checks that it exists, belongs to this session and supports the rules marked as satisfied.
// In an app, each new capture removes the ones of DIS that are more than 30 days old; other files are never touched.
// Triggers move focus to the window: use a test instance, never the user's working window, for --key and --click.
// Windows: shot and frames (capture-win.ps1). macOS: shot only (capture-mac.js + screencapture; the app running the
// agent needs the Screen Recording permission), because its capture is too slow to judge motion. Other platforms
// report that runtime capture is unavailable, and the rules it would prove stay unverified.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { findApp } from './dis-lint.mjs';
import { prune } from './dis-page.mjs';

const HERE = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const CHANGE = 0.0005; // fraction of sampled pixels; below this a frame counts as unchanged

/** The area that covers the changes of these frames: [x, y, w, h], or null without frames. */
const region = (frames) => frames.reduce((b, [, , x, y, w, h]) => (b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[0] + b[2], x + w) - Math.min(b[0], x), Math.max(b[1] + b[3], y + h) - Math.min(b[1], y)] : [x, y, w, h]), null);

/** Turns raw frame stats into verdicts the hook and the agent can rely on. */
export function analyse(m, { key = '', click = '' } = {}) {
  const verdicts = {};
  if (m.blank) verdicts.render = 'blank: the capture is empty, so it proves nothing about the UI';
  if (m.mode !== 'frames') return verdicts;
  const [cx, cy, cw, ch] = m.window.client ?? [0, 0, m.window.rect[2], m.window.rect[3]];
  const after = (m.frame_stats ?? []).filter(([t]) => m.trigger_ms == null || t >= m.trigger_ms);
  // What already moved before the trigger (a spinner, a clock) is not an answer to it: only a change beyond that area is.
  const own = m.trigger_ms == null ? null : region((m.frame_stats ?? []).filter(([t, c]) => t < m.trigger_ms && c > CHANGE));
  const beyond = ([, , x, y, w, h]) => x < own[0] - 2 || y < own[1] - 2 || x + w > own[0] + own[2] + 2 || y + h > own[1] + own[3] + 2;
  const moving = after.filter((f) => f[1] > CHANGE && (!own || beyond(f)));
  const span = moving.length ? moving[moving.length - 1][0] - moving[0][0] : 0;
  const box = region(moving);
  if (m.trigger_ms == null) {
    verdicts.stability = moving.length ? `changed without interaction in ${moving.length} frame(s), region ${box.join(',')}: loading shift, live content or a running animation` : 'stable: nothing moved';
    return verdicts;
  }
  if (!moving.length) verdicts.motion = own ? `unproven: only the area that already moved before the trigger (${own.join(',')}) changed; stop that movement and capture again` : 'none: nothing changed after the trigger';
  else if (moving.length >= 3 && span >= 80) verdicts.motion = `animated: ${moving.length} changing frames over ${span} ms`;
  else verdicts.motion = `cut: the change happened in ${moving.length} frame(s) over ${span} ms, not a perceptible transition`;
  if (box) {
    const edges = [box[0] <= cx + 2 && 'left', box[1] <= cy + 2 && 'top', box[0] + box[2] >= cx + cw - 2 && 'right', box[1] + box[3] >= cy + ch - 2 && 'bottom'].filter(Boolean);
    verdicts.edges = edges.length ? `the change reaches the window's ${edges.join(' and ')} edge: an overlay there may be cut` : 'inside the window';
  }
  if (/\{TAB\}|\+\{TAB\}/i.test(key)) verdicts.focus = moving.length ? `focus indicator visible (region ${box.join(',')})` : own ? `unproven: Tab changed nothing beyond the area that already moved (${own.join(',')})` : 'no visible focus indicator: Tab changed nothing on screen';
  return verdicts;
}

/** Decodes an 8-bit, non-interlaced PNG (greyscale, RGB or RGBA): { width, height, channels, data }. */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8;
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') [width, height, depth, type, interlace] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8], body[9], body[12]];
    else if (kind === 'IDAT') idat.push(body);
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  if (depth !== 8 || !channels || interlace) throw new Error(`unsupported PNG (bit depth ${depth}, colour type ${type}, interlace ${interlace})`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = data.subarray(y * stride, (y + 1) * stride);
    const up = y ? data.subarray((y - 1) * stride, y * stride) : null;
    // One loop per filter: a capture has millions of bytes and this is where the time goes.
    if (filter === 0 || (filter === 2 && !up)) line.copy(out);
    else if (filter === 2) for (let x = 0; x < stride; x++) out[x] = line[x] + up[x];
    else if (filter === 1 || (filter === 4 && !up)) {
      for (let x = 0; x < channels; x++) out[x] = line[x];
      for (let x = channels; x < stride; x++) out[x] = line[x] + out[x - channels];
    } else if (filter === 3) {
      for (let x = 0; x < stride; x++) out[x] = line[x] + (((x < channels ? 0 : out[x - channels]) + (up ? up[x] : 0)) >> 1);
    } else {
      for (let x = 0; x < channels; x++) out[x] = line[x] + up[x];
      for (let x = channels; x < stride; x++) {
        const a = out[x - channels], b = up[x], c = up[x - channels];
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - c - c);
        out[x] = line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
    }
  }
  return { width, height, channels, data };
}

/** True when the image is one flat colour (or fully transparent): a capture that shows no UI. */
export function isBlank({ width, height, channels, data }) {
  const at = (i) => (channels >= 3 ? [data[i], data[i + 1], data[i + 2]] : [data[i], data[i], data[i]]);
  const alpha = (i) => (channels === 4 ? data[i + 3] : channels === 2 ? data[i + 1] : 255);
  const first = at(0);
  let total = 0, differ = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * channels;
      const p = at(i);
      total++;
      if (alpha(i) > 0 && Math.abs(p[0] - first[0]) + Math.abs(p[1] - first[1]) + Math.abs(p[2] - first[2]) > 24) differ++;
    }
  }
  return !total || differ / total < 0.0002;
}

/** macOS: finds the window with capture-mac.js and captures it with screencapture (shot only). */
function captureMac({ mode, pid, match, out }) {
  if (mode !== 'shot') {
    return { error: 'frames needs Windows: macOS cannot capture frames fast enough to judge motion. Use shot for appearance and report (motion) rules as unverified' };
  }
  const found = spawnSync('osascript', ['-l', 'JavaScript', path.join(HERE, 'capture-mac.js'), String(pid || 0), match], { encoding: 'utf8', timeout: 20000 });
  let w;
  try {
    w = JSON.parse(found.stdout.trim());
  } catch {
    return { error: (found.stderr || 'window lookup failed').trim().slice(0, 500) };
  }
  if (w.error) return w;
  fs.mkdirSync(out, { recursive: true });
  const captured = new Date();
  const file = path.join(out, `shot-${captured.toISOString().replace(/[:.]/g, '-')}.png`);
  const shot = spawnSync('screencapture', ['-x', '-o', `-l${w.id}`, file], { encoding: 'utf8', timeout: 20000 });
  if (shot.status !== 0 || !fs.existsSync(file)) {
    return { error: `screencapture failed${shot.stderr ? `: ${shot.stderr.trim()}` : ''}. Grant Screen Recording to the app running the agent (System Settings > Privacy & Security) and run again` };
  }
  let blank = false;
  try {
    blank = isBlank(decodePng(fs.readFileSync(file)));
  } catch {
    // An image this decoder does not read is still evidence; it just is not checked for blankness.
  }
  return {
    tool: 'dis-capture', platform: 'macos', mode,
    window: { pid: w.pid, process: w.process, title: w.title, rect: w.rect },
    captured_at: captured.toISOString(), blank, files: [file],
  };
}

/** Windows: capture-win.ps1 finds, triggers and captures the window. */
function captureWin({ mode, pid, match, out, key, click }) {
  const ps = [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'capture-win.ps1'),
    '-ProcessId', String(pid || 0), '-Match', match, '-OutDir', out, '-Mode', mode,
    '-DurationMs', String(arg('duration', 800)), '-TriggerAtMs', String(arg('at', 150)),
    ...(key ? ['-Key', key] : []), ...(click ? ['-Click', click] : []), ...(process.argv.includes('--focus') ? ['-Focus'] : []),
  ];
  const r = spawnSync('powershell', ps, { encoding: 'utf8', timeout: 120000 });
  try {
    return JSON.parse(r.stdout.trim().split('\n').pop());
  } catch {
    return { error: (r.stderr || r.stdout || 'capture failed').trim().slice(0, 500) };
  }
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const evidenceDir = (app) => path.resolve(arg('out', app ? path.join(app, '.design-intelligence', 'evidence') : path.join(os.tmpdir(), 'dis-evidence')));

/** Writes the manifest next to the images and prints what the agent cites. */
function record(m, out, app, cited = []) {
  // Evidence is per machine and per session: keep it out of version control.
  if (app && !fs.existsSync(path.join(out, '.gitignore'))) fs.writeFileSync(path.join(out, '.gitignore'), '*\n');
  const stamp = (m.mode === 'compare' ? new Date().toISOString() : m.captured_at).replace(/[:.]/g, '-');
  const manifest = path.join(out, `dis-capture-${stamp}.json`);
  fs.writeFileSync(manifest, JSON.stringify(m, null, 2));
  console.log(`manifest: ${manifest.replace(/\\/g, '/')}`);
  if (m.window) console.log(`window: ${m.window.process} (pid ${m.window.pid}) "${m.window.title}" ${m.window.rect[2]}x${m.window.rect[3]}`);
  if (m.page) console.log(`page: ${m.page.replace(/\\/g, '/')}`);
  for (const f of m.files) console.log(`image: ${f.replace(/\\/g, '/')}`);
  for (const [k, v] of Object.entries(m.verdicts)) console.log(`${k}: ${v}`);
  if (app && !arg('out')) prune(app, cited);
}

async function mainCompare() {
  const rest = process.argv.slice(3);
  const files = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));
  const expect = rest.flatMap((a, i) => (a === '--expect' ? [rest[i + 1] ?? ''] : []));
  // A misspelled option would leave out what it says, such as the area that was meant to change.
  const wrong = rest.find((a, i) => (a.startsWith('--') && !['--expect', '--lang', '--out', '--help'].includes(a)) || (rest[i - 1] === '--lang' && !['en', 'es'].includes(a)));
  if (rest.includes('--help') || wrong || files.length !== 2 || expect.some((e) => !/^\d+(,\d+){3}$/.test(e))) {
    if (wrong) console.log(`cannot use ${wrong}\n`);
    console.log('Usage: dis-capture.mjs compare <before> <after> [--expect x,y,w,h]... [--lang en|es] [--out dir]\nEach capture is a dis-capture manifest or a PNG.');
    process.exit(rest.includes('--help') ? 0 : 2);
  }
  const { compare } = await import('./dis-compare.mjs');
  const app = findApp(path.join(process.cwd(), 'any-file'));
  const out = evidenceDir(app);
  try {
    record(compare({ before: files[0], after: files[1], out, expect: expect.map((e) => e.split(',').map(Number)), lang: arg('lang', Intl.DateTimeFormat().resolvedOptions().locale.slice(0, 2)) }), out, app, files);
  } catch (e) {
    console.log(JSON.stringify({ tool: 'dis-capture', error: e.message }));
    process.exit(1);
  }
}

function main() {
  const mode = process.argv[2];
  if (mode === 'compare') return mainCompare();
  if (!['shot', 'frames'].includes(mode)) {
    console.log('Usage: dis-capture.mjs shot|frames --pid <pid> | --window <text> [--duration ms] [--key keys | --click x,y] [--at ms] [--out dir]\n       dis-capture.mjs compare <before> <after> [--expect x,y,w,h]... [--lang en|es] [--out dir]');
    process.exit(2);
  }
  const wrong = (why) => {
    console.log(why);
    process.exit(2);
  };
  // A misspelled option would capture something else without saying so.
  const known = ['pid', 'window', 'duration', 'key', 'click', 'at', 'out'];
  for (let i = 3; i < process.argv.length; i++) {
    if (process.argv[i] === '--focus') continue;
    if (!known.includes(process.argv[i].replace(/^--/, '')) || !process.argv[i].startsWith('--')) wrong(`unknown option ${process.argv[i]}. The options are ${known.map((k) => `--${k}`).join(', ')} and --focus.`);
    if (process.argv[++i] == null) wrong(`${process.argv[i - 1]} needs a value.`);
  }
  const [duration, at] = [Number(arg('duration', 800)), Number(arg('at', 150))];
  if (!(duration > 0) || !(at >= 0)) wrong('--duration and --at are milliseconds, such as --duration 800.');
  if (arg('click') && !/^\d+,\d+$/.test(arg('click'))) wrong('--click is x,y inside the window, such as --click 120,48.');
  if ((arg('key') || arg('click')) && duration <= at) wrong(`--duration (${duration}) must be longer than --at (${at}): the capture would end before the ${arg('key') ? 'key' : 'click'}.`);
  const backend = { win32: captureWin, darwin: captureMac }[process.platform];
  if (!backend) {
    console.log(JSON.stringify({ tool: 'dis-capture', error: `runtime capture is not implemented on ${process.platform}; report runtime rules as unverified` }));
    process.exit(3);
  }
  const app = findApp(path.join(process.cwd(), 'any-file')); // findApp starts from a file's folder
  const out = evidenceDir(app);
  const key = arg('key', '');
  const click = arg('click', '');
  const pid = Number(arg('pid', 0)) || 0;
  const match = arg('window', '');
  if (!pid && !match) {
    console.log('Pass --pid <pid> or --window <title or process text> to choose the window.');
    process.exit(2);
  }
  const m = backend({ mode, pid, match, out, key, click });
  if (m.error) {
    console.log(JSON.stringify({ tool: 'dis-capture', ...m }));
    process.exit(1);
  }
  m.trigger = key ? `key ${key}` : click ? `click ${click}` : null;
  m.verdicts = analyse(m, { key, click });
  record(m, out, app);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]).toLowerCase() === fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase()) main();
