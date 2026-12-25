// dis-overlay-check: paste or evaluate in the running app page (browser console, Playwright, CDP).
// Opens every popup trigger in view at the screen's current scroll position and checks that the
// popup that appears is fully inside the viewport and is the topmost element at its centre (not covered or cut).
// Never activates controls listed as side effects: pass selectors that log data or change state (e.g. set checks).
//
//   await disOverlayCheck({ sideEffects: ['.set .mark', '.chk'] })
//   -> [{ trigger, ok, issue? }]
//
// Run it at several scroll positions (top, middle, bottom of the screen) so triggers sit near different edges.
window.disOverlayCheck = async function disOverlayCheck({ sideEffects = [], settle = 450 } = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const describe = (el) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 40);
  const unsafe = (el) => sideEffects.some((s) => el.matches(s) || el.closest(s));
  const popupSel = '[role="menu"],[role="listbox"],[role="dialog"],[popover]:popover-open,dialog[open]';
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const inView = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  const open = (el) => el.isConnected && visible(el) && el.matches(popupSel);
  // Waits until the popup is gone and nothing is still fading, such as its backdrop: never longer than `most`.
  const gone = async (popup, most) => {
    const fading = () => document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity);
    for (const start = performance.now(); performance.now() - start < most && (open(popup) || fading()); ) await sleep(20);
  };
  const close = async (popup, trigger) => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await gone(popup, popup.matches(':popover-open, dialog[open]') ? Math.min(100, settle) : settle);
    if (!open(popup)) return;
    // The browser closes native popovers and dialogs only on a real key press; one left open would cover the next.
    if (popup.matches(':popover-open')) popup.hidePopover();
    else if (popup.matches('dialog[open]')) popup.close();
    else trigger.click();
    await gone(popup, settle);
  };
  const triggers = [...document.querySelectorAll('[aria-haspopup]')].filter((el) => visible(el) && inView(el) && !el.disabled);
  const results = [];
  for (const trigger of triggers) {
    if (unsafe(trigger)) { results.push({ trigger: describe(trigger), ok: true, skipped: 'side effect' }); continue; }
    const before = new Set([...document.querySelectorAll(popupSel)].filter(visible)); // a hidden menu may already be in the page
    trigger.click();
    await sleep(settle);
    const popup = [...document.querySelectorAll(popupSel)].find((p) => !before.has(p) && visible(p));
    if (!popup) { results.push({ trigger: describe(trigger), ok: false, issue: 'nothing opened' }); continue; }
    const r = popup.getBoundingClientRect();
    const vw = innerWidth, vh = innerHeight;
    const issues = [];
    if (r.left < 0 || r.top < 0 || r.right > vw || r.bottom > vh) issues.push(`outside viewport (${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} in ${vw}x${vh})`);
    for (const [x, y] of [[r.left + r.width / 2, r.top + 12], [r.left + r.width / 2, r.top + r.height / 2], [r.left + 12, r.bottom - 12], [r.right - 12, r.top + 12], [r.right - 12, r.bottom - 12]]) {
      const hit = document.elementFromPoint(Math.min(vw - 1, Math.max(0, x)), Math.min(vh - 1, Math.max(0, y)));
      if (hit && !popup.contains(hit)) { issues.push(`covered at ${Math.round(x)},${Math.round(y)} by ${hit.tagName.toLowerCase()}.${[...hit.classList].join('.')}`); break; }
    }
    results.push({ trigger: describe(trigger), ok: issues.length === 0, ...(issues.length ? { issue: issues.join('; ') } : {}) });
    await close(popup, trigger);
  }
  return results;
};
