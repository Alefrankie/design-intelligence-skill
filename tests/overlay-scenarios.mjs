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
  assert.equal(await page.evaluate(() => document.querySelectorAll(':popover-open').length), 0, 'every popup is closed');
  console.log('PASS  popups open one at a time, the cut ones are reported and triggers out of view are left for later');
} finally {
  await browser.close();
}
