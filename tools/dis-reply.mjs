// Checks that a final reply's DIS checklist is complete and backed by evidence that can be verified,
// and finds the sibling files an edit should have been checked against.
// Used by dis-hook.mjs at the end of a turn; importable for tests.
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

const MANIFEST_REF = /([\w@~:./\\-]*dis-capture-[\w.-]+\.json)/gi;
// A verdict in a cited manifest that contradicts a rule marked satisfied.
const CONTRADICTS = [
  [(rule, tag) => tag === 'motion', (v) => v.motion && !v.motion.startsWith('animated') && `motion verdict is "${v.motion}"`],
  [(rule) => rule === 'Overlays are never covered or cut', (v) => v.edges?.includes('may be cut') && v.edges],
  [(rule) => ['Hierarchy and reuse', 'Stable borders'].includes(rule), (v) => v.focus?.startsWith('no visible') && v.focus],
  [(rule) => rule === 'Layout stability', (v) => v.stability?.startsWith('changed') && v.stability],
  [() => true, (v) => v.render],
];

/** Reads the dis-capture manifests cited in a text: [{ ref, file, m, problem }]. */
function manifestsIn(text, bases, since) {
  return [...String(text).matchAll(MANIFEST_REF)].map(([, ref]) => {
    const file = resolveCited(ref, bases);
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
  ['satisfied', /\b(satisfied|met|cumplid[ao]s?)\b/i],
  ['violated', /\b(violated|not met|incumplid[ao]s?)\b/i],
  ['not applicable', /\b(not applicable|n\/a|no aplica)\b/i],
  ['unverified', /\b(unverified|not verified|no verificad[ao]s?|sin verificar)\b/i],
];
const NONE = /^\s*(none|nothing|no runtime|not gathered|ninguna|ninguno|nada|no se (?:pudo|recogi|ejecut)|sin evidencia)/i;
const RUNTIME_WORDS = /\b(screenshot|capture|captura|runtime|ran the app|en la app|ventana|window|measured|medid[ao]|reproduc|dis-overlay-check|recorded|grabad)/i;
const FILE_REF = /([\w@~./\\-]+\.[a-z0-9]{1,6}):(\d+)/gi;
const IMAGE_REF = /([\w@~:./\\-]+\.(?:png|jpe?g|webp|gif|mp4|webm))/gi;

/** Resolves a cited path against the places a reply may cite from; null when it does not exist. */
function resolveCited(ref, bases) {
  const p = ref.replace(/^~(?=[\\/])/, process.env.USERPROFILE ?? process.env.HOME ?? '~');
  if (path.isAbsolute(p)) return fs.existsSync(p) ? p : null;
  for (const b of bases) {
    const hit = path.resolve(b, p);
    if (fs.existsSync(hit)) return hit;
  }
  // A bare file name: accept it when it is one of the touched files or sits next to one.
  for (const b of bases) {
    const hit = path.join(b, path.basename(p));
    if (fs.existsSync(hit)) return hit;
  }
  return null;
}

function section(reply, start, stop) {
  const i = reply.search(start);
  if (i < 0) return null;
  const rest = reply.slice(i).replace(start, '');
  const j = stop ? rest.search(stop) : -1;
  return j < 0 ? rest : rest.slice(0, j);
}

/**
 * Returns the problems with a reply; empty when it passes.
 * ctx: { files: touched UI files, bases: dirs to resolve cited paths, required: rule names that must be listed,
 *        lintOpen: [{ rule, file, line }] new findings still present, siblings: [file paths],
 *        since: ms timestamp of the first UI edit (cited capture manifests must be newer) }
 */
export function checkReply(reply, ctx) {
  const problems = [];
  const names = ctx.ruleNames ?? ruleNames();
  const checklist = section(reply, /DIS checklist\s*:/i, /Runtime evidence\s*:|Siblings checked\s*:|Hermanos revisados\s*:/i);
  const runtime = section(reply, /Runtime evidence\s*:/i, /\n\s*\n|\n(?:#|DIS checklist|Siblings checked|Hermanos revisados)/i);
  if (checklist == null) problems.push('no "DIS checklist:" section');
  if (runtime == null) problems.push('no "Runtime evidence:" line');
  if (problems.length) return problems;

  const runtimeNone = NONE.test(runtime);
  if (runtimeNone && runtime.trim().split(/\s+/).length < 5) problems.push('"Runtime evidence:" says none without saying why');
  for (const m of runtime.matchAll(IMAGE_REF)) if (!resolveCited(m[1], ctx.bases)) problems.push(`"Runtime evidence:" cites ${m[1]}, which does not exist`);
  const tags = ctx.ruleTags ?? ruleTags();
  const cited = manifestsIn(reply, ctx.bases, ctx.since);
  for (const c of cited) if (c.problem) problems.push(c.problem);
  const validAll = cited.filter((c) => !c.problem);

  const entries = checklist.split('\n').map((l) => l.trim()).filter((l) => /^[-*•]\s+/.test(l)).map((l) => l.replace(/^[-*•]\s+/, ''));
  if (!entries.length) problems.push('the checklist has no entries; list each affected rule as "- <rule name>: <status>, <evidence or reason>"');
  const listed = new Map();
  for (const e of entries) {
    const plain = e.replace(/\*\*/g, '');
    const rule = names.filter((n) => plain.toLowerCase().startsWith(n.toLowerCase())).sort((a, b) => b.length - a.length)[0];
    if (!rule) {
      problems.push(`"${plain.slice(0, 50)}" does not start with a rule name from rules.md`);
      continue;
    }
    const body = plain.slice(rule.length).replace(/^[\s.:—–-]+/, '');
    const status = STATUS.find(([, re]) => re.test(body.slice(0, 40)))?.[0];
    if (!status) {
      problems.push(`${rule}: no status (satisfied, violated, not applicable or unverified)`);
      continue;
    }
    listed.set(rule, status);
    const detail = body.replace(STATUS.find(([s]) => s === status)[1], '').replace(/^[\s,.:;—–-]+/, '');
    if (detail.split(/\s+/).filter(Boolean).length < 3) {
      problems.push(`${rule}: ${status} needs ${status === 'satisfied' ? 'the evidence' : status === 'not applicable' ? 'the reason' : 'what is missing'}`);
      continue;
    }
    const refs = [...detail.matchAll(FILE_REF)];
    for (const [, file, line] of refs) {
      const hit = resolveCited(file, ctx.bases);
      if (!hit) problems.push(`${rule}: cites ${file}:${line}, which does not exist`);
      else if (fs.statSync(hit).isFile() && Number(line) > fs.readFileSync(hit, 'utf8').split('\n').length) problems.push(`${rule}: cites ${file}:${line}, past the end of the file`);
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

  for (const r of ctx.required ?? []) if (!listed.has(r)) problems.push(`missing "${r}" in the checklist`);
  for (const f of ctx.lintOpen ?? []) {
    if (listed.get(f.rule) === 'satisfied') problems.push(`${f.rule}: marked satisfied, but dis-lint still reports ${norm(path.basename(f.file))}:${f.line}`);
  }

  if (ctx.siblings?.length) {
    const sib = section(reply, /(?:Siblings checked|Hermanos revisados)\s*:/i, /\n\s*\n|\n(?:#|DIS checklist|Runtime evidence)/i);
    const text = (sib ?? '').toLowerCase();
    const missed = ctx.siblings.filter((s) => !text.includes(path.basename(s).toLowerCase()));
    if (sib == null) problems.push('no "Siblings checked:" line');
    else if (missed.length) problems.push(`"Siblings checked:" does not account for ${missed.map((s) => path.basename(s)).join(', ')}`);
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
  const score = new Map();
  for (const id of ids) {
    const re = new RegExp(`\\b${id}\\b`);
    const users = bodies.filter(([, b]) => re.test(b)).map(([f]) => f);
    if (!users.length || users.length > maxSpread) continue;
    for (const f of users) score.set(f, (score.get(f) ?? 0) + 1);
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([f]) => f);
}
