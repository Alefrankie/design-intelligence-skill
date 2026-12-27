#!/usr/bin/env node
// dis-people: the simulated people an app has not satisfied yet (simulation.md). Each one is a script that repeats
// their visit. They stay only while something stops or annoys them: once happy they are removed, and someone new,
// with another goal, takes their place. An app where everyone is happy keeps no files.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { findApp } from './dis-lint.mjs';
import { isLocal, simulation } from './dis-persona.mjs';

const USAGE = `Usage: node dis-people.mjs [--app <folder>] [command]

  (nothing)                      who is waiting for a fix, and why
  visit [name...] --base <url>   repeat their visit, from zero, on the local test instance
  happy <name>                   they reached their goal and nothing annoys them: remove them

  --app <folder>                 the app (default: the current folder)

A person is <app>/.design-intelligence/people/<name>.mjs:

  export default {
    who: 'Pedro, 34, cooks at night, always in a hurry',
    goal: 'Post a recipe with its photo',
    left: 'The photo was gone when he went back',   // what stopped or annoyed them
    device: 'Pixel 7',                              // and largeText, slow, locale… as in dis-persona.mjs
    async visit(p) {                                // throws when the goal cannot be reached
      await p.go('/');
      await p.page.getByRole('link', { name: 'Post' }).click();
      await p.snap('form');
      return { taps: 4 };                           // numbers where less is better
    },
  };

Exit code: 0 done, 1 someone could not reach their goal, 2 the command could not run.`;

const norm = (p) => p.replace(/\\/g, '/');
class Stop extends Error {}
const read = (f, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return fallback;
  }
};

const folder = (app) => path.join(app, '.design-intelligence', 'people');
/** The names of the people an app has not satisfied yet. */
export function waiting(app) {
  const dir = folder(app);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort() : [];
}

/** Everything about one person: their script, what they measured and where their screenshots go. */
function person(app, name) {
  if (!waiting(app).includes(name)) throw new Stop(`${name} is not waiting in ${norm(app)}`);
  const script = path.join(folder(app), `${name}.mjs`);
  const id = createHash('sha1').update(norm(script).toLowerCase()).digest('hex').slice(0, 10);
  return { name, script, record: path.join(folder(app), `${name}.json`), shots: path.join(os.tmpdir(), `dis-people-${id}`) };
}
async function load({ name, script }) {
  let p;
  try {
    p = (await import(pathToFileURL(script))).default;
  } catch (e) {
    throw new Stop(`${norm(script)} cannot be read: ${e.message}`);
  }
  for (const key of ['who', 'goal', 'left']) if (typeof p?.[key] !== 'string' || !p[key]) throw new Stop(`${name} needs "${key}" as text in ${norm(script)}`);
  if (typeof p.visit !== 'function') throw new Stop(`${name} needs a visit(p) function in ${norm(script)}`);
  return p;
}

/** Each measure next to the first visit's: "taps 6 → 4 (better)". */
export function compare(first, now) {
  return Object.entries(now).map(([k, v]) => {
    const before = first?.[k];
    if (typeof before !== 'number' || typeof v !== 'number') return `${k} ${v}`;
    return `${k} ${before} → ${v}${v === before ? '' : v < before ? ' (better)' : ' (worse)'}`;
  });
}

async function list(app) {
  const names = waiting(app);
  if (!names.length) return console.log('Nobody is waiting for a fix.');
  for (const name of names) {
    const who = person(app, name);
    let p;
    try {
      p = await load(who);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      console.log(`${name}  is waiting, but not readable\n  ${e.message}\n`); // one broken script must not hide the rest
      process.exitCode = 2;
      continue;
    }
    const last = read(who.record, null);
    console.log(`${name}  ${p.who}\n  wants    ${p.goal}\n  annoyed  ${p.left}\n  visits   ${last ? `${last.visits}, the last one ${last.reached ? 'reached the goal' : `failed: ${last.why}`}` : 'none saved yet'}\n`);
  }
}

/** Whether the test instance is running: a visit to an app that is off says nothing about the person. */
function answers(base) {
  if (!/^https?:$/.test(URL.parse(base)?.protocol)) throw new Stop(`${base} is not an address, such as http://localhost:5173`);
  if (!isLocal(base)) return true; // refused later, with its reason
  const { hostname, port, protocol } = new URL(base);
  return new Promise((done) => {
    const socket = net.connect({ host: hostname.endsWith('.localhost') ? 'localhost' : hostname.replace(/^\[|\]$/g, ''), port: Number(port) || (protocol === 'https:' ? 443 : 80), timeout: 5000 });
    const end = (ok) => () => (socket.destroy(), done(ok));
    socket.on('connect', end(true)).on('error', end(false)).on('timeout', end(false));
  });
}

async function visit(app, names, base) {
  if (!base) throw new Stop(`visit needs --base, the address of the local test instance`);
  const chosen = names.length ? names : waiting(app);
  if (!chosen.length) return console.log('Nobody is waiting for a fix.');
  const people = [];
  for (const name of new Set(chosen)) {
    const who = person(app, name);
    people.push({ who, p: await load(who) });
  }
  if (!(await answers(base))) throw new Stop(`nothing answers at ${base}: start the test instance and repeat the visit. This one does not count`);
  // One at a time: they share the test instance, and what one does could spoil another's visit.
  for (const { who, p } of people) {
    fs.rmSync(who.shots, { recursive: true, force: true }); // from zero: no session, no old screenshots
    const { who: _, goal, left, visit: steps, ...options } = p;
    let sim;
    try {
      sim = simulation({ app, base, dir: who.shots });
    } catch (e) {
      throw new Stop(e.message);
    }
    let me;
    try {
      me = await sim.persona(who.name, options);
    } catch (e) {
      fs.rmSync(who.shots, { recursive: true, force: true });
      throw new Stop(`${who.name} could not open a browser: ${e.message.trim()}`);
    }
    const before = read(who.record, null);
    let measures = {};
    let why = null;
    try {
      measures = (await steps(me)) ?? {};
    } catch (e) {
      why = e.message.split('\n')[0];
      await me.snap('stopped').catch(() => {}); // the page may be gone
    }
    const problems = await me.done();
    const record = { visits: (before?.visits ?? 0) + 1, reached: !why, ...(why && { why }), first: before?.first ?? (why ? null : measures) };
    fs.writeFileSync(who.record, JSON.stringify(record, null, 2) + '\n');
    console.log(`${who.name}  ${goal}\n  ${why ? `did not reach the goal: ${why}` : 'reached the goal'}`);
    for (const line of compare(before?.first, measures)) console.log(`  ${line}`);
    for (const problem of problems) console.log(`  problem: ${problem}`);
    console.log(`  annoyed before by: ${left}\n  screenshots: ${norm(sim.shots)}\n`);
    if (why) process.exitCode = 1;
  }
  console.log('Look at the screenshots. Whoever is satisfied: dis-people.mjs happy <name>. Whoever is not: update "left", fix it and repeat the visit.');
}

function happy(app, names) {
  if (names.length !== 1) throw new Stop('happy needs one name');
  const who = person(app, names[0]);
  const last = read(who.record, null);
  if (!last?.reached) throw new Stop(`${who.name} ${last ? 'did not reach their goal in the last visit' : 'has not repeated their visit'}: fix it and run visit ${who.name} first`);
  if (fs.statSync(who.script).mtimeMs > fs.statSync(who.record).mtimeMs) throw new Stop(`the visit of ${who.name} changed after they last made it: run visit ${who.name} again`);
  for (const f of [who.script, who.record, who.shots]) fs.rmSync(f, { recursive: true, force: true });
  if (!fs.readdirSync(folder(app)).length) fs.rmdirSync(folder(app));
  console.log(`${who.name} is happy and has been removed. Now someone new takes their place, with another goal.`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) return console.log(USAGE);
  const value = (flag) => {
    const i = args.indexOf(flag);
    if (i < 0) return null;
    const v = args[i + 1];
    if (!v || v.startsWith('-')) throw new Stop(`${flag} needs a value`);
    args.splice(i, 2);
    return v;
  };
  const given = value('--app');
  const app = path.resolve(given ?? findApp(path.resolve('any-file')) ?? '.');
  const base = value('--base');
  if (!fs.statSync(app, { throwIfNoEntry: false })?.isDirectory()) throw new Stop(`there is no folder at ${norm(app)}`);
  const unknown = args.find((a) => a.startsWith('-'));
  if (unknown) throw new Stop(`unknown option ${unknown}\n\n${USAGE}`);
  const [command, ...names] = args;
  if (!command) return list(app);
  if (command === 'visit') return visit(app, names, base);
  if (command === 'happy') return happy(app, names);
  throw new Stop(`unknown command ${command}\n\n${USAGE}`);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`dis-people: ${e instanceof Stop ? e.message : e.stack}`);
    process.exitCode = 2;
  });
}
