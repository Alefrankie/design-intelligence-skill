/**
 * Browser helpers for a user simulation (simulation.md): one persona is one
 * browser with its own device, language and session. Uses the Playwright of
 * the app under test, so DIS keeps no dependencies.
 *
 *   import { simulation } from '~/.agents/skills/design-intelligence-skill/tools/dis-persona.mjs';
 *   const { persona, sheet } = simulation({ app: 'path/to/app', base: 'http://localhost:5199', dir: 'path/to/temp' });
 *   const p = await persona('marta', { device: 'Pixel 7', locale: 'es-ES' });
 *   await p.go('/'); await p.snap('first-screen'); console.log(await p.measure('article img'));
 *   await p.done();
 *   await sheet('marta', ['marta-01-first-screen']);
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/** Whether an address is this machine. A simulation signs up, posts and deletes: never on a live site. */
export function isLocal(base) {
	const { hostname } = new URL(base);
	return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127(?:\.\d+){3}$/.test(hostname);
}

function loadPlaywright(app) {
	const require = createRequire(path.join(path.resolve(app), 'package.json'));
	for (const name of ['@playwright/test', 'playwright', 'playwright-core']) {
		try {
			return require(name);
		} catch (error) {
			if (error.code !== 'MODULE_NOT_FOUND') throw error;
		}
	}
	throw new Error(`Playwright is not installed in ${app}. Install it there, or drive the app with another browser tool.`);
}

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * app: folder whose Playwright is used. base: address of the test instance.
 * dir: temporary folder for sessions and screenshots. browser: launch options,
 * such as { channel: 'chrome' } to use the installed Chrome.
 */
export function simulation({ app, base, dir, browser: launch = {} }) {
	if (!isLocal(base)) throw new Error(`${base} is not a local test instance: a simulation never runs against a live site.`);
	const { chromium, devices } = loadPlaywright(app);
	const shots = path.join(dir, 'shots');
	fs.mkdirSync(shots, { recursive: true });

	/**
	 * Opens the app as one person. Their session is kept between runs, so the
	 * next script can be their second day. `device` is a Playwright device name,
	 * or null for a 1440 × 900 desktop; any other option goes to the browser context.
	 */
	async function persona(name, { device = 'Pixel 7', settle = 800, ...options } = {}) {
		if (device && !devices[device]) throw new Error(`Unknown device: ${device}`);
		const state = path.join(dir, `session-${name}.json`);
		const { defaultBrowserType: _, ...profile } = device ? devices[device] : { viewport: { width: 1440, height: 900 } };
		const browser = await chromium.launch(launch);
		const context = await browser.newContext({ ...profile, baseURL: base, storageState: fs.existsSync(state) ? state : undefined, ...options });
		context.setDefaultTimeout(10_000);
		const page = await context.newPage();
		const problems = new Set();
		page.on('pageerror', (error) => problems.add(`error: ${error.message}`));
		page.on('response', (response) => response.status() >= 400 && problems.add(`${response.status()} ${response.url()}`));
		let taken = 0;
		return {
			page,
			context,
			/** Opens an address this person could know, and lets the screen settle. */
			async go(url) {
				await page.goto(url, { waitUntil: 'load' });
				await page.waitForTimeout(settle);
			},
			/** Screenshot shots/<name>-NN-<label>.png; returns its name for `sheet`. */
			async snap(label, { fullPage = false } = {}) {
				const file = `${name}-${String(++taken).padStart(2, '0')}-${label}`;
				await page.waitForTimeout(300);
				await page.screenshot({ path: path.join(shots, `${file}.png`), fullPage });
				return file;
			},
			/** The words on screen, in one line. */
			text: async (selector = 'body') => (await page.locator(selector).first().innerText()).replace(/\n+/g, ' | '),
			/** Doubles the text size on the current page, as a reader with 200% text has it. */
			largeText: () => page.addStyleTag({ content: 'html{font-size:200%!important}' }),
			/**
			 * What the person feels, in numbers: page length in screens, controls in view, sideways
			 * overflow and, for the first match of `selector`, how far down it is and how much of it shows.
			 */
			measure: (selector = null) =>
				page.evaluate((wanted) => {
					const inView = (box) => box.width > 1 && box.height > 1 && box.top < innerHeight && box.bottom > 0;
					const target = wanted ? document.querySelector(wanted)?.getBoundingClientRect() : null;
					return {
						url: location.pathname + location.search,
						screens: +(document.documentElement.scrollHeight / innerHeight).toFixed(1),
						controlsInView: [...document.querySelectorAll('a,button,input,textarea,select,[role=button]')].filter((e) => inView(e.getBoundingClientRect())).length,
						overflowsSideways: document.documentElement.scrollWidth > innerWidth,
						target: target && {
							screensDown: +((target.top + scrollY) / innerHeight).toFixed(1),
							visiblePx: Math.max(0, Math.round(Math.min(target.bottom, innerHeight) - Math.max(target.top, 0))),
							heightPx: Math.round(target.height)
						}
					};
				}, selector),
			/** Saves the session, closes the browser and returns the errors seen on the way. */
			async done() {
				await context.storageState({ path: state });
				await browser.close();
				return [...problems];
			}
		};
	}

	/** Joins screenshots side by side in shots/<out>.png, to read a whole visit in one look. */
	async function sheet(out, files, width = 380) {
		const browser = await chromium.launch(launch);
		const page = await browser.newPage({ viewport: { width: files.length * (width + 12), height: 400 } });
		const figures = files.map((file) => {
			const image = fs.readFileSync(path.join(shots, `${file}.png`)).toString('base64');
			return `<figure><figcaption>${escapeHtml(file)}</figcaption><img src="data:image/png;base64,${image}" width="${width}"></figure>`;
		});
		await page.setContent(
			`<style>body{margin:0;display:flex;gap:12px;align-items:flex-start;background:#666;color:#fff;font:14px sans-serif}figure{margin:0}</style>${figures.join('')}`
		);
		const target = path.join(shots, `${out}.png`);
		await page.screenshot({ path: target, fullPage: true });
		await browser.close();
		return target;
	}

	return { persona, sheet, shots };
}
