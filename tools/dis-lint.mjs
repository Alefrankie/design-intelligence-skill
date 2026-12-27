#!/usr/bin/env node
// dis-lint: mechanical checks for DIS rules that grep can prove (tokens, one component per pattern, direction record).
// Usage:
//   node dis-lint.mjs --app <appDir> [files...]   check the given files (default: every UI file under src)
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
import { jsxText } from './dis-jsx.mjs';
import { cssTokens, suggester } from './dis-tokens.mjs';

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

/** Files that can hold interface code. */
export const UI_FILE = /\.(svelte|vue|astro|html|tsx|jsx|css|scss|sass|less|rs|swift|kt|dart)$/i;

const MANIFEST = /^(?:package\.json|Cargo\.toml|pubspec\.yaml|build\.gradle(?:\.kts)?)$/;
const OUTPUT = /^(?:dist|build|out|target|coverage)$/;

/** Every UI file under a folder. A folder that does not exist has none. */
export function walk(dir, out = [], wanted = UI_FILE) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return out;
    throw e;
  }
  const project = entries.some((e) => MANIFEST.test(e.name)); // what a build writes sits next to its manifest; `src/build/` is source
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && !e.name.startsWith('.') && !(project && OUTPUT.test(e.name))) walk(p, out, wanted); // installed packages and generated folders
    } else if (wanted.test(e.name)) out.push(p);
  }
  return out;
}

const listed = new Map();
/** `walk`, read once per folder: for what looks at a whole app several times. */
export function walkOnce(dir) {
  if (!listed.has(dir)) listed.set(dir, walk(dir));
  return listed.get(dir);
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

const texts = new Map();
/** A file's text, read once: a command looks at the same files for their values, tokens, imports and tags. */
export function textOf(file) {
  if (!texts.has(file)) texts.set(file, fs.readFileSync(file, 'utf8'));
  return texts.get(file);
}

const blank = (s) => s.replace(/[^\n]/g, ' ');
const STYLE = /<style[^>]*>([\s\S]*?)<\/style>/gi;

export function styleRanges(text, isCss) {
  if (isCss) return [[0, text.length]];
  return [...text.matchAll(STYLE)].map((m) => [m.index + m[0].indexOf('>') + 1, m.index + m[0].length - '</style>'.length]);
}

/** Blanks what is not CSS a person wrote as a value: comments, quoted text and url(). Positions stay the same. */
export function plainCss(css, slashComments) {
  return css.replace(slashComments ? /\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*|"[^"\n]*"|'[^'\n]*'|\burl\([^)]*\)/g : /\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'|\burl\([^)]*\)/g, blank);
}

/**
 * The declarations of a stylesheet: [{ prop, value, at }], `at` the position of the value. Selectors are left out, so
 * `#cafe { }` is not a colour, and so are token definitions (`--x`, `$x`, `@x`), the one place literals belong.
 */
export function declarations(css, indented) {
  const out = [];
  const add = (part, start) => {
    const m = part.match(/^\s*([\w-]+)\s*:([\s\S]*)$/);
    if (m && !m[1].startsWith('--')) out.push({ prop: m[1].toLowerCase(), value: m[2], at: start + part.length - m[2].length });
  };
  if (indented) {
    for (const m of css.matchAll(/^.+$/gm)) if (/:\s/.test(m[0])) add(m[0], m.index);
    return out;
  }
  let start = 0;
  for (const m of css.matchAll(/[{};]/g)) {
    if (m[0] !== '{') add(css.slice(start, m.index), start);
    start = m.index + 1;
  }
  add(css.slice(start), start);
  return out;
}

/** Blanks `{…}` expressions, whatever they nest, so only the text and attributes written as such remain. */
function withoutExpressions(markup) {
  let out = '';
  let depth = 0;
  let from = 0;
  for (const { 0: brace, index } of markup.matchAll(/[{}]/g)) {
    if (brace === '{' && depth++ === 0) {
      out += markup.slice(from, index);
      from = index;
    } else if (brace === '}' && depth && --depth === 0) {
      out += blank(markup.slice(from, index + 1));
      from = index + 1;
    }
  }
  return out + (depth ? blank(markup.slice(from)) : markup.slice(from));
}

const TAG = /<(\/?)([a-zA-Z][\w.:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
const WORDS = /\p{L}{2,}/u;

/** The text a person reads in markup, between tags or in an attribute: [{ text, at }]. Code samples are not copy. */
function visibleText(markup) {
  const plain = withoutExpressions(markup);
  const out = [];
  let end = 0;
  let code = 0; // inside <code>, <pre>…
  const text = (from, to) => {
    const s = plain.slice(from, to);
    const words = s.replace(/&#?\w+;|\s+/g, ' ').trim();
    if (!code && WORDS.test(words)) out.push({ text: words, at: from + s.search(/\S/) });
  };
  for (const m of plain.matchAll(TAG)) {
    text(end, m.index);
    end = m.index + m[0].length;
    if (/^(code|pre|kbd|samp)$/i.test(m[2]) && !m[3].endsWith('/')) code = Math.max(0, code + (m[1] ? -1 : 1));
    for (const a of m[3].matchAll(/(?<![\w:.@-])(?:placeholder|title|aria-label|alt)=(["'])(.*?)\1/gs)) if (WORDS.test(a[2])) out.push({ text: a[2], at: end - 1 - m[3].length + a.index });
  }
  text(end, plain.length);
  return out;
}

/** Code just before a `#…` text that is a place or an element, not a colour: `href="#add"`, `querySelector('#feed')`. */
export const NOT_COLOUR = String.raw`(?<!(?:\b(?:href|xlinkHref|hash|id)\s*[=:]\s*\{?\s*|\bto=\{?\s*|(?:\b(?:querySelector(?:All)?|closest|matches|navigate|locator)|\$)\(\s*))`;
const CODE_COLOUR = new RegExp(String.raw`${NOT_COLOUR}["'\`]#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?)\(\s*\d|\bColor\(\s*0x[0-9a-fA-F]+|\bColor\(\s*red:|\bColor\.fromA?RGBO?\(`, 'g');

/** Values written inside Tailwind classes, such as `bg-[#fff]` or `rounded-[14px]`: [[rule, value, position]]. */
export function* classValues(text) {
  for (const m of text.matchAll(/(?<=[\w-]-\[)(?:#[0-9a-fA-F]{3,8}|\d*\.?\d+(?:px|rem|ms|s))(?=\])/g)) {
    const utility = text.slice(Math.max(0, m.index - 40), m.index).match(/([a-z][a-z-]*)-\[$/)?.[1] ?? '';
    const size = parseFloat(m[0]) * (m[0].endsWith('rem') ? 16 : 1);
    if (m[0][0] === '#') yield ['hex', m[0], m.index];
    else if (/s$/.test(m[0])) {
      if (/^(?:duration|delay)$/.test(utility)) yield ['motion', m[0], m.index];
    } else if (/^rounded\b/.test(utility)) {
      if (size >= 10 && size < 999) yield ['radius', m[0], m.index];
    } else if (/^(?:p|m|gap|space)[xytrblse]?(?:-[xy])?$/.test(utility) && size >= 2) yield ['spacing', m[0], m.index];
  }
}

/** Runs `find(app, cfg)` once per app. */
const perApp = (find) => {
  const known = new Map();
  return (app, cfg) => {
    if (!known.has(app)) known.set(app, find(app, cfg));
    return known.get(app);
  };
};

/** Whether the app names its spacing: without spacing tokens there is nothing to use instead of a literal. */
const hasSpacingTokens = perApp((app, cfg) => {
  const file = path.join(app, cfg.globalsCss);
  return fs.existsSync(file) && /--(?:space|spacing|gap)[\w-]*\s*:/.test(fs.readFileSync(file, 'utf8'));
});

/** Which of the app's tokens to use for a literal value. Read only once there is something to suggest. */
const suggestions = perApp((app, cfg) => suggester(cssTokens(app, cfg)));

/** The app's translation catalog and name. An app in one language has no catalog to take its text from. */
export const wording = perApp((app, cfg) => {
  let pkg = {};
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {} // no package.json, or one this check cannot read
  const folders = ['.', cfg.src, `${cfg.src}/lib`, 'public', 'static'].flatMap((d) => ['i18n', 'locales', 'locale', 'messages', 'translations', 'lang'].map((n) => path.join(app, d, n)));
  const library = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((n) => /i18n|intl|paraglide|lingui/i.test(n));
  return { catalog: library || folders.some((d) => fs.existsSync(d)), name: letters(pkg.name) };
});
const short = (words) => (words.length > 60 ? `${words.slice(0, 57)}…` : words);
const letters = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\d]/gu, '');

/** The findings of one file. `source` checks another version of it, such as the one about to be committed. */
export function lintFile(file, app, cfg, globals, source) {
  const rel = norm(path.relative(path.join(app, cfg.src), file));
  if (cfg.ignore.some((r) => r.test(rel))) return [];
  const allowed = (rule) => cfg.allow[rule].some((r) => r.test(rel));
  const text = source ?? textOf(file);
  if (file.endsWith('.rs')) return lintRust(text, file, cfg, allowed);
  if (/\.(swift|kt|dart)$/i.test(file)) return lintCode(text, file, cfg, allowed);
  if (/\.(tsx|jsx)$/i.test(file)) return lintCode(text, file, cfg, allowed, { token: (kind, value) => suggestions(app, cfg)(kind, value), spacing: hasSpacingTokens(app, cfg), ...wording(app, cfg) });
  const isCss = /\.(?:s?css|sass|less)$/i.test(file);
  const isGlobalCss = norm(path.resolve(file)) === norm(path.resolve(app, cfg.globalsCss));
  const lines = text.split('\n');
  const starts = [0];
  for (const l of lines) starts.push(starts[starts.length - 1] + l.length + 1);
  const lineAt = (i) => {
    let low = 0, high = lines.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= i) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const out = [];
  const add = (rule, i, extra = '') => {
    const n = lineAt(i);
    if (/dis-lint-ignore/.test(lines[n - 1])) return;
    if (!allowed(rule)) out.push({ file, line: n, rule, msg: RULES[rule] + (typeof extra === 'function' ? extra() : extra) });
  };
  const checkSpacing = hasSpacingTokens(app, cfg);
  const token = (kind, value) => suggestions(app, cfg)(kind, value);
  const checkValues = (found, base) => {
    for (const { prop, value, at } of found) {
      const literal = value.replace(/var\([^)]*\)/g, blank);
      for (const h of literal.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.][^)]*\)/g)) add('hex', base + at + h.index, () => ` (${h[0]}${token('hex', h[0])})`);
      const lead = base + at + value.search(/\S|$/);
      if (/^(transition|animation)(-duration|-delay)?$/.test(prop) && /(^|[\s:,])\d*\.?\d+m?s\b/.test(literal)) {
        const time = literal.match(/(?<![\w.-])\d*\.?\d+m?s\b/)?.[0] ?? '';
        add('motion', lead, () => ` (${time}${token('motion', time)})`);
      }
      if (prop === 'animation' && /\bboth\b/.test(literal) && !/infinite/.test(literal)) add('animFill', lead);
      if (/^border(-\w+)*-radius$/.test(prop) && /\b([1-9]\d{1,2})px\b/.test(literal) && !/999px/.test(literal)) add('radius', lead, () => ` (${value.trim()}${token('radius', value.trim())})`);
      if (checkSpacing && /^(padding|margin|gap|row-gap|column-gap)/.test(prop)) {
        const loose = [...literal.matchAll(/(?<![\w.])(\d*\.?\d+)(px|rem)\b/g)].filter((m) => Number(m[1]) * (m[2] === 'rem' ? 16 : 1) >= 2).map((m) => m[0]);
        if (loose.length) add('spacing', lead, () => ` (${prop}: ${value.trim()}${[...new Set(loose)].map((v) => (loose.length > 1 ? `; ${v}` : '') + token('spacing', v)).join('')})`);
      }
    }
  };

  for (const [a, b] of styleRanges(text, isCss)) {
    const css = plainCss(text.slice(a, b), !/\.css$/i.test(file));
    checkValues(declarations(css, /\.sass$/i.test(file)), a);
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
    const markup = text
      .replace(STYLE, blank)
      .replace(/<script[^>]*>[\s\S]*?<\/script>|<!--[\s\S]*?-->|<!doctype[^>]*>|%[\w.]+%/gi, blank)
      .replace(/\.astro$/i.test(file) ? /^---\r?\n[\s\S]*?\n---/ : /(?!)/, blank);
    for (const m of markup.matchAll(/<select\b/g)) add('select', m.index);
    for (const m of markup.matchAll(/<dialog\b|role="dialog"|role="alertdialog"/g)) add('dialog', m.index);
    for (const m of markup.matchAll(/role="(?:menu|listbox)"|\spopover(?:=|[\s>])/g)) add('menu', m.index);
    for (const m of withoutExpressions(markup).matchAll(/(?<![\w:-])style=(["'])(.*?)\1/gs)) checkValues(declarations(m[2]), m.index + m[0].length - 1 - m[2].length);
    for (const [rule, value, at] of classValues(markup)) if (rule !== 'spacing' || checkSpacing) add(rule, at, () => ` (${value}${token(rule, value)})`);
    const { catalog, name } = wording(app, cfg);
    // The product's own name is the same in every language.
    if (catalog) for (const { text: words, at } of visibleText(markup)) if (letters(words) !== name) add('copy', at, ` ("${short(words)}")`);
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
    const ln = lines[i].replace(/(?<!:)\/\/.*$/, '');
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
 * Component code: React/JSX, SwiftUI, Jetpack Compose and Flutter. The same rules as
 * everywhere else: literal colours, motion durations, spacing and visible text, and hand-made overlays.
 */
export function lintCode(text, file, cfg, allowed, { token = () => '', spacing = true, catalog = true, name = '' } = {}) {
  const lines = text.split('\n');
  // Without block comments, but not fooled by the `/*` in `"image/*"`.
  const plain = text.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1|(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (s) => (s.startsWith('/*') ? blank(s) : s)).split('\n');
  const out = [];
  const add = (rule, n, extra = '') => {
    if (/dis-lint-ignore/.test(lines[n - 1] ?? '')) return;
    if (!allowed(rule)) out.push({ file, line: n, rule, msg: RULES[rule] + extra });
  };
  const ext = path.extname(file).toLowerCase();
  const web = ['.tsx', '.jsx'].includes(ext);
  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    const ln = plain[i].replace(/(?<!:)\/\/.*$/, '');
    if (/^\s*(export\s+)?(const|let|val|static\s+const|static\s+let)\s+[A-Z_][A-Z0-9_]*\s*[:=]/.test(ln)) continue; // token definitions
    // Colours: '#abc' in strings, rgb()/hsl(), Color(0xFF…), Color(red: …), Color.fromARGB(…).
    for (const m of ln.matchAll(CODE_COLOUR)) add('hex', n, ` (${m[0]}…${token('hex', m[0].slice(1))})`);
    // Durations: '200ms' in strings, duration: 300 / Duration(milliseconds: 300) / tween(300) / .easeInOut(duration: 0.3).
    for (const m of ln.replace(/-\[[^\]]*\]/g, blank).matchAll(/["'`][^"'`]*\b\d+m?s\b[^"'`]*["'`]|\bDuration\(\s*milliseconds:\s*\d|\btween\(\s*(?:durationMillis\s*=\s*)?\d|\bduration:\s*[\d.]+|\bdurationMillis\s*=\s*\d/g)) {
      if (/transition|animation|duration|tween|Duration/i.test(ln)) add('motion', n, ` (${m[0].trim()})`);
    }
    // Spacing: style={{ padding: 12 }}, .padding(12), Modifier.padding(12.dp), EdgeInsets.all(12), SizedBox(height: 12).
    for (const m of ln.matchAll(/\b(?:padding|margin|gap)\w*\s*[:(]\s*['"]?(\d+(?:\.\d+)?)(?:px|\.dp)?['"]?|\bEdgeInsets\.\w+\(\s*(\d+)|\bSizedBox\(\s*(?:height|width):\s*(\d+)/g)) {
      if (spacing && Number(m[1] ?? m[2] ?? m[3]) >= 2) add('spacing', n, ` (${m[0]}…)`);
    }
    // Corners: borderRadius: 14, .cornerRadius(14), RoundedCornerShape(14.dp), BorderRadius.circular(14).
    for (const m of ln.matchAll(/\b(?:border\w*Radius:\s*['"]?|cornerRadius[(:]\s*|RoundedCornerShape\(\s*|(?:Border)?Radius\.circular\(\s*)(\d+(?:\.\d+)?)(?:px|\.dp)?(?![\w%.])/g)) {
      if (Number(m[1]) >= 10 && Number(m[1]) < 999) add('radius', n, ` (${m[0]}${token('radius', `${m[1]}px`)})`);
    }
    // Visible text: Text("…") in SwiftUI/Compose/Flutter. React is read as a whole below.
    for (const m of ln.matchAll(/\bText\(\s*["']((?:[^"'\\]|\\.)*)["']/g)) if (/\p{L}{2,}/u.test(m[1])) add('copy', n, ` ("${m[1]}")`);
    if (web) {
      for (const [rule, value] of classValues(ln)) if (rule !== 'spacing' || spacing) add(rule, n, ` (${value}${token(rule, value)})`);
      for (const m of ln.matchAll(/role=["'](?:menu|listbox|dialog)["']|\bcreatePortal\(/g)) add('menu', n, ` (${m[0]})`);
    }
    if (/\b(?:DropdownMenu|Popup|showMenu|PopupMenuButton)\b|\.popover\(|\.contextMenu\b/.test(ln) && !web) add('menu', n, ' (overlay built in place)');
  }
  if (web && catalog) {
    let n = 1;
    let from = 0;
    for (const { text: words, at } of jsxText(text)) {
      for (let next; (next = text.indexOf('\n', from)) >= 0 && next < at; from = next + 1) n++;
      if (letters(words) !== name) add('copy', n, ` ("${short(words)}")`);
    }
  }
  return out.sort((x, y) => x.line - y.line);
}

/** Shared components no other file imports or writes as a tag (Vue and Astro tools can register them without an import). */
function unusedComponents(app, cfg) {
  const dir = path.join(app, cfg.componentsDir);
  // Outside the interface folder, whoever uses them may be out of sight too.
  if (!fs.existsSync(dir) || norm(path.relative(path.join(app, cfg.src), dir)).startsWith('../')) return [];
  const files = walk(path.join(app, cfg.src), [], /\.(svelte|vue|astro|[jt]sx?|mjs|mdx)$/);
  const usedBy = new Map(); // component -> the files that name it, by file name or by tag
  const use = (name, file) => usedBy.set(name, (usedBy.get(name) ?? new Set()).add(file));
  for (const file of files) {
    const body = textOf(file);
    for (const [, name] of body.matchAll(/[/'"]([^/'"\n]+)['"]/g)) use(name, file);
    for (const [, tag] of body.matchAll(/<([A-Z]\w*|[a-z]+(?:-\w+)+)/g)) use(tag, file);
  }
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    const [, name, kind] = f.match(/^([\w-]+)\.(svelte|vue|astro|tsx|jsx)$/) ?? [];
    if (!name || name === 'index') continue;
    const file = path.join(dir, f);
    const rel = norm(path.relative(path.join(app, cfg.src), file));
    if (cfg.ignore.some((r) => r.test(rel)) || cfg.allow.unused.some((r) => r.test(rel))) continue;
    // Svelte always imports with the extension; the others may leave it out.
    const names = kind === 'svelte' ? [f] : [f, name, `${name}.js`, name.replace(/\B[A-Z]/g, '-$&').toLowerCase()];
    if (!names.some((n) => [...(usedBy.get(n) ?? [])].some((by) => path.relative(by, file)))) out.push({ file, line: 1, rule: 'unused', msg: RULES.unused });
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
  if (!fs.existsSync(file) && fs.existsSync(file.replace(/\.md$/, '.draft.md'))) return fail('direction.draft.md is waiting: agree on it with the user, fill in `decision:` and `accepted:`, and rename it to direction.md.');
  if (!fs.existsSync(file)) return fail('missing .design-intelligence/direction.md. Draft it from the code with tools/dis-init.mjs, then agree on it with the user.');
  const text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  if (!fm) return fail('no frontmatter; add `decision:` (record id or path) and `accepted:` (YYYY-MM-DD).');
  // A value ends at its line, and a ` # comment` after it is not part of it.
  const get = (k) => fm[1].match(new RegExp(`^${k}:[ \\t]*(.*)$`, 'm'))?.[1].replace(/(^|\s)#.*$/, '').trim().replace(/^["']|["']$/g, '');
  const decision = get('decision');
  const accepted = get('accepted');
  if (!decision || !accepted) return fail('`decision:` (record id or path) and `accepted:` (YYYY-MM-DD) are filled in once the user accepts the direction.');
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

/**
 * Findings grouped by rule, the most frequent first, so each explanation is read once; in each file, the lines with the
 * same problem go together. Paths start at the current folder, or at `root` when that is somewhere else.
 */
export function report(findings, color, root) {
  const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const here = norm(process.cwd());
  const from = `${norm(root)}/`.toLowerCase().startsWith(`${here}/`.toLowerCase()) ? here : norm(root);
  if (from !== here && findings.length) console.log(`In ${from}`);
  for (const [rule, list] of [...Map.groupBy(findings, (f) => f.rule)].sort((a, b) => b[1].length - a[1].length)) {
    const fixed = RULES[rule].trim();
    console.log(`\n${paint(1, `${rule} (${list.length})`)}  ${fixed}`);
    for (const [file, found] of Map.groupBy(list, (f) => f.file)) {
      const name = norm(path.relative(from, file));
      const same = Map.groupBy(found, (f) => f.msg.slice(RULES[rule].length).trim().replace(/^\((.*)\)$/s, '$1'));
      const rows = [...same].map(([detail, all]) => `${[...new Set(all.map((f) => f.line))].join(', ')}${detail ? `  ${paint(2, detail)}` : ''}`);
      console.log(rows.length === 1 ? `  ${name}:${rows[0]}` : [`  ${name}`, ...rows.map((r) => `    :${r}`)].join('\n'));
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  const stop = (why) => {
    console.error(`dis-lint: ${why}\n\n${USAGE}`);
    process.exit(2);
  };
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE);
  const ai = args.indexOf('--app');
  const unknown = args.find((a) => a.startsWith('-') && !['--app', '--all', '--verbose'].includes(a));
  if (unknown) stop(`unknown option ${unknown}`);
  if (ai >= 0 && (!args[ai + 1] || args[ai + 1].startsWith('--'))) stop('--app needs a folder');
  const app = path.resolve(ai >= 0 ? args[ai + 1] : '.');
  if (!fs.statSync(app, { throwIfNoEntry: false })?.isDirectory()) stop(`there is no folder at ${norm(app)}`);
  const cfg = loadConfig(app);
  const src = path.join(app, cfg.src);
  const files = args.filter((a, i) => !a.startsWith('--') && (ai < 0 || i !== ai + 1)).map((f) => path.resolve(f));
  const missing = files.find((f) => !fs.statSync(f, { throwIfNoEntry: false })?.isFile());
  if (missing) stop(`there is no file at ${norm(missing)}`);
  const globals = globalClasses(app, cfg);
  const linted = (files.length ? files : walk(src)).filter((f) => !cfg.ignore.some((r) => r.test(norm(path.relative(src, f)))));
  const findings = [...checkConfig(app), ...checkDirection(app), ...linted.flatMap((f) => lintFile(f, app, cfg, globals))];
  if (args.includes('--all')) findings.push(...unusedComponents(app, cfg));
  if (args.includes('--verbose')) for (const f of linted) console.log(`checked  ${norm(path.relative(app, f))}`);
  if (!linted.length) console.log(`No UI files in ${norm(src)}. If the interface lives elsewhere, set "src" in .design-intelligence/lint.json.`);
  report(findings, process.stdout.isTTY && !process.env.NO_COLOR, app);
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const where = new Set(findings.map((f) => f.file)).size;
  console.log(`${findings.length ? '\n' : ''}dis-lint: ${findings.length ? `${count(findings.length, 'finding')} in ${count(where, 'file')}` : 'no findings'}, ${count(linted.length, 'file')} checked. Layout, focus and motion need tools/dis-capture.mjs.`);
  process.exitCode = findings.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]).toLowerCase() === fs.realpathSync(fileURLToPath(import.meta.url)).toLowerCase()) main();
