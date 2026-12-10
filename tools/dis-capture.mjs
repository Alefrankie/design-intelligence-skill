#!/usr/bin/env node
// dis-capture: runtime evidence for any UI, whatever it is built with. It captures the composed window from the
// outside, so a GPUI, WinUI, Electron, Flutter, Qt or browser window is measured the same way, and it analyses the
// frames itself instead of leaving the judgement to the agent's eyes.
//
//   node dis-capture.mjs shot   --pid <pid> | --window <title or process text>
//   node dis-capture.mjs frames --pid <pid> [--duration 800] [--key "{TAB}" | --click x,y] [--at 150]
//
// shot    one capture of the window (check it renders, compare with a board).
// frames  a sequence of captures; with --key or --click it triggers the interaction itself at --at ms
//         (SendKeys syntax: "{TAB}", "{ESC}", "^b"; click coordinates relative to the window).
//         Without a trigger it measures stability: anything that changes on screen while nothing is done
//         (--focus brings the window to the front first; frames are read from the screen, so it must be visible).
//
// Writes the images and a manifest (dis-capture-<stamp>.json) to --out (default: <app>/.design-intelligence/evidence,
// or the temp folder outside an app) and prints a summary. Cite the manifest in "Runtime evidence:"; the DIS hook
// checks that it exists, belongs to this session and supports the rules marked as satisfied.
// Triggers move focus to the window: use a test instance, never the user's working window, for --key and --click.
// Windows only for now: other platforms report that runtime capture is unavailable.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findApp } from './dis-lint.mjs';

const HERE = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const CHANGE = 0.0005; // fraction of sampled pixels; below this a frame counts as unchanged

/** Turns raw frame stats into verdicts the hook and the agent can rely on. */
export function analyse(m, { key = '', click = '' } = {}) {
  const verdicts = {};
  if (m.blank) verdicts.render = 'blank: the capture is empty, so it proves nothing about the UI';
  if (m.mode !== 'frames') return verdicts;
  const [cx, cy, cw, ch] = m.window.client ?? [0, 0, m.window.rect[2], m.window.rect[3]];
  const after = (m.frame_stats ?? []).filter(([t]) => m.trigger_ms == null || t >= m.trigger_ms);
  const moving = after.filter(([, c]) => c > CHANGE);
  const span = moving.length ? moving[moving.length - 1][0] - moving[0][0] : 0;
  const box = moving.reduce((b, [, , x, y, w, h]) => (b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[0] + b[2], x + w) - Math.min(b[0], x), Math.max(b[1] + b[3], y + h) - Math.min(b[1], y)] : [x, y, w, h]), null);
  if (m.trigger_ms == null) {
    verdicts.stability = moving.length ? `changed without interaction in ${moving.length} frame(s), region ${box.join(',')}: loading shift, live content or a running animation` : 'stable: nothing moved';
    return verdicts;
  }
  if (!moving.length) verdicts.motion = 'none: nothing changed after the trigger';
  else if (moving.length >= 3 && span >= 80) verdicts.motion = `animated: ${moving.length} changing frames over ${span} ms`;
  else verdicts.motion = `cut: the change happened in ${moving.length} frame(s) over ${span} ms, not a perceptible transition`;
  if (box) {
    const edges = [box[0] <= cx + 2 && 'left', box[1] <= cy + 2 && 'top', box[0] + box[2] >= cx + cw - 2 && 'right', box[1] + box[3] >= cy + ch - 2 && 'bottom'].filter(Boolean);
    verdicts.edges = edges.length ? `the change reaches the window's ${edges.join(' and ')} edge: an overlay there may be cut` : 'inside the window';
  }
  if (/\{TAB\}|\+\{TAB\}/i.test(key)) verdicts.focus = moving.length ? `focus indicator visible (region ${box.join(',')})` : 'no visible focus indicator: Tab changed nothing on screen';
  return verdicts;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function main() {
  const mode = process.argv[2];
  if (!['shot', 'frames'].includes(mode)) {
    console.log('Usage: dis-capture.mjs shot|frames --pid <pid> | --window <text> [--duration ms] [--key keys | --click x,y] [--at ms] [--out dir]');
    process.exit(2);
  }
  if (process.platform !== 'win32') {
    console.log(JSON.stringify({ tool: 'dis-capture', error: `runtime capture is not implemented on ${process.platform}; report runtime rules as unverified` }));
    process.exit(3);
  }
  const app = findApp(path.join(process.cwd(), 'any-file')); // findApp starts from a file's folder

  const out = path.resolve(arg('out', app ? path.join(app, '.design-intelligence', 'evidence') : path.join(os.tmpdir(), 'dis-evidence')));
  const key = arg('key', '');
  const click = arg('click', '');
  const ps = [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(HERE, 'capture-win.ps1'),
    '-ProcessId', String(arg('pid', 0)), '-Match', arg('window', ''), '-OutDir', out, '-Mode', mode,
    '-DurationMs', String(arg('duration', 800)), '-TriggerAtMs', String(arg('at', 150)),
    ...(key ? ['-Key', key] : []), ...(click ? ['-Click', click] : []), ...(process.argv.includes('--focus') ? ['-Focus'] : []),
  ];
  const r = spawnSync('powershell', ps, { encoding: 'utf8', timeout: 120000 });
  let m;
  try {
    m = JSON.parse(r.stdout.trim().split('\n').pop());
  } catch {
    console.log(JSON.stringify({ tool: 'dis-capture', error: (r.stderr || r.stdout || 'capture failed').trim().slice(0, 500) }));
    process.exit(1);
  }
  if (m.error) {
    console.log(JSON.stringify(m));
    process.exit(1);
  }
  m.trigger = key ? `key ${key}` : click ? `click ${click}` : null;
  m.verdicts = analyse(m, { key, click });
  // Evidence is per machine and per session: keep it out of version control.
  if (app && !fs.existsSync(path.join(out, '.gitignore'))) fs.writeFileSync(path.join(out, '.gitignore'), '*\n');
  const stamp = m.captured_at.replace(/[:.]/g, '-');
  const manifest = path.join(out, `dis-capture-${stamp}.json`);
  fs.writeFileSync(manifest, JSON.stringify(m, null, 2));
  console.log(`manifest: ${manifest.replace(/\\/g, '/')}`);
  console.log(`window: ${m.window.process} (pid ${m.window.pid}) "${m.window.title}" ${m.window.rect[2]}x${m.window.rect[3]}`);
  for (const f of m.files) console.log(`image: ${f.replace(/\\/g, '/')}`);
  for (const [k, v] of Object.entries(m.verdicts)) console.log(`${k}: ${v}`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]).toLowerCase() === fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase()) main();
