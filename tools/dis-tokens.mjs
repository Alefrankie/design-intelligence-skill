// The design tokens an app defines in its stylesheets, and which of them is closest to a literal value.
// Used by dis-lint, to say which token to use, and by dis-init, to describe an app. Suggestions only: two tokens may
// share a value and mean different things, so every match is offered and the choice stays with whoever edits.
import fs from 'node:fs';
import path from 'node:path';
import { plainCss, textOf, walkOnce } from './dis-lint.mjs';

const SCOPE = /(^|[\s,(])(:root|:host|html|body|@theme|\.dark|\.light|\[data-(?:theme|mode)[^\]]*\]|\[data-color-scheme[^\]]*\])/i;
const DARK = /\.dark\b|\bdark\b(?=[^{]*\{)/i;

/** The tokens one stylesheet defines for every screen: [{ name, value, dark }], one entry per theme. */
export function tokensIn(file) {
  const raw = fs.existsSync(file) ? textOf(file) : '';
  const out = [];
  if (!raw.includes('--')) return out;
  const css = plainCss(raw, !/\.css$/i.test(file));
  const scopes = []; // the open blocks: { global, dark }
  let start = 0;
  for (const m of css.matchAll(/[{};]/g)) {
    const text = css.slice(start, m.index);
    start = m.index + 1;
    if (m[0] === '{') {
      scopes.push({ global: SCOPE.test(text), dark: DARK.test(raw.slice(start - 1 - text.length, start)) });
      continue;
    }
    // `--tw-*` are Tailwind's own switches: an app may set one, but it is not a token to use.
    const token = text.match(/^\s*(--(?!tw-)[\w-]+)\s*:([\s\S]+)$/);
    if (token && scopes.some((x) => x.global)) out.push({ name: token[1], value: raw.slice(m.index - token[2].length, m.index).replace(/\/\*[\s\S]*?\*\//g, '').trim(), dark: scopes.some((x) => x.dark) });
    if (m[0] === '}') scopes.pop();
  }
  return out;
}

/** Every token of an app: Map of name -> [{ value, dark }]. */
export function cssTokens(app, cfg) {
  const files = new Set([path.join(app, cfg.globalsCss), ...walkOnce(path.join(app, cfg.src)).filter((f) => /\.(css|scss|less)$/i.test(f))]);
  const tokens = new Map();
  for (const { name, value, dark } of [...files].flatMap(tokensIn)) tokens.set(name, [...(tokens.get(name) ?? []), { value, dark }]);
  return tokens;
}

/** Splits the arguments of a function at its top-level commas. */
function args(text) {
  const out = [''];
  let depth = 0;
  for (const c of text) {
    if (c === ',' && !depth) out.push('');
    else {
      if (c === '(') depth++;
      if (c === ')') depth--;
      out[out.length - 1] += c;
    }
  }
  return out.map((a) => a.trim());
}

/** The final values of a token, [{ value, dark }]: follows var() and takes both sides of light-dark(). */
function resolve({ value, dark }, tokens, depth = 0) {
  if (depth > 8) return [];
  const ref = value.match(/^var\(\s*(--[\w-]+)\s*(?:,[\s\S]*)?\)$/);
  if (ref) return (tokens.get(ref[1]) ?? []).flatMap((v) => resolve({ value: v.value, dark: dark || v.dark }, tokens, depth + 1));
  const pair = value.match(/^light-dark\(([\s\S]*)\)$/i);
  if (pair) return args(pair[1]).flatMap((v, i) => resolve({ value: v, dark: dark || i === 1 }, tokens, depth + 1));
  return [{ value, dark }];
}

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const number = (s, whole = 1) => (s.endsWith('%') ? (parseFloat(s) / 100) * whole : parseFloat(s));
const degrees = (s) => parseFloat(s) * (s.endsWith('turn') ? 360 : s.endsWith('rad') ? 180 / Math.PI : 1);

/** A CSS colour as [L, a, b, alpha] in OKLab, where equal distances look equally different; null when it is not one. */
export function parseColour(text) {
  const s = String(text).trim().toLowerCase();
  const hex = s.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/)?.[1];
  if (hex) {
    const full = hex.length < 6 ? [...hex].map((c) => c + c).join('') : hex;
    const [r, g, b, a = 255] = full.match(/../g).map((h) => parseInt(h, 16));
    return fromRgb(r / 255, g / 255, b / 255, a / 255);
  }
  const m = s.match(/^(rgba?|hsla?|oklch|oklab)\(([^()]*)\)$/);
  if (!m) return null;
  const p = m[2].split(/[\s,/]+/).filter(Boolean);
  if (p.length < 3 || p.length > 4 || p.some((x) => !/^[-+]?[\d.]+(?:%|deg|turn|rad)?$/.test(x))) return null;
  const alpha = p[3] ? number(p[3]) : 1;
  if (m[1].startsWith('rgb')) return fromRgb(...p.slice(0, 3).map((x) => number(x, 255) / 255), alpha);
  if (m[1] === 'oklab') return [number(p[0]), number(p[1], 0.4), number(p[2], 0.4), alpha];
  if (m[1] === 'oklch') {
    const [c, h] = [number(p[1], 0.4), (degrees(p[2]) * Math.PI) / 180];
    return [number(p[0]), c * Math.cos(h), c * Math.sin(h), alpha];
  }
  const [h, sat, light] = [((degrees(p[0]) % 360) + 360) % 360, parseFloat(p[1]) / 100, parseFloat(p[2]) / 100];
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return light - sat * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return fromRgb(f(0), f(8), f(4), alpha);
}

function fromRgb(r, g, b, alpha) {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s, alpha];
}

/** A colour of parseColour as people write it, #rrggbb, or #rrggbbaa when it lets something through. */
export function hexOf([L, a, b, alpha = 1]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  const byte = (v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${rgb.map((c) => byte(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).join('')}${alpha < 1 ? byte(alpha) : ''}`;
}

const px = (s) => {
  const m = String(s).trim().match(/^(\d*\.?\d+)(px|rem)$/);
  return m && Number(m[1]) * (m[2] === 'rem' ? 16 : 1);
};
const ms = (s) => {
  const m = String(s).trim().match(/^(\d*\.?\d+)(ms|s)$/);
  return m && Number(m[1]) * (m[2] === 's' ? 1000 : 1);
};

// How each kind of value is read and compared. `same` and `close` are limits of the distance; `named` keeps a length
// token to its own purpose: a radius is never offered as a margin.
const KINDS = {
  hex: { read: parseColour, distance: (a, b) => (Math.abs(a[3] - b[3]) > 0.02 ? Infinity : Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])), same: 0.004, close: 0.04 },
  spacing: { read: px, distance: (a, b) => Math.abs(a - b), same: 0, close: 2, named: /space|spacing|gap/i },
  radius: { read: px, distance: (a, b) => Math.abs(a - b), same: 0, close: 2, named: /radius|rounded/i },
  motion: { read: ms, distance: (a, b) => Math.abs(a - b), same: 0, close: 50 },
};

/** Tokens by kind: { hex: [{ name, value, dark }], spacing: […], radius: […], motion: […] }, every theme's value included. */
export function tokensByKind(tokens) {
  const out = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []]));
  for (const [name, values] of tokens) {
    for (const { value, dark } of values.flatMap((v) => resolve(v, tokens))) {
      for (const [kind, { read, named }] of Object.entries(KINDS)) {
        const v = named && !named.test(name) ? null : read(value);
        if (v != null) out[kind].push({ name, value: v, dark });
      }
    }
  }
  return out;
}

/** A function that says which token to use for a literal: " → var(--accent), same value", or "" without tokens. */
export function suggester(tokens) {
  const byKind = tokensByKind(tokens);
  const known = new Map();
  return (kind, literal) => {
    const key = `${kind} ${literal}`;
    if (!known.has(key)) known.set(key, suggest(kind, literal, byKind[kind] ?? []));
    return known.get(key);
  };
}

function suggest(kind, literal, tokens) {
  const { read, distance, same, close } = KINDS[kind];
  const value = read(literal);
  if (value == null || !tokens.length) return '';
  const best = new Map(); // a token with a value per theme counts once, by its closest
  for (const { name, value: v, dark } of tokens) {
    const d = distance(value, v);
    const known = best.get(name);
    if (d <= close && (!known || d < known.d || (d === known.d && known.dark))) best.set(name, { name, d, dark });
  }
  const ranked = [...best.values()].sort((a, b) => a.d - b.d || a.dark - b.dark);
  if (!ranked.length) return ' → no token is close';
  const exact = ranked[0].d <= same;
  // Tokens as close as the first one: they look the same here, and only their meaning tells them apart.
  const equal = ranked.filter(({ d }) => (exact ? d <= same : d === ranked[0].d)).map(({ name, dark }) => `var(${name})${dark ? ' in the dark theme' : ''}`);
  const names = equal.slice(0, 3).join(' or ') + (equal.length > 3 ? ` or ${equal.length - 3} more` : '');
  return ` → ${names}, ${exact ? 'same value' : 'the closest'}${equal.length > 1 ? '; choose by meaning' : ''}`;
}
