#!/usr/bin/env node
// dis-check: the dis-lint findings a change adds, whoever wrote it. For a git commit hook or a pull request.
// Older findings never count, and only apps with a .design-intelligence/direction.md are checked.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Stop, norm } from './dis-page.mjs';
import { UI_FILE, findApp, globalClasses, lintFile, loadConfig, report } from './dis-lint.mjs';

const USAGE = `Usage: node dis-check.mjs [--base <ref>] [--repo <folder>] [--install | --uninstall]

  (nothing)       check what is staged for the next commit
  --base <ref>    check everything since the branch left <ref>, as in a pull request
  --repo <folder> the git repository (default: the current folder)
  --install       run it before every commit of this repository, on this machine
  --uninstall     stop doing so

Exit code: 0 nothing new, 1 new findings, 2 the command could not run.`;

const MARK = '# DIS design check';

/** Runs git and returns what it says, as bytes. */
export function git(cwd, args, input) {
  const r = spawnSync('git', args, { cwd, input, maxBuffer: 1 << 30 });
  if (r.error) throw new Stop(`git could not run: ${r.error.message}`);
  if (r.status) throw new Stop(r.stderr.toString().trim() || `git ${args[0]} failed`);
  return r.stdout;
}

/** The content of many git objects with one process: Map of name -> text, without the ones that do not exist. */
export function contents(repo, names) {
  const out = new Map();
  if (!names.length) return out;
  const each = [...new Set(names)].filter((n) => !/^0+$/.test(n)); // a new file has no content before
  const data = git(repo, ['cat-file', '--batch'], each.join('\n') + '\n');
  let at = 0;
  for (const name of each) {
    const end = data.indexOf(10, at);
    const size = data.subarray(at, end).toString().match(/ blob (\d+)$/)?.[1];
    at = end + 1;
    if (size == null) continue; // "<name> missing"
    out.set(name, data.subarray(at, at + Number(size)).toString('utf8'));
    at += Number(size) + 1;
  }
  return out;
}

/** The folder of the repository, found without starting git when its .git is in sight. */
export function topFolder(from) {
  if (!process.env.GIT_DIR) for (let d = from; d !== path.dirname(d); d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return d;
  return path.resolve(git(from, ['rev-parse', '--show-toplevel']).toString().trim());
}

/** The commits being merged, when the next commit closes a merge: what they bring was accepted in their branch. */
function merging(repo) {
  let dir = path.join(repo, '.git');
  try {
    if (fs.statSync(dir).isFile()) dir = path.resolve(repo, fs.readFileSync(dir, 'utf8').replace(/^gitdir:\s*/, '').trim()); // another worktree
    return fs.readFileSync(path.join(dir, 'MERGE_HEAD'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** What a change adds: { findings, older, files }. Without `base`, the change is what is staged. */
export function check(repo, base) {
  // Each entry is `:<modes> <old content> <new content> <status>`, then its path or paths. One process says it all.
  const what = base ? [`${base}...HEAD`] : ['--cached'];
  let raw;
  try {
    raw = git(repo, ['diff', '--raw', '--no-abbrev', '-z', '-M', '--diff-filter=ACMRD', ...what]);
  } catch (e) {
    if (!base || !/ambiguous argument|bad revision|no merge base|unknown revision/.test(e.message)) throw e;
    throw new Stop(`${base} and this branch cannot be compared: ${/no merge base/.test(e.message) ? 'their common history' : 'it'} is not in this copy of the repository. In CI, download the whole history (fetch-depth: 0 in actions/checkout)`);
  }
  const list = raw.toString().split('\0');
  const changes = [];
  for (let i = 0; i < list.length - 1; ) {
    const [, , before, now, status] = list[i++].split(' ');
    const name = list[i++];
    changes.push({ before, now, name: /^[RC]/.test(status) ? list[i++] : name });
  }

  const apps = new Map();
  const ui = [];
  const others = base ? [] : merging(repo);
  for (const c of changes) {
    if (!UI_FILE.test(c.name)) continue;
    const file = path.join(repo, c.name);
    const app = findApp(file);
    if (!app) continue;
    if (!apps.has(app)) {
      const cfg = loadConfig(app);
      if (cfg.problem) console.error(`dis-check: ${norm(app)}/.design-intelligence/lint.json is not valid (${cfg.problem}); the default settings apply.`);
      apps.set(app, { cfg, globals: globalClasses(app, cfg) });
    }
    if (!norm(path.relative(path.join(app, apps.get(app).cfg.src), file)).startsWith('../')) ui.push({ file, app, now: c.now, before: [c.before, ...others.map((h) => `${h}:${c.name}`)] });
  }

  const text = contents(repo, ui.flatMap((c) => [c.now, ...c.before]));
  const added = [];
  const gone = new Map(); // what the change takes out: in another file of the app it is not new, it moved
  let older = 0;
  for (const { file, app, now, before } of ui) {
    const { cfg, globals } = apps.get(app);
    const lint = (source) => {
      const lines = source.split('\n');
      return lintFile(file, app, cfg, globals, source).map((f) => ({ ...f, key: `${f.rule}|${(lines[f.line - 1] ?? '').trim()}` }));
    };
    // The same line twice is two findings: a copy of an old one is new.
    const count = (version) => {
      const out = new Map();
      for (const { key } of text.has(version) ? lint(text.get(version)) : []) out.set(key, (out.get(key) ?? 0) + 1);
      return out;
    };
    const known = count(before[0]);
    const own = new Map(known);
    for (const version of before.slice(1)) for (const [key, n] of count(version)) known.set(key, Math.max(n, known.get(key) ?? 0));
    for (const { key, ...f } of text.has(now) ? lint(text.get(now)) : []) {
      const left = known.get(key) ?? 0;
      if (left) {
        known.set(key, left - 1);
        if (own.get(key)) own.set(key, own.get(key) - 1);
        older++;
      } else added.push({ f, key: `${app}|${key}` });
    }
    for (const [key, n] of own) if (n) gone.set(`${app}|${key}`, (gone.get(`${app}|${key}`) ?? 0) + n);
  }
  const findings = [];
  for (const { f, key } of added) {
    const left = gone.get(key) ?? 0;
    if (left) {
      gone.set(key, left - 1);
      older++;
    } else findings.push(f);
  }
  return { findings, older, files: ui.filter((c) => text.has(c.now)).length };
}

/** Where git runs this repository's own commit hook, and the line that starts the check. */
function hook(repo) {
  const file = path.resolve(repo, git(repo, ['rev-parse', '--git-path', 'hooks/pre-commit']).toString().trim());
  const script = `'${norm(fileURLToPath(import.meta.url)).replace(/'/g, `'\\''`)}'`;
  // Only new findings stop a commit: without Node.js or DIS on the machine, or if the check breaks, it goes on.
  const line = `if command -v node >/dev/null && [ -f ${script} ]; then node ${script}; [ $? -ne 1 ] || exit 1; fi`;
  return { file, line, text: `#!/bin/sh\n${MARK}\n${line}\n`, now: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null };
}

function install(repo) {
  const { file, line, text, now } = hook(repo);
  const shared = spawnSync('git', ['config', 'core.hooksPath'], { cwd: repo }).stdout?.toString().trim();
  if (shared || (now != null && !now.includes(MARK))) {
    throw new Stop(`this repository already manages its commit hooks${shared ? ` in ${shared}` : ` (${norm(file)})`}, and they are left as they are. To add the check, put this line in its pre-commit hook:\n\n${line}`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
  console.log(`Installed in ${norm(file)}. A commit that adds findings stops; \`git commit --no-verify\` skips the check once.`);
}

function uninstall(repo) {
  const { file, now } = hook(repo);
  if (now == null || !now.startsWith(`#!/bin/sh\n${MARK}\n`)) return console.log('dis-check is not installed in this repository.');
  if (now.trim().split('\n').length > 3) throw new Stop(`${norm(file)} has other commands too: remove the DIS lines by hand.`);
  fs.rmSync(file);
  console.log(`Removed ${norm(file)}.`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE);
  const value = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = args[i + 1];
    if (!v || v.startsWith('-')) throw new Stop(`${flag} needs a value\n\n${USAGE}`);
    args.splice(i, 2);
    return v;
  };
  const from = path.resolve(value('--repo') ?? '.');
  const base = value('--base');
  const action = args.length === 1 && { '--install': install, '--uninstall': uninstall }[args[0]];
  if (args.length && (!action || base)) throw new Stop(`cannot use ${args.join(' ')}${base ? ' with --base' : ''}\n\n${USAGE}`);
  if (!fs.statSync(from, { throwIfNoEntry: false })?.isDirectory()) throw new Stop(`there is no folder at ${norm(from)}`);
  const repo = topFolder(from);
  if (action) return action(repo);

  const { findings, older, files } = check(repo, base);
  if (!findings.length) {
    if (files) console.log(`dis-check: nothing new in ${files} UI file${files === 1 ? '' : 's'}.`);
    return;
  }
  report(findings, process.stdout.isTTY && !process.env.NO_COLOR, repo);
  if (process.env.GITHUB_ACTIONS) {
    // Shown next to the line in the pull request.
    const escape = (s) => s.replace(/%/g, '%25').replace(/\r?\n/g, '%0A');
    for (const f of findings) console.log(`::error file=${escape(norm(path.relative(repo, f.file))).replace(/:/g, '%3A').replace(/,/g, '%2C')},line=${f.line},title=DIS::${escape(f.msg)}`);
  }
  console.log(`\ndis-check: ${findings.length} new finding${findings.length === 1 ? '' : 's'} in this change.${older ? ` ${older} older one${older === 1 ? ' does' : 's do'} not count.` : ''}`);
  console.log(`Fix ${findings.length === 1 ? 'it' : 'them'}, or end a line with \`dis-lint-ignore\` when it is right as it is.${base ? '' : ' To skip the check once: git commit --no-verify'}`);
  process.exitCode = 1;
}

if (import.meta.main) {
  try {
    main();
  } catch (e) {
    console.error(`dis-check: ${e instanceof Stop ? e.message : e.stack}`);
    process.exitCode = 2;
  }
}
