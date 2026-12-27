// Runs dis-overlay-check in a real browser against popups with known behaviour. DIS has no dependencies, so it uses the
// Playwright of any app that has it: node tests/overlay-scenarios.mjs --app path/to/app
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const at = process.argv.indexOf('--app');
if (at < 0) {
  console.log('Usage: node tests/overlay-scenarios.mjs --app <a folder with @playwright/test installed>');
  process.exit(2);
}
const { chromium } = createRequire(path.join(path.resolve(process.argv[at + 1]), 'package.json'))('@playwright/test');
const popup = (id, style) => `<button aria-haspopup="menu" popovertarget="${id}">${id}</button><div id="${id}" popover role="menu" style="margin:0;width:160px;height:120px;${style}">x</div>`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 600, height: 400 } });
  await page.setContent(`${popup('first', 'inset:60px auto auto 20px')}${popup('second', 'inset:60px auto auto 20px')}${popup('cut', 'inset:60px auto auto 520px')}
    <button aria-haspopup="dialog" onclick="box.hidden=!box.hidden">panel</button><div id="box" role="dialog" hidden style="position:fixed;left:20px;top:200px;width:100px;height:100px">x</div>
    <div style="position:absolute;left:300px;top:200px;width:120px;height:140px;overflow:hidden"><button aria-haspopup="menu" onclick="side.hidden=!side.hidden">side</button><div id="side" role="menu" hidden style="position:absolute;left:0;top:30px;width:160px;height:80px">x</div></div>
    <div style="height:2000px"></div>${popup('below', 'inset:60px auto auto 20px')}`);
  await page.addScriptTag({ path: path.join(import.meta.dirname, '..', 'tools', 'dis-overlay-check.js') });
  const found = await page.evaluate(() => window.disOverlayCheck({ settle: 40 }));
  const result = Object.fromEntries(found.map((r) => [r.trigger, r.ok]));
  assert.deepEqual(result, { first: true, second: true, cut: false, panel: true, side: false }, JSON.stringify(found));
  // A popup that fades out slowly, with a backdrop over the page: the next one waits for it.
  await page.setContent(`<style>[data-fade]{position:fixed;transition:opacity .3s}.closing{opacity:0}</style>${['one', 'two'].map((id) => `<button aria-haspopup="menu" onclick="${id}.hidden=false;${id}back.hidden=false">${id}</button>
    <div id="${id}back" data-fade hidden style="inset:0;z-index:5;background:#0004"></div><div id="${id}" data-fade role="menu" hidden style="left:20px;top:60px;width:160px;height:120px;z-index:4">x</div>`).join('')}
    <style>#one,#two{z-index:6!important}#oneback{z-index:7!important}#one{z-index:8!important}</style>`);
  await page.evaluate(() => addEventListener('keydown', () => { for (const e of document.querySelectorAll('[data-fade]:not([hidden])')) { e.classList.add('closing'); setTimeout(() => { e.hidden = true; e.classList.remove('closing'); }, 300); } }));
  await page.addScriptTag({ path: path.join(import.meta.dirname, '..', 'tools', 'dis-overlay-check.js') });
  const faded = await page.evaluate(() => window.disOverlayCheck());
  assert.deepEqual(faded.map((r) => [r.trigger, r.ok]), [['one', true], ['two', true]], JSON.stringify(faded));
  assert.equal(await page.evaluate(() => document.querySelectorAll(':popover-open').length), 0, 'every popup is closed');
  // Buttons without a popup are not reported as broken, and every kind of popup is found, announced or native.
  await page.setContent(`<button aria-haspopup="false">plain</button><button aria-haspopup="menu" aria-disabled="true">off</button><div role="grid" style="width:50px;height:20px">table</div>
    ${['alertdialog', 'grid', 'tree'].map((role) => `<button aria-haspopup="${role === 'alertdialog' ? 'dialog' : role}" onclick="${role}Box.hidden=!${role}Box.hidden">${role}</button><div id="${role}Box" role="${role}" hidden style="position:fixed;left:20px;top:120px;width:100px;height:80px">x</div>`).join('')}
    <button popovertarget="native">native</button><div id="native" popover style="margin:0;inset:100px auto auto 550px;width:200px;height:80px">x<button popovertarget="native" popovertargetaction="hide">close</button></div>`);
  await page.addScriptTag({ path: path.join(import.meta.dirname, '..', 'tools', 'dis-overlay-check.js') });
  const kinds = await page.evaluate(() => window.disOverlayCheck({ settle: 40 }));
  assert.deepEqual(kinds.map((r) => [r.trigger, r.ok]), [['alertdialog', true], ['grid', true], ['tree', true], ['native', false]], JSON.stringify(kinds));
  console.log('PASS  popups open one at a time, the cut ones are reported and triggers out of view are left for later');
} finally {
  await browser.close();
}
