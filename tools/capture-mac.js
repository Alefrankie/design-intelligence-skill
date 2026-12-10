// Window lookup for dis-capture.mjs on macOS (JavaScript for Automation, run by osascript; no dependencies).
// Prints one JSON object for the largest on-screen, normal-layer window of the process (or whose owner or title
// contains the given text): { id, pid, process, title, rect: [x, y, w, h] }, or { error }. Not meant to be called directly.
// Window titles need the Screen Recording permission for the app running the agent (System Settings > Privacy & Security).
ObjC.import('CoreGraphics');

function run(argv) {
  const pid = Number(argv[0]) || 0;
  const match = String(argv[1] || '').toLowerCase();
  const ON_SCREEN_ONLY = 1;
  const EXCLUDE_DESKTOP = 16;
  const ref = $.CGWindowListCopyWindowInfo(ON_SCREEN_ONLY | EXCLUDE_DESKTOP, 0);
  const windows = ObjC.deepUnwrap(ObjC.castRefToObject(ref)) || [];
  let best = null;
  let area = 0;
  for (const w of windows) {
    if (w.kCGWindowLayer !== 0) continue;
    const b = w.kCGWindowBounds || {};
    const owner = w.kCGWindowOwnerName || '';
    const title = w.kCGWindowName || '';
    if (pid ? w.kCGWindowOwnerPID !== pid : !match || !`${owner} ${title}`.toLowerCase().includes(match)) continue;
    const a = (b.Width || 0) * (b.Height || 0);
    if (a > area) {
      area = a;
      best = { id: w.kCGWindowNumber, pid: w.kCGWindowOwnerPID, process: owner, title, rect: [b.X, b.Y, b.Width, b.Height] };
    }
  }
  return JSON.stringify(best || { error: 'window not found (it must be on screen, not minimized, and on the current Space)' });
}
