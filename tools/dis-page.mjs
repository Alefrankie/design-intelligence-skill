// What the commands that write a page for a person share: reading options, where the page goes and how it looks.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Without this feature every command would do nothing and end well: in CI, a check that passes without looking.
// The hook works without it, and stopping it would stop the agent's edit.
if (import.meta.main === undefined && !/dis-hook\.mjs$/.test(process.argv[1] ?? '')) {
  console.error(`DIS needs Node.js 26 or later; this is ${process.version}.`);
  process.exit(2);
}

export const norm = (p) => p.replace(/\\/g, '/');
export const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** A problem to tell the user as it is, without a stack trace. */
export class Stop extends Error {}

/**
 * Reads `--name value` options. values: the ones with one value; lists: the ones that can repeat; flags: the ones
 * without a value; rest: how many plain arguments are allowed. `app` (default: the current folder) and `lang` are
 * always read. An option nobody knows stops the command: ignoring it would do something else in silence.
 */
export function options({ values = [], lists = [], flags = [], rest = 0 }, argv = process.argv.slice(2)) {
  const out = { rest: [], ...Object.fromEntries(lists.map((k) => [k, []])) };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, '');
    if (!argv[i].startsWith('--')) out.rest.push(argv[i]);
    else if (flags.includes(name)) out[name] = true;
    else if ([...values, ...lists, 'app', 'lang', 'out'].includes(name)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Stop(`--${name} needs a value`);
      if (lists.includes(name)) out[name].push(value);
      else out[name] = value;
    } else throw new Stop(`unknown option ${argv[i]}`);
  }
  if (out.rest.length > rest) throw new Stop(`cannot use ${out.rest.slice(rest).join(' ')}`);
  if (out.lang && !['en', 'es'].includes(out.lang)) throw new Stop(`--lang is en or es, not ${out.lang}`);
  out.lang ??= Intl.DateTimeFormat().resolvedOptions().locale.startsWith('es') ? 'es' : 'en';
  out.app = path.resolve(out.app ?? '.');
  if (!fs.statSync(out.app, { throwIfNoEntry: false })?.isDirectory()) throw new Stop(`there is no folder at ${norm(out.app)}`);
  return out;
}

/** Runs a command: its help, its problems (exit code 2) and its own exit code. */
export async function command(name, usage, run) {
  if (process.argv.slice(2).some((a) => a === '--help' || a === '-h')) return console.log(usage);
  try {
    process.exitCode = (await run()) ?? 0;
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(`${name}: ${e.message}\nSee the options with --help.`);
    process.exitCode = 2;
  }
}

/** Where the pages of an app go: its git-ignored evidence folder, or a temporary one when DIS does not know the app. */
export function evidence(app, out) {
  const known = fs.existsSync(path.join(app, '.design-intelligence'));
  const dir = path.resolve(out ?? (known ? path.join(app, '.design-intelligence', 'evidence') : path.join(os.tmpdir(), 'dis-evidence')));
  fs.mkdirSync(dir, { recursive: true });
  if (known && !out && !fs.existsSync(path.join(dir, '.gitignore'))) fs.writeFileSync(path.join(dir, '.gitignore'), '*\n');
  return dir;
}

/** What the capture tools write, by its exact name: anything else in the folder belongs to somebody else. */
const CAPTURE = /^(?:(?:shot|compare|views|dis-capture)-[\dTZ-]{15,}|frames-[\dTZ-]{15,}-(?:first|peak|last))\.(?:png|html|json)$/;
export const KEPT_DAYS = 30;

/**
 * Removes the captures of an app that are older than a month, after saving a new one: nobody else empties that folder.
 * `keep`: the captures the new one cites. Palettes, options, guides and trends are not captures: they stay.
 */
export function prune(app, keep = []) {
  const dir = path.join(app, '.design-intelligence', 'evidence');
  const spared = new Set();
  for (const file of keep.filter(Boolean)) {
    spared.add(path.resolve(file));
    if (!/\.json$/i.test(file)) continue;
    try {
      for (const f of JSON.parse(fs.readFileSync(file, 'utf8')).files ?? []) spared.add(path.resolve(f));
    } catch {
      // Not a manifest: it cites nothing.
    }
  }
  let [files, bytes] = [0, 0];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (!e.isFile() || !CAPTURE.test(e.name) || spared.has(file)) continue;
    try {
      const { mtimeMs, size } = fs.statSync(file);
      if (Date.now() - mtimeMs < KEPT_DAYS * 864e5) continue;
      fs.unlinkSync(file);
      files++;
      bytes += size;
    } catch {
      // Open in another program, or already removed by another capture: the next one tries again.
    }
  }
  if (files) console.log(`removed: ${files} capture file${files === 1 ? '' : 's'} older than ${KEPT_DAYS} days (${(bytes / 1e6).toFixed(1)} MB)`);
}

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** "3 colours", with the plural and the digits of the language. */
export const count = (lang, n, one, many) => `${new Intl.NumberFormat(lang, { useGrouping: 'always' }).format(n)} ${new Intl.PluralRules(lang).select(n) === 'one' ? one : many}`;

/** A whole page in the plain look of every DIS page, which leaves the character to what it shows. */
export const shell = ({ lang, title, style = '', body, script = '' }) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;--text:light-dark(#1b1b1a,#f0efec);--soft:light-dark(#5c5a55,#b3b0a8);--ground:light-dark(#ffffff,#191918);--line:light-dark(#dcdad3,#3d3c39);--mark:light-dark(#1d4ed8,#93b4ff);--alert:light-dark(#b3261e,#ffb4ab);--good:light-dark(#1d5b2a,#9bd6a5)}
*{box-sizing:border-box}
body{margin:0;padding:28px 20px 56px;font:1rem/1.55 system-ui,sans-serif;color:var(--text);background:var(--ground)}
main{max-width:1160px;margin:0 auto}
h1,h2,h3,p,figure,ul,ol{margin:0}h1{font-size:1.8rem;line-height:1.2;text-wrap:balance}h2{font-size:1.2rem;line-height:1.3;margin:44px 0 12px}h3{font-size:1rem}
p{max-width:68ch}h1+p{margin-top:8px}.soft{color:var(--soft)}
code{font:.875em ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
a{color:var(--mark)}:focus-visible{outline:3px solid var(--mark);outline-offset:3px}
@media print{section,figure,li,tr{break-inside:avoid}}
${style}
</style>
</head>
<body>
<main>
${body}
</main>${script && `
<script>
${script}
</script>`}
</body>
</html>
`;
