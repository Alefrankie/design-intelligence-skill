#!/usr/bin/env node
// dis-status: how an app is doing with DIS, on one page: what is agreed, how tidy the code is, who watches it, the one
// thing worth doing next and every page DIS has written. It only gathers what the other tools already know.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { direction } from './dis-guide.mjs';
import { survey } from './dis-init.mjs';
import { checkDirection, walkOnce } from './dis-lint.mjs';
import { KEPT_DAYS, Stop, command, count, escapeHtml, evidence, norm, options, shell } from './dis-page.mjs';
import { waiting } from './dis-people.mjs';
import { history } from './dis-trend.mjs';

const USAGE = `Usage: node dis-status.mjs --app <folder> [--lang en|es]

  --app <folder>   the app (default: the current folder)
  --lang en|es     language of the page
  --out <folder>   where to write status.html (default: .design-intelligence/evidence)

Exit code: 0 done, 2 the command could not run.`;

const WEEKS = 12;
const WEB = /\.(css|scss|sass|less|svelte|vue|astro|tsx|jsx|html)$/i;
/** From here on the loose colours are worth grouping, as in Initialization. */
const MANY = 24;

const TEXT = {
  en: {
    title: (n) => `${n} and DIS`,
    head: { none: 'DIS does not know this app yet.', draft: 'DIS has a draft of the direction, and it is not agreed yet.', broken: 'DIS knows this app, but the record of its direction is not complete.', off: 'DIS knows this app, but it is not fully installed on this computer.', ready: 'DIS knows this app and checks every change to its interface.' },
    next: 'Next, if you like', ask: (what) => `Ask in the chat: “${what}”.`, nothing: 'Nothing is waiting. Carry on with the app: DIS comes in by itself when you change a screen.',
    steps: {
      none: ['Prepare the design of this app with DIS', 'It reads the code and proposes a direction for you to accept.'], draft: ['Let us agree on the direction of the design', 'The draft is ready and only needs your yes.'], broken: ['Complete the direction of the design', 'Without it, DIS judges with general rules only.'],
      off: ['Update DIS on this computer', 'Some agent does not have it, or has an old version.'], people: (n) => [`Fix what stops ${n}`, 'A simulated person could not reach their goal, or something annoyed them.'], colours: (n) => ['Tidy up the colours', `There are ${count('en', n, 'use', 'uses')} of colours written by hand. You choose which ones stay.`],
      views: ['Show me this screen in all its versions', 'In the last month DIS has not looked at any on a phone or with large text.'], tidy: (n) => ['Tidy up what is out of the design system', `There ${n === 1 ? 'is' : 'are'} ${count('en', n, 'finding', 'findings')} in the code.`], guide: ['Show me the design of the app', 'It puts colours, type and components on one page.'],
    },
    how: 'How it is', direction: 'Direction', accepted: 'Accepted', notYet: 'Not agreed yet.', order: 'Order', findings: (n) => (n ? `${count('en', n, 'finding', 'findings')} in the code.` : 'No findings in the code.'), before: (n, w) => ` ${w} weeks ago there were ${n}.`, noUi: 'No interface files were found.',
    agents: 'Agents', active: (l) => `${l} ${l.includes(' and ') ? 'have' : 'has'} DIS installed on this computer.`, inactive: 'Something is missing or out of date on this computer.', noAgents: 'No agent was found on this computer.',
    people: 'People', nobody: 'Nobody is waiting for a fix.', wait: (l, n) => `${l} ${n === 1 ? 'is' : 'are'} waiting for a fix.`,
    pages: 'Your pages', older: (n) => count('en', n, 'older', 'older'), not: 'None yet. ', webOnly: 'It is only for web apps.', tidyColours: 'Not needed: there are no loose colours.',
    kinds: { guide: 'Design guide', trend: 'Trend', views: 'Versions of a screen', compare: 'Before and after', options: 'Options', palette: 'Palette' },
    phrase: { guide: 'Show me the design of the app', trend: 'Is the design getting better or worse?', views: 'Show me this screen in all its versions', options: 'Show me options before you build it', palette: 'Tidy up the colours' }, compare: 'It appears by itself when a screen changes.',
    and: 'conjunction',
  },
  es: {
    title: (n) => `${n} y DIS`,
    head: { none: 'DIS todavía no conoce esta app.', draft: 'DIS tiene un borrador de la dirección, sin acordar todavía.', broken: 'DIS conoce esta app, pero el registro de su dirección está incompleto.', off: 'DIS conoce esta app, pero no está bien instalado en este equipo.', ready: 'DIS conoce esta app y revisa cada cambio de su interfaz.' },
    next: 'Lo siguiente, si quieres', ask: (what) => `Pide en el chat: «${what}».`, nothing: 'No hay nada pendiente. Sigue con la app: DIS entra solo cuando cambias una pantalla.',
    steps: {
      none: ['Prepara el diseño de esta app con DIS', 'Lee el código y te propone una dirección para que la aceptes.'], draft: ['Quiero que acordemos la dirección del diseño', 'El borrador está listo y solo falta tu sí.'], broken: ['Completa la dirección del diseño', 'Sin ella, DIS juzga solo con reglas generales.'],
      off: ['Actualiza DIS en este equipo', 'Algún agente no lo tiene o tiene una versión antigua.'], people: (n) => [`Arregla lo que frena a ${n}`, 'Una persona simulada no llegó a su objetivo, o algo le molestó.'], colours: (n) => ['Ordena los colores', `Hay ${count('es', n, 'uso', 'usos')} de colores escritos a mano. Tú eliges cuáles se quedan.`],
      views: ['Enséñame esta pantalla en todas sus versiones', 'En el último mes DIS no ha mirado ninguna en móvil ni con texto grande.'], tidy: (n) => ['Ordena lo que se sale del sistema de diseño', `Hay ${count('es', n, 'aviso', 'avisos')} en el código.`], guide: ['Enséñame el diseño de la app', 'Reúne colores, letra y piezas en una página.'],
    },
    how: 'Cómo está', direction: 'Dirección', accepted: 'Aceptada', notYet: 'Sin acordar todavía.', order: 'Orden', findings: (n) => (n ? `${count('es', n, 'aviso', 'avisos')} en el código.` : 'Ningún aviso en el código.'), before: (n, w) => ` Hace ${w} semanas había ${n}.`, noUi: 'No se han encontrado archivos de interfaz.',
    agents: 'Agentes', active: (l) => `${l} ${/ [ye] /.test(l) ? 'tienen' : 'tiene'} DIS instalado en este equipo.`, inactive: 'En este equipo falta algo o está anticuado.', noAgents: 'No se ha encontrado ningún agente en este equipo.',
    people: 'Personas', nobody: 'Nadie espera un arreglo.', wait: (l, n) => `${l} ${n === 1 ? 'espera' : 'esperan'} un arreglo.`,
    pages: 'Tus páginas', older: (n) => count('es', n, 'anterior', 'anteriores'), not: 'Todavía no hay. ', webOnly: 'Es solo para apps web.', tidyColours: 'No hace falta: no quedan colores sueltos.',
    kinds: { guide: 'Guía de diseño', trend: 'Tendencia', views: 'Versiones de una pantalla', compare: 'Antes y después', options: 'Opciones', palette: 'Paleta' },
    phrase: { guide: 'Enséñame el diseño de la app', trend: '¿El diseño va a mejor o a peor?', views: 'Enséñame esta pantalla en todas sus versiones', options: 'Enséñame opciones antes de hacerlo', palette: 'Ordena los colores' }, compare: 'Aparece sola cuando cambia una pantalla.',
    and: 'conjunction',
  },
};

/** The pages DIS wrote for an app, the latest first: { kind: [{ file, title, date }] }. */
function pages(app) {
  const dir = path.join(app, '.design-intelligence', 'evidence');
  const out = Object.fromEntries(Object.keys(TEXT.en.kinds).map((k) => [k, []]));
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    const kind = name === 'guide.html' ? 'guide' : name.match(/^(trend|views|compare|options|palette)-\d{4}-\d\d-\d\dT[\dZ-]+\.html$/)?.[1];
    if (!kind) continue;
    const file = path.join(dir, name);
    const start = Buffer.alloc(4096); // a page with images may be large, and its title is at the top
    const open = fs.openSync(file);
    const length = fs.readSync(open, start);
    const date = name === 'guide.html' ? fs.fstatSync(open).mtime : new Date(name.replace(/^\w+-(.{10})T(\d\d)-(\d\d)-(\d\d).*$/, '$1T$2:$3:$4Z'));
    fs.closeSync(open);
    out[kind].push({ file, date, title: start.toString('utf8', 0, length).match(/<title>([^<]*)<\/title>/)?.[1] ?? '' }); // already escaped there
  }
  for (const list of Object.values(out)) list.sort((a, b) => b.date - a.date);
  return out;
}

/** Who has DIS on this computer, as its installer sees it: { names, ready }. */
function agents() {
  const { stdout } = spawnSync(process.execPath, [path.join(import.meta.dirname, 'install.mjs'), '--check'], { encoding: 'utf8', timeout: 20_000 });
  const files = [...(stdout ?? '').matchAll(/^ok\s+(.+)$/gm)].map((m) => m[1]);
  const names = [['Claude Code', /settings\.json$/], ['Codex', /hooks\.json$/], ['Gemini', /GEMINI\.md$/]].filter(([, re]) => files.some((f) => re.test(f))).map(([n]) => n);
  return { names, ready: /^Everything is installed/m.test(stdout ?? ''), found: !/^No agent configuration/m.test(stdout ?? '') };
}

/** Everything the page says, as data. */
export function status(app) {
  const seen = survey(app);
  const file = (n) => fs.existsSync(path.join(app, '.design-intelligence', n));
  const problem = checkDirection(app).length > 0;
  const agreed = file('direction.md') ? (problem ? 'broken' : 'ready') : file('direction.draft.md') ? 'draft' : 'none';
  let before = null;
  try {
    // The code as it is now is counted apart: the history only has what is saved in it.
    const [first] = history(app, WEEKS).points;
    if (first && Date.now() - first.date > (WEEKS - 1) * 7 * 864e5) before = first.total;
  } catch (e) {
    if (!(e instanceof Stop)) throw e; // without git there is nothing to compare with
  }
  return {
    seen, agreed, before, record: direction(app), agents: agents(), people: waiting(app), pages: pages(app),
    web: walkOnce(path.join(app, seen.cfg.src)).some((f) => WEB.test(f)),
  };
}

/** The one thing worth doing next: its name in `steps`, or null. What stops the rest goes first. */
export function next({ agreed, agents: a, people, seen, web, pages: p }) {
  if (agreed !== 'ready') return agreed;
  if (a.found && !a.ready) return 'off';
  if (people.length) return 'people';
  if (web && seen.colours.count >= MANY) return 'colours';
  if (web && !p.views.some((v) => Date.now() - v.date < KEPT_DAYS * 864e5)) return 'views';
  if (seen.findings) return 'tidy';
  return web && !p.guide.length ? 'guide' : null;
}

const STYLE = `
main{max-width:900px}.next{border:2px solid var(--text);padding:18px 20px;margin-top:26px}.next h2{margin:0;font-size:1rem}.next p{margin-top:4px}
dl{margin:0;border-bottom:1px solid var(--line)}dl>div{display:grid;grid-template-columns:12rem minmax(0,1fr) auto;gap:4px 24px;padding:14px 0;border-top:1px solid var(--line)}
dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}dd p+p{margin-top:2px}summary{cursor:pointer;padding:6px 0;color:var(--soft)}details{grid-column:2/-1}details ul{padding:0;list-style:none;display:grid;gap:8px}
dt a,details a{display:inline-block;padding:3px 0}time{color:var(--soft)}
@media(max-width:640px){dl>div{grid-template-columns:minmax(0,1fr)}details{grid-column:1}}`;

/** The page a person reads. `dir` is where it goes, so that its links work from there. */
export function page(app, s, lang, dir) {
  const t = TEXT[lang];
  const name = path.basename(app).replace(/^\p{Ll}/u, (c) => c.toUpperCase());
  const today = new Date();
  const list = (items) => new Intl.ListFormat(lang, { type: t.and }).format(items);
  const days = (d) => Math.round((new Date(d).setHours(12, 0, 0, 0) - new Date(today).setHours(12, 0, 0, 0)) / 864e5);
  const when = (d) => `<time datetime="${d.toISOString()}">${days(d) > -2 ? new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(days(d), 'day') : new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() && { year: 'numeric' }) }).format(d)}</time>`;
  const row = (term, text, date = '', more = '') => `<div><dt>${term}</dt><dd><p>${text}</p></dd><dd>${date}</dd>${more}</div>`;
  const first = (text) => escapeHtml(text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').match(/^.{1,220}?[.!?](?=\s|$)/s)?.[0] ?? '');
  const step = next(s);
  const chosen = step && (step === 'people' ? t.steps.people(list(s.people)) : step === 'colours' ? t.steps.colours(s.seen.colours.count) : step === 'tidy' ? t.steps.tidy(s.seen.findings) : t.steps[step]);
  const agreed = s.agreed === 'ready';
  const link = (p, text) => `<a href="${escapeHtml(encodeURI(norm(path.relative(dir, p.file))))}">${text}</a>`;
  const kind = (k) => {
    const [last, ...older] = s.pages[k];
    if (last) return row(link(last, t.kinds[k]), last.title, when(last.date), older.length ? `<details><summary>${t.older(older.length)}</summary><ul>${older.map((p) => `<li>${link(p, p.title || t.kinds[k])} ${when(p.date)}</li>`).join('')}</ul></details>` : '');
    if (!s.web && ['guide', 'views', 'palette'].includes(k)) return row(t.kinds[k], t.webOnly);
    if (k === 'palette' && !s.seen.colours.count) return row(t.kinds[k], t.tidyColours);
    return row(t.kinds[k], t.not + (k === 'compare' ? t.compare : escapeHtml(t.ask(t.phrase[k]))));
  };
  return shell({
    lang, title: t.title(name), style: STYLE,
    body: `<h1>${escapeHtml(t.title(name))}</h1>
<p>${t.head[agreed && s.agents.found && !s.agents.ready ? 'off' : s.agreed]}</p>
<div class="next"><h2>${t.next}</h2><p>${chosen ? `${escapeHtml(t.ask(chosen[0]))} ${chosen[1]}` : t.nothing}</p></div>
<h2>${t.how}</h2>
<dl>${[
      row(t.direction, agreed ? `${t.accepted}. ${first(s.record.summary[0] ?? '')}` : t.notYet, agreed && s.record.accepted ? when(new Date(`${s.record.accepted}T12:00`)) : ''),
      row(t.order, s.seen.count ? t.findings(s.seen.findings) + (s.before === null ? '' : t.before(new Intl.NumberFormat(lang, { useGrouping: 'always' }).format(s.before), WEEKS)) : t.noUi),
      row(t.agents, !s.agents.found ? t.noAgents : s.agents.ready ? t.active(list(s.agents.names)) : t.inactive),
      row(t.people, s.people.length ? escapeHtml(t.wait(list(s.people), s.people.length)) : t.nobody),
    ].join('\n')}</dl>
<h2>${t.pages}</h2>
<dl>${Object.keys(t.kinds).map(kind).join('\n')}</dl>`,
  });
}

function main() {
  const o = options({});
  const s = status(o.app);
  const dir = evidence(o.app, o.out);
  const file = path.join(dir, 'status.html');
  fs.writeFileSync(file, page(o.app, s, o.lang, dir));
  console.log(`page: ${norm(file)}\nnext: ${next(s) ?? 'nothing'}\n${count('en', s.seen.findings, 'finding', 'findings')}, ${count('en', Object.values(s.pages).flat().length, 'page', 'pages')}`);
  return 0;
}

if (import.meta.main) await command('dis-status', USAGE, main);
