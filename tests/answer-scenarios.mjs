// node tests/answer-scenarios.mjs --app <an app with Playwright>
// Answers the palette and the options in a real browser: with the keyboard, coming back later, and without what a page may lack.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadPlaywright } from '../tools/dis-persona.mjs';

const app = process.argv[process.argv.indexOf('--app') + 1];
if (!process.argv.includes('--app') || !app) {
  console.error('Usage: node tests/answer-scenarios.mjs --app <an app with Playwright>');
  process.exit(2);
}
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dis-answer-'));
const write = (rel, text) => (fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }), fs.writeFileSync(path.join(dir, rel), text));
const run = (tool, ...args) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', `${tool}.mjs`), ...args, '--app', dir, '--out', path.join(dir, 'out'), '--lang', 'es'], { encoding: 'utf8' });
  return r.stdout.match(/^page: (.+)$/m)?.[1] ?? assert.fail(r.stdout + r.stderr);
};
write('src/app.css', ':root { --accent: #2f5d46; }\n.a { color: #686b61; }\n.b { color: #6b6e64; }\n.c { color: #686b61; } .c2 { color: #686b61; } .c3 { color: #686b61; }\n.d { background: #fbfaf7; } .d2 { background: #fbfaf7; } .d3 { background: #fbfaf7; } .d4 { background: #fbfaf7; }\n.e { background: #fdeeec; }\n.f { border-color: #2f5d46; outline-color: #2f5d46; color: #2f5d46; }\n');
write('o.json', JSON.stringify({ question: '¿Dónde va el <aviso>?', recommend: 'B', why: 'No hay que leer.', options: [{ title: 'Arriba', good: 'Se ve.', bad: 'Empuja.', html: '<p>1</p>' }, { title: 'En la "lista"', good: 'En su sitio.', bad: 'Discreto.', html: '<p>2</p>' }] }));
const browser = await loadPlaywright(app).chromium.launch();
try {
  const palette = run('dis-palette');
  const plan = path.basename(palette).replace('.html', '.json');
  const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  let page = await context.newPage();
  context.setDefaultTimeout(5000);
  const errors = [];
  context.on('weberror', (e) => errors.push(e.error().message));
  await page.goto(pathToFileURL(palette).href);
  const copy = () => page.getByRole('button', { name: /^Copia/ });
  assert.ok(await copy().isDisabled(), 'there is nothing to copy yet');
  // With the keyboard: the first group, its name and a colour apart.
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.type), 'button', 'the colours come first, as on the page');
  await page.getByLabel('Conservar el grupo 1').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Tinta fría');
  assert.equal(await page.locator('#note-1').textContent(), 'Quedará como --tinta-fria');
  await page.getByRole('button', { name: /#6b6e64/ }).click();
  await page.getByLabel('Nombre del grupo 2').fill('tinta-fria');
  assert.match(await page.locator('#note-2').textContent(), /El grupo 1 ya tiene ese nombre/);
  assert.ok(await copy().isDisabled(), 'an answer that could not be applied is not copied');
  await page.getByLabel('Nombre del grupo 2').fill('');
  assert.equal(await page.getByLabel('Nombre del grupo 3').count(), 0, 'a colour the app already has keeps its name');
  await page.getByLabel('Conservar el grupo 3').check();
  await copy().click();
  await page.getByRole('button', { name: 'Copiada', exact: true }).waitFor();
  const said = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(said, new RegExp(`^Conserva estos grupos de ${plan}: 1 como --tinta-fria \\(aparte: 1b\\); 2 como --background-1; 3 como --accent\\. Deja los demás como están\\.$`));
  // The next day.
  await page.close();
  page = await context.newPage();
  await page.goto(pathToFileURL(palette).href);
  assert.equal(await page.locator('#answer').inputValue(), said);
  assert.equal(await copy().textContent(), 'Copiar respuesta');
  await page.getByLabel('Conservar el grupo 1').uncheck();
  assert.doesNotMatch(await page.locator('#answer').inputValue(), /Tinta/);
  console.log('PASS  the palette is answered with the keyboard, remembers it and copies names a stylesheet accepts');

  const options = run('dis-options', path.join(dir, 'o.json'));
  await page.goto(pathToFileURL(options).href);
  await page.getByLabel(/¿Qué cambiarías/).fill('pero más pequeño');
  assert.match(await page.getByRole('status').textContent(), /No has elegido ninguna/);
  await page.getByRole('img', { name: /^B\./ }).click();
  assert.equal(await page.locator('#answer').inputValue(), 'Sobre «¿Dónde va el <aviso>?»: elijo la B, «En la "lista"». pero más pequeño');
  await page.getByRole('radio', { name: /^B/ }).press('ArrowUp');
  assert.match(await page.locator('#answer').inputValue(), /elijo la A, «Arriba»/);
  assert.deepEqual(errors, []);
  console.log('PASS  an option is chosen from its drawing or with the arrows, with what the person would change');

  // A window without memory or clipboard, and one without scripts.
  const bare = await browser.newContext();
  await bare.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('denied'); } });
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => false;
  });
  page = await bare.newPage();
  await page.goto(pathToFileURL(palette).href);
  assert.match(await page.locator('#how').textContent(), /no puede recordar/);
  await page.getByLabel('Conservar el grupo 1').check();
  await copy().click();
  await page.getByRole('status').getByText(/está seleccionada/).waitFor();
  assert.equal(await page.evaluate(() => { const a = document.querySelector('#answer'); return a.selectionEnd - a.selectionStart === a.value.length; }), true);
  page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await page.goto(pathToFileURL(palette).href);
  assert.match(await page.locator('#how').textContent(), /^Di qué números conservar/);
  assert.equal(await page.locator('input, button, textarea').count(), 0);
  console.log('PASS  without memory, clipboard or scripts the page says so and can still be answered');
} finally {
  await browser.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
