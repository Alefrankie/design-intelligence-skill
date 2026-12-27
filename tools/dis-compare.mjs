// Before and after of a change: compares two captures of the same screen, frames what changed and says what changed
// outside the areas that were meant to. Works with dis-capture manifests and with any PNG (a Playwright screenshot,
// for example), so it runs on every platform. Command: node dis-capture.mjs compare <before> <after>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { align } from './dis-align.mjs';
import { decodePng } from './dis-capture.mjs';

const CELL = 8; // px of the grid that groups changed pixels
const REACH = 2; // cells: changes closer than this are one area
const SPECK = 4; // px: fewer than this in an area is rendering noise
const HAIRLINE = 3; // px: thinner than this beside something that moved is the seam of the move
const DIFFERENT = 24; // sum of the channel differences, the same limit the frame analysis uses

/**
 * What changed between two decoded images of the same width: { share, zones: [[x, y, w, h]], moved }, largest zone first.
 * `rows` is where each zone starts in the old image.
 * `moved` is what looks the same somewhere above or below, [{ zone, by }], and `hairlines` how many thin lines it left.
 */
export function changedZones(a, b) {
  const { width, height } = b;
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const cells = Array.from({ length: cols * rows }, () => null); // [pixels, x0, y0, x1, y1, first row in the old image] of the change in each cell
  const [greenA, blueA] = a.channels >= 3 ? [1, 2] : [0, 0];
  const [greenB, blueB] = b.channels >= 3 ? [1, 2] : [0, 0];
  let changed = 0;
  const different = (x, rowA, rowB) => {
    const [i, j] = [(rowA * width + x) * a.channels, (rowB * width + x) * b.channels];
    return Math.abs(a.data[i] - b.data[j]) + Math.abs(a.data[i + greenA] - b.data[j + greenB]) + Math.abs(a.data[i + blueA] - b.data[j + blueB]) > DIFFERENT;
  };
  const moved = align(a, b, different, (x, y, row) => {
    changed++;
    const at = Math.floor(y / CELL) * cols + Math.floor(x / CELL);
    const c = cells[at];
    if (!c) cells[at] = [1, x, y, x, y, row];
    else {
      c[0]++;
      if (x < c[1]) c[1] = x;
      if (x > c[3]) c[3] = x;
      if (y < c[2]) c[2] = y;
      if (y > c[4]) c[4] = y;
      if (row < c[5]) c[5] = row;
    }
  });
  const seen = new Uint8Array(cells.length);
  const zones = [];
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start] || seen[start]) continue;
    seen[start] = 1;
    const queue = [start];
    let [pixels, x0, y0, x1, y1, row0] = [0, width, height, 0, 0, Infinity];
    while (queue.length) {
      const at = queue.pop();
      const c = cells[at];
      pixels += c[0];
      [x0, y0, x1, y1] = [Math.min(x0, c[1]), Math.min(y0, c[2]), Math.max(x1, c[3]), Math.max(y1, c[4])];
      row0 = Math.min(row0, c[5]);
      const [col, row] = [at % cols, Math.floor(at / cols)];
      for (let r = Math.max(0, row - REACH); r <= Math.min(rows - 1, row + REACH); r++) {
        for (let k = Math.max(0, col - REACH); k <= Math.min(cols - 1, col + REACH); k++) {
          const next = r * cols + k;
          if (cells[next] && !seen[next]) {
            seen[next] = 1;
            queue.push(next);
          }
        }
      }
    }
    if (pixels >= SPECK) zones.push([x0, y0, x1 - x0 + 1, y1 - y0 + 1, row0]);
  }
  const { zones: all, hairlines } = seams(joined(zones), moved);
  return { share: changed / (width * height), zones: all.map((z) => z.slice(0, 4)), rows: all.map((z) => z[4]), moved, hairlines };
}

/** Where things moved by different distances, thin lines are left between them: they are counted, not framed. */
function seams(zones, moved) {
  const thin = ([, , w, h]) => moved.length > 0 && Math.min(w, h) <= HAIRLINE;
  return { zones: zones.filter((z) => !thin(z)).sort((p, q) => q[2] * q[3] - p[2] * p[3]), hairlines: zones.filter(thin).length };
}

/** Zones whose frames would cross or sit inside one another are one area for whoever looks at them. */
function joined(zones, room = CELL) {
  const out = [];
  for (let zone of zones) {
    for (let i = 0; i < out.length; i++) {
      const [x, y, w, h] = out[i];
      const [X, Y, W, H] = zone;
      const row = w * h > W * H ? out[i][4] : zone[4];
      if (X > x + w + room || x > X + W + room || Y > y + h + room || y > Y + H + room) continue;
      const [left, top] = [Math.min(x, X), Math.min(y, Y)];
      zone = [left, top, Math.max(x + w, X + W) - left, Math.max(y + h, Y + H) - top, row];
      out.splice(i, 1);
      i = -1; // now larger, it may reach one it did not before
    }
    out.push(zone);
  }
  return out;
}

/** Whether a zone lies inside one of the areas that were meant to change, give or take a few pixels. */
const inside = ([x, y, w, h], areas, slack = 4) => areas.some(([ax, ay, aw, ah]) => x >= ax - slack && y >= ay - slack && x + w <= ax + aw + slack && y + h <= ay + ah + slack);

let crcTable;
function crc32(buf) {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encodes RGB pixels as a PNG. */
export function encodePng({ width, height, data }) {
  const chunk = (kind, body) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(kind, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, body.length + 8)), body.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Both images side by side, before on the left, with a frame around each zone of the second. */
function sideBySide(a, b, zones, expected) {
  const gap = 16;
  const width = a.width + gap + b.width;
  const height = Math.max(a.height, b.height);
  const data = Buffer.alloc(width * height * 3, 0x66);
  const put = (x, y, rgb) => {
    if (x >= 0 && y >= 0 && x < width && y < height) data.set(rgb, (y * width + x) * 3);
  };
  for (const [img, left] of [[a, 0], [b, a.width + gap]]) {
    const [g, bl] = img.channels >= 3 ? [1, 2] : [0, 0];
    for (let y = 0; y < img.height; y++) {
      for (let x = 0, i = y * img.width * img.channels, o = (y * width + left) * 3; x < img.width; x++, i += img.channels, o += 3) {
        data[o] = img.data[i];
        data[o + 1] = img.data[i + g];
        data[o + 2] = img.data[i + bl];
      }
    }
  }
  for (const zone of zones) {
    const [x, y, w, h] = [zone[0] + a.width + gap, zone[1], zone[2], zone[3]];
    const rgb = expected(zone) ? [37, 99, 235] : [220, 38, 38];
    for (let t = 3; t < 6; t++) {
      for (let k = -t; k < w + t; k++) [y - t, y + h - 1 + t].forEach((row) => put(x + k, row, rgb));
      for (let k = -t; k < h + t; k++) [x - t, x + w - 1 + t].forEach((col) => put(col, y + k, rgb));
    }
  }
  return encodePng({ width, height, data });
}

const TEXT = {
  en: {
    title: 'Before and after', before: 'Before', after: 'After', area: 'Area {n}', unexpected: 'not expected',
    none: 'Nothing changed on screen.', onlyMoved: 'Nothing changed, but part of the screen moved.',
    moved: 'What a dashed line surrounds is the same as before, only {list}.', lower: '{about}{n} px lower', higher: '{about}{n} px higher', about: 'about ',
    hairlines: { one: 'The move also left {n} thin line, not framed.', other: 'The move also left {n} thin lines, not framed.' },
    changed: { one: '{share} of the screen changed, in {n} area.', other: '{share} of the screen changed, in {n} areas.' },
    outside: { one: '{n} area changed outside what was meant to change.', other: '{n} areas changed outside what was meant to change.' },
    contained: 'Nothing changed outside what was meant to change.',
    rest: { one: '{n} smaller area is only framed above.', other: '{n} smaller areas are only framed above.' },
  },
  es: {
    title: 'Antes y después', before: 'Antes', after: 'Después', area: 'Zona {n}', unexpected: 'no prevista',
    none: 'No cambió nada en la pantalla.', onlyMoved: 'No cambió nada, pero parte de la pantalla se movió.',
    moved: 'Lo que rodea una línea discontinua es igual que antes, solo que {list}.', lower: '{about}{n} px más abajo', higher: '{about}{n} px más arriba', about: 'unos ',
    hairlines: { one: 'El movimiento dejó además {n} línea fina, sin enmarcar.', other: 'El movimiento dejó además {n} líneas finas, sin enmarcar.' },
    changed: { one: 'Cambió el {share} de la pantalla, en {n} zona.', other: 'Cambió el {share} de la pantalla, en {n} zonas.' },
    outside: { one: '{n} zona cambió fuera de lo previsto.', other: '{n} zonas cambiaron fuera de lo previsto.' },
    contained: 'No cambió nada fuera de lo previsto.',
    rest: { one: '{n} zona más pequeña solo aparece enmarcada arriba.', other: '{n} zonas más pequeñas solo aparecen enmarcadas arriba.' },
  },
};

/** The page a person reads: both screens, then each area at its real size. Each image is embedded once. */
function page({ before, after, size: [width, height], heightBefore, zones, rowOf, moved, hairlines, expected, share, lang, checked }) {
  const t = TEXT[lang];
  const say = (entry, n, more = {}) => {
    const text = typeof entry === 'string' ? entry : entry[new Intl.PluralRules(lang).select(n)] ?? entry.other;
    return Object.entries({ n: new Intl.NumberFormat(lang).format(n), ...more }).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
  };
  const percent = new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: share < 0.01 ? 2 : 0 }).format(Math.max(share, 0.0001));
  const surprises = zones.filter((z) => !expected(z)).length;
  // The line goes around what moved, not over its last row.
  const outside = ([x, y, w, h], room = 8) => {
    const [x0, y0] = [Math.max(0, x - room), Math.max(0, y - room)];
    return [x0, y0, Math.min(width, x + w + room) - x0, Math.min(height, y + h + room) - y0];
  };
  const distance = ({ by, about }) => say(by > 0 ? t.lower : t.higher, Math.abs(by), { about: about ? t.about : '' });
  const shown = zones.slice(0, 6);
  // The number goes beside its frame, on the side with room, or inside a frame as wide as the screen.
  const side = ([x, , w]) => (x / width >= 0.06 ? '' : (x + w) / width <= 0.9 ? ' at-left' : ' within');
  const frame = (zone, i) => {
    const [x, y, w, h] = zone;
    const look = `class="frame${expected(zone) ? '' : ' unexpected'}${side(zone)}" style="left:${(x / width) * 100}%;top:${(y / height) * 100}%;width:${(w / width) * 100}%;height:${(h / height) * 100}%"`;
    return i < shown.length ? `<a href="#area-${i + 1}" aria-label="${say(t.area, i + 1)}${expected(zone) ? '' : `, ${t.unexpected}`}" ${look}><b>${i + 1}</b></a>` : `<span ${look}><b>${i + 1}</b></span>`;
  };
  // Each area with enough around it to tell where it is.
  const tallest = Math.max(height, heightBefore);
  const around = (from, length, all, least) => {
    const size = Math.min(all, Math.max(length + 64, least));
    return [Math.round(Math.max(0, Math.min(all - size, from + length / 2 - size / 2))), size];
  };
  const crop = (name, label, [x, y, w, h]) => {
    const [[left, cw], [top, ch]] = [around(x, w, width, 280), around(y, h, tallest, 120)];
    const own = name === 'before' ? heightBefore : height;
    return `<figure><figcaption>${label}</figcaption><div class="crop" role="img" aria-label="${label}" style="background-image:var(--${name});aspect-ratio:${cw}/${ch};max-width:${cw}px;background-size:${(width / cw) * 100}% auto;background-position:${width > cw ? (left / (width - cw)) * 100 : 0}% ${own === ch ? 0 : (top / (own - ch)) * 100}%"></div></figure>`;
  };
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title}</title>
<style>
:root{
  color-scheme:light dark;
  --text:light-dark(#1b1b1a,#f0efec);--soft:light-dark(#5c5a55,#b3b0a8);--ground:light-dark(#ffffff,#191918);--line:light-dark(#dcdad3,#3d3c39);
  --mark:light-dark(#1d4ed8,#93b4ff);--alert:light-dark(#b3261e,#ffb4ab);
  --before:url(data:image/png;base64,${before.toString('base64')});
  --after:url(data:image/png;base64,${after.toString('base64')});
}
*{box-sizing:border-box}
body{margin:0;padding:24px 16px 48px;font:1rem/1.55 system-ui,sans-serif;color:var(--text);background:var(--ground)}
main{max-width:1600px;margin:0 auto;display:grid;gap:32px}
header,section{display:grid;gap:12px;min-width:0}
h1,h2,p,figure{margin:0}h1{font-size:1.8rem;line-height:1.2}h2{font-size:1.05rem}
p{max-width:70ch}.alert{color:var(--alert);font-weight:600}
.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,30rem),1fr));gap:20px;align-items:start}
figure{display:grid;gap:6px;min-width:0}figcaption,.soft{color:var(--soft)}
.areas{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,34rem),1fr));gap:32px 40px}
.areas .wide{grid-column:1/-1}.areas section{align-content:start;scroll-margin-top:16px}
.areas section:not(.wide) .pair{grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))}
section:target h2{text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:4px}
.screen{position:relative;max-width:${width}px;width:100%;outline:1px solid var(--line)}
.shot{background-size:100% 100%}
.crop{width:100%;background-repeat:no-repeat;outline:1px solid var(--line)}
.frame{position:absolute;color:inherit;box-shadow:0 0 0 2px var(--ground),0 0 0 4px var(--mark)}
.frame.unexpected{box-shadow:0 0 0 2px var(--ground),0 0 0 4px var(--alert)}
.frame b{position:absolute;right:calc(100% + 4px);top:-4px;min-width:1.5em;padding:0 .4em;text-align:center;font-size:.8rem;line-height:1.5;color:var(--ground);background:var(--mark)}
.frame.unexpected b{background:var(--alert)}
.frame.at-left b{right:auto;left:calc(100% + 4px)}
.frame.within b{right:auto;left:0;top:0}
.moved b{position:absolute;right:0;bottom:0;padding:0 .5em;font-size:.8rem;font-weight:500;line-height:1.6;color:var(--text);background:var(--ground)}
.moved.below b{top:100%;bottom:auto;margin-top:2px}
.moved{position:absolute;outline:2px dashed var(--mark);outline-offset:-1px;box-shadow:0 0 0 1px var(--ground)}
a.frame:focus-visible{outline:3px solid var(--text);outline-offset:6px}
@media (forced-colors:active){.frame{outline:2px solid LinkText;outline-offset:2px}.shot,.crop{forced-color-adjust:none}}
@media (max-width:40rem){.frame b,.moved b{font-size:.7rem}}
@media print{section{break-inside:avoid}.shot,.crop,.frame b{print-color-adjust:exact}}
</style>
</head>
<body>
<main>
<header>
  <h1>${t.title}</h1>
  <p>${zones.length ? say(t.changed, zones.length, { share: percent }) : moved.length ? t.onlyMoved : t.none}</p>${moved.length ? `\n  <p>${say(t.moved, 0, { list: new Intl.ListFormat(lang).format(moved.map(distance)) })}</p>` : ''}${hairlines ? `\n  <p class="soft">${say(t.hairlines, hairlines)}</p>` : ''}${checked && zones.length ? `\n  <p${surprises ? ' class="alert"' : ''}>${surprises ? say(t.outside, surprises) : t.contained}</p>` : ''}
</header>
<div class="pair">
  <figure><figcaption>${t.before}</figcaption><div class="screen"><div class="shot" role="img" aria-label="${t.before}" style="aspect-ratio:${width}/${heightBefore};background-image:var(--before)"></div></div></figure>
  <figure><figcaption>${t.after}</figcaption><div class="screen"><div class="shot" role="img" aria-label="${t.after}" style="aspect-ratio:${width}/${height};background-image:var(--after)"></div>${moved.map((m) => { const [x, y, w, h] = outside(m.zone); return `<span class="moved${y + h < height * 0.94 ? ' below' : ''}" style="left:${(x / width) * 100}%;top:${(y / height) * 100}%;width:${(w / width) * 100}%;height:${(h / height) * 100}%"><b>${distance(m)}</b></span>`; }).join('')}${zones.map(frame).join('')}</div></figure>
</div>
<div class="areas">
${shown.map((z, i) => `<section id="area-${i + 1}"${z[2] > 420 ? ' class="wide"' : ''}>
  <h2>${say(t.area, i + 1)}${expected(z) ? '' : `, <span class="alert">${t.unexpected}</span>`}</h2>
  <div class="pair">${crop('before', t.before, [z[0], rowOf(z), z[2], z[3]])}${crop('after', t.after, z)}</div>
</section>`).join('\n')}
</div>${zones.length > shown.length ? `\n<p>${say(t.rest, zones.length - shown.length)}</p>` : ''}
</main>
</body>
</html>
`;
}

/** The image of a capture: the PNG itself, or the last one a dis-capture manifest lists. */
function source(ref) {
  if (!fs.existsSync(ref)) throw new Error(`there is no file at ${ref}`);
  let [file, captured, window] = [path.resolve(ref), fs.statSync(ref).mtime.toISOString(), null];
  if (/\.json$/i.test(ref)) {
    const m = JSON.parse(fs.readFileSync(ref, 'utf8'));
    if (m.tool !== 'dis-capture' || !m.files?.length) throw new Error(`${ref} is not a dis-capture manifest`);
    [file, captured, window] = [m.files.at(-1), m.captured_at, m.window ?? null];
    if (!fs.existsSync(file)) throw new Error(`${ref} lists ${file}, which no longer exists`);
  }
  const png = fs.readFileSync(file);
  if (png.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${file} is not a PNG image, so it cannot be compared`);
  return { file, captured, window, png, image: decodePng(png) };
}

/**
 * Compares two captures and writes the page, the side-by-side image and the manifest to `out`.
 * expect: areas [x, y, w, h] that were meant to change; without any, nothing is judged as unexpected.
 */
export function compare({ before, after, out, expect = [], lang = 'en' }) {
  const a = source(before);
  const b = source(after);
  if (a.image.width !== b.image.width) throw new Error(`the captures have different widths (${a.image.width} and ${b.image.width} px): capture the same screen at the same width`);
  const { share, zones: found, rows, moved, hairlines } = changedZones(a.image, b.image);
  const expected = (zone) => !expect.length || inside(zone, expect);
  const zones = [...found.filter((z) => !expected(z)), ...found.filter(expected)]; // surprises first
  const surprises = zones.filter((z) => !expected(z));
  fs.mkdirSync(out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const image = path.join(out, `compare-${stamp}.png`);
  const html = path.join(out, `compare-${stamp}.html`);
  fs.writeFileSync(image, sideBySide(a.image, b.image, zones, expected));
  fs.writeFileSync(html, page({ before: a.png, after: b.png, size: [b.image.width, b.image.height], heightBefore: a.image.height, zones, rowOf: (z) => rows[found.indexOf(z)], moved, hairlines, expected, share, lang: TEXT[lang] ? lang : 'en', checked: expect.length > 0 }));
  const list = (some) => some.slice(0, 12).map((z) => z.join(',')).join('  ') + (some.length > 12 ? `  and ${some.length - 12} more` : '');
  const verdicts = { change: zones.length ? `${(Math.max(share, 0.0001) * 100).toFixed(share < 0.01 ? 2 : 0)}% of the screen in ${zones.length} area(s): ${list(zones)}` : moved.length ? 'none, but part of the screen moved' : 'none: both captures show the same' };
  if (moved.length) verdicts.moved = moved.map(({ zone, by, about }) => `${zone.join(',')} is the same, ${about ? 'about ' : ''}${Math.abs(by)} px ${by > 0 ? 'lower' : 'higher'}`).join('  ') + (hairlines ? `  and ${hairlines} thin line(s) left by the move` : '');
  if (expect.length) verdicts.outside = surprises.length ? `${surprises.length} area(s) changed outside what was expected: ${list(surprises)}` : 'nothing changed outside what was expected';
  // The evidence is as recent as the capture of the result, not as this comparison.
  return { tool: 'dis-capture', mode: 'compare', window: b.window, captured_at: b.captured, before: a.file, after: b.file, files: [image], page: html, verdicts };
}
