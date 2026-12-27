#!/usr/bin/env node
// DIS hook for Claude Code and Codex. One script, three moments (read from the hook input on stdin):
//   PreToolUse  (edit of a UI file): records the file's current dis-lint findings as a baseline and, in Claude Code,
//               reminds the agent of rules.md, direction.md and components.md.
//   PostToolUse (same): reports only the findings the edit introduced, and records the identifiers it touched.
//   Stop / SubagentStop: after UI edits, validates the final reply with dis-reply.mjs: every checklist entry names a
//               rule from rules.md with a status and evidence, cited files and lines exist, nothing marked satisfied
//               is still reported by dis-lint, runtime evidence is real or explained, and the sibling files that
//               share components with the edit are accounted for. Blocks up to 3 times, then tells the user.
// Applies in every project. Inside an app with .design-intelligence/direction.md it also lints, treats native files
// under the configured UI source directory as UI and finds siblings; elsewhere it covers web UI files.
// Pass `--agent codex` when registering for Codex: Codex edits through apply_patch and gets no PreToolUse context.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_UI = /\.(svelte|vue|tsx|jsx|html|astro|css|scss|sass|less)$/i;
const NATIVE_UI = /\.(rs|swift|kt|dart|xaml)$/i; // UI only under an initialized app's configured UI source dir
const SKILL = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const norm = (p) => p.replace(/\\/g, '/');
const RULES = norm(`${SKILL}/rules.md`);
// The full procedure is injected once per session, at the first UI edit: sessions that never touch the UI never load it.
const PROCEDURE = () => fs.readFileSync(path.join(SKILL, 'procedure.md'), 'utf8').trim();
const MAX_BLOCKS = 3; // per batch of edits
const MAX_TOTAL = 6; // per session, so edit-and-fail cannot loop forever
const ALWAYS = ['Tokens, not values', 'Complete language'];
const codex = process.argv.includes('--agent') && process.argv[process.argv.indexOf('--agent') + 1] === 'codex';

let raw = '';
for await (const c of process.stdin) raw += c;
let input = {};
try {
  input = JSON.parse(raw);
} catch {
  process.exit(0);
}
const event = input.hook_event_name;
const cwd = input.cwd ?? process.cwd();
const stateFile = path.join(os.tmpdir(), `dis-touched-${String(input.session_id ?? 'x').replace(/[^\w-]/g, '')}.json`);
const out = (o) => {
  process.stdout.write(JSON.stringify(o));
  process.exit(0);
};
function loadState() {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (Array.isArray(s)) return { files: s, baseline: {}, ids: [], blocks: 0, total: 0 }; // older format
    return { files: [], baseline: {}, ids: [], blocks: 0, total: 0, ...s };
  } catch {
    return { files: [], baseline: {}, ids: [], blocks: 0, total: 0 };
  }
}
/**
 * Changes the session's state and returns it. Subagents edit at the same time and share the session: each hook waits its
 * turn, reads what the others wrote and only then writes. A lock left behind by a hook that was stopped is ignored.
 */
function update(change) {
  const lock = `${stateFile}.lock`;
  const until = Date.now() + 2000;
  let held = false;
  while (!held && Date.now() < until) {
    try {
      fs.mkdirSync(lock);
      held = true;
    } catch {
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 1500) fs.rmSync(lock, { recursive: true, force: true });
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 + Math.random() * 10);
    }
  }
  try {
    const state = loadState();
    const next = change(state) ?? state;
    fs.writeFileSync(stateFile, JSON.stringify(next));
    return next;
  } catch {
    return loadState();
  } finally {
    if (held) fs.rmSync(lock, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Files a tool call writes: Claude's file_path/path, or the headers of a Codex apply_patch. */
function editedFiles(toolInput = {}) {
  const files = [toolInput.file_path, toolInput.path].filter((f) => typeof f === 'string');
  for (const s of strings(toolInput)) for (const m of s.matchAll(/^\*\*\* (?:(?:Add|Update) File|Move to): (.+)$/gm)) files.push(m[1].trim());
  return [...new Set(files.map((f) => path.resolve(cwd, f)))];
}
function strings(v) {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}
/** The text an edit writes: new_string, content, MultiEdit edits, or the added lines of a patch. */
function writtenText(toolInput = {}) {
  const parts = [toolInput.new_string, toolInput.content, ...(toolInput.edits ?? []).map((e) => e.new_string)];
  for (const s of strings(toolInput)) if (/^\*\*\* (?:Begin Patch|Update File|Add File)/m.test(s)) parts.push(s.split('\n').filter((l) => /^[+-](?![+-])/.test(l)).join('\n'));
  return parts.filter((p) => typeof p === 'string').join('\n');
}

// Most edits and most turns are not about the UI: leave before loading the checks.
if (/^(Pre|Post)ToolUse$/.test(event) ? !editedFiles(input.tool_input).some((f) => WEB_UI.test(f) || NATIVE_UI.test(f)) : !fs.existsSync(stateFile)) process.exit(0);
const { checkConfig, checkDirection, findApp, globalClasses, lintFile, loadConfig, walk } = await import('./dis-lint.mjs');
const { checkReply, findSiblings, identifiers } = await import('./dis-reply.mjs');

/**
 * What the edited code belongs to, so the places that use it can be found: the file's own name (a component file,
 * a Rust module) and the function, component or type that encloses the edited text.
 */
function owners(file, written) {
  const out = [];
  const stem = path.basename(file).replace(/\.[^.]+$/, '');
  if (stem.length >= 4 && !/^(index|mod|lib|main|app|page|layout|style|styles|global)$/i.test(stem)) out.push(stem);
  if (!fs.existsSync(file)) return out;
  const text = fs.readFileSync(file, 'utf8');
  const probe = written.split('\n').map((l) => l.replace(/^[+-]/, '').trim()).find((l) => l.length > 8);
  const at = probe ? text.indexOf(probe) : -1;
  if (at > 0) {
    const defs = [...text.slice(0, at).matchAll(/\b(?:fn|struct|enum|trait|function|class|const|let)\s+([A-Za-z_]\w{3,})/g)];
    if (defs.length) out.push(defs[defs.length - 1][1]);
  }
  return out;
}

/** The UI context of a file: { app } inside an initialized app, { app: null } for web UI elsewhere, null if not UI. */
function uiContext(file) {
  const app = findApp(file);
  if (app) {
    if (WEB_UI.test(file)) return { app };
    if (NATIVE_UI.test(file)) {
      const rel = norm(path.relative(path.join(app, loadConfig(app).src), file));
      return rel.startsWith('..') ? null : { app };
    }
    return null;
  }
  return WEB_UI.test(file) ? { app: null } : null;
}

/** dis-lint findings of one file, each with a key that survives line shifts (rule + the line's text). */
function lint(file, app) {
  if (!app || !fs.existsSync(file)) return [];
  const cfg = loadConfig(app);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  return lintFile(file, app, cfg, globalClasses(app, cfg)).map((f) => ({ ...f, key: `${f.rule}|${(lines[f.line - 1] ?? '').trim()}` }));
}
const ruleOf = (f) => f.msg.match(/\(rules: ([^)]+)\)/)?.[1];

if (event === 'PreToolUse' || event === 'PostToolUse') {
  const files = editedFiles(input.tool_input).map((f) => [f, uiContext(f)]).filter(([, ctx]) => ctx);
  if (!files.length) process.exit(0);
  const apps = [...new Set(files.map(([, ctx]) => ctx.app))];

  if (event === 'PreToolUse') {
    const known = loadState().baseline;
    const found = files.filter(([f]) => !(norm(f) in known)).map(([f, ctx]) => [norm(f), lint(f, ctx.app).map((x) => x.key)]);
    let brief = false;
    update((state) => {
      state.baseline = { ...Object.fromEntries(found), ...state.baseline };
      if (codex) return; // Codex gets no PreToolUse context: it is briefed in PostToolUse instead
      brief = !state.briefed;
      state.briefed = true;
    });
    if (codex) process.exit(0);
    // People whose problem is still open go first: said once per session, with the procedure.
    const { waiting } = brief ? await import('./dis-people.mjs') : { waiting: () => [] };
    const people = apps.filter(Boolean).flatMap((app) => waiting(app).map((name) => `${name} (${norm(app)})`));
    const visits = people.length ? ` Simulated people still waiting for a fix: ${people.join(', ')}. See "People who are not satisfied yet" in simulation.md.` : '';
    const where = (app) =>
      app
        ? `${norm(app)}/.design-intelligence/direction.md (with its confirmed preferences) and reuse what ${norm(app)}/.design-intelligence/components.md lists`
        : 'no .design-intelligence/direction.md exists for this app yet: follow the initialization in SKILL.md (tools/dis-init.mjs drafts it from the code) before changing its look';
    out({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        additionalContext: `${brief ? PROCEDURE() + '\n\n' : ''}DIS applies to this UI edit. Follow ${RULES} and ${apps.map(where).join('; ')}. Tokens, shared components and the translation catalog only.${visits}`,
      },
    });
  }

  // PostToolUse: remember the files and identifiers for the end of the turn, then report what the edit introduced.
  const ids = [...files.flatMap(([f]) => owners(f, writtenText(input.tool_input))), ...identifiers(writtenText(input.tool_input))];
  let brief = false;
  const state = update((s) => {
    s.files = [...new Set([...s.files, ...files.map(([f]) => norm(f))])];
    s.ids = [...new Set([...s.ids, ...ids])].slice(0, 400);
    s.blocks = 0; // new edits deserve a fresh check
    s.since ??= Date.now();
    brief = codex && !s.briefed;
    s.briefed = true;
  });
  const added = [];
  let older = 0;
  for (const [f, ctx] of files) {
    const base = new Set(state.baseline[norm(f)] ?? []);
    for (const x of lint(f, ctx.app)) base.has(x.key) ? older++ : added.push(x);
  }
  const direction = apps.filter(Boolean).flatMap((app) => [...checkConfig(app), ...checkDirection(app)]);
  if (!added.length && !direction.length) {
    if (brief) out({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: PROCEDURE() } });
    process.exit(0);
  }
  const text = [...added, ...direction].map((f) => `${norm(path.basename(f.file))}:${f.line} ${f.rule}: ${f.msg}`).join('\n');
  out({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: `${brief ? PROCEDURE() + '\n\n' : ''}This edit added dis-lint findings. Fix them with a token or a component from components.md, or end the line with \`dis-lint-ignore\` and say why in the reply${older ? ` (${older} older finding(s) in the file: fix those on lines you touched)` : ''}:\n${text}`,
    },
  });
}

function lastAssistantText() {
  if (input.last_assistant_message) return input.last_assistant_message;
  if (!input.transcript_path || !fs.existsSync(input.transcript_path)) return '';
  const lines = fs.readFileSync(input.transcript_path, 'utf8').trim().split('\n').reverse();
  for (const l of lines) {
    try {
      const m = JSON.parse(l);
      if (m.type !== 'assistant') continue;
      const c = m.message?.content;
      const text = Array.isArray(c) ? c.filter((x) => x.type === 'text').map((x) => x.text).join('\n') : String(c ?? '');
      if (text) return text;
    } catch {}
  }
  return '';
}

if (event === 'Stop' || event === 'SubagentStop') {
  const state = update(() => {}); // in its turn: another hook may be writing it
  if (!state.files.length) process.exit(0);
  const files = state.files.filter((f) => fs.existsSync(f));
  const apps = [...new Set(files.map((f) => findApp(f)).filter(Boolean))];

  // New findings still present.
  const lintOpen = [];
  for (const f of files) {
    const base = new Set(state.baseline[f] ?? []);
    for (const x of lint(f, findApp(f))) if (!base.has(x.key)) lintOpen.push({ ...x, rule: ruleOf(x) ?? x.rule });
  }
  // Only failing rules are reported, so only rules dis-lint still flags must appear.
  const required = [...new Set(lintOpen.map((f) => f.rule).filter(Boolean))];
  const bases = [...new Set([cwd, ...apps, ...files.map((f) => path.dirname(f))])];
  const problems = checkReply(lastAssistantText(), { bases, required, lintOpen, visit: true, since: state.since });
  if (!problems.length) {
    update(() => ({ briefed: state.briefed })); // the procedure stays loaded: later turns are not briefed again
    process.exit(0);
  }

  // Siblings are advice for the next attempt, never a reason to block: they are searched only when there is one.
  const list = problems.map((p) => `- ${p}`).join('\n');
  if (state.blocks >= MAX_BLOCKS || state.total >= MAX_TOTAL) {
    update(() => ({ files: [], baseline: {}, ids: [], blocks: 0, total: state.total, briefed: state.briefed })); // keep the session count
    out({ systemMessage: `DIS: the reply still fails its checklist after ${MAX_BLOCKS} attempts. Treat its claims as unverified:\n${list}` });
  }
  const siblings = apps.flatMap((app) => findSiblings(walk(path.join(app, loadConfig(app).src)), files, state.ids));
  update((s) => {
    s.blocks = ++state.blocks;
    s.total = ++state.total;
  });
  const capture = `node "${norm(SKILL)}/tools/dis-capture.mjs"`;
  const captureCmd = {
    win32: `Rules tagged (runtime) or (motion) in rules.md need \`${capture} frames --pid <pid of the app you launched> [--key "{TAB}" | --click x,y]\` (or \`shot\`) run after the edit, with its manifest cited; without it they are unverified. `,
    darwin: `Rules tagged (runtime) in rules.md need \`${capture} shot --pid <pid of the app you launched>\` run after the edit, with its manifest cited; (motion) rules cannot be captured on macOS and stay unverified. `,
  }[process.platform] ?? 'Runtime capture is not available on this platform: report rules tagged (runtime) or (motion) as unverified. ';
  const lintCmd = apps.length ? `Run \`node "${norm(SKILL)}/tools/dis-lint.mjs" --app <app> --all\` for ${apps.map(norm).join(', ')}. ` : '';
  const sib = siblings.length ? `\nSiblings that share components or helpers with this edit (check each; report one only if it now fails a rule, under Needs attention): ${siblings.map((s) => norm(path.relative(apps[0] ?? cwd, s))).join(', ')}.` : '';
  // The commands and the format are told once: the next attempts already have them in the conversation.
  const how =
    state.blocks > 1
      ? 'Fix these points and end the reply with the whole DIS report again, in the format given at attempt 1.'
      : `${lintCmd}${captureCmd}Before replying, fix every violation you can and run the checks you can run yourself (dis-lint, a test instance with dis-capture); do not leave the user a step you could take. Then end the reply with a short DIS report: "### DIS — <N fixed · M open | All good> · <Action required | No action needed>", then under "**Fixed**" each rule from ${RULES} you corrected as "- **<rule name> (fixed):** <what was wrong and what changed> (<file:line or capture>)", then under "**Needs attention**" only what you could not close as "- **<rule name> (<violated|unverified>):** <finding and why you could not fix or verify it> → <next step> (<file:line or capture>)". Do not list satisfied or not-applicable rules, nor siblings that passed. Finish with "**User visit:** <who, what they wanted, what happened in the running app>", or why it could not be run.`;
  out({
    decision: 'block',
    reason: `DIS reply check failed (attempt ${state.blocks}/${MAX_BLOCKS}) for UI changes in ${files.map((f) => path.basename(f)).join(', ')}:\n${list}\n${how}${sib}`,
  });
}

process.exit(0);
