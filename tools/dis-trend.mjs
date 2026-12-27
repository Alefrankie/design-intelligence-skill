#!/usr/bin/env node
// dis-trend: whether the design of an app is getting tidier or messier, from its git history. Every version is checked
// with today's rules, and next to its size: a bigger app may have more findings without being worse.
import fs from 'node:fs';
import path from 'node:path';
import { contents, git, topFolder } from './dis-check.mjs';
import { layout } from './dis-init.mjs';
import { UI_FILE, globalClasses, lintFile } from './dis-lint.mjs';
import { Stop, command, count, escapeHtml, evidence, norm, options, shell, stamp } from './dis-page.mjs';

const USAGE = `Usage: node dis-trend.mjs --app <folder> [--weeks <n>] [--lang en|es]

  --app <folder>   the app, inside a git repository (default: the current folder)
  --weeks <n>      how far back to look (default: 12)
  --lang en|es     language of the page
  --out <folder>   where to write (default: .design-intelligence/evidence)

Exit code: 0 done, 2 the command could not run.`;

const DAY = 864e5;

/** One commit per step of time, the last of each, oldest first: [{ hash, date }]. */
function moments(repo, weeks) {
  const since = Date.now() - weeks * 7 * DAY;
  const log = git(repo, ['log', '--first-parent', '--format=%H %ct']).toString().trim().split('\n').filter(Boolean).map((l) => {
    const [hash, time] = l.split(' ');
    return { hash, date: Number(time) * 1000 };
  });
  const recent = log.filter((c) => c.date >= since);
  // Where it stood when the period began, if the app already existed.
  const start = log.find((c) => c.date < since);
  const step = Math.max(1, Math.ceil(weeks / 16)) * 7 * DAY;
  const last = log[0]?.date;
  const kept = [...Map.groupBy(recent, (c) => Math.floor((last - c.date) / step)).values()].map(([first]) => first);
  const oldest = recent.at(-1);
  if (start) kept.push({ ...start, date: since });
  else if (oldest && kept.at(-1) !== oldest) kept.push(oldest);
  return kept.sort((a, b) => a.date - b.date);
}

/** The state of the design at each moment: [{ hash, date, total, lines, rules: { rule: n }, files: Map of path -> n }]. */
export function history(app, weeks) {
  let repo;
  try {
    repo = topFolder(app);
  } catch {
    throw new Stop(`${norm(app)} is not in a git repository`);
  }
  const cfg = layout(app);
  const globals = globalClasses(app, cfg);
  const src = norm(path.relative(repo, path.join(app, cfg.src)));
  const list = moments(repo, weeks);
  const trees = list.map((c) =>
    git(repo, ['ls-tree', '-r', '-z', c.hash, ...(src ? ['--', `${src}/`] : [])]).toString().split('\0').filter(Boolean).map((l) => {
      const [, type, hash, name] = l.match(/^\d+ (\w+) (\w+)\t([\s\S]*)$/);
      return { type, hash, name };
    }).filter((f) => f.type === 'blob' && UI_FILE.test(f.name) && !/(^|\/)(node_modules|\.[^/]+|dist|build|out|target|coverage)\//.test(f.name.slice(src ? src.length + 1 : 0))));
  const text = contents(repo, trees.flat().map((f) => f.hash));
  const known = new Map(); // most files are the same from one week to the next
  const check = ({ hash, name }) => {
    const key = `${hash} ${name}`;
    if (!known.has(key)) {
      const source = text.get(hash) ?? '';
      const rules = {};
      for (const f of lintFile(path.join(repo, name), app, cfg, globals, source)) rules[f.rule] = (rules[f.rule] ?? 0) + 1;
      known.set(key, { rules, lines: source.split('\n').length });
    }
    return known.get(key);
  };
  const points = list.map((c, i) => {
    const out = { ...c, total: 0, lines: 0, rules: {}, files: new Map() };
    for (const f of trees[i]) {
      const { rules, lines } = check(f);
      const own = Object.values(rules).reduce((a, b) => a + b, 0);
      out.lines += lines;
      out.total += own;
      if (own) out.files.set(f.name, own);
      for (const [r, n] of Object.entries(rules)) out.rules[r] = (out.rules[r] ?? 0) + n;
    }
    return out;
  }).filter((p) => p.lines);
  return { repo, points };
}

/** What the numbers say: { verdict, jump: { from, to, by }, files: [{ name, before, now }] }. */
export function reading({ repo, points }) {
  const [first, last] = [points[0], points.at(-1)];
  const rate = (p) => (p.total / p.lines) * 1000;
  const [more, denser] = [last.total - first.total, first.total ? rate(last) / rate(first) - 1 : last.total ? Infinity : 0];
  // Less than one in twenty either way is the noise of any normal week.
  const steady = (r) => Math.abs(r) < 0.05;
  const verdict = !last.total && !first.total ? 'clean' : steady(denser) ? (steady(more / Math.max(1, first.total)) ? 'same' : more > 0 ? 'grows' : 'shrinks') : denser > 0 ? 'worse' : more > 0 ? 'diluted' : 'better';
  const jumps = points.slice(1).map((p, i) => ({ from: points[i], to: p, by: p.total - points[i].total })).sort((a, b) => b.by - a.by);
  // A renamed file keeps its history: it is not a new one full of findings.
  const names = new Map();
  if (first !== last) {
    const moved = git(repo, ['diff', '--name-status', '-z', '-M', '--diff-filter=R', first.hash, last.hash]).toString().split('\0');
    for (let i = 0; i + 2 < moved.length; i += 3) names.set(moved[i + 2], moved[i + 1]);
  }
  const files = [...last.files].map(([name, now]) => ({ name, now, before: first.files.get(name) ?? first.files.get(names.get(name)) ?? 0 })).filter((f) => f.now > f.before).sort((a, b) => b.now - b.before - (a.now - a.before)).slice(0, 5);
  return { verdict, more, jump: jumps[0]?.by > 0 && jumps[0].by >= more * 0.3 ? jumps[0] : null, files };
}

const TEXT = {
  en: {
    head: { clean: 'The design is tidy', same: 'The design stays as it was', grows: 'The app grows and the design keeps its order', shrinks: 'The app is smaller, with the same order', worse: 'The design is getting messier', diluted: 'The app grows and the design is tidier', better: 'The design is getting tidier' },
    from: (a, b, from, to) => `From ${a} to ${b} findings between ${from} and ${to}.`, size: (r) => (r ? `In that time the interface code ${r > 0 ? 'grew' : 'shrank'} ${Math.abs(r)}%.` : 'The interface code stayed about the same size.'),
    jump: (n, a, b) => `The biggest rise was ${n}, between ${a} and ${b}.`, one: 'There is only one version in this period, so there is no trend yet.',
    chart: 'Design findings in the code', changed: 'What changed', kind: 'Kind', rate: 'Findings per 1,000 lines', lines: 'Lines of interface code', total: 'Total', where: 'Where it rose most', file: 'File', all: 'See every date', date: 'Date',
    note: 'Every version was checked with today’s rules. A finding is something out of the design system, such as a loose colour. It does not measure whether the app is beautiful.',
    rules: { hex: 'Loose colours', radius: 'Loose corners', select: 'Native selects', dialog: 'Hand-made dialogs', fixedBottom: 'Local bottom bars', globals: 'Global styles redefined', menu: 'Hand-made menus', animFill: 'Entrances that leave a trace', motion: 'Loose durations', copy: 'Text outside the catalog', spacing: 'Loose spacing', confirmInMenu: 'Confirmations outside the menu' },
  },
  es: {
    head: { clean: 'El diseño está ordenado', same: 'El diseño sigue igual', grows: 'La app crece y el diseño mantiene su orden', shrinks: 'La app es más pequeña, con el mismo orden', worse: 'El diseño se está desordenando', diluted: 'La app crece y el diseño está más ordenado', better: 'El diseño se está ordenando' },
    from: (a, b, from, to) => `De ${a} a ${b} avisos entre el ${from} y el ${to}.`, size: (r) => (r ? `En ese tiempo el código de la interfaz ${r > 0 ? 'creció' : 'se redujo'} un ${Math.abs(r)} %.` : 'El código de la interfaz ocupa más o menos lo mismo.'),
    jump: (n, a, b) => `La mayor subida fue de ${n}, entre el ${a} y el ${b}.`, one: 'Solo hay una versión en este periodo, así que todavía no hay tendencia.',
    chart: 'Avisos de diseño en el código', changed: 'Qué ha cambiado', kind: 'Tipo', rate: 'Avisos por cada 1000 líneas', lines: 'Líneas de código de la interfaz', total: 'Total', where: 'Dónde ha subido más', file: 'Archivo', all: 'Ver todas las fechas', date: 'Fecha',
    note: 'Todas las versiones se han revisado con las reglas de hoy. Un aviso es algo que se sale del sistema de diseño, como un color suelto. No mide si la app es bonita.',
    rules: { hex: 'Colores sueltos', radius: 'Esquinas sueltas', select: 'Selects nativos', dialog: 'Diálogos hechos a mano', fixedBottom: 'Barras inferiores locales', globals: 'Estilos globales redefinidos', menu: 'Menús hechos a mano', animFill: 'Entradas que dejan rastro', motion: 'Duraciones sueltas', copy: 'Textos fuera del catálogo', spacing: 'Espacios sueltos', confirmInMenu: 'Confirmaciones fuera del menú' },
  },
};

const STYLE = `
main{max-width:820px}h1~p{margin-top:8px}
:root{--series:light-dark(#257de0,#5b9ff0)}
svg{display:block;width:100%;height:auto;overflow:visible}svg text{font:12px system-ui,sans-serif;fill:var(--soft)}svg .value{font-size:14px;font-weight:600;fill:var(--text)}
.grid{stroke:var(--line)}.line{fill:none;stroke:var(--series);stroke-width:2;stroke-linejoin:round}.dot{fill:var(--series);stroke:var(--ground);stroke-width:2}
.spot .hover{opacity:0}.spot:hover .hover{opacity:1}.spot rect{fill:transparent}.guide{stroke:var(--soft);stroke-dasharray:3 3}
.narrow{display:none}
table{width:100%;border-collapse:collapse}th,td{padding:9px 0 9px 16px;text-align:right;border-top:1px solid var(--line);font-variant-numeric:tabular-nums}tr>:first-child{text-align:left;padding-left:0;overflow-wrap:anywhere}
thead th+th{white-space:nowrap}thead th{border:0;font-weight:400;color:var(--soft)}tbody th{font-weight:400}.sum>*{font-weight:600}
summary{cursor:pointer;margin-top:28px;padding:6px 0}.note{margin-top:36px}
@media(max-width:600px){.wide{display:none}.narrow{display:block}}
@media(forced-colors:active){.line{stroke:LinkText}.dot{fill:LinkText}}`;

/** The page a person reads. */
export function page(data, lang, read = reading(data)) {
  const t = TEXT[lang];
  const { points } = data;
  const [first, last] = [points[0], points.at(-1)];
  const digits = new Intl.NumberFormat(lang, { useGrouping: 'always' });
  const years = new Date(first.date).getFullYear() !== new Date(last.date).getFullYear();
  const day = (d) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: lang === 'es' ? 'long' : 'short', ...(years && { year: 'numeric' }) }).format(d);
  const short = (d) => new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }).format(d);
  const { verdict, jump, files } = read;
  const grown = Math.round((last.lines / first.lines - 1) * 100);
  const rate = (p) => new Intl.NumberFormat(lang, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format((p.total / p.lines) * 1000);

  const chart = (W, H, kind) => {
    const highest = Math.max(4, ...points.map((p) => p.total));
    const unit = [1, 2, 5, 10].map((k) => k * 10 ** Math.floor(Math.log10(highest / 4))).find((k) => k * 4 >= highest);
    const ticks = Array.from({ length: Math.ceil(highest / unit) + 1 }, (_, i) => i * unit);
    const [l, r, top, b] = [digits.format(ticks.at(-1)).length * 7 + 12, 44, 22, 28];
    const x = (p) => l + ((p.date - first.date) / (last.date - first.date)) * (W - l - r);
    const y = (v) => H - b - (v / ticks.at(-1)) * (H - top - b);
    const edges = points.map((p, i) => [i ? (x(points[i - 1]) + x(p)) / 2 : l, i < points.length - 1 ? (x(p) + x(points[i + 1])) / 2 : W - r + 8]);
    const ends = [first, last];
    return `<svg class="${kind}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeHtml(`${t.chart}. ${t.from(digits.format(first.total), digits.format(last.total), day(first.date), day(last.date))}`)}">
${ticks.map((v) => `<path class="grid" d="M${l} ${y(v).toFixed(1)}H${W - r}"/><text x="${l - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${digits.format(v)}</text>`).join('')}
<path class="line" d="M${points.map((p) => `${x(p).toFixed(1)} ${y(p.total).toFixed(1)}`).join('L')}"/>
${ends.map((p, i) => `<circle class="dot" cx="${x(p).toFixed(1)}" cy="${y(p.total).toFixed(1)}" r="5"/><text class="value" x="${(x(p) + (i ? 9 : 0)).toFixed(1)}" y="${(y(p.total) + (i ? 5 : -12)).toFixed(1)}">${digits.format(p.total)}</text><text x="${x(p).toFixed(1)}" y="${H - 6}" text-anchor="${i ? 'end' : 'start'}">${short(p.date)}</text>`).join('')}
${points.slice(1, -1).map((p, i) => `<g class="spot"><rect x="${edges[i + 1][0].toFixed(1)}" y="${top}" width="${(edges[i + 1][1] - edges[i + 1][0]).toFixed(1)}" height="${H - top - b}"/><g class="hover"><path class="guide" d="M${x(p).toFixed(1)} ${y(p.total).toFixed(1)}V${H - b}"/><circle class="dot" cx="${x(p).toFixed(1)}" cy="${y(p.total).toFixed(1)}" r="5"/><text class="value" x="${x(p).toFixed(1)}" y="${(y(p.total) - 12).toFixed(1)}" text-anchor="middle">${digits.format(p.total)}, ${short(p.date)}</text></g></g>`).join('')}
</svg>`;
  };

  const kinds = Object.keys({ ...first.rules, ...last.rules }).sort((a, b) => (last.rules[b] ?? 0) - (last.rules[a] ?? 0));
  const row = (label, a, b, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><th scope="row">${label}</th><td>${a}</td><td>${b}</td></tr>`;
  const table = (title, rows) => `<table><thead><tr><th scope="col">${title}</th><th scope="col">${short(first.date)}</th><th scope="col">${short(last.date)}</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  const n = (v) => digits.format(v ?? 0);
  if (points.length < 2) return shell({ lang, title: t.chart, style: STYLE, body: `<h1>${t.chart}: ${n(last.total)}</h1>\n<p>${t.one}</p>` });
  return shell({
    lang, title: t.head[verdict], style: STYLE,
    body: `<h1>${t.head[verdict]}</h1>
<p>${t.from(n(first.total), n(last.total), day(first.date), day(last.date))} ${t.size(grown)}${jump && points.length > 2 ? ` ${t.jump(n(jump.by), day(jump.from.date), day(jump.to.date))}` : ''}</p>
<h2>${t.chart}</h2>
${chart(780, 270, 'wide')}
${chart(330, 230, 'narrow')}
<h2>${t.changed}</h2>
${table(t.kind, [...kinds.map((k) => row(t.rules[k] ?? k, n(first.rules[k]), n(last.rules[k]))), row(t.total, n(first.total), n(last.total), 'sum'), row(t.lines, n(first.lines), n(last.lines)), row(t.rate, rate(first), rate(last))])}
${files.length ? `<h2>${t.where}</h2>\n${table(t.file, files.map((f) => row(`<code>${escapeHtml(f.name)}</code>`, n(f.before), n(f.now))))}` : ''}
<details><summary>${t.all}</summary><table><thead><tr><th scope="col">${t.date}</th><th scope="col">${t.total}</th><th scope="col">${t.rate}</th></tr></thead><tbody>${points.map((p) => row(day(p.date), n(p.total), rate(p))).join('')}</tbody></table></details>
<p class="soft note">${t.note}</p>`,
  });
}

function main() {
  const o = options({ values: ['weeks'] });
  const weeks = Number(o.weeks ?? 12);
  if (!(weeks >= 1 && weeks <= 520)) throw new Stop('--weeks is a number from 1 to 520');
  const data = history(o.app, weeks);
  if (!data.points.length) throw new Stop(`the history of ${norm(o.app)} has no UI files in this period`);
  const file = path.join(evidence(o.app, o.out), `trend-${stamp()}.html`);
  const read = reading(data); // it asks git which files were renamed: once is enough
  fs.writeFileSync(file, page(data, o.lang, read));
  const [first, last] = [data.points[0], data.points.at(-1)];
  const rate = (p) => ((p.total / p.lines) * 1000).toFixed(1);
  console.log(`page: ${norm(file)}`);
  if (data.points.length < 2) console.log(`${count('en', last.total, 'finding', 'findings')}; only one version in this period`);
  else console.log(`${TEXT.en.head[read.verdict]}: ${first.total} → ${last.total} findings, ${rate(first)} → ${rate(last)} per 1,000 lines, ${data.points.length} dates`);
  return 0;
}

if (import.meta.main) await command('dis-trend', USAGE, main);
