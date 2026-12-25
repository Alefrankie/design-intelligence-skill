// Tells what changed on a screen from what only moved. When something grows, everything below it moves, and a plain
// pixel comparison calls all of it different. Here each vertical strip of the new screen is matched, row by row, with
// the rows of the old one, like a text comparison does with lines. Used by dis-compare.

const STRIP = 64; // px: narrow enough for a sidebar and its content to move apart
const SWITCH = 6; // rows a move must explain before it is believed
const ROUNDING = 3; // px between two distances that are one move
const OFFSETS = 6; // the different moves considered on one screen

/** What each row of a strip looks like: { hash, ground, plain }. `plain` rows, empty or equal to the one above, say nothing about where they came from. */
function readRows({ data, channels, width, height }, x0, x1) {
  const hash = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    let h = 0x811c9dc5;
    const start = (y * width + x0) * channels;
    const end = start + (x1 - x0) * channels;
    // Transparency is not part of what is compared.
    if (channels >= 3) for (let i = start; i < end; i += channels) h = Math.imul(h ^ (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)), 0x01000193);
    else for (let i = start; i < end; i += channels) h = Math.imul(h ^ data[i], 0x01000193);
    hash[y] = h;
  }
  const count = new Map();
  for (const h of hash) count.set(h, (count.get(h) ?? 0) + 1);
  const ground = [...count].reduce((p, q) => (q[1] > p[1] ? q : p))[0]; // the row seen most: the empty page
  return { hash, ground, plain: hash.map((h, y) => (h === ground || h === hash[y - 1] ? 1 : 0)) };
}

function sameStrip(a, b, x0, x1) {
  if (a.channels !== b.channels) return false;
  const step = b.width * b.channels;
  for (let from = x0 * b.channels, to = x1 * b.channels, y = 0; y < b.height; y++, from += step, to += step) {
    if (a.data.compare(b.data, from, to, from, to)) return false;
  }
  return true;
}

/** The distances rows may have moved in any strip, the most common first. No movement is always one of them. */
function candidates(strips, extra) {
  const votes = new Map();
  for (const { a, b } of strips) {
    const at = new Map();
    for (let y = 0; y < a.hash.length; y++) if (!a.plain[y]) at.set(a.hash[y], at.has(a.hash[y]) ? -1 : y);
    for (let y = 0; y < b.hash.length; y++) {
      const from = b.plain[y] ? undefined : at.get(b.hash[y]);
      if (from >= 0 && from !== y) votes.set(y - from, (votes.get(y - from) ?? 0) + 1);
    }
  }
  const common = [...votes].sort((p, q) => q[1] - p[1]).filter(([, n], _, [top]) => n >= Math.max(SWITCH, top[1] / 20)).map(([d]) => d); // a few rows alike are a coincidence
  return [...new Set([0, ...common.slice(0, OFFSETS), ...(extra ? [extra] : [])])];
}

/**
 * For each row of `b`, how far it moved from its row of `a`: as few moves as explain the most rows. `usual` is the
 * distance most strips agree on for each row, which a strip with little on it needs less proof to follow.
 */
function follow({ a, b }, offsets, usual) {
  const n = offsets.length;
  const rows = b.hash.length;
  const from = new Uint8Array(rows * n);
  let cost = new Float64Array(n);
  let next = new Float64Array(n);
  for (let y = 0; y < rows; y++) {
    let best = 0;
    for (let k = 1; k < n; k++) if (cost[k] < cost[best]) best = k;
    const still = a.hash[y] === b.hash[y];
    const odd = usual?.[y] != null && !b.plain[y]; // among equal explanations, the one the rest of the screen gives
    for (let k = 0; k < n; k++) {
      const toll = usual?.[y] === offsets[k] ? 0.5 : SWITCH;
      const moved = y > 0 && cost[best] + toll < cost[k];
      from[y * n + k] = moved ? best : k;
      const row = y - offsets[k];
      const equal = row >= 0 && row < a.hash.length && a.hash[row] === b.hash[y];
      // An empty row looks like any other: it proves little of a move, and speaks little against one.
      next[k] = (moved ? cost[best] + toll : cost[k]) + (!equal ? 1 : still || !b.plain[y] ? 0 : 0.25) + (odd && offsets[k] !== usual[y] ? 0.2 : 0);
    }
    [cost, next] = [next, cost];
  }
  let k = 0;
  for (let i = 1; i < n; i++) if (cost[i] < cost[k]) k = i;
  const moved = new Int32Array(rows);
  for (let y = rows - 1; y >= 0; y--) {
    moved[y] = offsets[k];
    k = from[y * n + k];
  }
  return moved;
}

/**
 * Matches two decoded images of the same width. Calls `changed(x, y, row)` for each pixel of `b` that is new, or where
 * something of `a` is gone, with the row of `a` it is compared with, and returns what only moved: [{ zone: [x, y, w, h], by, about }], `by` positive
 * downwards and `about` when it is rounded.
 */
export function align(a, b, different, changed) {
  const strips = [];
  for (let x0 = 0; x0 < b.width; x0 += STRIP) {
    const x1 = Math.min(b.width, x0 + STRIP);
    if (a.height !== b.height || !sameStrip(a, b, x0, x1)) strips.push({ x0, x1, a: readRows(a, x0, x1), b: readRows(b, x0, x1) });
  }
  const offsets = candidates(strips, b.height - a.height);
  const first = strips.map((strip) => follow(strip, offsets));
  // A strip whose rows are all different knows better than one that repeats the same line or word.
  const weight = strips.map(({ b: { hash, plain } }) => 1 + new Set(hash.filter((_, y) => !plain[y])).size);
  const usual = Array.from({ length: b.height }, (_, y) => {
    const votes = new Map();
    strips.forEach((strip, i) => {
      const row = y - first[i][y];
      if (!strip.b.plain[y] && strip.a.hash[row] === strip.b.hash[y]) votes.set(first[i][y], (votes.get(first[i][y]) ?? 0) + weight[i]);
    });
    return votes.size ? [...votes].reduce((p, q) => (q[1] > p[1] ? q : p))[0] : null;
  });
  const proof = Array.from({ length: b.height }, () => null); // for each row that moved, [x0, x1] of where it shows
  for (const strip of strips) {
    const { x0, x1 } = strip;
    const by = follow(strip, offsets, usual);
    const kept = new Uint8Array(a.height); // rows of `a` that are still on screen
    const now = new Int32Array(a.height).fill(-1); // and where
    for (let y = 0; y < b.height; y++) {
      const row = y - by[y];
      if (row < 0 || row >= a.height || strip.a.hash[row] !== strip.b.hash[y]) continue;
      kept[row] = 1;
      now[row] = y;
      if (!by[y] || strip.b.plain[y] || by[y] !== usual[y]) continue;
      proof[y] = [Math.min(proof[y]?.[0] ?? x0, x0), Math.max(proof[y]?.[1] ?? x1, x1)];
    }
    const seen = new Uint8Array(a.height);
    for (let y = 0; y < b.height; y++) {
      const row = y - by[y];
      const inside = row >= 0 && row < a.height;
      if (inside) seen[row] = 1;
      if (inside && strip.a.hash[row] === strip.b.hash[y]) continue;
      // Room left by something that moved, or more empty page: nothing new to see there.
      if (strip.b.hash[y] === strip.b.ground && (!inside || kept[row])) continue;
      for (let x = x0; x < x1; x++) if (inside ? different(x, row, y) : true) changed(x, y, inside ? row : y);
    }
    // What was on the old screen and is nowhere on the new one, marked after what came before it.
    for (let row = 0, shift = 0; row < a.height; row++) {
      if (now[row] >= 0) shift = now[row] - row;
      if (seen[row] || kept[row] || strip.a.hash[row] === strip.a.ground) continue;
      const y = Math.max(0, Math.min(b.height - 1, row + shift));
      for (let x = x0; x < x1; x++) changed(x, y, row);
    }
  }
  return runs(usual, proof);
}

/** The rows that moved together, as areas. A handful in the middle of others is a coincidence. */
function runs(usual, proof) {
  let list = [];
  proof.forEach((x, y) => {
    if (!x) return;
    const last = list.at(-1);
    if (last?.by === usual[y]) Object.assign(last, { x0: Math.min(last.x0, x[0]), x1: Math.max(last.x1, x[1]), y1: y, rows: last.rows + 1 });
    else list.push({ by: usual[y], x0: x[0], x1: x[1], y0: y, y1: y, rows: 1 });
  });
  list = list.filter(({ rows }) => rows >= SWITCH);
  const out = [];
  for (const run of list) {
    const last = out.at(-1);
    // Fractions of a pixel round differently from one line to the next: it is the same move, by about so much.
    if (last && Math.abs(last.by - run.by) <= ROUNDING) {
      last.rowsBy.set(run.by, (last.rowsBy.get(run.by) ?? 0) + run.rows);
      Object.assign(last, { x0: Math.min(last.x0, run.x0), x1: Math.max(last.x1, run.x1), y1: run.y1 });
    } else out.push({ ...run, rowsBy: new Map([[run.by, run.rows]]) });
  }
  return out.map(({ rowsBy, x0, x1, y0, y1 }) => {
    const [[by]] = [...rowsBy].sort((p, q) => q[1] - p[1]);
    return { zone: [x0, y0, x1 - x0, y1 - y0 + 1], by, about: rowsBy.size > 1 };
  });
}
