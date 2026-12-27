#!/usr/bin/env node
// dis-options: two to four ways to solve a screen, side by side on one page and drawn with the app's own tokens, for the
// user to choose before anything is built. Then it records the choice in direction.md, so nobody asks again.
import fs from 'node:fs';
import path from 'node:path';
import { layout } from './dis-init.mjs';
import { answering } from './dis-answer.mjs';
import { Stop, command, escapeHtml, evidence, norm, options, shell, stamp } from './dis-page.mjs';
import { cssTokens } from './dis-tokens.mjs';

const USAGE = `Usage: node dis-options.mjs <options.json> --app <folder>                write the page to choose from
       node dis-options.mjs <options.json> --app <folder> --choose <A-D>  record what the user chose
                                          [--because <their words>]

  --app <folder>    the app (default: the current folder)
  --lang en|es      language of the page and of the record
  --out <folder>    where to write (default: .design-intelligence/evidence)

options.json:
  {
    "question": "How do we warn about orders that are not ready?",
    "recommend": "B",
    "why": "It removes a step instead of adding a message.",
    "css": ["src/app.css"],
    "options": [
      { "title": "Notice on top", "good": "Seen on arrival.", "bad": "Pushes everything down.", "html": "a.html" }
    ]
  }

"html" is the markup itself or a .html file next to options.json, written with the app's tokens: var(--accent).
"css" (optional) adds stylesheets of the app, so its own classes work too. "theme": "dark" shows the dark theme.

Exit code: 0 done, 2 the command could not run.`;

const TEXT = {
  en: { intro: (l) => `${l} ways, drawn with the colours and pieces of your app. They are sketches: nothing is built yet.`, answer: (l) => `Answer ${l} in the chat, or say what you would change.`, recommend: (k, why) => `I recommend ${k}. ${why}`, good: 'For: ', bad: 'Against: ', numbers: ['Two', 'Three', 'Four'], section: 'Screen decisions', chosen: (k, t) => `chose ${k}, "${t}"`, because: 'because', discarded: 'Not chosen: ', or: 'disjunction' },
  es: { intro: (l) => `${l} maneras, dibujadas con los colores y las piezas de tu app. Son bocetos: todavía no hay nada programado.`, answer: (l) => `Responde ${l} en el chat, o di qué cambiarías.`, recommend: (k, why) => `Recomiendo la ${k}. ${why}`, good: 'A favor: ', bad: 'En contra: ', numbers: ['Dos', 'Tres', 'Cuatro'], section: 'Decisiones de pantalla', chosen: (k, t) => `se eligió la ${k}, «${t}»`, because: 'porque', discarded: 'No se eligieron: ', or: 'disjunction' },
};
const letterOf = (i) => 'ABCD'[i];

/** Reads and checks the options: an option without its cost, or a recommendation without a reason, is not a fair choice. */
export function readOptions(file) {
  if (!fs.existsSync(file)) throw new Stop(`there is no file at ${norm(file)}`);
  let spec;
  try {
    spec = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    throw new Stop(`${norm(file)} is not valid JSON (${e.message})`);
  }
  const list = spec.options;
  const text = (v) => typeof v === 'string' && v.trim();
  if (!text(spec.question)) throw new Stop('"question" is missing: what is the user choosing?');
  if (!Array.isArray(list) || list.length < 2 || list.length > 4) throw new Stop('"options" needs two to four ways to solve it');
  for (const [i, o] of list.entries()) for (const k of ['title', 'good', 'bad', 'html']) if (!text(o[k])) throw new Stop(`option ${letterOf(i)} has no "${k}"`);
  if (!list.some((_, i) => letterOf(i) === spec.recommend) || !text(spec.why)) throw new Stop('"recommend" (a letter) and "why" are missing: say which one you would build');
  const near = (p) => path.resolve(path.dirname(file), p);
  const drawn = list.map((o, i) => {
    const own = /^[^<>\n]+\.html$/.test(o.html.trim());
    if (own && !fs.existsSync(near(o.html))) throw new Stop(`option ${letterOf(i)}: there is no file at ${norm(near(o.html))}`);
    return { ...o, key: letterOf(i), html: own ? fs.readFileSync(near(o.html), 'utf8') : o.html };
  });
  if (new Set(drawn.map((o) => o.html.replace(/\s+/g, ''))).size < drawn.length) throw new Stop('two options are drawn the same');
  return { ...spec, options: drawn };
}

/** The app's tokens and stylesheets, for a sketch that lives in its own shadow root: what was for the page is for it. */
function appStyles(app, spec) {
  const cfg = layout(app);
  const dark = spec.theme === 'dark';
  const own = [...cssTokens(app, cfg)].map(([name, values]) => `${name}:${((dark && values.find((v) => v.dark)) || values.find((v) => !v.dark) || values[0]).value};`);
  const sheets = (spec.css ?? []).map((p) => {
    const file = path.resolve(app, p);
    if (!fs.existsSync(file)) throw new Stop(`"css": there is no file at ${norm(file)}`);
    return fs.readFileSync(file, 'utf8').replace(/@import[^;]*;/g, '').replace(/(^|[\s,}])(?::root|html|body)(?=[\s,{:.[>])/g, '$1:host');
  });
  return `${sheets.join('\n')}\n:host{all:initial;display:block;color-scheme:${dark ? 'dark' : 'light'};${own.join('')}}\n*{box-sizing:border-box}`.replace(/<\/style/gi, '<\\/style');
}

const STYLE = `
h1~p{margin-top:8px}.answer{font-weight:600}
.options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:4px 28px;margin-top:36px}
section{display:grid;grid-template-rows:subgrid;grid-row:span 4;min-width:0;margin-bottom:36px}
h2{margin:0}section p{font-size:.95rem}
.sketch{margin-top:12px;outline:1px solid var(--line);overflow:hidden;align-self:start;min-width:0;forced-color-adjust:none}`;

/** The page a person chooses from. */
export function page(app, spec, lang) {
  const t = TEXT[lang];
  const css = appStyles(app, spec);
  const answer = answering({ kind: 'options', lang, about: spec.question });
  const letters = new Intl.ListFormat(lang, { type: t.or }).format(spec.options.map((o) => o.key));
  // A sketch only shows: it runs no code and leads nowhere.
  const still = (html) => html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+=(?:"[^"]*"|'[^']*')/gi, '').replace(/<\/?template[^>]*>/gi, '');
  return shell({
    lang, title: spec.question, style: STYLE + answer.style, script: answer.script,
    body: `<h1>${escapeHtml(spec.question)}</h1>
<p>${t.intro(t.numbers[spec.options.length - 2])}</p>
<p>${escapeHtml(t.recommend(spec.recommend, spec.why))}</p>
<p class="answer" id="how">${t.answer(letters)}</p>
<div class="options">
${spec.options.map((o) => `<section data-key="${o.key}" data-title="${escapeHtml(o.title)}"><h2>${o.key}. ${escapeHtml(o.title)}</h2><p><span class="soft">${t.good}</span>${escapeHtml(o.good)}</p><p><span class="soft">${t.bad}</span>${escapeHtml(o.bad)}</p>
<div class="sketch" role="img" aria-label="${o.key}. ${escapeHtml(o.title)}"><template shadowrootmode="open"><style>${css}</style><div inert>${still(o.html)}</div></template></div></section>`).join('\n')}
</div>`,
  });
}

/** Adds the choice to direction.md, under its screen decisions; the same question again replaces what it said. */
export function record(app, spec, key, lang, because) {
  const file = path.join(app, '.design-intelligence', 'direction.md');
  if (!fs.existsSync(file)) throw new Stop(`${norm(app)} has no .design-intelligence/direction.md: agree on the direction first (see Initialization in SKILL.md)`);
  const chosen = spec.options.find((o) => o.key === key);
  if (!chosen) throw new Stop(`--choose is one of ${spec.options.map((o) => o.key).join(', ')}, not ${key}`);
  const t = TEXT[lang];
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const others = new Intl.ListFormat(lang).format(spec.options.filter((o) => o !== chosen).map((o) => o.title));
  const question = spec.question.replace(/\s+/g, ' ').trim();
  const line = `- **${question}** (${day}) ${t.chosen(key, chosen.title)}${because ? `, ${t.because} ${because.trim().replace(/\s+/g, ' ').replace(/\.$/, '')}` : ''}. ${chosen.good.trim().replace(/([^.!?])$/, '$1.')} ${t.discarded}${others}.`;
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/\r\n/g, '\n').trimEnd().split('\n');
  const old = lines.findIndex((l) => l.startsWith(`- **${question}**`));
  const heading = lines.findIndex((l) => /^#+ (Screen decisions|Decisiones de pantalla)\s*$/.test(l));
  if (old >= 0) lines[old] = line;
  else if (heading < 0) lines.push('', `## ${t.section}`, '', line);
  else {
    let end = heading + 1;
    while (end < lines.length && !/^#+ /.test(lines[end])) end++;
    while (!lines[end - 1].trim()) end--;
    lines.splice(end, 0, ...(end === heading + 1 ? ['', line] : [line]));
  }
  fs.writeFileSync(file, lines.join(eol) + eol);
  return { file, line };
}

function main() {
  const o = options({ values: ['choose', 'because'], rest: 1 });
  if (!o.rest.length) throw new Stop('say which options.json to show');
  if (o.because && !o.choose) throw new Stop('--because goes with --choose');
  const spec = readOptions(path.resolve(o.rest[0]));
  if (o.choose) {
    const { file, line } = record(o.app, spec, o.choose.toUpperCase(), o.lang, o.because);
    console.log(`recorded in ${norm(file)}\n${line}`);
    return 0;
  }
  const file = path.join(evidence(o.app, o.out), `options-${stamp()}.html`);
  fs.writeFileSync(file, page(o.app, spec, o.lang));
  console.log(`page: ${norm(file)}\nShow it to the user and wait for their answer; then run this again with --choose.`);
  return 0;
}

if (import.meta.main) await command('dis-options', USAGE, main);
