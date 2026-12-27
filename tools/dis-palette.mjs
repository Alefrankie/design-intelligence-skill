#!/usr/bin/env node
// dis-palette: groups the loose colours of a web app that look almost the same, so that a few tokens can replace them.
// First it only writes a page and a plan. Nothing in the app changes until someone chooses groups in the plan.
import fs from 'node:fs';
import path from 'node:path';
import { layout } from './dis-init.mjs';
import { NOT_COLOUR, classValues, declarations, plainCss, styleRanges, textOf, walkOnce } from './dis-lint.mjs';
import { answering } from './dis-answer.mjs';
import { Stop, command, count, escapeHtml, evidence, norm, options, shell, stamp } from './dis-page.mjs';
import { cssTokens, parseColour, tokensByKind } from './dis-tokens.mjs';

const USAGE = `Usage: node dis-palette.mjs --app <folder>                  group the loose colours: a page and a plan
       node dis-palette.mjs --app <folder> --apply <plan>  replace the groups the plan keeps
       node dis-palette.mjs --app <folder> --apply <plan> --dry-run

  --app <folder>   the app (default: the current folder)
  --apply <plan>   the palette-<date>.json, with "keep": true on the groups the user chose and the names they want
  --dry-run        say what --apply would change, without changing it
  --lang en|es     language of the page
  --out <folder>   where to write (default: .design-intelligence/evidence)

In the plan, move a colour to another group, or out of its group, when it means something else, or give a group
"role": "text", "background" or "border" to replace it only there. The answer the user copies from the page:
"1 as --ink (apart: 1b)" is keep, name and taking colour b out of group 1. When the one they leave apart gave the group
its "value", use the most used of the ones that stay.

Exit code: 0 done, 2 the command could not run.`;

const WEB = /\.(svelte|vue|astro|html|tsx|jsx|css|scss|sass|less)$/i;
const QUOTED = new RegExp(String.raw`${NOT_COLOUR}(["'\`])(#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklab|oklch)\([^()]*\))\1`, 'g');
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklab|oklch)\(\s*[\d.][^()]*\)/g;
const PROPERTY_ROLE = (prop) => (/^(color|caret-?color|-webkit-text-fill-color|text-?decoration.*)$/i.test(prop) ? 'text' : /^(border|outline|column-?rule)/i.test(prop) ? 'border' : /^background/i.test(prop) ? 'background' : /^(box-?shadow|text-?shadow|filter)$/i.test(prop) ? 'shadow' : 'drawing');
const CLASS_ROLE = (utility) => ({ text: 'text', decoration: 'text', placeholder: 'text', caret: 'text', bg: 'background', from: 'background', via: 'background', to: 'background', border: 'border', divide: 'border', outline: 'border', ring: 'border', shadow: 'shadow' })[utility] ?? 'drawing';
// An email has no stylesheet of the app, and Sass computes these with the colour itself, not with a variable.
const NO_VARIABLES = /(^|\/)e?mails?\//i;
const COMPUTED = /\b(?:darken|lighten|mix|rgba?|hsla?|fade|fadein|fadeout|saturate|desaturate|tint|shade|transparentize|opacify|(?:color|colour)\.\w+|scale-color|adjust-\w+|change-color)\(\s*#/i;

// What belongs to one theme only: its colours are not loose copies of the others.
const THEME = /\bdark\b|prefers-color-scheme|\[data-(?:theme|mode|color-scheme)|\.light\b/i;

/** The rules of a stylesheet: [{ head, media, from, to }], `media` the at-rule around it, if that is what sets a theme. */
function rules(css) {
  const out = [];
  const open = [];
  let start = 0;
  for (const m of css.matchAll(/[{};]/g)) {
    if (m[0] === '{') open.push({ head: css.slice(start, m.index).trim(), from: m.index + 1 });
    else if (m[0] === '}' && open.length) {
      const { head, from } = open.pop();
      if (!head.startsWith('@')) out.push({ head, from, to: m.index, media: open.find((o) => o.head.startsWith('@') && THEME.test(o.head))?.head ?? '' });
    }
    start = m.index + 1;
  }
  return out;
}

/**
 * Some apps write their dark theme over the class names, `[data-theme='dark'] .bg-\[\#fff\] { … }`: a class that
 * changes its name would lose it. Map of "role #colour" -> { value, scope, media }, or { blocked } when the rule is not for a theme.
 */
export function themed(app, cfg) {
  const out = new Map();
  for (const file of walkOnce(path.join(app, cfg.src)).filter((f) => /\.(css|scss|less)$/i.test(f))) {
    const css = textOf(file);
    if (!/\\\[\\#/.test(css)) continue;
    // Not plainCss: it would blank the quotes of [data-theme='dark'].
    const plain = css.replace(/\/\*[\s\S]*?\*\//g, (x) => x.replace(/[^\n]/g, ' '));
    for (const { head, media, from, to } of rules(plain)) {
      for (const m of head.matchAll(/\.((?:\\.|[\w-])*?)([a-z]+)(?:-[a-z]+)*-\\\[\\(#[0-9a-f]{3,8})\\\]/gi)) {
        const key = `${CLASS_ROLE(m[2])} ${m[3].toLowerCase()}`;
        const scope = head.slice(0, m.index).trim().split(/\s+/)[0] ?? '';
        const value = plain.slice(from, to).match(COLOUR)?.[0];
        const plainClass = !m[1]; // `.bg-…` says more than `.hover\:bg-…`
        if (!media && !THEME.test(scope)) out.set(key, { blocked: true });
        else if (value && (!out.has(key) || (plainClass && !out.get(key).blocked && !out.get(key).plainClass))) out.set(key, { value, scope: media ? ':root' : scope, media, plainClass });
      }
    }
  }
  return out;
}

/** Every loose colour of an app: [{ file, line, at, text, role, swap }]; `swap` writes its replacement, null when only a person can. */
export function looseColours(app, cfg, names = themed(app, cfg)) {
  const src = path.join(app, cfg.src);
  const out = [];
  for (const file of walkOnce(src)) {
    const rel = norm(path.relative(src, file));
    if (!WEB.test(file) || cfg.ignore.some((r) => r.test(rel)) || cfg.allow.hex.some((r) => r.test(rel))) continue;
    const text = textOf(file);
    if (!/#[0-9a-f]{3}|\b(?:rgb|hsl|okl)/i.test(text)) continue;
    const lines = [0, ...[...text.matchAll(/\n/g)].map((m) => m.index + 1)];
    const fixed = NO_VARIABLES.test(rel) || /\.html$/i.test(file); // a page of its own may not load the app's tokens
    const taken = new Set();
    const add = (at, value, role, swap) => {
      if (taken.has(at) || !parseColour(value)) return;
      taken.add(at);
      const line = lines.findLastIndex((s) => s <= at);
      if (/dis-lint-ignore/.test(text.slice(lines[line], lines[line + 1]))) return;
      out.push({ file, line: line + 1, at, text: value, role, swap: fixed ? null : swap });
    };
    const inStyles = (css, base, other = []) => {
      for (const { prop, value, at } of css) {
        if (other.some((x) => at >= x.from && at < x.to)) continue;
        const plain = value.replace(/var\([^)]*\)/g, (s) => ' '.repeat(s.length));
        const swap = prop === 'initial-value' || COMPUTED.test(plain) ? null : (name) => `var(${name})`;
        for (const m of plain.matchAll(COLOUR)) add(base + at + m.index, m[0], PROPERTY_ROLE(prop), swap);
      }
    };
    const isCss = /\.(css|scss|sass|less)$/i.test(file);
    for (const [a, b] of styleRanges(text, isCss)) {
      const css = text.slice(a, b);
      const other = THEME.test(css) ? rules(css.replace(/\/\*[\s\S]*?\*\//g, (x) => x.replace(/[^\n]/g, ' '))).filter((x) => x.media || THEME.test(x.head)) : [];
      inStyles(declarations(plainCss(css, !/\.css$/i.test(file)), /\.sass$/i.test(file)), a, other);
    }
    if (isCss) continue;
    const markup = text.replace(/<!--[\s\S]*?-->|\{?\/\*[\s\S]*?\*\/\}?/g, (s) => s.replace(/[^\n]/g, ' '));
    for (const [rule, value, at] of classValues(markup)) {
      if (rule !== 'hex' || /(?:^|:)dark:[^\s"'`]*$/.test(markup.slice(Math.max(0, at - 80), at).match(/[^\s"'`]*$/)[0])) continue;
      const utility = markup.slice(Math.max(0, at - 40), at).match(/([a-z]+)(?:-[a-z]+)*-\[$/)?.[1];
      // `bg-[#fff]/50` needs the colour itself in some versions of Tailwind.
      const role = CLASS_ROLE(utility);
      add(at, value, role, markup[at + value.length + 1] === '/' || names.get(`${role} ${value.toLowerCase()}`)?.blocked ? null : (name) => `color:var(${name})`);
    }
    for (const m of markup.matchAll(/(?<![\w:-])style=(["'])(.*?)\1/gs)) if (!m[2].includes('{')) inStyles(declarations(m[2]), m.index + m[0].length - 1 - m[2].length);
    // React: only inside style={{ … }} is a colour surely CSS; elsewhere it may be for a canvas or a chart.
    if (/\.[jt]sx$/i.test(file)) {
      const styles = [...markup.matchAll(/\bstyle=\{\{[\s\S]*?\}\}/g)].map((m) => [m.index, m.index + m[0].length]);
      for (const m of markup.matchAll(QUOTED)) {
        const css = styles.some(([a, b]) => m.index > a && m.index < b);
        const prop = markup.slice(Math.max(0, m.index - 60), m.index).match(/([\w-]+)["']?\s*[:=]\s*(?:\{\s*)?$/)?.[1] ?? '';
        add(m.index + 1, m[2], PROPERTY_ROLE(prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)), css ? (name) => `var(${name})` : null);
      }
    }
  }
  return out;
}

/** How different two colours look: under 1 they can share a token. In a pale background the hue is the message (an error, a success), so less of it is let through. */
const distance = (a, b) => (Math.abs(a[3] - b[3]) > 0.02 ? Infinity : Math.max(Math.abs(a[0] - b[0]) / 0.04, Math.hypot(a[1] - b[1], a[2] - b[2]) / (Math.min(a[0], b[0]) > 0.9 ? 0.006 : 0.011)));
/** a, b … z, aa, ab: how a person names one colour of a group. */
const letter = (i) => (i > 25 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(97 + (i % 26));
const same = (text) => text.toLowerCase().replace(/\s+/g, '');

/**
 * Colours that look almost the same, joined around the most used one: [{ name, exists, value, uses, roles, colours }],
 * the most used first. A group next to a token of the app takes that token. In an app whose theme is written over the
 * class names (`names`, from `themed`), a background and a border of the same colour turn into different ones in the dark,
 * so each role has its own groups, with the colour it has in the other theme.
 */
export function groups(uses, tokens, names = new Map()) {
  const apart = [...names.values()].some((v) => v.value);
  const byColour = new Map();
  for (const u of uses) {
    const key = same(u.text) + (apart ? ` ${u.role}` : '');
    const known = byColour.get(key) ?? { value: same(u.text), role: apart ? u.role : null, colour: parseColour(u.text), uses: 0, roles: {} };
    known.uses++;
    known.roles[u.role] = (known.roles[u.role] ?? 0) + 1;
    byColour.set(key, known);
  }
  const out = [];
  for (const c of [...byColour.values()].sort((a, b) => b.uses - a.uses || a.value.localeCompare(b.value))) {
    const [near] = out.filter((g) => g.colours[0].role === c.role).map((g) => ({ g, d: distance(g.colours[0].colour, c.colour) })).sort((a, b) => a.d - b.d);
    if (near?.d < 1) near.g.colours.push(c);
    else out.push({ colours: [c] });
  }
  const known = apart ? [] : tokensByKind(tokens).hex.filter((t) => !t.dark);
  const taken = new Set(tokens.keys());
  return out
    .map((g) => {
      const roles = {};
      for (const c of g.colours) for (const [r, n] of Object.entries(c.roles)) roles[r] = (roles[r] ?? 0) + n;
      return { ...g, uses: g.colours.reduce((n, c) => n + c.uses, 0), roles: Object.entries(roles).sort((a, b) => b[1] - a[1]) };
    })
    .sort((a, b) => b.uses - a.uses)
    .map((g) => {
      const [near] = known.map((t) => ({ t, d: distance(t.value, g.colours[0].colour) })).sort((a, b) => a.d - b.d);
      const exists = near?.d < 0.5 ? near.t.name : null;
      let name = exists;
      for (let n = 1; !name; n++) if (!taken.has(`--${g.roles[0][0]}-${n}`)) name = `--${g.roles[0][0]}-${n}`;
      taken.add(name);
      const dark = g.colours.map((c) => names.get(`${c.role} ${c.value}`)?.value).find(Boolean);
      return { name, exists: Boolean(exists), value: g.colours[0].value, ...(g.colours[0].role && { role: g.colours[0].role }), ...(dark && { dark }), uses: g.uses, roles: g.roles, colours: g.colours.map(({ value, uses: n }) => ({ value, uses: n })) };
    });
}

const TEXT = {
  en: {
    title: 'The colours of the app, grouped', none: 'The app has no loose colours.',
    intro: (c, u, g, covered) => `The app has ${count('en', c, 'colour', 'colours')} written by hand, used ${count('en', u, 'time', 'times')}. Many are almost the same: these ${g} groups cover ${count('en', covered, 'use', 'uses')}.`,
    choose: 'Say which numbers to keep, what to call them, and which colours should stay apart because they mean something else (for example, 3b). Nothing changes until you choose.',
    colours: (n) => count('en', n, 'colour', 'colours'), uses: (n) => count('en', n, 'use', 'uses'), dark: 'dark', exists: 'already in the app', fresh: 'suggested name',
    roles: { text: 'text', background: 'background', border: 'border', shadow: 'shadow', drawing: 'drawing' },
    rest: (g, u) => `${count('en', g, 'smaller group is', 'smaller groups are')} left out here, with ${count('en', u, 'use', 'uses')}. They are in the plan.`,
    manual: (n) => `${count('en', n, 'use is', 'uses are')} in places where a token may not work, such as a chart or an email. They are replaced by hand.`,
  },
  es: {
    title: 'Los colores de la app, agrupados', none: 'La app no tiene colores sueltos.',
    intro: (c, u, g, covered) => `La app tiene ${count('es', c, 'color escrito', 'colores escritos')} a mano, usados ${count('es', u, 'vez', 'veces')}. Muchos son casi iguales: estos ${g} grupos cubren ${count('es', covered, 'uso', 'usos')}.`,
    choose: 'Di qué números conservar, cómo llamarlos y qué colores deben quedar aparte porque significan otra cosa (por ejemplo, el 3b). No cambia nada hasta que elijas.',
    colours: (n) => count('es', n, 'color', 'colores'), uses: (n) => count('es', n, 'uso', 'usos'), dark: 'en oscuro', exists: 'ya está en la app', fresh: 'nombre sugerido',
    roles: { text: 'texto', background: 'fondo', border: 'borde', shadow: 'sombra', drawing: 'dibujo' },
    rest: (g, u) => `Aquí no se ${g === 1 ? 'muestra' : 'muestran'} ${count('es', g, 'grupo más pequeño', 'grupos más pequeños')}, con ${count('es', u, 'uso', 'usos')}. ${g === 1 ? 'Está' : 'Están'} en el plan.`,
    manual: (n) => `${count('es', n, 'uso está', 'usos están')} en sitios donde un token puede no funcionar, como una gráfica o un correo. Se cambian a mano.`,
  },
};

const STYLE = `
.group{display:grid;grid-template-columns:2ch 88px minmax(0,1fr) auto;gap:4px 18px;align-items:center;padding:16px 0;border-top:1px solid var(--line)}
.groups{margin:28px 0 0;padding:0;list-style:none;border-bottom:1px solid var(--line)}
.swatch{display:grid;grid-template-columns:2fr 1fr;height:60px;border:1px solid var(--line);forced-color-adjust:none}
.swatch i{grid-column:2}.all{display:flex;flex-wrap:wrap;gap:6px 18px;margin:10px 0 0;padding:0;list-style:none}.all li{display:flex;align-items:center;gap:6px}.all i{width:24px;height:24px;border:1px solid var(--line);forced-color-adjust:none}h3 code{font-size:1.05rem}
.num{font-variant-numeric:tabular-nums;color:var(--soft);text-align:right}.after{margin-top:20px}h1~p{margin-top:8px}
@media(max-width:600px){.group{grid-template-columns:2ch 56px minmax(0,1fr)}.group>.num~.num{grid-column:3;text-align:left}}`;

/** The page a person reads: the groups, numbered, with every colour each one joins. */
export function page(list, uses, lang, plan) {
  const t = TEXT[lang];
  const shown = list.filter((g) => g.uses > 2).slice(0, 12);
  if (!shown.length) shown.push(...list.slice(0, 12));
  const covered = shown.reduce((n, g) => n + g.uses, 0);
  const manual = uses.filter((u) => !u.swap).length;
  const rest = list.slice(shown.length);
  const answer = answering({ kind: 'palette', lang, about: plan });
  const group = (g, i) => `<li class="group"${g.exists ? ' data-exists' : ''}><span class="num">${i + 1}</span><div class="swatch" style="background:${g.value}">${g.dark ? `<i style="background:${g.dark}"></i>` : ''}</div>
<div><h3><code>${escapeHtml(g.name)}</code></h3><span class="soft">${g.value}${g.dark ? ` (${t.dark} ${g.dark})` : ''}, ${g.exists ? t.exists : t.fresh}. ${new Intl.ListFormat(lang, { type: 'unit' }).format(g.roles.map(([r, n]) => `${t.roles[r]} ${n}`))}</span>${g.colours.length > 1 ? `<ul class="all">${g.colours.map((c, k) => `<li data-letter="${letter(k)}"><i style="background:${c.value}"></i>${letter(k)} <code>${c.value}</code> <span class="soft">×${c.uses}</span></li>`).join('')}</ul>` : ''}</div>
<div class="num">${t.colours(g.colours.length)}, ${t.uses(g.uses)}</div></li>`;
  return shell({
    lang, title: t.title, style: STYLE + answer.style, script: list.length ? answer.script : '',
    body: !list.length ? `<h1>${t.title}</h1>\n<p>${t.none}</p>` : `<h1>${t.title}</h1>
<p>${t.intro(new Set(uses.map((u) => same(u.text))).size, uses.length, shown.length, covered)}</p>
<p id="how">${t.choose}</p>
<ol class="groups">${shown.map(group).join('\n')}</ol>
${rest.length ? `<p class="soft after">${t.rest(rest.length, uses.length - covered)}</p>` : ''}${manual ? `<p class="soft after">${t.manual(manual)}</p>` : ''}`,
  });
}

/** The global stylesheet with new tokens at the top of its first `:root`, or in a new one after its imports. */
export function withTokens(css, tokens) {
  if (!tokens.length) return css;
  const eol = css.includes('\r\n') ? '\r\n' : '\n';
  const plain = plainCss(css, false);
  const root = [...plain.matchAll(/(^|[};])([^{};]*)\{/g)].find((m) => m[2].trim() === ':root' && !insideBlock(plain, m.index + m[1].length));
  if (root) {
    const at = root.index + root[0].length;
    const indent = css.slice(at).match(/^\s*\n([ \t]+)/)?.[1] ?? '  ';
    return css.slice(0, at) + tokens.map(([n, v]) => `${eol}${indent}${n}: ${v};`).join('') + css.slice(at);
  }
  // Imports must stay first.
  const imports = [...plain.matchAll(/@(?:import|charset|use|forward)\b[^;]*;/g)].at(-1);
  const at = imports ? imports.index + imports[0].length : 0;
  const block = `:root {${tokens.map(([n, v]) => `${eol}  ${n}: ${v};`).join('')}${eol}}${eol}`;
  return css.slice(0, at) + (at ? eol + eol : '') + block + (at ? '' : eol) + css.slice(at);
}
const insideBlock = (css, at) => (css.slice(0, at).match(/\{/g)?.length ?? 0) > (css.slice(0, at).match(/\}/g)?.length ?? 0);

/** Reads and checks a plan: { groups: [{ name, value, role, colours }] } with the ones it keeps. */
function readPlan(file) {
  if (!fs.existsSync(file)) throw new Stop(`there is no plan at ${norm(file)}`);
  let plan;
  try {
    plan = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Stop(`${norm(file)} is not valid JSON (${e.message})`);
  }
  if (!Array.isArray(plan.groups)) throw new Stop(`${norm(file)} is not a palette plan`);
  const kept = plan.groups.filter((g) => g.keep);
  if (!kept.length) throw new Stop('the plan keeps no group: put "keep": true on the ones the user chose');
  const owner = new Map();
  for (const g of kept) {
    if (!/^--[a-z][\w-]*$/i.test(g.name ?? '')) throw new Stop(`"${g.name}" is not a token name, such as --ink`);
    for (const v of [g.value, g.dark ?? '#000']) if (!parseColour(v)) throw new Stop(`${g.name}: "${v}" is not a colour`);
    if (g.role && !['text', 'background', 'border', 'shadow', 'drawing'].includes(g.role)) throw new Stop(`${g.name}: "role" is text, background, border, shadow or drawing`);
    for (const c of g.colours ?? []) {
      const key = same(c.value ?? c);
      for (const other of owner.get(key) ?? []) if (!other.role || !g.role || other.role === g.role) throw new Stop(`${key} is in ${other.name} and in ${g.name}: leave it in one, or give each a different "role"`);
      owner.set(key, [...(owner.get(key) ?? []), g]);
    }
  }
  return { kept, owner };
}

/** Replaces the colours of the chosen groups: { files: Map of file -> text, added, replaced, manual }. */
export function apply(app, cfg, plan) {
  const { kept, owner } = plan;
  const sheet = path.join(app, cfg.globalsCss);
  if (!fs.existsSync(sheet)) throw new Stop(`the tokens go in ${cfg.globalsCss}, which does not exist: set "globalsCss" in .design-intelligence/lint.json`);
  const tokens = cssTokens(app, cfg);
  const values = new Map();
  for (const g of kept) {
    if (values.has(g.name) && same(values.get(g.name)) !== same(g.value)) throw new Stop(`two groups are called ${g.name}, with different colours`);
    values.set(g.name, g.value);
    // A name that is taken by another colour would repaint what already uses it.
    const now = tokens.has(g.name) && tokensByKind(tokens).hex.filter((t) => t.name === g.name && !t.dark);
    if (now && !now.some((t) => distance(t.value, parseColour(g.value)) < 1)) throw new Stop(`${g.name} already exists with another value: choose another name`);
  }
  const added = [...values].filter(([name]) => !tokens.has(name));
  const dark = kept.filter((g) => g.dark && !tokens.has(g.name));
  const files = new Map();
  const manual = [];
  let replaced = 0;
  for (const u of looseColours(app, cfg).sort((a, b) => b.at - a.at)) {
    const group = owner.get(same(u.text))?.find((g) => !g.role || g.role === u.role);
    if (!group) continue;
    if (!u.swap) {
      manual.push({ ...u, name: group.name });
      continue;
    }
    const text = files.get(u.file) ?? textOf(u.file);
    files.set(u.file, text.slice(0, u.at) + u.swap(group.name) + text.slice(u.at + u.text.length));
    replaced++;
  }
  const own = [...files.keys()].find((f) => path.relative(f, sheet) === '') ?? sheet;
  if (added.length) files.set(own, withTokens(files.get(own) ?? textOf(own), added));
  if (dark.length) {
    // Last in the file, so that it wins over the light values.
    const { scope, media } = [...themed(app, cfg).values()].find((v) => v.value) ?? { scope: '.dark', media: '' };
    const body = `${scope} {\n${dark.map((g) => `  ${g.name}: ${g.dark};\n`).join('')}}`;
    const text = files.get(own);
    files.set(own, `${text.trimEnd()}\n\n${media ? `${media} {\n${body}\n}` : body}\n`.replace(/\r?\n/g, text.includes('\r\n') ? '\r\n' : '\n'));
  }
  return { files, added, dark, replaced, manual };
}

function main() {
  const o = options({ values: ['apply'], flags: ['dry-run'] });
  if (o['dry-run'] && !o.apply) throw new Stop('--dry-run goes with --apply: without it nothing in the app changes');
  const cfg = layout(o.app);
  if (cfg.problem) throw new Stop(`.design-intelligence/lint.json is not valid (${cfg.problem})`);
  if (o.apply) {
    const { files, added, dark, replaced, manual } = apply(o.app, cfg, readPlan(path.resolve(o.apply)));
    if (!o['dry-run']) for (const [file, text] of files) fs.writeFileSync(file, text);
    const rel = (f) => norm(path.relative(o.app, f));
    console.log(`${o['dry-run'] ? 'would replace' : 'replaced'} ${count('en', replaced, 'colour', 'colours')} in ${count('en', files.size, 'file', 'files')}`);
    for (const [name, value] of added) console.log(`token ${name}: ${value}${dark.find((g) => g.name === name)?.dark ? `, dark ${dark.find((g) => g.name === name).dark}` : ''} in ${cfg.globalsCss}`);
    for (const m of manual.reverse()) console.log(`by hand: ${rel(m.file)}:${m.line}  ${m.text} → ${m.name}`);
    if (!o['dry-run']) console.log(`Next: look at the app, compare the screens before and after with dis-capture compare, in every theme${dark.length ? '. The rules that gave each class its dark colour are no longer used for these ones: remove them' : added.length ? ', and give the new tokens a value in the dark theme if the app has one' : ''}.`);
    return 0;
  }
  if (!walkOnce(path.join(o.app, cfg.src)).some((f) => WEB.test(f))) throw new Stop(`the palette reads the styles of web apps, and there are none in ${norm(path.join(o.app, cfg.src))}`);
  const names = themed(o.app, cfg);
  const uses = looseColours(o.app, cfg, names);
  const list = groups(uses, cssTokens(o.app, cfg), names);
  const dir = evidence(o.app, o.out);
  const id = stamp();
  const html = path.join(dir, `palette-${id}.html`);
  fs.writeFileSync(html, page(list, uses, o.lang, `palette-${id}.json`));
  console.log(`page: ${norm(html)}`);
  if (list.length) {
    const plan = path.join(dir, `palette-${id}.json`);
    fs.writeFileSync(plan, JSON.stringify({ groups: list.map((g, i) => ({ number: i + 1, keep: false, name: g.name, value: g.value, ...(g.role && { role: g.role }), ...(g.dark && { dark: g.dark }), uses: g.uses, colours: g.colours.map((c, k) => ({ letter: letter(k), ...c })) })) }, null, 2));
    console.log(`plan: ${norm(plan)}`);
  }
  console.log(`${count('en', new Set(uses.map((u) => same(u.text))).size, 'loose colour', 'loose colours')}, ${count('en', uses.length, 'use', 'uses')}, ${count('en', list.length, 'group', 'groups')}`);
  return 0;
}

if (import.meta.main) await command('dis-palette', USAGE, main);
