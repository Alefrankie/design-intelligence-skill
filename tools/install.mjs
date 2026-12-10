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
// Idempotent: run it again after adding a profile. Replaces the old `design-intelligence:router` block.
// Usage: node tools/install.mjs [--check]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const SKILL = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const HOME = os.homedir();
const norm = (p) => p.replace(/\\/g, '/');
const HOOK = `${norm(SKILL)}/tools/dis-hook.mjs`;
const OPEN = '<!-- design-intelligence:global -->';
const CLOSE = '<!-- /design-intelligence:global -->';
const LEGACY = /\r?\n*<!-- design-intelligence:router -->[\s\S]*?<!-- \/design-intelligence:router -->\r?\n*/g;
const BLOCK = `${OPEN}\n${fs.readFileSync(path.join(SKILL, 'global.md'), 'utf8').trim()}\n${CLOSE}`;
const log = (status, what) => console.log(`${status.padEnd(9)} ${what}`);
const exists = (p) => !!p && fs.existsSync(p);
const uniq = (list) => [...new Map(list.filter(Boolean).map((p) => [norm(path.resolve(p)).toLowerCase(), path.resolve(p)])).values()];
const dirs = (p) => (exists(p) ? fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(p, e.name)) : []);

/** Returns `text` with the DIS block in place of the old one (or appended) and the legacy router removed. */
function withBlock(text) {
  const clean = text.replace(LEGACY, '\n\n');
  const start = clean.indexOf(OPEN);
  const end = clean.indexOf(CLOSE);
  if (start >= 0 && end > start) return clean.slice(0, start) + BLOCK + clean.slice(end + CLOSE.length);
  const body = clean.trimEnd();
  return body ? `${body}\n\n${BLOCK}\n` : `${BLOCK}\n`;
}

function write(file, next, current) {
  if (next === current) return log('ok', norm(file));
  if (CHECK) return log('outdated', norm(file));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  log(current === '' ? 'created' : 'updated', norm(file));
}

function instructions(file) {
  const current = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  write(file, withBlock(current), current);
}

function link(at, target = SKILL) {
  if (exists(at)) {
    if (fs.realpathSync(at).toLowerCase() !== fs.realpathSync(target).toLowerCase()) log('conflict', `${norm(at)} is another installation; left intact`);
    else log('ok', norm(at));
    return;
  }
  if (CHECK) return log('missing', norm(at));
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(target, at, 'junction');
  log('linked', `${norm(at)} -> ${norm(target)}`);
}

/** Sets one DIS entry per event in a hooks file (Claude settings.json or Codex hooks.json), in place when present. */
function hooks(file, want) {
  const current = exists(file) ? fs.readFileSync(file, 'utf8') : '';
  const data = current ? JSON.parse(current) : {};
  data.hooks ??= {};
  for (const [event, { command, matcher, timeout, statusMessage }] of Object.entries(want)) {
    const groups = (data.hooks[event] ??= []);
    const entry = { type: 'command', command, timeout, ...(statusMessage && { statusMessage }) };
    const at = groups.findIndex((g) => (g.hooks ?? []).some((h) => /dis-hook\.mjs/.test(h.command ?? '')));
    // Keep the position of an existing entry: Codex trusts hooks by their index.
    if (at >= 0) groups[at] = { ...(matcher && { matcher }), hooks: [entry] };
    else groups.push({ ...(matcher && { matcher }), hooks: [entry] });
    // Drop any further duplicates left by older installers.
    data.hooks[event] = groups.filter((g, i) => i === (at >= 0 ? at : groups.length - 1) || !(g.hooks ?? []).some((h) => /dis-hook\.mjs/.test(h.command ?? '')));
  }
  write(file, JSON.stringify(data, null, 2) + '\n', current);
}

// --- Profiles -------------------------------------------------------------------------------------------------
/** Expands a path whose segments may contain `*` into the existing directories it matches. */
function expand(pattern) {
  const parts = norm(pattern).split('/');
  let found = [parts[0] === '' ? '/' : parts[0] + '/'];
  for (const part of parts.slice(1).filter(Boolean)) {
    const re = new RegExp('^' + part.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i');
    found = found.flatMap((dir) => (part.includes('*') ? dirs(dir).filter((d) => re.test(path.basename(d))) : [path.join(dir, part)]));
  }
  return found.filter(exists);
}
const extraFile = path.join(HOME, '.agents', 'dis-profiles.json');
const extra = exists(extraFile) ? JSON.parse(fs.readFileSync(extraFile, 'utf8')) : {};
const listed = (kind) => (extra[kind] ?? []).flatMap(expand);

const claudeProfiles = uniq([path.join(HOME, '.claude'), process.env.CLAUDE_CONFIG_DIR, ...listed('claude')]).filter(exists);
const codexHomes = uniq([path.join(HOME, '.codex'), process.env.CODEX_HOME, ...listed('codex')]).filter(exists);

console.log(`DIS ${CHECK ? 'check' : 'install'} from ${norm(SKILL)}${exists(extraFile) ? ` (extra profiles from ${norm(extraFile)})` : ''}
`);

console.log('Skill links');
link(path.join(HOME, '.agents', 'skills', 'design-intelligence-skill'));
for (const p of claudeProfiles) link(path.join(p, 'skills', 'design-intelligence-skill'));

console.log('\nInstructions');
for (const p of claudeProfiles) instructions(path.join(p, 'CLAUDE.md'));
for (const h of codexHomes) {
  const override = path.join(h, 'AGENTS.override.md');
  instructions(exists(override) && fs.statSync(override).size > 0 ? override : path.join(h, 'AGENTS.md'));
}
if (exists(path.join(HOME, '.gemini'))) instructions(path.join(HOME, '.gemini', 'GEMINI.md'));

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
if (codexHomes.length) console.log('          Codex runs new or changed hooks only after you trust them once (/hooks in the Codex CLI).');
