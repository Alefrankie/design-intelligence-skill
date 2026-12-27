// Checks that a final reply's DIS checklist is complete and backed by evidence that can be verified,
// and finds the sibling files an edit should have been checked against.
// Used by dis-hook.mjs at the end of a turn; importable for tests.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = path.dirname(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))));
const norm = (p) => p.replace(/\\/g, '/');

/** Bold rule names from rules.md, such as "Tokens, not values". */
export function ruleNames(rulesFile = path.join(SKILL, 'rules.md')) {
  const text = fs.readFileSync(rulesFile, 'utf8');
  return [...new Set([...text.matchAll(/^(?:- )?\*\*([^*]+?)\.\*\*/gm)].map((m) => m[1].trim()))];
}

/** Rules that only the running app can prove: name -> 'runtime' | 'motion' (tagged in rules.md). */
export function ruleTags(rulesFile = path.join(SKILL, 'rules.md')) {
  const text = fs.readFileSync(rulesFile, 'utf8');
  return new Map([...text.matchAll(/^- \*\*([^*]+?)\.\*\* \*\((runtime|motion)\)\*/gm)].map((m) => [m[1].trim(), m[2]]));
}

const MANIFEST_REF = /dis-capture-[\w.-]+\.json/gi;
// A verdict in a cited manifest that contradicts a rule marked satisfied.
const CONTRADICTS = [
  [(rule, tag) => tag === 'motion', (v) => v.motion && !v.motion.startsWith('animated') && `motion verdict is "${v.motion}"`],
  [(rule) => rule === 'Overlays are never covered or cut', (v) => v.edges?.includes('may be cut') && v.edges],
  [(rule) => ['Hierarchy and reuse', 'Stable borders'].includes(rule), (v) => /^(no visible|unproven)/.test(v.focus) && v.focus],
  [(rule) => rule === 'Layout stability', (v) => v.stability?.startsWith('changed') && v.stability],
  [(rule) => rule === 'Contrast', (v) => /^(fails|unverified)/.test(v.contrast) && v.contrast],
  [(rule) => rule === 'Text scaling', (v) => /^(fails|unverified)/.test(v.scaling) && v.scaling],
  [(rule) => rule === 'Text expansion', (v) => /^(fails|unverified)/.test(v.expansion) && v.expansion],
  [() => true, (v) => v.render],
];

/** Reads the dis-capture manifests cited in a text: [{ ref, file, m, problem }]. */
function manifestsIn(text, bases, since) {
  return citedPaths(text, MANIFEST_REF, bases).map(({ ref, hit: file }) => {
    if (!file) return { ref, problem: `cites ${ref}, which does not exist` };
    let m;
    try {
      m = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return { ref, problem: `${ref} is not a dis-capture manifest` };
    }
    if (m.tool !== 'dis-capture') return { ref, problem: `${ref} is not a dis-capture manifest` };
    if (since && Date.parse(m.captured_at) < since) return { ref, m, problem: `${ref} was captured before this session's UI edits` };
    if ((m.files ?? []).some((f) => !fs.existsSync(f))) return { ref, m, problem: `${ref} lists images that no longer exist` };
    return { ref, file, m };
  });
}

const STATUS = [
  ['fixed', /\b(fixed|corregid[ao]s?|arreglad[ao]s?)\b/i],
  ['satisfied', /\b(satisfied|met|cumplid[ao]s?)\b/i],
  ['violated', /\b(violated|not met|incumplid[ao]s?)\b/i],
  ['not applicable', /\b(not applicable|n\/a|no aplica)\b/i],
  ['unverified', /\b(unverified|not verified|no verificad[ao]s?|sin verificar)\b/i],
];
const GROUP_STATUS = [
  ['fixed', /^(?:fixed|corregid[ao]s?|arreglad[ao]s?|lo que se corrigi[oó]|lo que corregí)$/i],
  ['satisfied', /^(?:satisfied|cumplid[ao]s?)$/i],
  ['violated', /^(?:violated|incumplid[ao]s?)$/i],
  ['not applicable', /^(?:not applicable|n\/a|no aplica)$/i],
  ['unverified', /^(?:unverified|no verificad[ao]s?|sin verificar)$/i],
  [null, /^(?:needs attention|action required|requires attention|qu[eé] requiere tu atenci[oó]n|requiere atenci[oó]n|atenci[oó]n)$/i],
];
const CHECKLIST_START = /(?:^|\n)(?:(?:#{1,6}\s+)?(?:\*\*)?DIS\s+checklist(?:\*\*)?\s*:?|#{1,6}\s+DIS(?:\s*[—–:-][^\n]*)?|\*\*DIS\s*[—–-][^\n]*|DIS\s*[—–-][^\n]*)/i;
/** The start of a closing part: "**Name:** …", "Name: …" or a heading with the name alone. */
const part = (names) => new RegExp(`(?:^|\\n)(?:(?:#{1,6}\\s+)?(?:\\*\\*)?(?:${names})(?:\\s*\\(\\d+\\))?(?:\\*\\*)?\\s*:[^\\S\\n]*(?:\\*\\*)?|#{1,6}\\s+(?:\\*\\*)?(?:${names})(?:\\s*\\(\\d+\\))?(?:\\*\\*)?[^\\S\\n]*(?=\\n))`, 'i');
const SIBLINGS_START = part('Siblings(?:\\s+checked)?|Hermanos(?:\\s+revisados)?');
const RUNTIME_START = part('Runtime\\s+evidence|Evidencia(?:\\s+en\\s+ejecuci[oó]n)?');
const VISIT_START = part('User\\s+visit|Visita(?:\\s+de\\s+usuario)?|Usuario\\s+simulado');
const CHECKLIST_STOP = new RegExp(`${SIBLINGS_START.source}|${RUNTIME_START.source}|${VISIT_START.source}`, 'i');
const TRAILER_STOP = new RegExp(`\\n\\s*\\n|(?:^|\\n)(?:#{1,6}\\s+)|${CHECKLIST_START.source}|${SIBLINGS_START.source}|${RUNTIME_START.source}|${VISIT_START.source}`, 'i');
const NONE = /^\s*(none|nothing|no runtime|not gathered|ninguna|ninguno|nada|no se (?:pudo|recogi|ejecut)|sin evidencia)/i;
const RUNTIME_WORDS = /\b(screenshot|capture|captura|runtime|ran the app|en la app|ventana|window|measured|medid[ao]|reproduc|dis-overlay-check|recorded|grabad|playwright)/i;
// How a cited path ends; citedPaths finds where it starts.
const FILE_REF = /\.[a-z][a-z0-9]{0,5}(?=(?::|#L)(\d+))/gi;
const IMAGE_REF = /\.(?:png|jpe?g|webp|gif|mp4|webm)\b/gi;

const expandHome = (ref) => ref.replace(/^~(?=[\\/])/, process.env.USERPROFILE ?? process.env.HOME ?? '~');

/** The file at exactly the cited path, from any of the places a reply may cite from; null when there is none. */
function resolveExact(ref, bases) {
  const p = expandHome(ref);
  if (path.isAbsolute(p)) return fs.existsSync(p) ? p : null;
  return bases.map((b) => path.resolve(b, p)).find((hit) => fs.existsSync(hit)) ?? null;
}

/**
 * The paths a text cites, given how they end: [{ ref, hit, line }], `hit` null when the file does not exist.
 * Real paths hold spaces, accents, parentheses and brackets (`src/routes/(app)/[id]/+page.svelte`), so where one
 * starts cannot be told from its characters: the longest stretch before the ending that names an existing file wins.
 */
function citedPaths(text, ending, bases) {
  return [...String(text).matchAll(ending)].map((m) => {
    const end = m.index + m[0].length;
    const before = text.slice(Math.max(text.lastIndexOf('\n', m.index) + 1, end - 300), end);
    const starts = [0, ...[...before.matchAll(/[\s`"'<>()[\],;:*]/g)].map((s) => s.index + 1)];
    for (const at of starts) {
      const ref = before.slice(at);
      const hit = /^\s/.test(ref) ? null : resolveExact(ref, bases);
      if (hit) return { ref, hit, line: m[1] };
    }
    const ref = before.match(/[^\s`"'<>,;*]+$/)[0].replace(/^[([]+/, '').replace(/^.*\]\(/, '');
    return { ref, hit: resolveCited(ref, bases), line: m[1] };
  });
}

/** Resolves a cited path, or a bare file name next to a touched file; null when it does not exist. */
function resolveCited(ref, bases) {
  const exact = resolveExact(ref, bases);
  const p = expandHome(ref);
  if (exact || path.isAbsolute(p)) return exact;
  // A bare file name: accept it when it is one of the touched files or sits next to one.
  for (const b of bases) {
    const hit = path.join(b, path.basename(p));
    if (fs.existsSync(hit)) return hit;
  }
  return null;
}

const REMOVED = /\b(delet|remov|elimin|borr|quit)/i;
/** Whether git knew the file: a fix may be to delete it, and then the line it cites is gone. */
const wasTracked = (file, bases) => !path.isAbsolute(file) && bases.some((b) => fs.existsSync(b) && spawnSync('git', ['log', '-1', '--format=%h', '--', file], { cwd: b, encoding: 'utf8', timeout: 2000 }).stdout?.trim());

function section(reply, start, stop) {
  const i = reply.search(start);
  if (i < 0) return null;
  const rest = reply.slice(i).replace(start, '').trimStart();
  const j = stop ? rest.search(stop) : -1;
  return j < 0 ? rest : rest.slice(0, j);
}

/**
 * Returns the problems with a reply; empty when it passes.
 * ctx: { files: touched UI files, bases: dirs to resolve cited paths, required: rule names that must be listed,
 *        lintOpen: [{ rule, file, line }] new findings still present,
 *        visit: whether the reply must say what a simulated user did with the change,
 *        since: ms timestamp of the first UI edit (cited capture manifests must be newer) }
 */
export function checkReply(reply, ctx) {
  const problems = [];
  const names = ctx.ruleNames ?? ruleNames();
  const checklist = section(reply, CHECKLIST_START, CHECKLIST_STOP);
  const runtime = section(reply, RUNTIME_START, TRAILER_STOP);
  if (checklist == null) problems.push('no DIS report section ("### DIS — ..." or "DIS checklist:")');
  if (problems.length) return problems;

  if (ctx.visit) {
    // Who, what they wanted and what happened; or why nobody could use it. Shorter than this says none of it.
    const visit = section(reply, VISIT_START, TRAILER_STOP);
    if (visit == null) problems.push('no "User visit:" line: use the change in the running app as one of its users (simulation.md, "A visit after every change") and say who, what they wanted and what happened');
    else if (visit.trim().split(/\s+/).length < 8) problems.push('"User visit:" must say who, what they wanted and what happened, or why the app could not be used');
    for (const c of citedPaths(visit ?? '', IMAGE_REF, ctx.bases)) if (!c.hit) problems.push(`"User visit:" cites ${c.ref}, which does not exist`);
  }

  // The report lists only what fails; "Runtime evidence:" is optional and, when absent, means none was gathered.
  const runtimeNone = runtime == null || NONE.test(runtime);
  if (runtime != null && runtimeNone && runtime.trim().split(/\s+/).length < 5) problems.push('"Runtime evidence:" says none without saying why');
  for (const c of citedPaths(runtime ?? '', IMAGE_REF, ctx.bases)) if (!c.hit) problems.push(`"Runtime evidence:" cites ${c.ref}, which does not exist`);
  const tags = ctx.ruleTags ?? ruleTags();
  const cited = manifestsIn(reply, ctx.bases, ctx.since);
  for (const c of cited) if (c.problem) problems.push(c.problem);
  const validAll = cited.filter((c) => !c.problem);

  const bare = (text) => text.replace(/\*\*/g, '').replace(/^[✓✗?!—–-]\s+/, '');
  const startsWithRule = (text) => names.filter((n) => bare(text).toLowerCase().startsWith(n.toLowerCase())).sort((a, b) => b.length - a.length)[0];
  const entries = [];
  let groupStatus = null;
  for (const rawLine of checklist.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(?:[-*•]|\d+[.)])\s+/.test(line)) {
      const text = line.replace(/^(?:[-*•]|\d+[.)])\s+/, '');
      // An indented point that names no rule goes on with the entry above it.
      if (/^\s{2,}/.test(rawLine) && entries.length && !startsWithRule(text)) entries.at(-1).text += ` ${text}`;
      else entries.push({ text, groupStatus });
      continue;
    }
    const heading = line.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/\(\d+\)/g, '').replace(/:$/, '').trim();
    const matchedGroup = GROUP_STATUS.find(([, re]) => re.test(heading));
    if (matchedGroup) groupStatus = matchedGroup[0];
  }
  const listed = new Map();
  for (const { text: e, groupStatus: inherited } of entries) {
    const plain = bare(e);
    const rule = startsWithRule(e);
    if (!rule) {
      problems.push(`"${plain.slice(0, 50)}" does not start with a rule name from rules.md`);
      continue;
    }
    const body = plain.slice(rule.length).replace(/^[\s.:—–-]+/, '');
    const explicit = STATUS.find(([, re]) => new RegExp(`^\\(?\\s*${re.source}\\s*\\)?(?:[\\s,.:;—–-]|$)`, 'i').test(body))?.[0];
    const loose = inherited ? null : STATUS.find(([, re]) => re.test(body.slice(0, 45)))?.[0];
    const inlineStatus = explicit ?? loose;
    const status = inlineStatus ?? inherited;
    if (!status) {
      problems.push(`${rule}: no status (fixed, violated, unverified, satisfied or not applicable)`);
      continue;
    }
    listed.set(rule, status);
    const statusRe = inlineStatus ? STATUS.find(([s]) => s === inlineStatus)[1] : null;
    const detail = (
      explicit
        ? body.replace(new RegExp(`^\\(?\\s*${statusRe.source}\\s*\\)?`, 'i'), '')
        : loose
          ? body.replace(statusRe, '')
          : body
    ).replace(/^[\s,.:;—–-]+/, '');
    if (detail.split(/\s+/).filter(Boolean).length < 3) {
      problems.push(`${rule}: ${status} needs ${status === 'satisfied' ? 'the evidence' : status === 'not applicable' ? 'the reason' : 'what is missing'}`);
      continue;
    }
    const refs = citedPaths(detail, FILE_REF, ctx.bases);
    for (const { ref: file, hit, line } of refs) {
      if (!hit) {
        if (!(REMOVED.test(detail) && wasTracked(file, ctx.bases))) problems.push(`${rule}: cites ${file}:${line}, which does not exist`);
      } else if (fs.statSync(hit).isFile() && Number(line) > fs.readFileSync(hit, 'utf8').split('\n').length) problems.push(`${rule}: cites ${file}:${line}, past the end of the file`);
    }
    if (status === 'fixed') {
      // A fix is a claim about the code or the screen: it must point at where it happened.
      const own = manifestsIn(detail, ctx.bases, ctx.since).filter((c) => !c.problem);
      if (!refs.length && !own.length) problems.push(`${rule}: fixed needs the file:line or the capture that shows the fix`);
      continue;
    }
    const tag = tags.get(rule);
    if (status === 'satisfied' && tag) {
      const own = manifestsIn(detail, ctx.bases, ctx.since).filter((c) => !c.problem);
      if (tag === 'motion' && !own.some((c) => c.m.verdicts?.motion?.startsWith('animated'))) {
        problems.push(`${rule}: a motion rule is satisfied only by a dis-capture manifest cited in this entry whose motion verdict is "animated"; otherwise mark it unverified`);
      } else if (tag === 'runtime' && !validAll.length) {
        problems.push(`${rule}: a runtime rule is satisfied only by a dis-capture manifest captured after the edit; otherwise mark it unverified`);
      }
      for (const c of own.length ? own : validAll) {
        for (const [applies, finds] of CONTRADICTS) {
          const found = applies(rule, tag) && finds(c.m.verdicts ?? {});
          if (found) problems.push(`${rule}: marked satisfied, but ${path.basename(c.ref)} says: ${found}`);
        }
      }
      continue;
    }
    if (status === 'satisfied') {
      const runtimeBacked = RUNTIME_WORDS.test(detail);
      if (!refs.length && !runtimeBacked) problems.push(`${rule}: satisfied without verifiable evidence; cite file:line or what was seen running`);
      if (!refs.length && runtimeBacked && runtimeNone) problems.push(`${rule}: satisfied on runtime evidence, but "Runtime evidence:" says none was gathered`);
    }
  }

  // Findings dis-lint still reports should have been fixed; listing one is accepted only as open, with the reason.
  for (const r of ctx.required ?? []) if (!listed.has(r)) problems.push(`dis-lint still reports "${r}": fix it before replying, or list it under Needs attention with why it cannot be fixed`);
  for (const f of ctx.lintOpen ?? []) {
    const s = listed.get(f.rule);
    if (s === 'satisfied' || s === 'fixed') problems.push(`${f.rule}: marked ${s}, but dis-lint still reports ${norm(path.basename(f.file))}:${f.line}`);
  }
  return problems;
}

const KEYWORDS = new Set(['async', 'await', 'const', 'false', 'class', 'super', 'return', 'while', 'match', 'string', 'number', 'boolean', 'export', 'import', 'default', 'function', 'struct', 'impl', 'where', 'Self', 'self', 'mut', 'move', 'clone', 'unwrap', 'Option', 'Some', 'None', 'Result', 'String', 'into', 'child', 'children', 'div', 'span', 'style', 'class', 'props', 'value', 'items', 'index', 'window', 'cx', 'Context', 'Window', 'App', 'Entity', 'render', 'should', 'theme', 'color', 'colors', 'label', 'title', 'width', 'height', 'gap', 'flex', 'when', 'then', 'else', 'true', 'type', 'interface', 'public', 'private', 'static', 'let', 'var', 'void', 'null', 'undefined', 'this']);

/** Identifiers in edited text worth tracing: long enough and not language keywords. */
export function identifiers(text) {
  const out = new Set();
  for (const m of String(text ?? '').matchAll(/\b[A-Za-z_][A-Za-z0-9_]{4,}\b/g)) if (!KEYWORDS.has(m[0])) out.add(m[0]);
  return [...out].slice(0, 300);
}

/**
 * Files that share components, tokens or helpers with the edit but were not touched: the places a change must be
 * checked against. Identifiers used by 1 to `maxSpread` other files count; files are ranked by how many they share.
 */
export function findSiblings(uiFiles, touched, ids, { limit = 6, maxSpread = 8 } = {}) {
  const touchedSet = new Set(touched.map((f) => norm(path.resolve(f)).toLowerCase()));
  const others = uiFiles.filter((f) => !touchedSet.has(norm(path.resolve(f)).toLowerCase())).slice(0, 3000);
  const bodies = others.map((f) => [f, fs.readFileSync(f, 'utf8')]);
  // One pass per file for every identifier at once. Framework file names such as `+page` are not identifiers.
  const words = [...new Set(ids)].filter((id) => /^\w+$/.test(id));
  if (!words.length) return [];
  const any = new RegExp(`\\b(?:${words.join('|')})\\b`, 'g');
  const usedBy = new Map();
  for (const [f, body] of bodies) for (const id of new Set(body.match(any))) usedBy.set(id, [...(usedBy.get(id) ?? []), f]);
  const score = new Map();
  for (const users of usedBy.values()) if (users.length <= maxSpread) for (const f of users) score.set(f, (score.get(f) ?? 0) + 1);
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([f]) => f);
}
