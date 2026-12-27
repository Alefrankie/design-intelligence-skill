#!/usr/bin/env node
// dis-guide: the design of an app on one page, read from its code: the accepted direction, colours, type, shared
// components (drawn from the running app when there is one) and what is left to tidy up. Run it again at any time.
import fs from 'node:fs';
import path from 'node:path';
import { survey } from './dis-init.mjs';
import { textOf, walkOnce } from './dis-lint.mjs';
import { Stop, command, count, escapeHtml, evidence, norm, options, shell } from './dis-page.mjs';
import { isLocal, loadPlaywright } from './dis-persona.mjs';
import { cssTokens, hexOf, tokensByKind } from './dis-tokens.mjs';

const USAGE = `Usage: node dis-guide.mjs --app <folder> [--url <local address>]... [options]

  --app <folder>    the app (default: the current folder)
  --url <address>   a screen of the app running in development on this machine; repeat it for more screens. The shared
                    components found there are drawn as they really look (Svelte, React, Vue and Astro)
  --session <file>  a saved Playwright session, to enter signed in
  --wait <ms>       time for each screen to settle (default: 800)
  --lang en|es      language of the page
  --out <folder>    where to write guide.html (default: .design-intelligence/evidence)

Exit code: 0 done, 2 the command could not run.`;

const TEXT = {
  en: {
    title: (n) => `${n}: its design`, accepted: (d) => `Direction accepted on ${d}. `, draft: 'No direction has been accepted yet. ', read: (d) => `Read from the code on ${d}.`,
    preferences: 'What you have decided', decisions: (n) => `See the ${n} decisions`, colours: 'Colours', noColours: 'The app does not name its colours yet.', type: 'Type', noType: 'The code does not declare a typeface.',
    parts: 'Shared components', noParts: 'No component is used in two or more files.', tidy: 'To tidy up', allTidy: 'Nothing: every colour has a name and nothing is built twice.',
    uses: (n) => count('en', n, 'use', 'uses'), files: (n) => `In ${count('en', n, 'file', 'files')}`, split: 'The narrow part, and the second value, are the same colour in the other theme.', roles: { text: 'text', background: 'background', border: 'borders' },
    more: (n) => `And ${count('en', n, 'more', 'more')}.`, sizes: 'Sizes: ',
    notDrawn: (n) => `${count('en', n, 'component was', 'components were')} not on the screens that were opened, so only the name is shown.`,
    noApp: 'The components are not drawn because the app was not running.', localFont: 'If a typeface is not installed on this computer, a similar one is shown.',
    loose: (c, f) => `${count('en', c, 'colour', 'colours')} written by hand in ${count('en', f, 'file', 'files')}, outside this guide.`,
    unused: (l) => `Named colours that nothing uses: ${l}.`, radius: (n) => `${count('en', n, 'corner', 'corners')} with a value of its own.`,
    pattern: { menu: 'Menus built by hand', dialog: 'Dialogs built by hand', select: 'Native selects', fixedBottom: 'Bottom bars of a single screen' },
  },
  es: {
    title: (n) => `${n}: su diseño`, accepted: (d) => `Dirección aceptada el ${d}. `, draft: 'Todavía no hay una dirección aceptada. ', read: (d) => `Sacado del código el ${d}.`,
    preferences: 'Lo que has decidido', decisions: (n) => `Ver las ${n} decisiones`, colours: 'Colores', noColours: 'La app todavía no pone nombre a sus colores.', type: 'Letra', noType: 'El código no declara ninguna letra.',
    parts: 'Piezas compartidas', noParts: 'Ningún componente se usa en dos archivos o más.', tidy: 'Por ordenar', allTidy: 'Nada: todos los colores tienen nombre y no hay nada hecho dos veces.',
    uses: (n) => count('es', n, 'uso', 'usos'), files: (n) => `En ${count('es', n, 'archivo', 'archivos')}`, split: 'La franja estrecha y el segundo valor son el mismo color en el otro tema.', roles: { text: 'texto', background: 'fondo', border: 'bordes' },
    more: (n) => `Y ${count('es', n, 'más', 'más')}.`, sizes: 'Tamaños: ',
    notDrawn: (n) => `${count('es', n, 'pieza no estaba', 'piezas no estaban')} en las pantallas abiertas, así que solo ${n === 1 ? 'aparece' : 'aparecen'} con su nombre.`,
    noApp: 'Las piezas no se han dibujado porque la app no estaba en marcha.', localFont: 'Si una letra no está instalada en este equipo, se ve otra parecida.',
    loose: (c, f) => `${count('es', c, 'color escrito', 'colores escritos')} a mano en ${count('es', f, 'archivo', 'archivos')}, fuera de esta guía.`,
    unused: (l) => `Colores con nombre que nadie usa: ${l}.`, radius: (n) => `${count('es', n, 'esquina', 'esquinas')} con un valor propio.`,
    pattern: { menu: 'Menús hechos a mano', dialog: 'Diálogos hechos a mano', select: 'Selects nativos', fixedBottom: 'Barras inferiores de una sola pantalla' },
  },
};

const plain = (md) => md.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__/g, '').trim();
const inline = (md) => escapeHtml(plain(md)).replace(/`([^`]*)`/g, '<code>$1</code>');

/** What the direction record says: { accepted, summary: [paragraph], preferences: [text] }. */
export function direction(app) {
  const file = path.join(app, '.design-intelligence', 'direction.md');
  if (!fs.existsSync(file)) return { summary: [], preferences: [] };
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const accepted = text.match(/^accepted:[ \t]*["']?(\d{4}-\d{2}-\d{2})/m)?.[1];
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  const sections = body.split(/^(?=#{1,6} )/m).map((s) => ({ title: s.match(/^#+ (.*)/)?.[1] ?? '', text: s.replace(/^#+ .*\n?/, '') }));
  const preferences = sections.filter((s) => /preferenc/i.test(s.title)).flatMap((s) => [...s.text.matchAll(/^[-*] ((?:.|\n(?![-*\n]))*)/gm)].map((m) => m[1].replace(/\s*\n\s*/g, ' ')));
  const summary = sections.filter((s) => !/preferenc/i.test(s.title)).flatMap((s) => s.text.split(/\n{2,}/)).map((p) => p.trim().replace(/\n/g, ' ')).filter((p) => p && !/^([-*>|]|\d+\.|```|<!--|---)/.test(p)).slice(0, 3);
  return { accepted, summary, preferences };
}

/** What components.md says a component is for: the row or the line that names it, without its name. */
function purposes(app, components) {
  const file = path.join(app, '.design-intelligence', 'components.md');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  return new Map(components.map((c) => {
    const named = new RegExp(`(?<![\\w-])${c.name}(?![\\w-])|(?<![\\w-])${path.basename(c.file).replace(/[.[\]()]/g, '\\$&')}`);
    const line = lines.find((l) => named.test(l) && /^\s*[|*-]/.test(l));
    if (!line) return [c.name, ''];
    const cells = line.trim().startsWith('|') ? line.split(/(?<!\\)\|/).slice(1, -1).filter((x) => !named.test(x)).map(plain).filter((x) => x && !/^\d+ (files?|archivos?)$/.test(x)) : [plain(line.replace(/^\s*[*-]\s*/, '')).replace(/^[^:–]*[:–]\s*/, '')];
    return [c.name, cells.join('. ').replace(/([.!?])\. /g, '$1 ')];
  }));
}

/** The named colours of the app with what they are used for: [{ name, main, hex, other, otherHex, uses, roles }], `other` its value in a second theme. */
export function colours(app, cfg) {
  const tokens = cssTokens(app, cfg);
  const known = new Map();
  for (const t of tokensByKind(tokens).hex) {
    const c = known.get(t.name) ?? { name: t.name, uses: 0, roles: new Map() };
    const value = `oklab(${t.value.slice(0, 3).map((v) => +v.toFixed(4)).join(' ')} / ${t.value[3]})`;
    if (!c.main) [c.main, c.hex] = [value, hexOf(t.value)];
    else if (value !== c.main && !c.other) [c.other, c.otherHex] = [value, hexOf(t.value)]; // the other theme, whichever it is
    known.set(t.name, c);
  }
  const files = walkOnce(path.join(app, cfg.src));
  const add = (name, role) => {
    const c = known.get(name);
    if (!c) return;
    c.uses++;
    if (role) c.roles.set(role, (c.roles.get(role) ?? 0) + 1);
  };
  const roleOf = (word) => (/^(color|text|fill|caret|decoration)$/.test(word) ? 'text' : /^(background|bg|from|via|to)/.test(word) ? 'background' : /^(border|outline|ring|divide)/.test(word) ? 'border' : null);
  for (const file of files) {
    const text = textOf(file);
    for (const m of text.matchAll(/var\(\s*(--[\w-]+)/g)) add(m[1], roleOf(text.slice(Math.max(0, m.index - 80), m.index).match(/([a-z]+)[a-z-]*\s*:[^:;{}]*$|([a-z]+)(?:-[a-z]+)*-\[(?:color:)?$/)?.slice(1).find(Boolean) ?? ''));
    // Tailwind 4 turns `--color-ink` into `text-ink`, and `(--ink)` is short for var().
    if (/\.(css|scss|less)$/i.test(file)) continue;
    for (const m of text.matchAll(/(?<![\w-])(text|bg|border|ring|fill|stroke|from|via|to|outline|divide|decoration|caret)(?:-[xytrblse])?-(?:\((--[\w-]+)\)|([a-z][\w-]*))/g)) add(m[2] ?? `--color-${m[3]}`, roleOf(m[1]));
  }
  return [...known.values()].map((c) => ({ ...c, roles: [...c.roles].sort((a, b) => b[1] - a[1]).map(([r]) => r) })).sort((a, b) => b.uses - a.uses);
}

/** Runs in the page: marks the outermost element of each instance of the shared components, one per look. */
function mark(components) {
  const byFile = (file) => components.find((c) => file && String(file).replace(/\\/g, '/').split('?')[0].endsWith(c.rel))?.name;
  const byName = (name) => components.find((c) => c.name === name)?.name;
  /** The component an element starts, whatever built it; development builds keep this on the element. */
  const starts = (el) => {
    const own = [];
    const svelte = el.__svelte_meta?.loc?.file;
    if (svelte) {
      const name = byFile(svelte);
      if (name && el.parentElement?.__svelte_meta?.loc?.file !== svelte) own.push(name);
    }
    const astro = el.getAttribute('data-astro-source-file');
    if (astro && el.parentElement?.getAttribute('data-astro-source-file') !== astro) own.push(byFile(astro));
    for (let vue = el.__vueParentComponent; vue && vue.subTree?.el === el; vue = vue.parent) own.push(byFile(vue.type?.__file) ?? byName(vue.type?.__name));
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key && el[key].return; f && typeof f.type !== 'string'; f = f.return) {
      own.push(byName(f.type?.displayName ?? f.type?.name ?? f.type?.render?.name ?? f.type?.type?.name));
      if (f.sibling || (f.return?.child !== f && typeof f.return?.type === 'string')) break;
    }
    return own.filter(Boolean);
  };
  const out = [];
  const looks = new Set();
  for (const el of document.querySelectorAll('body *')) {
    for (const name of starts(el)) {
      const box = el.getBoundingClientRect();
      const look = `${name} ${el.tagName} ${el.className?.baseVal ?? el.className} ${el.disabled ?? ''}`;
      if (looks.has(look) || box.width < 8 || box.height < 8 || box.height > 640 || box.right > innerWidth + 1 || box.left < 0 || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      looks.add(look);
      el.setAttribute('data-dis-guide', String(out.length));
      out.push({ name, look, width: Math.round(box.width) });
    }
  }
  return out;
}

/** Draws what only the running app can: { parts: Map of component -> [{ image, width }], fonts: Map of font -> image }. */
async function draw({ app, urls, session, wait, components, fonts, sample }) {
  for (const url of urls) if (!URL.canParse(url) || !isLocal(url)) throw new Stop(`${url} is not a local test instance, such as http://localhost:5173/`);
  let playwright;
  try {
    playwright = loadPlaywright(app);
  } catch (e) {
    throw new Stop(e.message);
  }
  const parts = new Map();
  const drawn = new Map();
  const browser = await playwright.chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, storageState: session, reducedMotion: 'reduce' });
    await context.route((u) => /^https?:$/.test(u.protocol) && !isLocal(u), (route) => (route.request().isNavigationRequest() ? route.abort() : route.fallback()));
    const page = await context.newPage();
    const looks = new Set();
    for (const [i, url] of urls.entries()) {
      const response = await page.goto(url, { waitUntil: 'load', timeout: 60_000 }).catch((e) => {
        throw new Stop(`${url} does not open: ${e.message.split('\n')[0]}`);
      });
      if (response?.status() >= 400) throw new Stop(`${url} answers ${response.status()}`);
      await page.waitForTimeout(wait);
      for (const [n, { name, look, width }] of (await page.evaluate(mark, components)).entries()) {
        const known = parts.get(name) ?? [];
        if (looks.has(look) || known.length >= 4) continue;
        const image = await page.locator(`[data-dis-guide="${n}"]`).screenshot({ animations: 'disabled', timeout: 3000 }).catch(() => null); // covered or gone: another screen may have it
        if (!image) continue;
        looks.add(look);
        parts.set(name, [...known, { image, width }]);
      }
      if (i) continue;
      for (const font of fonts) {
        await page.evaluate(([family, words]) => {
          document.querySelector('#dis-font')?.remove();
          const el = document.body.appendChild(document.createElement('div'));
          el.id = 'dis-font';
          el.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;padding:6px 12px 6px 0;font-size:34px;line-height:1.3;white-space:nowrap;box-shadow:0 0 0 4px #fff;background:#fff;color:#1b1b1a';
          el.style.fontFamily = family;
          el.textContent = words;
        }, [font, sample]);
        await page.evaluate(() => document.fonts.ready.then(() => {}));
        drawn.set(font, await page.locator('#dis-font').screenshot());
      }
    }
  } finally {
    await browser.close();
  }
  return { parts, fonts: drawn };
}

const STYLE = `
header p+p{margin-top:12px}header{margin-bottom:8px}
ul.plain{padding:0;list-style:none;display:grid;gap:8px;max-width:68ch}
.colours{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,140px),1fr));gap:28px 20px}
.colours>div>*{display:block}.swatch{display:grid!important;grid-template-columns:2fr 1fr;height:88px;border:1px solid var(--line);margin-bottom:8px;forced-color-adjust:none}.swatch i{grid-column:2}
summary{cursor:pointer;padding:6px 0}.split{margin-bottom:16px}.colours b{overflow-wrap:anywhere}
.rows{border-top:1px solid var(--line)}.rows>div{border-bottom:1px solid var(--line);padding:18px 0}
.font img{display:block;max-width:100%;forced-color-adjust:none}.font .sample{font-size:2.1rem;line-height:1.3;overflow-wrap:anywhere}
.part{display:grid;grid-template-columns:minmax(0,18rem) minmax(0,1fr);gap:12px 28px;align-items:center}.part>div>*,.named>div>*{display:block;max-width:68ch}
.drawn{display:flex!important;flex-wrap:wrap;gap:14px;align-items:center}.drawn img{max-width:100%;height:auto;outline:1px solid var(--line)}
.note{margin-top:14px}h2+.note{margin-top:0}
@media(max-width:640px){.part{grid-template-columns:minmax(0,1fr)}}`;

function page({ app, lang, seen, record, list, purpose, drawing }) {
  const t = TEXT[lang];
  const date = (d) => new Intl.DateTimeFormat(lang, { dateStyle: 'long' }).format(d);
  const name = path.basename(app).replace(/^\p{Ll}/u, (c) => c.toUpperCase());
  const rel = (f) => norm(path.relative(app, f));
  const used = list.filter((c) => c.uses);
  const unused = list.filter((c) => !c.uses).map((c) => c.name);
  const shown = used.slice(0, 24);
  const colour = (c) => `<div><span class="swatch" style="background:${c.main}">${c.other ? `<i style="background:${c.other}"></i>` : ''}</span><b>${escapeHtml(c.name.replace(/^--(color-)?/, ''))}</b><code>${c.hex}${c.other ? ` / ${c.otherHex}` : ''}</code><span>${new Intl.ListFormat(lang, { type: 'unit' }).format(c.roles.slice(0, 2).map((r) => t.roles[r])).replace(/^./, (x) => x.toUpperCase())}</span><span class="soft">${t.uses(c.uses)}</span></div>`;
  const font = (f) => `<div class="font">${drawing?.fonts.has(f) ? `<img alt="${escapeHtml(name)}" src="data:image/png;base64,${drawing.fonts.get(f).toString('base64')}">` : `<div class="sample" style="font-family:${escapeHtml(f)}">${escapeHtml(name)}</div>`}<code class="soft">${escapeHtml(f)}</code></div>`;
  const parts = seen.components.slice(0, 40);
  const drawn = (c) => drawing?.parts.get(c.name) ?? [];
  const part = (c) => `<div${drawn(c).length ? ' class="part"' : ' class="named"'}><div><b>${escapeHtml(c.name)}</b>${purpose.get(c.name) ? `<span>${inline(purpose.get(c.name))}</span>` : ''}<span class="soft">${t.files(c.uses)}. <code>${escapeHtml(rel(c.file))}</code></span></div>${drawn(c).length ? `<div class="drawn">${drawn(c).map((d) => `<img alt="${escapeHtml(c.name)}" width="${d.width}" src="data:image/png;base64,${d.image.toString('base64')}">`).join('')}</div>` : ''}</div>`;
  const sizes = seen.sizeTokens.length ? seen.sizeTokens : seen.classSizes.length ? seen.classSizes : seen.sizeList;
  const without = parts.filter((c) => !drawn(c).length).length;
  const tidy = [
    seen.colours.count && t.loose(seen.colours.count, seen.colours.files),
    unused.length && t.unused(unused.slice(0, 8).map((n) => `<code>${escapeHtml(n)}</code>`).join(', ') + (unused.length > 8 ? '…' : '')),
    seen.sizes.looseRadius && t.radius(seen.sizes.looseRadius),
    ...seen.patterns.map((p) => `${t.pattern[p.rule]}: ${p.files.slice(0, 5).map((f) => `<code>${escapeHtml(rel(f))}</code>`).join(', ')}${p.files.length > 5 ? '…' : ''}.`),
  ].filter(Boolean);
  // The most drawn first: a component with a picture says more than its name.
  const long = record.preferences.length > 8;
  const ordered = drawing ? [...parts].sort((a, b) => Boolean(drawn(b).length) - Boolean(drawn(a).length)) : parts;
  return shell({
    lang, title: t.title(name), style: STYLE,
    body: `<header><h1>${escapeHtml(t.title(name))}</h1>
${record.summary.map((p) => `<p>${inline(p)}</p>`).join('\n')}
<p class="soft">${record.accepted ? t.accepted(date(new Date(`${record.accepted}T12:00`))) : t.draft}${t.read(date(new Date()))}</p></header>
<h2>${t.colours}</h2>
${shown.length ? `${shown.some((c) => c.other) ? `<p class="soft split">${t.split}</p>\n` : ''}<div class="colours">${shown.map(colour).join('\n')}</div>` : `<p>${t.noColours}</p>`}${used.length > shown.length ? `\n<p class="soft note">${t.more(used.length - shown.length)}</p>` : ''}
<h2>${t.type}</h2>
${seen.fonts.length ? `<div class="rows">${seen.fonts.map(font).join('\n')}</div>` : `<p>${t.noType}</p>`}${sizes.length ? `\n<p class="note">${t.sizes}${sizes.slice(0, 14).map((s) => `<code>${escapeHtml(s)}</code>`).join(', ')}${sizes.length > 14 ? '…' : '.'}</p>` : ''}${seen.fonts.length && !drawing ? `\n<p class="soft note">${t.localFont}</p>` : ''}
<h2>${t.parts}</h2>
${parts.length ? `<div class="rows">${ordered.map(part).join('\n')}</div>` : `<p>${t.noParts}</p>`}${seen.components.length > parts.length ? `\n<p class="soft note">${t.more(seen.components.length - parts.length)}</p>` : ''}${parts.length && !drawing ? `\n<p class="soft note">${t.noApp}</p>` : drawing && without ? `\n<p class="soft note">${t.notDrawn(without)}</p>` : ''}
${record.preferences.length ? `<h2>${t.preferences}</h2>\n${long ? `<details><summary>${t.decisions(record.preferences.length)}</summary>` : ''}<ul class="plain">${record.preferences.map((p) => `<li>${inline(p)}</li>`).join('\n')}</ul>${long ? '</details>' : ''}\n` : ''}<h2>${t.tidy}</h2>
${tidy.length ? `<ul class="plain">${tidy.map((x) => `<li>${x}</li>`).join('\n')}</ul>` : `<p>${t.allTidy}</p>`}`,
  });
}

/** Writes the guide of an app and returns { html, seen, drawing }. */
export async function guide({ app, lang, urls = [], session, wait = 800 }) {
  const seen = survey(app);
  if (!seen.count) throw new Stop(`no UI files in ${norm(path.join(app, seen.cfg.src))}`);
  if (!walkOnce(path.join(app, seen.cfg.src)).some((f) => /\.(css|scss|sass|less|svelte|vue|astro|tsx|jsx|html)$/i.test(f))) throw new Stop('the guide reads the styles and components of web apps, and this one has none');
  const components = seen.components.slice(0, 40).map((c) => ({ name: c.name, rel: norm(path.relative(app, c.file)) }));
  const drawing = urls.length ? await draw({ app, urls, session, wait, components, fonts: seen.fonts, sample: path.basename(app).replace(/^\p{Ll}/u, (c) => c.toUpperCase()) }) : null;
  return { html: page({ app, lang, seen, record: direction(app), list: colours(app, seen.cfg), purpose: purposes(app, seen.components), drawing }), seen, drawing };
}

async function main() {
  const o = options({ values: ['session', 'wait'], lists: ['url'] });
  const wait = Number(o.wait ?? 800);
  if (!(wait >= 0)) throw new Stop('--wait is milliseconds, such as --wait 1500');
  if (o.session && !fs.existsSync(o.session)) throw new Stop(`there is no file at ${norm(o.session)}`);
  const { html, seen, drawing } = await guide({ app: o.app, lang: o.lang, urls: o.url, session: o.session, wait });
  const file = path.join(evidence(o.app, o.out), 'guide.html');
  fs.writeFileSync(file, html);
  console.log(`page: ${norm(file)}`);
  console.log(`${count('en', seen.colours.names.length, 'named colour', 'named colours')}, ${count('en', seen.components.length, 'shared component', 'shared components')}${drawing ? `, ${drawing.parts.size} drawn` : ', none drawn: pass --url with the app running in development'}`);
  return 0;
}

if (import.meta.main) await command('dis-guide', USAGE, main);
