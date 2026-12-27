#!/usr/bin/env node
// dis-views: one screen of a web app in the versions where design usually breaks (phone, dark, 200% text, 320 px, longer
// texts, desktop), on one page, with what fails measured and marked. Uses the Playwright of the app under test.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodePng } from './dis-capture.mjs';
import { Stop, command, count, escapeHtml, evidence, norm, options, prune, shell, stamp } from './dis-page.mjs';
import { isLocal, loadPlaywright } from './dis-persona.mjs';

const USAGE = `Usage: node dis-views.mjs --app <folder> --url <local address> [options]

  --app <folder>     the app whose Playwright is used (default: the current folder)
  --url <address>    the screen to look at, in a test instance on this machine
  --session <file>   a saved Playwright session, such as the session-<name>.json of dis-persona, to enter signed in
  --before <file>    a module that exports "async (page) => {}": what to do first, such as opening a menu
  --locale <code>    look at this language, such as de-DE, instead of only making the texts 40% longer
  --wait <ms>        time for the screen to settle (default: 800)
  --lang en|es       language of the page
  --out <folder>     where to write (default: .design-intelligence/evidence)

Exit code: 0 nothing fails, 1 something fails, 2 the command could not run.`;

const TALLEST = 4000; // px of a long page that are looked at
const PATIENCE = 10_000; // ms that a slow screen has to show its content

const TEXT = {
  en: {
    title: 'One screen, all its versions', versions: { phone: 'Phone', dark: 'Dark phone', light: 'Light phone', large: 'Text at 200%', narrow: '320 px', longer: 'Texts 40% longer', locale: (l) => `Phone in ${l}`, desktop: 'Desktop' },
    summary: (v, f) => `${v} versions. ${f ? `${count('en', f, 'thing', 'things')} to fix, numbered on each screen.` : 'Nothing fails in any of them.'}`,
    contrast: (f) => `${quoted(f)} ${f.count > 1 ? `and ${f.count - 1} more are` : 'is'} hard to read: contrast ${f.ratio}, at least ${f.limit} is needed`,
    out: (f) => `${quoted(f)}${f.count > 1 ? ` and ${f.count - 1} more` : ''} ${f.count > 1 ? 'go' : 'goes'} up to ${f.px} px past the right edge`,
    cut: (f) => `${quoted(f)}${f.count > 1 ? ` and ${f.count - 1} more` : ''} ${f.count > 1 ? 'are' : 'is'} cut off`,
    where: 'In: ', all: 'In every version', ok: 'Nothing fails', fails: 'Fails: ',
    oneTheme: 'Looks the same as the first one: no other theme was found.',
    noGrow: 'The text does not grow with the browser’s font size, because its size is written in px. Only zoom enlarges it.',
    unsure: (n) => `${count('en', n, 'text', 'texts')} over a photo or a gradient could not be measured.`,
    blank: 'No text shows here, so there was nothing to check.',
    loading: 'It had not finished loading, so something may be missing.',
    landed: (to) => `The app went to ${to}: that is the screen you see here.`,
    long: `Only the first ${TALLEST} px of the page were looked at.`,
    limits: 'It checks what goes off the screen, cut text and contrast of text. The rest is for you to look at.',
  },
  es: {
    title: 'Una pantalla, todas sus versiones', versions: { phone: 'Móvil', dark: 'Móvil oscuro', light: 'Móvil claro', large: 'Letra al 200 %', narrow: '320 px', longer: 'Textos un 40 % más largos', locale: (l) => `Móvil en ${l}`, desktop: 'Escritorio' },
    summary: (v, f) => `${v} versiones. ${f ? `${count('es', f, 'cosa', 'cosas')} que arreglar, con su número en cada pantalla.` : 'No falla nada en ninguna.'}`,
    contrast: (f) => `${quoted(f)}${f.count > 1 ? ` y ${f.count - 1} más` : ''} no se ${f.count > 1 ? 'leen' : 'lee'} bien: contraste ${f.ratio}, hace falta ${f.limit} como mínimo`,
    out: (f) => `${quoted(f)}${f.count > 1 ? ` y ${f.count - 1} más` : ''} se ${f.count > 1 ? 'salen' : 'sale'} hasta ${f.px} px por la derecha`,
    cut: (f) => `${quoted(f)}${f.count > 1 ? ` y ${f.count - 1} más` : ''} ${f.count > 1 ? 'se ven cortados' : 'se ve cortado'}`,
    where: 'En: ', all: 'En todas las versiones', ok: 'No falla nada', fails: 'Falla: ',
    oneTheme: 'Se ve igual que el primero: no se ha encontrado otro tema.',
    noGrow: 'La letra no crece con el tamaño de letra del navegador, porque está escrita en px. Solo la agranda el zoom.',
    unsure: (n) => `No se ha podido medir ${count('es', n, 'texto', 'textos')} sobre una foto o un degradado.`,
    blank: 'Aquí no se ve ningún texto, así que no había nada que comprobar.',
    loading: 'No había terminado de cargar, así que puede faltar algo.',
    landed: (to) => `La app te llevó a ${to}: esa es la pantalla que ves aquí.`,
    long: `Solo se han mirado los primeros ${TALLEST} px de la página.`,
    limits: 'Comprueba lo que se sale de la pantalla, el texto cortado y el contraste del texto. El resto queda a tu vista.',
  },
};
const quoted = (f) => (f.text ? `«${f.text}»` : f.at);

/** Runs in the page: every text in sight with its colour, and what goes past the edge or is cut. */
function inspect(tallest) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ink = canvas.getContext('2d', { willReadFrequently: true });
  const colours = new Map();
  const rgba = (css) => {
    if (!colours.has(css)) {
      ink.clearRect(0, 0, 1, 1);
      ink.fillStyle = css;
      ink.fillRect(0, 0, 1, 1);
      colours.set(css, [...ink.getImageData(0, 0, 1, 1).data]);
    }
    return colours.get(css);
  };
  const styles = new Map();
  const style = (el) => styles.get(el) ?? (styles.set(el, getComputedStyle(el)), styles.get(el));
  const name = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : [...el.classList].filter((c) => !/[[\]:/]/.test(c)).slice(0, 2).map((c) => `.${c}`).join(''));
  const where = (el) => [el.parentElement, el].filter((e) => e && e !== document.body && e !== document.documentElement).map(name).join(' > ');
  const words = (s) => {
    const t = s.replace(/\s+/g, ' ').trim();
    return t.length > 40 ? `${t.slice(0, 38)}…` : t;
  };
  const chain = (el) => {
    const out = [];
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) out.push(e);
    return out;
  };
  const seen = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const wide = document.documentElement.scrollWidth > innerWidth + 1;
  const texts = [], out = [], cut = [];

  /** What is left of a box inside the ancestors that clip it, and whether one of them scrolls or cuts it. */
  const visible = (el, box) => {
    let { left, top, right, bottom } = box;
    let scrolls = false, cuts = false;
    for (const e of chain(el)) {
      const s = style(e);
      if (s.position === 'fixed') break;
      if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      if (e === document.body) continue; // what the body clips is what the screen clips
      const b = e.getBoundingClientRect();
      const partly = (right > b.right + 2 && left < b.right - 2) || (bottom > b.bottom + 3 && top < b.bottom - 3);
      if (/auto|scroll/.test(s.overflowX + s.overflowY)) scrolls = true;
      else if (partly && !scrolls && s.textOverflow !== 'ellipsis' && s.webkitLineClamp === 'none' && b.width > 2 && b.height > 2) cuts = true;
      if (s.overflowX !== 'visible') [left, right] = [Math.max(left, b.left), Math.min(right, b.right)];
      if (s.overflowY !== 'visible') [top, bottom] = [Math.max(top, b.top), Math.min(bottom, b.bottom)];
    }
    return { left, top, right, bottom, scrolls, cuts };
  };
  const rect = (b) => [Math.round(b.left + scrollX), Math.round(b.top + scrollY), Math.round(b.right - b.left), Math.round(b.bottom - b.top)];
  const beyond = (el, box, text) => {
    const v = visible(el, box);
    if (v.scrolls || v.right <= innerWidth + 1 || (v.left >= innerWidth && !wide) || v.bottom <= v.top) return;
    out.push({ text, at: where(el), px: Math.round(v.right - innerWidth), box: rect({ ...v, left: Math.min(v.left, innerWidth - 8), right: innerWidth }) });
  };

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode()); ) {
    const el = node.parentElement;
    if (!/[\p{L}\p{N}]/u.test(node.data) || !el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TITLE)$/.test(el.tagName) || !seen(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const boxes = [...range.getClientRects()].filter((b) => b.width > 1 && b.height > 1);
    if (!boxes.length || boxes[0].top + scrollY > tallest) continue;
    const s = style(el);
    const text = words(node.data);
    const widest = boxes.reduce((a, b) => (b.right > a.right ? b : a));
    beyond(el, widest, text);
    if (boxes.some((b) => visible(el, b).cuts)) cut.push({ text, at: where(el), box: rect(visible(el, boxes.find((b) => visible(el, b).cuts))) });
    if (el.closest(':disabled,[aria-disabled=true],[inert]')) continue;
    const v = visible(el, boxes[0]);
    if (v.right - v.left < 3 || v.bottom - v.top < boxes[0].height / 2) continue;
    // Under something else, such as an open dialog, it is not there to be read.
    const [x, y] = [(v.left + v.right) / 2, (v.top + v.bottom) / 2];
    const top = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null;
    if (top && s.pointerEvents !== 'none' && !top.contains(el) && !el.contains(top)) continue;
    const opacity = chain(el).reduce((o, e) => o * Number(style(e).opacity), 1);
    const [r, g, b, a] = rgba(s.webkitTextFillColor);
    const size = parseFloat(s.fontSize);
    texts.push({ text, at: where(el), colour: [r, g, b, (a / 255) * opacity], limit: size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5, plain: !/text/.test(s.webkitBackgroundClip), box: rect(v) });
  }
  for (const el of document.querySelectorAll('button,input,select,textarea,img,video,[role=button]')) {
    const b = el.getBoundingClientRect();
    if (b.width > 1 && b.height > 1 && b.top + scrollY < tallest && !el.textContent.trim() && seen(el)) beyond(el, b, words(el.getAttribute('aria-label') ?? el.placeholder ?? el.alt ?? ''));
  }
  return { texts, out, cut, height: document.documentElement.scrollHeight, url: location.pathname };
}

const NO_TEXT = '*,*::before,*::after{transition:none!important;color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}';

/** Makes every text 40% longer with its own letters, as a translation would. Runs in the page. */
function lengthen() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) if (/\p{L}{3}/u.test(walker.currentNode.data) && !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(walker.currentNode.parentElement?.tagName)) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const t = n.data.trim();
    n.data = n.data.replace(t, () => `${t} ${t.slice(0, Math.max(1, Math.ceil(t.length * 0.4) - 1)).trim()}`);
  }
}

const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/**
 * Measures a text against the pixels that really lie behind it: { ratio, behind }, { unsure } over a photo or a
 * gradient where only a part is readable, or null when the text is not on the picture. `full` and `bare` are the
 * screen with and without its text.
 */
export function legibility({ colour: [r, g, b, a], limit, plain, box: [x, y, w, h] }, full, bare) {
  const ratios = [];
  const colours = new Map();
  let shows = false;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 1500)));
  for (let py = Math.max(0, y); py < Math.min(bare.height, y + h); py++) {
    for (let px = Math.max(0, x); px < Math.min(bare.width, x + w); px++) {
      const i = (py * bare.width + px) * bare.channels;
      const p = [bare.data[i], bare.data[i + 1], bare.data[i + 2]];
      if (!shows) shows = p.some((v, k) => Math.abs(v - full.data[i + k]) > 6);
      if ((py - y) % step || (px - x) % step) continue;
      const key = p.join();
      const known = colours.get(key) ?? { p, n: 0, ratio: contrast([r, g, b].map((v, k) => v * a + p[k] * (1 - a)), p) };
      known.n++;
      colours.set(key, known);
      ratios.push(known.ratio);
    }
  }
  if (!shows || !ratios.length) return null;
  if (!plain) return { unsure: true };
  ratios.sort((p, q) => p - q);
  const middle = ratios[ratios.length >> 1];
  if (middle >= limit) return ratios[Math.floor(ratios.length * 0.1)] >= limit ? { ratio: middle } : { unsure: true };
  const { p, ratio } = [...colours.values()].sort((m, n) => n.n - m.n)[0];
  return ratio < limit ? { ratio, behind: p } : { unsure: true };
}

/** Waits for the screen: the time asked for and then, only if it is still empty or asking for data, until it is ready. */
async function settle(page, wait, asking) {
  await page.waitForTimeout(wait);
  const start = Date.now();
  let quiet = 0;
  // Empty and asking for nothing, it is not a slow connection: a few seconds are enough to know.
  while (Date.now() - start < (asking.size ? PATIENCE : PATIENCE * 0.4)) {
    const ready = !asking.size && (await page.evaluate(() => Boolean(document.body?.innerText.trim()) && !document.querySelector('[aria-busy=true]')).catch(() => false)); // it may be going to another address
    if (ready && (!quiet || Date.now() - quiet >= 300)) return true;
    if (!ready) quiet = Date.now();
    await page.waitForTimeout(100);
  }
  return false;
}

/** Runs in the page: how much taller the screen must be to show the whole list or panel that scrolls inside it. */
function hidden() {
  if (document.documentElement.scrollHeight > innerHeight + 1) return 0; // the page itself scrolls: all of it is looked at
  let most = 0;
  for (const el of document.querySelectorAll('body, body *')) {
    const more = el.scrollHeight - el.clientHeight;
    if (more > most && el.clientWidth * el.clientHeight > innerWidth * innerHeight * 0.4 && /auto|scroll/.test(getComputedStyle(el).overflowY)) most = more;
  }
  return most;
}

/** One version of the screen: { shot, faults, notes }. `firstShot` is the promise of the first one, for the other theme to compare. */
async function look(browser, view, { url, session, before, wait }, firstShot) {
  const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, colorScheme: view.dark ? 'dark' : 'light', locale: view.locale, hasTouch: view.width < 600, storageState: session, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    // What the screen is still waiting for; a connection that stays open on purpose is not that.
    const asking = new Set();
    const errors = [];
    let ready = true;
    page.on('request', (r) => /^(document|script|stylesheet|fetch|xhr)$/.test(r.resourceType()) && asking.add(r));
    for (const end of ['requestfinished', 'requestfailed']) page.on(end, (r) => asking.delete(r));
    page.on('response', (r) => /event-stream|ndjson/.test(r.headers()['content-type'] ?? '') && asking.delete(r.request()));
    page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
    // Nothing here should leave this machine as a page: a link or a redirect outside stops.
    await context.route((u) => /^https?:$/.test(u.protocol) && !isLocal(u), (route) => (route.request().isNavigationRequest() ? route.abort() : route.fallback()));
    const response = await page.goto(url, { waitUntil: 'load', timeout: 60_000 }).catch((e) => {
      throw new Stop(`${url} does not open: ${e.message.split('\n')[0]}`);
    });
    if (response?.status() >= 400) throw new Stop(`${url} answers ${response.status()}`);
    const notes = [];
    if (view.large) {
      const size = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())).reduce((s, e) => s + parseFloat(getComputedStyle(e).fontSize), 0));
      ready = await settle(page, wait, asking);
      const normal = await size();
      await page.addStyleTag({ content: 'html{font-size:200%!important}' });
      if (normal && (await size()) < normal * 1.1) notes.push('noGrow');
    }
    if (!ready) await page.waitForTimeout(wait);
    else ready = await settle(page, wait, asking);
    if (!ready) notes.push('loading');
    if (before) await before(page);
    if (view.longer) await page.evaluate(lengthen);
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(done))));

    // A list that scrolls inside a fixed frame would only show its first part.
    const more = await page.evaluate(hidden);
    if (more) {
      await page.setViewportSize({ width: view.width, height: Math.min(TALLEST, view.height + more) });
      await page.waitForTimeout(200);
      if (view.height + more > TALLEST) notes.push('long');
    }

    const take = async () => {
      const height = await page.evaluate((t) => Math.min(t, Math.max(innerHeight, document.documentElement.scrollHeight)), TALLEST);
      return page.screenshot({ fullPage: true, animations: 'disabled', caret: 'initial', clip: { x: 0, y: 0, width: view.width, height } });
    };
    let shot = await take();
    if (view.dark) {
      // Many apps change theme with a class or an attribute that the person chooses, and some are dark to begin with.
      const plain = await firstShot;
      const turn = async (to, from) => {
        await page.evaluate(([on, off]) => {
          document.documentElement.classList.remove(off);
          document.documentElement.classList.add(on);
          document.documentElement.dataset.theme = on;
        }, [to, from]);
        await page.waitForTimeout(300);
        shot = await take();
        return !shot.equals(plain);
      };
      if (plain && shot.equals(plain) && !(await turn('dark', 'light'))) {
        if (await turn('light', 'dark')) view = { ...view, id: 'light' };
        else notes.push('oneTheme');
      }
    }
    const found = await page.evaluate(inspect, TALLEST);
    await page.addStyleTag({ content: NO_TEXT });
    const [full, bare] = [decodePng(shot), decodePng(await take())];

    const faults = new Map(); // key -> fault; the same key in another version is the same thing to fix
    const add = (key, fault) => {
      const known = faults.get(key);
      if (!known) return faults.set(key, { ...fault, key, count: 1, boxes: [fault.box] });
      known.count++;
      known.px = Math.max(known.px ?? 0, fault.px ?? 0);
      if (fault.limit) known.limit = Math.max(known.limit, fault.limit);
      if (known.boxes.length < 20) known.boxes.push(fault.box);
    };
    // What goes past the edge usually has one cause, so it is one thing to fix.
    for (const f of found.out) add(`out ${found.out[0].at}`, { kind: 'out', ...f });
    for (const f of found.cut) add(`cut ${f.at}`, { kind: 'cut', ...f });
    let unsure = 0;
    for (const t of found.texts) {
      const m = legibility(t, full, bare);
      if (m?.unsure) unsure++;
      else if (m && m.ratio < t.limit) add(`contrast ${t.colour.map((v) => Math.round(v * 20)).join()} ${m.behind}`, { kind: 'contrast', text: t.text, at: t.at, box: t.box, ratio: m.ratio, limit: t.limit });
    }
    if (found.height > TALLEST) notes.push('long');
    if (!found.texts.length) notes.push('blank');
    return { ...view, shot, size: [full.width, full.height], faults: [...faults.values()], notes, unsure, texts: found.texts.length, landed: found.url, errors };
  } finally {
    await context.close();
  }
}

/** Looks at a screen in every version and joins what fails: { views, faults: [{ kind, text, at, in: [version] }] }. */
export async function views({ app, url, session, before, locale, wait = 800 }) {
  if (!URL.canParse(url) || !isLocal(url)) throw new Stop(`${url} is not a local test instance, such as http://localhost:5173/orders`);
  let playwright;
  try {
    playwright = loadPlaywright(app);
  } catch (e) {
    throw new Stop(e.message);
  }
  const phone = { width: 390, height: 844 };
  const list = [
    { id: 'phone', ...phone },
    { id: 'dark', ...phone, dark: true },
    { id: 'large', ...phone, large: true },
    { id: 'narrow', width: 320, height: 640 },
    locale ? { id: 'locale', ...phone, locale } : { id: 'longer', ...phone, longer: true },
    { id: 'desktop', width: 1280, height: 800 },
  ];
  const browser = await playwright.chromium.launch();
  try {
    const how = { url, session, before, wait };
    const first = look(browser, list[0], how);
    const light = first.then((v) => v.shot, () => null);
    const done = await Promise.all([first, ...list.slice(1).map((v) => look(browser, v, how, light))]);
    if (done.every((v) => !v.texts)) throw new Stop(`${url} shows no text, so there is nothing to check${done[0].errors.length ? `. The page failed: ${done[0].errors[0]}` : done[0].notes.includes('loading') ? ': it is still empty after waiting. Is the app ready, and is the address right?' : ''}`);
    const faults = new Map();
    for (const v of done) {
      for (const f of v.faults) {
        const known = faults.get(f.key) ?? { ...f, count: 0, in: [] };
        known.count = Math.max(known.count, f.count);
        if (f.px) known.px = Math.max(known.px, f.px);
        if (f.limit) known.limit = Math.max(known.limit, f.limit); // large text needs less, and it is the same colour to change
        known.in.push(v.id);
        faults.set(f.key, known);
      }
    }
    const order = ['out', 'cut', 'contrast'];
    return { views: done, faults: [...faults.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.in.length - a.in.length || b.count - a.count) };
  } finally {
    await browser.close();
  }
}

const STYLE = `
.fix{padding:0;list-style:none;margin-top:20px;display:grid;gap:10px}
.fix li{display:grid;grid-template-columns:2rem minmax(0,1fr);gap:4px}
.n{color:var(--ground);background:var(--alert);font-size:.85rem;font-weight:600;line-height:1.5;min-width:1.6em;padding:0 .4em;text-align:center;justify-self:start;align-self:start;margin-top:.15em;text-decoration:none;display:inline-block}
.views{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:36px 28px;margin-top:40px}
figure{display:grid;grid-template-rows:auto 1fr;gap:10px;min-width:0;align-content:start}
.wide{grid-column:span 2}
figcaption h2{margin:0;font-size:1.05rem}figcaption p{font-size:.95rem}figcaption .n{margin:0 4px 0 0}
.good{color:var(--good)}
.screen{overflow:auto;outline:1px solid var(--line);align-self:start;scrollbar-width:thin}
.in{position:relative}.in img{display:block;width:100%}
.at{position:absolute;box-shadow:0 0 0 2px var(--alert),0 0 0 3px var(--ground)}
.at b{position:absolute;right:100%;top:-2px;margin-right:2px;margin-top:0}
.at.left b{right:auto;left:0;top:auto;bottom:100%;margin:0 0 2px}
.limits{margin-top:44px}
@media(max-width:640px){.wide{grid-column:auto}}
@media(forced-colors:active){.at{outline:2px solid LinkText}.n{border:1px solid}}`;

/** The page a person reads: what to fix first, then every version with it marked. */
export function page({ views: list, faults }, { lang, url, locale }) {
  const t = TEXT[lang];
  const title = (v) => (v.id === 'locale' ? t.versions.locale(locale) : t.versions[v.id]);
  const label = (v) => `<h2>${escapeHtml(title(v))}</h2>`;
  const digits = (n, d) => new Intl.NumberFormat(lang, { maximumFractionDigits: 1, minimumFractionDigits: d }).format(n);
  const say = (f) => t[f.kind]({ ...f, ...(f.ratio && { ratio: digits(Math.floor(f.ratio * 10) / 10, 1), limit: digits(f.limit, 0) }) });
  const number = new Map(faults.map((f, i) => [f.key, i + 1]));
  const figure = (v) => {
    const own = v.faults.filter((f) => number.has(f.key)).sort((a, b) => number.get(a.key) - number.get(b.key));
    const [w, h] = v.size;
    const marks = own.flatMap((f) => f.boxes.map(([x, y, bw, bh], i) => `<span class="at${x / w < 0.12 ? ' left' : ''}"${i ? '' : ` id="${v.id}-${number.get(f.key)}"`} style="left:${(x / w) * 100}%;top:${(y / h) * 100}%;width:${(Math.min(bw, w - x) / w) * 100}%;height:${(bh / h) * 100}%"><b class="n">${number.get(f.key)}</b></span>`));
    const notes = [...v.notes.map((n) => t[n]), ...(v.unsure ? [t.unsure(v.unsure)] : [])];
    return `<figure${v.width > 600 ? ' class="wide"' : ''}><figcaption>${label(v)}<p>${own.length ? `${t.fails}${own.map((f) => `<a class="n" href="#${v.id}-${number.get(f.key)}">${number.get(f.key)}</a>`).join('')}` : v.texts ? `<span class="good">${t.ok}</span>` : ''}</p>${notes.map((n) => `<p class="soft">${n}</p>`).join('')}</figcaption>
<div class="screen" tabindex="0" role="group" aria-label="${escapeHtml(title(v))}" style="aspect-ratio:${v.width}/${Math.min(h, v.height)}"><div class="in"><img alt="${escapeHtml(title(v))}" src="data:image/png;base64,${v.shot.toString('base64')}">${marks.join('')}</div></div></figure>`;
  };
  return shell({
    lang, title: t.title, style: STYLE,
    body: `<h1>${t.title}</h1>
<p>${t.summary(list.length, faults.length)}</p>
<p class="soft"><code>${escapeHtml(url)}</code></p>${list[0].landed === new URL(url).pathname ? '' : `\n<p><strong>${escapeHtml(t.landed(list[0].landed))}</strong></p>`}
${faults.length ? `<ol class="fix">${faults.map((f, i) => `<li><span class="n">${i + 1}</span><div>${escapeHtml(say(f))}.<br><span class="soft">${f.in.length === list.length ? t.all : t.where + escapeHtml(new Intl.ListFormat(lang).format(f.in.map((id) => title({ id }))))}. <code>${escapeHtml(f.at)}</code></span></div></li>`).join('\n')}</ol>` : ''}
<div class="views">${list.map(figure).join('\n')}</div>
<p class="soft limits">${t.limits}</p>`,
  });
}

/** What the manifest says, in the words dis-reply reads. */
export function verdicts({ views: list, faults }, url) {
  const of = (kinds, only = () => true) => faults.filter((f) => kinds.includes(f.kind) && f.in.some(only));
  const at = list[0].landed === new URL(url).pathname ? '' : `; seen on ${list[0].landed}, where the app went`;
  const blank = list.filter((v) => !v.texts).map((v) => v.id);
  const loading = list.some((v) => v.notes.includes('loading')) ? '; it had not finished loading' : '';
  const say = (some, fine) => (some.length ? `fails: ${some.map((f) => `${f.kind} "${f.text}" ${f.at} (${f.in.join(', ')})${f.ratio ? ` ${f.ratio.toFixed(2)}:1` : ''}`).join('; ')}` : blank.length ? `unverified: no text to check in ${blank.join(', ')}` : fine) + loading + at;
  const unsure = list.reduce((n, v) => n + v.unsure, 0);
  return {
    contrast: say(of(['contrast']), `text passes in ${list.length} versions${unsure ? `; ${unsure} over images not measured` : ''}`),
    scaling: say(of(['out', 'cut'], (id) => ['large', 'narrow'].includes(id)), list.some((v) => v.notes.includes('noGrow')) ? 'nothing is cut, but the text does not grow with the browser font size' : 'nothing is cut at 200% text or 320 px'),
    expansion: say(of(['out', 'cut'], (id) => ['longer', 'locale'].includes(id)), 'nothing is cut with longer texts'),
  };
}

async function main() {
  const o = options({ values: ['url', 'session', 'before', 'locale', 'wait'] });
  if (!o.url) throw new Stop('--url says which screen to look at');
  const wait = Number(o.wait ?? 800);
  if (!(wait >= 0)) throw new Stop('--wait is milliseconds, such as --wait 1500');
  for (const k of ['session', 'before']) if (o[k] && !fs.existsSync(o[k])) throw new Stop(`there is no file at ${norm(o[k])}`);
  if (o.locale) {
    try {
      Intl.getCanonicalLocales(o.locale);
    } catch {
      throw new Stop(`${o.locale} is not a language code, such as de-DE`);
    }
  }
  const before = o.before && (await import(pathToFileURL(path.resolve(o.before)))).default;
  if (o.before && typeof before !== 'function') throw new Stop(`${norm(o.before)} does not export a function as default`);
  const captured = new Date().toISOString();
  const result = await views({ app: o.app, url: o.url, session: o.session, before, locale: o.locale, wait });
  const dir = evidence(o.app, o.out);
  const id = stamp();
  const html = path.join(dir, `views-${id}.html`);
  fs.writeFileSync(html, page(result, o));
  const manifest = path.join(dir, `dis-capture-${id}.json`);
  const v = verdicts(result, o.url);
  fs.writeFileSync(manifest, JSON.stringify({ tool: 'dis-capture', mode: 'views', url: o.url, captured_at: captured, files: [html], page: html, verdicts: v }, null, 2));
  console.log(`page: ${norm(html)}\nmanifest: ${norm(manifest)}`);
  const landed = result.views[0].landed;
  if (landed !== new URL(o.url).pathname) console.log(`note: the app went to ${landed}; to enter signed in, pass --session`);
  for (const e of new Set(result.views.flatMap((w) => w.errors))) console.log(`note: the page had an error: ${e}`);
  for (const w of result.views) for (const n of w.notes) console.log(`note (${w.id}): ${TEXT.en[n]}`);
  for (const [k, text] of Object.entries(v)) console.log(`${k}: ${text}`);
  const elsewhere = result.faults.filter((f) => f.kind !== 'contrast' && !f.in.some((x) => ['large', 'narrow', 'longer', 'locale'].includes(x)));
  for (const f of elsewhere) console.log(`${f.kind}: "${f.text}" ${f.at} (${f.in.join(', ')})`);
  if (!o.out && fs.existsSync(path.join(o.app, '.design-intelligence'))) prune(o.app);
  return result.faults.length ? 1 : 0;
}

if (import.meta.main) await command('dis-views', USAGE, main);
