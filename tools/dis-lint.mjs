#!/usr/bin/env node
// dis-lint: mechanical checks for DIS rules that grep can prove (tokens, one component per pattern, direction record).
// Usage:
//   node dis-lint.mjs --app <appDir> [files...]   check the given files (default: every .svelte/.css/.scss/.rs under src)
//   node dis-lint.mjs --app <appDir> --all        also report shared components nothing imports
//   --verbose                                     list every checked file
//   --help                                        show the options
// Config: <appDir>/.design-intelligence/lint.json (all keys optional):
//   { "src": "src", "globalsCss": "src/app.css", "componentsDir": "src/lib/components",
//     "ignore": ["routes/voice-*"], "allow": { "hex": [], "radius": [], "dialog": [], "select": [], "fixedBottom": [], "globals": [], "motion": [], "copy": [] },
//     "rust": { "motionCalls": ["Animation::new", "phase", "pulse"], "textCalls": ["child", "label", "tooltip", "placeholder", "title", "Tooltip::new"] } }
// Rust/GPUI files get the colour, motion and copy checks only; the markup checks do not apply to them.
// Exit code 1 when there are findings. A line ending in `dis-lint-ignore` is skipped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RULES = {
  hex: 'Raw colour: use a token (rules: Tokens, not values).',
  radius: 'Raw border-radius of 10px or more: use a --radius-* token (rules: Tokens, not values).',
  select: 'Native <select>: use the shared Select component.',
  dialog: 'Hand-made dialog: use the shared Sheet/Overlay/ConfirmDialog.',
  fixedBottom: 'Local fixed bottom bar: use the shared action bar (rules: One fixed action bar).',
  globals: 'Redeclares a global class locally: extend the global or the shared component instead.',
  unused: 'Shared component nothing imports: delete it or use it.',
  menu: 'Hand-made menu or list popup: use the shared action menu or dropdown (rules: Menus are not dropdowns).',
  animFill: 'Entrance animation fills `both`, so it keeps its end state: use `backwards` so blocks stop being stacking contexts (rules: Entrance motion leaves no trace).',
  motion: 'Literal duration in motion: use the shared motion tokens (rules: Tokens, not values).',
  copy: 'Literal visible text: take it from the translation catalog (rules: Complete language).',
  spacing: 'Literal spacing: use a spacing token or layout primitive (rules: Tokens, not values).',
  confirmInMenu: 'askConfirm right after a menu action: use the item’s in-sheet `confirm` (rules: Confirm in the same sheet).',
  direction: 'Direction record: ',
  config: 'Linter configuration: ',
};

const norm = (p) => p.replace(/\\/g, '/');
const configFile = (app) => path.join(app, '.design-intelligence', 'lint.json');
const glob = (pattern) => new RegExp('^' + pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');

export function findApp(file) {
  let dir = path.dirname(path.resolve(file));
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.design-intelligence', 'direction.md'))) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

/** The app's lint.json over the defaults. A broken file never stops DIS: the defaults apply and `problem` says why. */
export function loadConfig(app) {
  const file = configFile(app);
  if (!fs.existsSync(file)) return readConfig({});
  try {
    return readConfig(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch (e) {
    return { ...readConfig({}), problem: e.message };
  }
}

function readConfig(cfg) {
  for (const key of ['src', 'globalsCss', 'componentsDir']) if (cfg[key] != null && typeof cfg[key] !== 'string') throw new Error(`"${key}" must be text`);
  for (const [key, list] of [['ignore', cfg.ignore], ...Object.entries(cfg.allow ?? {}).map(([k, v]) => [`allow.${k}`, v]), ['rust.motionCalls', cfg.rust?.motionCalls], ['rust.textCalls', cfg.rust?.textCalls]]) {
    if (list != null && !(Array.isArray(list) && list.every((x) => typeof x === 'string'))) throw new Error(`"${key}" must be a list of text`);
  }
  return {
    src: cfg.src ?? 'src',
    globalsCss: cfg.globalsCss ?? 'src/app.css',
    componentsDir: cfg.componentsDir ?? 'src/lib/components',
    ignore: (cfg.ignore ?? []).map(glob),
    allow: Object.fromEntries(Object.keys(RULES).map((k) => [k, (cfg.allow?.[k] ?? []).map(glob)])),
    rust: {
      motionCalls: cfg.rust?.motionCalls ?? ['Animation::new', 'phase', 'pulse'],
      textCalls: cfg.rust?.textCalls ?? ['child', 'label', 'tooltip', 'placeholder', 'title', 'Tooltip::new'],
    },
  };
}

export function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(svelte|vue|tsx|jsx|css|scss|rs|swift|kt|dart)$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Top-level class selectors the global stylesheet owns, e.g. card, chip, list. */
export function globalClasses(app, cfg) {
  const file = path.join(app, cfg.globalsCss);
  if (!fs.existsSync(file)) return new Set();
  const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const set = new Set();
  for (const m of css.matchAll(/(^|\})\s*\.([a-z][\w-]*)\s*\{/gm)) set.add(m[2]);
  return set;
}

function styleRanges(text, isCss) {
  if (isCss) return [[0, text.length]];
  return [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => [m.index + m[0].indexOf(m[1]), m.index + m[0].indexOf(m[1]) + m[1].length]);
}

export function lintFile(file, app, cfg, globals) {
  const rel = norm(path.relative(path.join(app, cfg.src), file));
  if (cfg.ignore.some((r) => r.test(rel))) return [];
  const allowed = (rule) => cfg.allow[rule].some((r) => r.test(rel));
  const text = fs.readFileSync(file, 'utf8');
  if (file.endsWith('.rs')) return lintRust(text, file, cfg, allowed);
  if (/\.(tsx|jsx|swift|kt|dart)$/i.test(file)) return lintCode(text, file, cfg, allowed);
  const isCss = /\.s?css$/.test(file);
  const isGlobalCss = norm(path.resolve(file)) === norm(path.resolve(app, cfg.globalsCss));
  const lines = text.split('\n');
  const lineAt = (i) => text.slice(0, i).split('\n').length;
  const out = [];
  const add = (rule, i, extra = '') => {
    const n = lineAt(i);
    if (/dis-lint-ignore/.test(lines[n - 1] ?? '')) return;
    if (!allowed(rule)) out.push({ file, line: n, rule, msg: RULES[rule] + extra });
  };

  for (const [a, b] of styleRanges(text, isCss)) {
    const css = text.slice(a, b);
    // Colours and radii: token definitions (`--x: ...`) are the one place literals belong.
    for (const m of css.matchAll(/^[^\n]*$/gm)) {
      const ln = m[0];
      if (/^\s*--[\w-]+\s*:/.test(ln) || /^\s*(\/\*|\*)/.test(ln)) continue;
      for (const h of ln.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) add('hex', a + m.index + h.index, ` (${h[0]})`);
      if (/^\s*(transition|animation)(-duration|-delay)?\s*:/.test(ln) && /(^|[\s:,])\d*\.?\d+m?s\b/.test(ln.replace(/var\([^)]*\)/g, ''))) add('motion', a + m.index);
      if (/^\s*animation\s*:[^;]*\bboth\b/.test(ln) && !/infinite/.test(ln)) add('animFill', a + m.index);
      const r = ln.match(/border-radius\s*:\s*([^;]+)/);
      if (r && /\b([1-9]\d{1,2})px\b/.test(r[1]) && !/999px/.test(r[1])) add('radius', a + m.index, ` (${r[1].trim()})`);
    }
    if (!isGlobalCss) {
      // fixed + bottom in one rule
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/position\s*:\s*fixed/.test(rule[2]) && /(^|;|\s)bottom\s*:/.test(rule[2])) add('fixedBottom', a + rule.index);
        const sel = rule[1].trim();
        // Only a bare `.card { }` redefines the global; `.row .muted` or `.card.hero` style it in context.
        for (const part of sel.split(',').map((x) => x.trim())) {
          const c = part.match(/^\.([a-z][\w-]*)$/);
          if (c && globals.has(c[1])) add('globals', a + rule.index, ` (.${c[1]})`);
        }
      }
    }
  }
  if (!isCss) {
    const markup = text.replace(/<style[^>]*>[\s\S]*?<\/style>/g, (s) => ' '.repeat(s.length)).replace(/<script[^>]*>[\s\S]*?<\/script>/g, (s) => s.replace(/[^\n]/g, ' '));
    for (const m of markup.matchAll(/<select\b/g)) add('select', m.index);
    for (const m of markup.matchAll(/<dialog\b|role="dialog"|role="alertdialog"/g)) add('dialog', m.index);
    for (const m of markup.matchAll(/role="(?:menu|listbox)"|\spopover(?:=|[\s>])/g)) add('menu', m.index);
    // A menu item whose handler asks again in a separate dialog instead of the item's in-sheet confirm.
    const script = (text.match(/<script[^>]*>([\s\S]*?)<\/script>/) ?? [, ''])[1];
    for (const m of text.matchAll(/onselect:\s*(?:\(\)\s*=>\s*)?(?:void\s+)?([A-Za-z_$][\w$]*)/g)) {
      const fn = script.match(new RegExp(`function\\s+${m[1]}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n  \\}`));
      if (fn && /askConfirm\s*\(/.test(fn[1])) add('confirmInMenu', m.index);
    }
    for (const m of text.matchAll(/onselect:[^}\n]*askConfirm\s*\(/g)) add('confirmInMenu', m.index);
  }
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LITERAL_DURATION = String.raw`(?:std::time::)?Duration::from_(?:millis|secs|secs_f32|secs_f64)\(\s*[\d._]+\s*\)`;

/** Rust/GPUI: literal colours, literal motion durations and literal visible copy. Tokens (`const`/`static`) and tests are exempt. */
export function lintRust(text, file, cfg, allowed) {
  const lines = text.split('\n');
  const out = [];
  const add = (rule, n, extra = '') => {
    if (/dis-lint-ignore/.test(lines[n - 1] ?? '')) return;
    if (!allowed(rule)) out.push({ file, line: n, rule, msg: RULES[rule] + extra });
  };
  const calls = cfg.rust.motionCalls.map(esc).join('|');
  const motion = new RegExp(String.raw`(?<!\w)(?:${calls})\(\s*${LITERAL_DURATION}`, 'g');
  const motionOpen = new RegExp(String.raw`(?<!\w)(?:${calls})\(\s*$`);
  const durationLine = new RegExp(String.raw`^\s*${LITERAL_DURATION}`);
  const textCall = new RegExp(String.raw`(?:\.|\b)(?:${cfg.rust.textCalls.map(esc).join('|')})\(\s*"((?:[^"\\]|\\.)*)"`, 'g');
  let pending = false; // a motion call whose literal duration sits on the next line
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    if (/^\s*#\[cfg\(test\)\]/.test(lines[i])) break;
    const ln = lines[i].replace(/\/\/.*$/, '');
    const isToken = /^\s*(pub(\([^)]*\))?\s+)?(const|static)\s/.test(ln);
    if (!isToken) {
      for (const m of ln.matchAll(/\b(?:rgba?|hsla?)\(\s*(?:0x[0-9a-fA-F]+|[\d.]+)/g)) add('hex', n, ` (${m[0]}…)`);
      for (const m of ln.matchAll(motion)) add('motion', n, ` (${m[0].trim()})`);
      if (pending && durationLine.test(ln)) add('motion', n);
      for (const m of ln.matchAll(textCall)) if (/\p{L}{2,}/u.test(m[1])) add('copy', n, ` ("${m[1]}")`);
      // Overlays built in place (GPUI deferred/anchored) instead of the shared menu or dropdown component.
      if (/(?<![\w.])deferred\(/.test(ln)) add('menu', n, ' (deferred(…) overlay)');
      for (const m of ln.matchAll(/\.(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap_x|gap_y)\(\s*px\(\s*([\d.]+)/g)) if (Number(m[1]) >= 2) add('spacing', n, ` (${m[0]}…)`);
      for (const m of ln.matchAll(/\.rounded\(\s*px\(\s*([\d.]+)/g)) if (Number(m[1]) >= 10) add('radius', n, ` (${m[0]}…)`);
    }
    pending = motionOpen.test(ln);
  }
  return out;
}

/**
 * Component code outside Svelte and Rust: React/JSX, Vue, SwiftUI, Jetpack Compose and Flutter. The same rules as
 * everywhere else: literal colours, motion durations, spacing and visible text, and hand-made overlays.
 */
export function lintCode(text, file, cfg, allowed) {
  const lines = text.split('\n');
  const out = [];
  const add = (rule, n, extra = '') => {
    if (/dis-lint-ignore/.test(lines[n - 1] ?? '')) return;
    if (!allowed(rule)) out.push({ file, line: n, rule, msg: RULES[rule] + extra });
  };
  const ext = path.extname(file).toLowerCase();
  const web = ['.tsx', '.jsx', '.vue'].includes(ext);
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    const ln = lines[i].replace(/\/\/.*$/, '');
    if (/^\s*(export\s+)?(const|let|val|static\s+const|static\s+let)\s+[A-Z_][A-Z0-9_]*\s*[:=]/.test(ln)) continue; // token definitions
    // Colours: '#abc' in strings, rgb()/hsl(), Color(0xFF…), Color(red: …), Color.fromARGB(…).
    for (const m of ln.matchAll(/["'`]#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*\d|\bColor\(\s*0x[0-9a-fA-F]+|\bColor\(\s*red:|\bColor\.fromA?RGBO?\(/g)) add('hex', n, ` (${m[0]}…)`);
    // Durations: '200ms' in strings, duration: 300 / Duration(milliseconds: 300) / tween(300) / .easeInOut(duration: 0.3).
    for (const m of ln.matchAll(/["'`][^"'`]*\b\d+m?s\b[^"'`]*["'`]|\bDuration\(\s*milliseconds:\s*\d|\btween\(\s*(?:durationMillis\s*=\s*)?\d|\bduration:\s*[\d.]+|\bdurationMillis\s*=\s*\d/g)) {
      if (/transition|animation|duration|tween|Duration/i.test(ln)) add('motion', n, ` (${m[0].trim()})`);
    }
    // Spacing: style={{ padding: 12 }}, .padding(12), Modifier.padding(12.dp), EdgeInsets.all(12), SizedBox(height: 12).
    for (const m of ln.matchAll(/\b(?:padding|margin|gap)\w*\s*[:(]\s*['"]?(\d+(?:\.\d+)?)(?:px|\.dp)?['"]?|\bEdgeInsets\.\w+\(\s*(\d+)|\bSizedBox\(\s*(?:height|width):\s*(\d+)/g)) {
      if (Number(m[1] ?? m[2] ?? m[3]) >= 2) add('spacing', n, ` (${m[0]}…)`);
    }
    // Visible text: Text("…") in SwiftUI/Compose/Flutter, JSX/Vue text between tags.
    for (const m of ln.matchAll(/\bText\(\s*["']((?:[^"'\\]|\\.)*)["']/g)) if (/\p{L}{2,}/u.test(m[1])) add('copy', n, ` ("${m[1]}")`);
    if (web) {
      for (const m of ln.matchAll(/>\s*([^<>{}\n]*\p{L}{2,}[^<>{}\n]*?)\s*</gu)) if (!/^[\s\d\W]*$/u.test(m[1])) add('copy', n, ` ("${m[1].trim()}")`);
      for (const m of ln.matchAll(/role=["'](?:menu|listbox|dialog)["']|\bcreatePortal\(/g)) add('menu', n, ` (${m[0]})`);
    }
    if (/\b(?:DropdownMenu|Popup|showMenu|PopupMenuButton)\b|\.popover\(|\.contextMenu\b/.test(ln) && !web) add('menu', n, ' (overlay built in place)');
  }
  return out;
}

function unusedComponents(app, cfg) {
  const dir = path.join(app, cfg.componentsDir);
  if (!fs.existsSync(dir)) return [];
  const ts = [];
  (function w(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) w(p); else if (/\.(svelte|ts|js)$/.test(e.name)) ts.push(p); } })(path.join(app, cfg.src));
  const bodies = ts.map((f) => [f, fs.readFileSync(f, 'utf8')]);
  const out = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.svelte'))) {
    const name = f.replace('.svelte', '');
    const rel = norm(path.relative(path.join(app, cfg.src), path.join(dir, f)));
    if (cfg.ignore.some((r) => r.test(rel)) || cfg.allow.unused.some((r) => r.test(rel))) continue;
    const used = bodies.some(([p, b]) => !p.endsWith(path.sep + f) && new RegExp(`[/'"]${name}\\.svelte['"]`).test(b));
    if (!used) out.push({ file: path.join(dir, f), line: 1, rule: 'unused', msg: RULES.unused });
  }
  return out;
}

/** A lint.json that cannot be read is a finding, so its settings are never dropped in silence. */
export function checkConfig(app) {
  const { problem } = loadConfig(app);
  return problem ? [{ file: configFile(app), line: 1, rule: 'config', msg: `${RULES.config}lint.json is not valid (${problem}), so the default settings apply until it is fixed.` }] : [];
}

/** The direction record must name its accepted decision and date, and that decision must still stand. */
export function checkDirection(app) {
  const file = path.join(app, '.design-intelligence', 'direction.md');
  const fail = (msg) => [{ file, line: 1, rule: 'direction', msg: RULES.direction + msg }];
  if (!fs.existsSync(file)) return fail('missing .design-intelligence/direction.md.');
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) return fail('no frontmatter; add `decision:` (record id or path) and `accepted:` (YYYY-MM-DD).');
  const get = (k) => fm[1].match(new RegExp(`^${k}:\\s*(.+)$`, 'm'))?.[1].trim().replace(/^["']|["']$/g, '');
  const decision = get('decision');
  const accepted = get('accepted');
  if (!decision || !accepted) return fail('frontmatter needs `decision:` and `accepted:`.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(accepted)) return fail(`accepted "${accepted}" is not YYYY-MM-DD.`);
  // Resolve the decision record: a path relative to the app, or an id found in a decisions/ folder above it.
  let rec = path.resolve(app, decision);
  if (!fs.existsSync(rec)) {
    rec = null;
    for (let d = app; d !== path.dirname(d); d = path.dirname(d)) {
      for (const dd of [path.join(d, 'decisions'), path.join(d, 'docs', 'decisions')]) {
        if (!fs.existsSync(dd)) continue;
        const hit = fs.readdirSync(dd).find((n) => n.startsWith(decision + '-') || n === decision + '.md');
        if (hit) { rec = path.join(dd, hit); break; }
      }
      if (rec) break;
    }
  }
  if (!rec) return fail(`decision ${decision} not found.`);
  const status = fs.readFileSync(rec, 'utf8').match(/^status:\s*(\S+)/m)?.[1];
  if (status && /^(rejected|superseded|deprecated|withdrawn)$/.test(status)) return fail(`decision ${decision} is ${status}; record the decision that replaced it.`);
  return [];
}

const USAGE = `Usage: node dis-lint.mjs --app <folder> [files...] [--all] [--verbose]

  --app <folder>  the app to check (default: the current folder)
  files           check only these files (default: every UI file under the app's src)
  --all           also list shared components nothing imports
  --verbose       also list every checked file

Exit code: 0 clean, 1 findings, 2 the command could not run.`;

/** Findings grouped by rule, the most frequent first, so each explanation is read once. */
function report(findings, color) {
  const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const near = (file) => {
    const rel = norm(path.relative(process.cwd(), file));
    return rel.startsWith('../') || path.isAbsolute(rel) ? norm(file) : rel;
  };
  const byRule = Map.groupBy(findings, (f) => f.rule);
  for (const [rule, list] of [...byRule].sort((a, b) => b[1].length - a[1].length)) {
    const fixed = RULES[rule].trim();
    const own = list.map((f) => f.msg.slice(RULES[rule].length).trim());
    console.log(`\n${paint(1, `${rule} (${list.length})`)}  ${fixed}`);
    list.forEach((f, i) => console.log(`  ${near(f.file)}:${f.line}${own[i] ? `  ${paint(2, own[i].replace(/^\((.*)\)$/s, '$1'))}` : ''}`));
  }
}

function main() {
  const args = process.argv.slice(2);
  const ai = args.indexOf('--app');
  const app = path.resolve(ai >= 0 ? args[ai + 1] : '.');
  if (!fs.statSync(app, { throwIfNoEntry: false })?.isDirectory()) stop(`there is no folder at ${norm(app)}`);
  const cfg = loadConfig(app);
  const globals = globalClasses(app, cfg);
  const targets = files.length ? files.map((f) => path.resolve(f)) : walk(path.join(app, cfg.src));
  const linted = targets.filter((f) => !cfg.ignore.some((r) => r.test(norm(path.relative(path.join(app, cfg.src), f)))));
  const findings = linted.flatMap((f) => lintFile(f, app, cfg, globals)).concat(checkConfig(app), checkDirection(app));
  if (args.includes('--all')) findings.push(...unusedComponents(app, cfg));
  if (args.includes('--verbose')) for (const f of linted) console.log(`checked  ${norm(path.relative(app, f))}`);
  if (!linted.length) console.log(`No UI files in ${norm(src)}. If the interface lives elsewhere, set "src" in .design-intelligence/lint.json.`);
  report(findings, process.stdout.isTTY && !process.env.NO_COLOR);
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const where = new Set(findings.map((f) => f.file)).size;
  console.log(`${findings.length ? '\n' : ''}dis-lint: ${findings.length ? `${count(findings.length, 'finding')} in ${count(where, 'file')}` : 'no findings'}, ${count(linted.length, 'file')} checked. Layout, focus and motion need tools/dis-capture.mjs.`);
  process.exitCode = findings.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]).toLowerCase() === fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase()) main();
  const stop = (why) => {
    console.error(`dis-lint: ${why}\n\n${USAGE}`);
    process.exit(2);
  };
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE);
