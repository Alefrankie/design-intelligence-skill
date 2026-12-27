#!/usr/bin/env node
// Installs DIS globally so it applies in every project, with every model, independent of any launcher:
//   - links the skill into ~/.agents/skills and each Claude Code profile's skills folder;
//   - writes global.md as a marked block into every user-level instruction file:
//       Claude Code  <profile>/CLAUDE.md   (~/.claude and $CLAUDE_CONFIG_DIR)
//       Codex        <home>/AGENTS.md      (~/.codex and $CODEX_HOME; a non-empty AGENTS.override.md wins)
//       Gemini       ~/.gemini/GEMINI.md   (Gemini CLI and Antigravity)
//   - registers tools/dis-hook.mjs in every Claude Code settings.json and Codex hooks.json.
// Tools that run agents with their own config folders (one per account, for example) can be added without changing
// this script: list those folders in ~/.agents/dis-profiles.json, `*` matching one path segment:
//   { "claude": ["C:/path/to/accounts/claude/*"], "codex": ["C:/path/to/accounts/codex/*"] }
// Idempotent: run it again after adding a profile, updating or moving the clone. Replaces the old
// `design-intelligence:router` block. --uninstall removes everything it added and leaves the rest of each file intact.
// Usage: node tools/install.mjs [--check | --uninstall]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIN_NODE = 26;
if (Number(process.versions.node.split('.')[0]) < MIN_NODE) {
  console.error(`DIS needs Node.js ${MIN_NODE} or later; this is ${process.version}. Install a newer Node.js and run this again.`);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: node tools/install.mjs [--check | --uninstall]

  (nothing)     install DIS in every agent of this machine, or update it
  --check       say what is missing or outdated, without changing anything
  --uninstall   remove what DIS added and leave the rest of each file as it is

Exit code: 0 done, 1 it could not finish, 2 an option it does not know.`);
  process.exit(0);
}
const CHECK = args.includes('--check');
const UNINSTALL = args.includes('--uninstall');
if (args.some((a) => !['--check', '--uninstall'].includes(a)) || (CHECK && UNINSTALL)) {
  console.error(`install: cannot use ${args.join(' ')}\n\nUsage: node tools/install.mjs [--check | --uninstall]`);
  process.exit(2);
}
const SKILL = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const HOME = os.homedir();
const norm = (p) => p.replace(/\\/g, '/');
const same = (a, b) => norm(path.resolve(a)).toLowerCase() === norm(path.resolve(b)).toLowerCase();
const HOOK = `${norm(SKILL)}/tools/dis-hook.mjs`;
const HOOK_RE = /dis-hook\.mjs/;
const HOME_LINK = path.join(HOME, '.agents', 'skills', 'design-intelligence-skill');
const OPEN = '<!-- design-intelligence:global -->';
const CLOSE = '<!-- /design-intelligence:global -->';
const LEGACY = /\r?\n*<!-- design-intelligence:router -->[\s\S]*?<!-- \/design-intelligence:router -->\r?\n*/g;
const BLOCK = `${OPEN}\n${fs.readFileSync(path.join(SKILL, 'global.md'), 'utf8').trim()}\n${CLOSE}`;
/** Paths as people read them: `~` for the home folder. */
const short = (text) => text.replaceAll(`${norm(HOME)}/`, '~/');
const pending = []; // what --check found missing or outdated
const log = (status, what) => {
  if (['missing', 'broken', 'outdated', 'conflict'].includes(status)) pending.push(what);
  console.log(`${status.padEnd(9)} ${short(what)}`);
};
const exists = (p) => !!p && fs.existsSync(p);
const ours = (hook) => HOOK_RE.test(hook.command ?? '');
const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const uniq = (list) => [...new Map(list.filter(Boolean).map((p) => [norm(path.resolve(p)).toLowerCase(), path.resolve(p)])).values()];
const dirs = (p) => (exists(p) ? fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(p, e.name)) : []);

/** JSON with object keys sorted, to compare values regardless of key order. */
const canonical = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

function readJson(file) {
  const current = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  const json = current.replace(/^\uFEFF/, ''); // Windows PowerShell saves UTF-8 with a byte order mark
  try {
    return { current, data: json.trim() ? JSON.parse(json) : {} };
  } catch (e) {
    throw new Error(`${norm(file)} is not valid JSON (${e.message}). Fix or remove it and run this again.`);
  }
}

/** The line ending a file already uses, so DIS never leaves it with two. */
const eolOf = (text) => (/^[^\n]*\r\n/.test(text) ? '\r\n' : '\n');

/** Returns `text` with the DIS block in place of the old one (or appended) and the legacy router removed. */
function withBlock(text) {
  const eol = eolOf(text);
  const block = BLOCK.replace(/\r?\n/g, eol);
  const clean = text.replace(LEGACY, eol + eol);
  const start = clean.indexOf(OPEN);
  const end = clean.indexOf(CLOSE);
  if (start >= 0 && end > start) return clean.slice(0, start) + block + clean.slice(end + CLOSE.length);
  const body = clean.trimEnd();
  return body ? `${body}${eol}${eol}${block}${eol}` : `${block}${eol}`;
}

/** Returns `text` without the DIS block or the legacy router. */
function withoutBlock(text) {
  const eol = eolOf(text);
  let clean = text.replace(LEGACY, eol + eol);
  const start = clean.indexOf(OPEN);
  const end = clean.indexOf(CLOSE);
  if (start >= 0 && end > start) clean = clean.slice(0, start).trimEnd() + eol + eol + clean.slice(end + CLOSE.length).trimStart();
  if (clean === text) return text; // nothing of DIS here: leave the file exactly as it is
  clean = clean.trim();
  return clean ? clean + eol : '';
}

/** Replaces a file in one step: these hold the user's own settings, and a cut half way must leave the old ones whole. */
function save(file, text) {
  const target = exists(file) ? fs.realpathSync(file) : file; // a link stays a link
  const next = `${target}.dis-new`;
  try {
    fs.writeFileSync(next, text);
    if (exists(target)) fs.chmodSync(next, fs.statSync(target).mode);
    fs.renameSync(next, target);
  } catch {
    fs.rmSync(next, { force: true });
    fs.writeFileSync(target, text); // Windows does not replace a file that another program has open
  }
}

function write(file, next, current) {
  if (next === current) return log(UNINSTALL ? 'clean' : 'ok', norm(file));
  if (CHECK) return log('outdated', norm(file));
  if (UNINSTALL && next === '') {
    fs.unlinkSync(file);
    return log('removed', norm(file));
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  save(file, next);
  log(current === '' ? 'created' : 'updated', norm(file));
}

function instructions(file) {
  const current = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  if (UNINSTALL && !current) return;
  write(file, UNINSTALL ? withoutBlock(current) : withBlock(current), current);
}

function link(at) {
  const st = lstat(at);
  if (UNINSTALL) {
    if (!st) return;
    if (!st.isSymbolicLink()) {
      if (same(fs.realpathSync(at), SKILL)) log('kept', `${norm(at)} is this clone itself; delete the folder to remove it`);
      return;
    }
    if (exists(at) && !same(fs.realpathSync(at), SKILL)) return log('skipped', `${norm(at)} is another installation`);
    fs.unlinkSync(at);
    return log('unlinked', norm(at));
  }
  if (exists(at)) {
    if (!same(fs.realpathSync(at), SKILL)) log('conflict', `${norm(at)} is another installation; left intact`);
    else log('ok', norm(at));
    return;
  }
  if (CHECK) return log(st ? 'broken' : 'missing', norm(at));
  // A link left dangling by a moved or deleted clone is replaced.
  if (st?.isSymbolicLink()) fs.unlinkSync(at);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(SKILL, at, 'junction');
  log(st ? 'relinked' : 'linked', `${norm(at)} -> ${norm(SKILL)}`);
}

/** Takes the DIS entries out of a list of hook groups; a group shared with the user's own hooks keeps those. */
const withoutOurs = (groups) =>
  groups.flatMap((g) => {
    if (!(g.hooks ?? []).some(ours)) return [g];
    const rest = g.hooks.filter((h) => !ours(h));
    return rest.length ? [{ ...g, hooks: rest }] : [];
  });

/** Sets one DIS entry per event in a hooks file (Claude settings.json or Codex hooks.json), in place when present. */
function hooks(file, want) {
  const { current, data } = readJson(file);
  if (UNINSTALL) {
    const events = Object.keys(data.hooks ?? {}).filter((e) => (data.hooks[e] ?? []).some((g) => (g.hooks ?? []).some(ours)));
    if (!events.length) return current && log('clean', norm(file));
    for (const event of events) {
      const groups = withoutOurs(data.hooks[event]);
      if (groups.length) data.hooks[event] = groups;
      else delete data.hooks[event];
    }
    if (!Object.keys(data.hooks).length) delete data.hooks;
    // A file holding nothing but the DIS hooks was created by the installer: remove it.
    if (!Object.keys(data).length) {
      fs.unlinkSync(file);
      return log('removed', norm(file));
    }
    save(file, JSON.stringify(data, null, 2) + '\n');
    return log('updated', norm(file));
  }
  const before = canonical(data);
  data.hooks ??= {};
  for (const [event, { command, matcher, timeout, statusMessage }] of Object.entries(want)) {
    const groups = (data.hooks[event] ??= []);
    const entry = { type: 'command', command, timeout, ...(statusMessage && { statusMessage }) };
    const group = { ...(matcher && { matcher }), hooks: [entry] };
    // Keep the position of an existing entry: Codex trusts hooks by their index. A group the user shares with DIS keeps
    // its matcher and the user's hooks; when that matcher is not the one DIS needs, DIS moves to a group of its own.
    const at = groups.findIndex((g) => (g.hooks ?? []).some(ours) && (g.hooks.every(ours) || (g.matcher ?? '') === (matcher ?? '')));
    let placed = false;
    const shared = at >= 0 && !groups[at].hooks.every(ours);
    const next = shared ? { ...groups[at], hooks: groups[at].hooks.flatMap((h) => (!ours(h) ? [h] : placed ? [] : ((placed = true), [entry]))) } : group;
    // Older installers left duplicates behind: only the entry kept here stays.
    data.hooks[event] = at < 0 ? [...withoutOurs(groups), group] : groups.flatMap((g, i) => (i === at ? [next] : withoutOurs([g])));
  }
  // Agents may reorder the keys or change the spacing of settings.json when they save it: that is not an outdated install.
  if (current && canonical(data) === before) return log('ok', norm(file));
  write(file, JSON.stringify(data, null, 2) + '\n', current);
}

// --- Profiles -------------------------------------------------------------------------------------------------
/** Expands a path whose segments may contain `*` into the existing directories it matches. */
function expand(pattern) {
  const parts = norm(pattern.replace(/^~(?=[\\/]|$)/, HOME)).split('/');
  let found = [parts[0] === '' ? '/' : parts[0] + '/'];
  for (const part of parts.slice(1).filter(Boolean)) {
    const re = new RegExp('^' + part.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
    found = found.flatMap((dir) => (part.includes('*') ? dirs(dir).filter((d) => re.test(path.basename(d))) : [path.join(dir, part)]));
  }
  return found.filter(exists);
}

function main() {
  const extraFile = path.join(HOME, '.agents', 'dis-profiles.json');
  const extra = readJson(extraFile).data;
  const listed = (kind) => (extra[kind] ?? []).flatMap(expand);

  const claudeProfiles = uniq([path.join(HOME, '.claude'), process.env.CLAUDE_CONFIG_DIR, ...listed('claude')]).filter(exists);
  const codexHomes = uniq([path.join(HOME, '.codex'), process.env.CODEX_HOME, ...listed('codex')]).filter(exists);
  const gemini = exists(path.join(HOME, '.gemini'));

  const mode = UNINSTALL ? 'uninstall' : CHECK ? 'check' : 'install';
  console.log(`DIS ${mode} from ${short(norm(SKILL))}${exists(extraFile) ? ` (extra profiles from ${short(norm(extraFile))})` : ''}\n`);

  if (!claudeProfiles.length && !codexHomes.length && !gemini) {
    console.log('No agent configuration found (~/.claude, ~/.codex or ~/.gemini).');
    console.log('Run Claude Code, Codex or Gemini CLI once so it creates its folder, then run this again.');
    if (!UNINSTALL) process.exitCode = 1;
  }

  console.log('Skill links');
  link(HOME_LINK);
  for (const p of claudeProfiles) link(path.join(p, 'skills', 'design-intelligence-skill'));

  console.log('\nInstructions');
  for (const p of claudeProfiles) instructions(path.join(p, 'CLAUDE.md'));
  for (const h of codexHomes) {
    const override = path.join(h, 'AGENTS.override.md');
    instructions(exists(override) && fs.statSync(override).size > 0 ? override : path.join(h, 'AGENTS.md'));
  }
  if (gemini) instructions(path.join(HOME, '.gemini', 'GEMINI.md'));

  console.log('\nHooks');
  const claude = `node "${HOOK}"`;
  for (const p of claudeProfiles) {
    hooks(path.join(p, 'settings.json'), {
      PreToolUse: { command: claude, matcher: 'Edit|Write|MultiEdit', timeout: 5, statusMessage: 'DIS: rules for this UI edit' },
      PostToolUse: { command: claude, matcher: 'Edit|Write|MultiEdit', timeout: 15, statusMessage: 'DIS: linting the edit' },
      Stop: { command: claude, timeout: 10, statusMessage: 'DIS: checklist' },
      SubagentStop: { command: claude, timeout: 10, statusMessage: 'DIS: checklist' },
    });
  }
  const codexCmd = `node "${HOOK}" --agent codex`;
  for (const h of codexHomes) {
    hooks(path.join(h, 'hooks.json'), {
      PreToolUse: { command: codexCmd, matcher: '^(apply_patch|Edit|Write)$', timeout: 10, statusMessage: 'DIS: lint baseline' },
      PostToolUse: { command: codexCmd, matcher: '^(apply_patch|Edit|Write)$', timeout: 15, statusMessage: 'DIS: linting the edit' },
      Stop: { command: codexCmd, timeout: 10, statusMessage: 'DIS: checklist' },
    });
  }

  if (UNINSTALL) {
    console.log('\nDIS is removed. Restart your agents; the clone itself was left in place.');
    return;
  }
  if (codexHomes.length) console.log('\n          Codex runs new or changed hooks only after you trust them once (/hooks in the Codex CLI).');
  if (CHECK) {
    if (claudeProfiles.length || codexHomes.length || gemini) console.log(pending.length ? `\n${pending.length} to fix: run the installer without ${process.platform === 'win32' ? '-Check' : '--check'}.` : '\nEverything is installed and up to date.');
  } else {
    if (!same(SKILL, HOME_LINK)) {
      console.log(`\nThe hooks run from ${short(norm(SKILL))}: keep this folder where it is. If you move it, run this installer again.`);
    }
    console.log('\nDone. Restart your agents so they load the new instructions and hooks.');
  }
}

try {
  main();
} catch (e) {
  console.error(`\nDIS ${UNINSTALL ? 'uninstall' : 'install'} stopped: ${e.message}`);
  process.exit(1);
}
