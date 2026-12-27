#!/usr/bin/env node
// dis-init: reads an app and drafts its design record, so the first session starts from what the code already says.
// Usage: node dis-init.mjs --app <appDir> [--lang en|es] [--dry-run]
// Writes .design-intelligence/direction.draft.md and components.draft.md. They are drafts: DIS keeps treating the app
// as not initialized until the user accepts a direction and it is saved as direction.md. Never overwrites a file.
import fs from 'node:fs';
import path from 'node:path';
import './dis-page.mjs'; // says so when Node.js is too old
import { globalClasses, lintFile, loadConfig, textOf as read, walkOnce, wording } from './dis-lint.mjs';
import { cssTokens, tokensByKind, tokensIn } from './dis-tokens.mjs';

const USAGE = `Usage: node dis-init.mjs --app <folder> [--lang en|es] [--dry-run]

  --app <folder>  the app to read (default: the current folder)
  --lang en|es    language of the drafts (default: en)
  --dry-run       print the drafts instead of writing them

Exit code: 0 done, 2 the command could not run.`;

const norm = (p) => p.replace(/\\/g, '/');
const GENERATED = /(^|\/)(dist|build|out|target|coverage|vendor|public|static)\//;
// Colours of Tailwind's own palette, written as classes.
const TAILWIND = /(?<![\w-])(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|shadow|accent)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;
const TAILWIND_SIZE = /(?<![\w-])text-(?:xs|sm|base|lg|[2-9]?xl|\[\d*\.?\d+(?:px|rem|em)\])(?![\w-])/g;
const exists = (...p) => fs.existsSync(path.join(...p));

/** Where the interface lives: what lint.json says, or else the usual folders. */
export function layout(app) {
  const cfg = loadConfig(app);
  if (exists(app, '.design-intelligence', 'lint.json')) return cfg;
  const src = exists(app, 'src') ? 'src' : exists(app, 'lib', 'main.dart') ? 'lib' : '.';
  const all = files(app, { ...cfg, src });
  const styles = all.filter((f) => /\.(css|scss|less)$/i.test(f)).map((f) => ({ f, tokens: tokensIn(f).length, named: /(^|[\\/])(app|globals?|index|main|styles?|theme|tokens)\.\w+$/i.test(f) }));
  const main = styles.sort((a, b) => b.tokens - a.tokens || b.named - a.named || a.f.length - b.f.length)[0];
  // The shared components are the folder that holds the most of them, not the one of a single feature or of the tests.
  const folders = Map.groupBy(all.map((f) => norm(path.relative(app, path.dirname(f)))).map((d) => d.match(/^(?:.*?\/)?components(?=\/|$)/)?.[0]).filter((d) => d && !/(^|\/)(tests?|__tests__|e2e|stories)\//.test(d)), (d) => d);
  const componentsDir = [...folders].sort(([a, x], [b, y]) => y.length - x.length || a.length - b.length)[0]?.[0];
  return { ...cfg, src, ...(main && { globalsCss: norm(path.relative(app, main.f)) }), ...(componentsDir && { componentsDir }) };
}

const files = (app, cfg) => walkOnce(path.join(app, cfg.src)).filter((f) => !GENERATED.test(norm(path.relative(path.join(app, cfg.src), f))));

/** Everything the drafts say, as data. */
export function survey(app) {
  const cfg = layout(app);
  const all = files(app, cfg);
  const globals = globalClasses(app, cfg);
  const findings = all.flatMap((f) => lintFile(f, app, cfg, globals));
  const tokens = cssTokens(app, cfg);
  const byKind = tokensByKind(tokens);
  const names = (kind) => [...new Set(byKind[kind].map((t) => t.name))];
  const loose = (rule) => {
    const list = findings.filter((f) => f.rule === rule);
    const uses = new Map();
    for (const f of list) {
      const [value, hint = ''] = (f.msg.match(/\)\. \((.*)\)$/s)?.[1] ?? '').split(' → ');
      const key = value.replace(/^["'`]|…$/g, '');
      if (key) uses.set(key, { value: key, hint, count: (uses.get(key)?.count ?? 0) + 1 });
    }
    return { count: list.length, files: new Set(list.map((f) => f.file)).size, top: [...uses.values()].sort((a, b) => b.count - a.count).slice(0, 5) };
  };

  const css = all.filter((f) => /\.(css|scss|sass|less|svelte|vue|astro|html)$/i.test(f)).map(read).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const tally = (re) => {
    const seen = new Map();
    for (const m of css.matchAll(re)) {
      const v = m[1].trim().replace(/\s+/g, ' ');
      if (!/^(inherit|initial|unset|var\()/.test(v)) seen.set(v, (seen.get(v) ?? 0) + 1);
    }
    return [...seen].sort((a, b) => b[1] - a[1]).map(([v]) => v);
  };

  const sizeList = tally(/(?<![\w-])font-size\s*:\s*([^;}{]+)/gi);

  // A component is used where its tag is written, whatever its import looks like (aliases, barrels, auto-imports).
  const pascal = (s) => s.replace(/(^|[-_.])(\w)/g, (_, __, c) => c.toUpperCase());
  const uiFiles = all.filter((f) => /\.(svelte|vue|astro|tsx|jsx)$/i.test(f));
  const tags = new Map();
  for (const f of uiFiles) {
    for (const tag of new Set([...read(f).matchAll(/<([A-Z]\w*|[a-z]\w*(?:-\w+)+)(?=[\s/>])/g)].map((m) => pascal(m[1])))) tags.set(tag, [...(tags.get(tag) ?? []), f]);
  }
  const components = uiFiles
    .map((file) => ({ file, name: pascal(path.basename(file).replace(/\.\w+$/, '')) }))
    .filter(({ name, file }) => /^[A-Z]\w*$/.test(name) && name !== 'Index' && !/\.(test|spec|stories)\.\w+$/.test(file))
    .map((c) => ({ ...c, uses: (tags.get(c.name) ?? []).filter((f) => f !== c.file).length }))
    .filter((c) => c.uses > 1)
    .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));

  // The shared menu or dialog is itself built by hand: only the copies outside the shared components count.
  const shared = new Set(components.map((c) => c.file));
  const inPlace = (f) => !shared.has(f) && !norm(path.relative(app, f)).startsWith(`${cfg.componentsDir}/`);
  const palette = new Map();
  const sizes = new Map();
  for (const f of uiFiles) {
    for (const m of read(f).matchAll(TAILWIND)) palette.set(m[1], (palette.get(m[1]) ?? 0) + 1);
    for (const [name] of read(f).matchAll(TAILWIND_SIZE)) sizes.set(name, (sizes.get(name) ?? 0) + 1);
  }

  return {
    cfg,
    count: all.length,
    findings: findings.length,
    colours: { names: names('hex'), ...loose('hex') },
    sizes: { spacing: names('spacing'), radius: names('radius'), motion: names('motion'), looseRadius: loose('radius').count, looseMotion: loose('motion').count },
    palette: [...palette].sort((a, b) => b[1] - a[1]).map(([name]) => name),
    dark: byKind.hex.some((t) => t.dark) || /prefers-color-scheme:\s*dark/.test(css) || uiFiles.some((f) => /[\s"'`]dark:[a-z]/.test(read(f))),
    fonts: [...tokens].filter(([n]) => /^--(font|ff)(?!-(size|weight|feature|variation))/.test(n)).map(([, v]) => v[0].value).filter((v) => /[a-z]{3}/i.test(v) && !v.startsWith('var(')).concat(tally(/(?<![\w-])font-family\s*:\s*([^;}{]+)/gi)).filter((v, i, all) => all.findIndex((x) => family(x) === family(v)) === i).slice(0, 5),
    classSizes: [...sizes].sort((a, b) => b[1] - a[1]).map(([name]) => name),
    fontSizes: sizeList.length,
    sizeList,
    sizeTokens: [...tokens].filter(([name, [{ value }]]) => /^--(text|font-size|fs)-/.test(name) && /^(?:clamp\(|[\d.]+(?:px|rem|em)$)/.test(value)).map(([name]) => name),
    patterns: ['menu', 'dialog', 'select', 'fixedBottom'].map((rule) => ({ rule, files: [...new Set(findings.filter((f) => f.rule === rule && inPlace(f.file)).map((f) => f.file))] })).filter((p) => p.files.length),
    catalog: wording(app, cfg).catalog,
    components,
    docs: ['PRODUCT.md', 'DESIGN.md', 'design.md', 'docs/design.md', 'docs/DESIGN.md', 'docs/product.md', 'docs/PRODUCT.md', 'docs/decisions', 'README.md'].filter((d) => {
      const dir = path.join(app, path.dirname(d));
      return fs.existsSync(dir) && fs.readdirSync(dir).includes(path.basename(d)); // the exact name, on disks that ignore case too
    }),
  };
}

/** The typeface a font list is for, past the ones that only draw emoji: with other fallbacks, or in its @font-face, it is the same. */
const family = (list) => {
  const names = list.split(',').map((x) => x.replace(/["']/g, '').trim().toLowerCase());
  return names.find((x) => !/emoji|flags|icon/.test(x)) ?? names[0];
};

/** The counts that are not zero, joined as the language does, or `none`. */
const some = (lang, none, ...counts) => new Intl.ListFormat(lang).format(counts.filter(([count]) => count).map(([, text]) => text)) || none;
/** A token suggestion with two names at most: the rest only make the line longer. */
const short = (hint) => {
  const [, names, end] = hint.match(/^(.*?)(, (?:same value|the closest).*)$/) ?? [];
  if (!names) return hint;
  const all = names.split(' or ');
  const more = Number(all.at(-1).match(/^(\d+) more$/)?.[1] ?? 0);
  const left = all.length - 2 + (more ? more - 1 : 0);
  return all.length > 2 ? `${all.slice(0, 2).join(' or ')} or ${left} more${end}` : hint;
};
const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const code = (list, max = 6) => list.slice(0, max).map((x) => `\`${x}\``).join(', ') + (list.length > max ? ', …' : '');

const TEXT = {
  en: {
    title: 'art direction (draft)',
    note: 'Draft written by dis-init from the source code. Nothing here is decided: check it, choose, and only then save it as `direction.md`.',
    found: 'What the code shows',
    colours: (c) => `**Colour:** ${c.names.length ? `${n(c.names.length, 'colour token', 'colour tokens')} (${code(c.names)})` : 'no colour tokens'}; ${c.count ? `${n(c.count, 'loose colour', 'loose colours')} in ${n(c.files, 'file', 'files')}` : 'no loose colours'}.`,
    use: (t) => `\`${t.value}\` × ${t.count}${t.hint ? `: ${short(t.hint)}` : ''}`,
    palette: (p) => `**Tailwind palette, written as classes:** ${p.slice(0, 8).join(', ')}${p.length > 8 ? ', …' : '.'}`,
    themes: (dark) => `**Themes:** ${dark ? 'light and dark' : 'one; no dark theme found'}.`,
    type: (s) => `**Type:** ${s.fonts.length ? s.fonts.map((f) => `\`${f}\``).join('; ') : 'no typeface declared in the styles'}; ${some('en', 'no font sizes written', [s.fontSizes, `${n(s.fontSizes, 'font size', 'different font sizes')} written in styles`], [s.classSizes.length, `${n(s.classSizes.length, 'font size', 'font sizes')} in Tailwind classes (${code(s.classSizes)})`])}.`,
    sizes: (z) => `**Spacing, corners and motion:** ${some('en', 'no tokens', [z.spacing.length, n(z.spacing.length, 'spacing token', 'spacing tokens')], [z.radius.length, n(z.radius.length, 'radius token', 'radius tokens')], [z.motion.length, n(z.motion.length, 'duration token', 'duration tokens')])}; ${some('en', 'no loose values', [z.looseRadius, n(z.looseRadius, 'loose corner', 'loose corners')], [z.looseMotion, n(z.looseMotion, 'loose duration', 'loose durations')])}.`,
    copy: (yes) => `**Copy:** ${yes ? 'comes from a translation catalog' : 'no translation catalog found'}.`,
    docs: (d) => `**Existing documents to read first:** ${d.map((x) => `[${x}](../${x})`).join(', ')}.`,
    pattern: { menu: 'hand-made menus', dialog: 'hand-made dialogs', select: 'native selects', fixedBottom: 'local bottom bars' },
    built: (what, f) => `**Built in place, ${what}:** ${f}.`,
    decide: 'To decide with the user',
    questions: (s) => [
      'Is this the look to keep, or a starting point to change? What should a person feel when they open the app?',
      s.colours.count > 0 && 'Which loose colours deserve a token, and which should become one that exists?',
      !s.dark && 'Is a dark theme wanted?',
      s.patterns.length > 0 && 'Should the patterns built in place move to one shared component each?',
    ],
    preferences: 'Confirmed preferences',
    none: 'None yet. Add here, as a rule with its date, each preference the user states.',
    settings: 'Suggested `lint.json`',
    components: 'component inventory (draft)',
    componentsNote: 'Components used in two or more files, the most used first. Fill in what each one is for, then save it as `components.md`.',
    columns: ['Component', 'Used in', 'What it is for'],
    files: (c) => n(c, 'file', 'files'),
    empty: 'No component is used in two or more files, or the app is not built with Svelte, Vue, Astro or React: list them by hand.',
    more: (c) => `And ${n(c, 'more component', 'more components')}.`,
    done: 'Next: read the drafts, agree on the direction with the user, then save them as direction.md (with `decision:` and `accepted:`) and components.md.',
  },
  es: {
    title: 'dirección visual (borrador)',
    note: 'Borrador que escribió dis-init leyendo el código. Aquí no hay nada decidido: revísalo, elige y solo entonces guárdalo como `direction.md`.',
    found: 'Lo que muestra el código',
    colours: (c) => `**Color:** ${c.names.length ? `${n(c.names.length, 'color con nombre', 'colores con nombre')} (${code(c.names)})` : 'ningún color con nombre'}; ${c.count ? `${n(c.count, 'color suelto', 'colores sueltos')} en ${n(c.files, 'archivo', 'archivos')}` : 'ningún color suelto'}.`,
    use: (t) => `\`${t.value}\` × ${t.count}${t.hint ? `: ${short(t.hint).replace('no token is close', 'ningún token se parece').replace('; choose by meaning', '; elige por significado').replace(', same value', ', mismo valor').replace(', the closest', ', el más parecido').replaceAll(' in the dark theme', ' en el tema oscuro').replaceAll(') or ', ') o ').replaceAll('oscuro or ', 'oscuro o ').replace(/(\d+) more/, '$1 más')}` : ''}`,
    palette: (p) => `**Paleta de Tailwind, escrita en clases:** ${p.slice(0, 8).join(', ')}${p.length > 8 ? ', …' : '.'}`,
    themes: (dark) => `**Temas:** ${dark ? 'claro y oscuro' : 'uno; no hay tema oscuro'}.`,
    type: (s) => `**Tipografía:** ${s.fonts.length ? s.fonts.map((f) => `\`${f}\``).join('; ') : 'ninguna declarada en los estilos'}; ${some('es', 'ningún tamaño de letra escrito', [s.fontSizes, `${n(s.fontSizes, 'tamaño de letra', 'tamaños de letra distintos')} en los estilos`], [s.classSizes.length, `${n(s.classSizes.length, 'tamaño', 'tamaños')} en clases de Tailwind (${code(s.classSizes)})`])}.`,
    sizes: (z) => `**Espacios, esquinas y movimiento:** ${some('es', 'ningún token', [z.spacing.length, `${n(z.spacing.length, 'token', 'tokens')} de espacio`], [z.radius.length, `${n(z.radius.length, 'token', 'tokens')} de esquina`], [z.motion.length, `${n(z.motion.length, 'token', 'tokens')} de duración`])}; ${some('es', 'ningún valor suelto', [z.looseRadius, n(z.looseRadius, 'esquina suelta', 'esquinas sueltas')], [z.looseMotion, n(z.looseMotion, 'duración suelta', 'duraciones sueltas')])}.`,
    copy: (yes) => `**Textos:** ${yes ? 'salen de un catálogo de traducciones' : 'no hay catálogo de traducciones'}.`,
    docs: (d) => `**Documentos que leer antes:** ${d.map((x) => `[${x}](../${x})`).join(', ')}.`,
    pattern: { menu: 'menús hechos a mano', dialog: 'diálogos hechos a mano', select: 'selects nativos', fixedBottom: 'barras inferiores locales' },
    built: (what, f) => `**Hecho en el sitio, ${what}:** ${f}.`,
    decide: 'Por decidir con el usuario',
    questions: (s) => [
      '¿Este es el aspecto que se quiere conservar o un punto de partida para cambiarlo? ¿Qué debería sentir quien abre la app?',
      s.colours.count > 0 && '¿Qué colores sueltos merecen un token y cuáles deben usar uno que ya existe?',
      !s.dark && '¿Se quiere un tema oscuro?',
      s.patterns.length > 0 && '¿Pasan los patrones hechos en el sitio a un componente compartido cada uno?',
    ],
    preferences: 'Preferencias confirmadas',
    none: 'Ninguna todavía. Añade aquí, como regla y con su fecha, cada preferencia que diga el usuario.',
    settings: '`lint.json` sugerido',
    components: 'inventario de componentes (borrador)',
    componentsNote: 'Componentes usados en dos archivos o más, primero los más usados. Completa para qué sirve cada uno y guárdalo como `components.md`.',
    columns: ['Componente', 'Se usa en', 'Para qué sirve'],
    files: (c) => n(c, 'archivo', 'archivos'),
    empty: 'Ningún componente se usa en dos archivos o más, o la app no está hecha con Svelte, Vue, Astro o React: apúntalos a mano.',
    more: (c) => `Y ${n(c, 'componente más', 'componentes más')}.`,
    done: 'Siguiente paso: lee los borradores, acuerda la dirección con el usuario y guárdalos como direction.md (con `decision:` y `accepted:`) y components.md.',
  },
};

/** The two drafts as Markdown: { direction, components }. */
export function drafts(app, lang = 'en') {
  const s = survey(app);
  const t = TEXT[lang];
  const name = path.basename(path.resolve(app));
  const rel = (f) => norm(path.relative(app, f));
  const { src, globalsCss, componentsDir } = s.cfg;
  const settings = Object.fromEntries(Object.entries({ src, globalsCss, componentsDir }).filter(([, d]) => exists(app, d)));
  const direction = [
    '---', 'decision:', 'accepted:', 'components: components.md', '---', '',
    `# ${name}: ${t.title}`, '', `> ${t.note}`, '',
    `## ${t.found}`, '',
    `- ${t.colours(s.colours)}`,
    ...s.colours.top.map((c) => `  - ${t.use(c)}`),
    ...(s.palette.length ? [`- ${t.palette(s.palette)}`] : []),
    `- ${t.themes(s.dark)}`,
    `- ${t.type(s)}`,
    `- ${t.sizes(s.sizes)}`,
    `- ${t.copy(s.catalog)}`,
    ...s.patterns.map((p) => `- ${t.built(t.pattern[p.rule], code(p.files.map(rel), 4))}`),
    ...(s.docs.length ? [`- ${t.docs(s.docs)}`] : []), '',
    `## ${t.decide}`, '',
    ...t.questions(s).filter(Boolean).map((q, i) => `${i + 1}. ${q}`), '',
    `## ${t.preferences}`, '', t.none, '',
    ...(exists(app, '.design-intelligence', 'lint.json') ? [] : [`## ${t.settings}`, '', '```json', JSON.stringify(settings, null, 2), '```', '']),
  ].join('\n');
  const top = s.components.slice(0, 40);
  const components = [
    `# ${name}: ${t.components}`, '',
    ...(top.length
      ? [t.componentsNote, '', `| ${t.columns.join(' | ')} |`, '| --- | --- | --- |', ...top.map((c) => `| [\`${c.name}\`](../${encodeURI(rel(c.file)).replace(/[()]/g, (x) => (x === '(' ? '%28' : '%29'))}) | ${t.files(c.uses)} |  |`)]
      : [t.empty]),
    ...(s.components.length > top.length ? ['', t.more(s.components.length - top.length)] : []), '',
  ].join('\n');
  return { direction, components, count: s.count, src: s.cfg.src, done: t.done };
}

function main() {
  const args = process.argv.slice(2);
  const stop = (why) => {
    console.error(`dis-init: ${why}\n\n${USAGE}`);
    process.exit(2);
  };
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE);
  const value = (flag, fallback) => {
    const i = args.indexOf(flag);
    if (i < 0) return fallback;
    const v = args[i + 1];
    if (!v || v.startsWith('--')) stop(`${flag} needs a value`);
    args.splice(i, 2);
    return v;
  };
  const app = path.resolve(value('--app', '.'));
  const lang = value('--lang', 'en');
  const dry = args.includes('--dry-run');
  const unknown = args.find((a) => a !== '--dry-run');
  if (unknown) stop(`unknown option ${unknown}`);
  if (!Object.hasOwn(TEXT, lang)) stop(`--lang is en or es, not ${lang}`);
  if (!fs.statSync(app, { throwIfNoEntry: false })?.isDirectory()) stop(`there is no folder at ${norm(app)}`);
  const dir = path.join(app, '.design-intelligence');
  const taken = dry ? null : ['direction.md', 'components.md', 'direction.draft.md', 'components.draft.md'].find((f) => exists(dir, f));
  if (taken) stop(`${norm(path.join(dir, taken))} already exists and is never overwritten; use --dry-run to only see the drafts`);

  const d = drafts(app, lang);
  if (!d.count) stop(`no UI files in ${norm(path.join(app, d.src))}`);
  if (dry) return console.log(`${d.direction}\n${d.components}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const [file, text] of [['direction.draft.md', d.direction], ['components.draft.md', d.components]]) {
    fs.writeFileSync(path.join(dir, file), text, { flag: 'wx' });
    console.log(norm(path.join(dir, file)));
  }
  console.log(`\n${d.done}`);
}

if (import.meta.main) main();
