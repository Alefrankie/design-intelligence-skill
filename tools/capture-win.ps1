# Window capture for dis-capture.mjs on Windows. Works with any UI toolkit: it reads the composed window
# (PrintWindow with PW_RENDERFULLCONTENT), so GPUI, WinUI, Electron, browsers, Flutter and Qt all look the same.
# Prints one JSON object. Not meant to be called directly.
param(
  [int]$ProcessId = 0,
  [string]$Match = '',
  [string]$OutDir,
  [ValidateSet('shot', 'frames')][string]$Mode = 'shot',
  [int]$DurationMs = 800,
  [string]$Key = '',
  [string]$Click = '',
  [int]$TriggerAtMs = 150,
  [switch]$Focus
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;

public static class DisCap {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint f);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  public struct POINT { public int X, Y; }
  public struct RECT { public int L, T, R, B; }

  public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
  public static int[] Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return new[] { r.L, r.T, r.R - r.L, r.B - r.T }; }

  /// The largest visible, non-minimized top-level window of the process (or whose title matches).
  public static IntPtr Find(int pid, string match) {
    SetProcessDPIAware();
    IntPtr best = IntPtr.Zero; long area = 0;
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      uint p; GetWindowThreadProcessId(h, out p);
      string t = Title(h);
      bool ok = pid > 0 ? p == pid : (match.Length > 0 && t.IndexOf(match, StringComparison.OrdinalIgnoreCase) >= 0);
      if (!ok) return true;
      int[] r = Rect(h); long a = (long)r[2] * r[3];
      if (a > area) { area = a; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }

  /// Client area inside the captured window image: [x, y, w, h].
  public static int[] Client(IntPtr h) {
    RECT c; GetClientRect(h, out c); var p = new POINT(); ClientToScreen(h, ref p); int[] r = Rect(h);
    return new[] { p.X - r[0], p.Y - r[1], c.R - c.L, c.B - c.T };
  }

  /// True when the window is the topmost one at its centre and at its four inner corners.
  public static bool Unobscured(IntPtr h) {
    int[] r = Rect(h);
    int[][] pts = { new[] { r[0] + r[2] / 2, r[1] + r[3] / 2 }, new[] { r[0] + 12, r[1] + 40 }, new[] { r[0] + r[2] - 12, r[1] + 40 }, new[] { r[0] + 12, r[1] + r[3] - 12 }, new[] { r[0] + r[2] - 12, r[1] + r[3] - 12 } };
    foreach (var q in pts) { var w = WindowFromPoint(new POINT { X = q[0], Y = q[1] }); if (GetAncestor(w, 2) != h) return false; }
    return true;
  }

  /// Reads the window's pixels from the screen. Unlike PrintWindow it sends nothing to the window, so the app's
  /// own timers and animations run undisturbed while frames are sampled. The window must be unobscured.
  public static Bitmap Screen(IntPtr h) {
    int[] r = Rect(h);
    var bmp = new Bitmap(Math.Max(1, r[2]), Math.Max(1, r[3]), PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(r[0], r[1], 0, 0, new Size(r[2], r[3]));
    return bmp;
  }

  public static Bitmap Grab(IntPtr h) {
    int[] r = Rect(h);
    var bmp = new Bitmap(Math.Max(1, r[2]), Math.Max(1, r[3]), PixelFormat.Format32bppArgb);
    using (var g = Graphics.FromImage(bmp)) {
      IntPtr hdc = g.GetHdc();
      PrintWindow(h, hdc, 2); // PW_RENDERFULLCONTENT: captures DirectX and GPU-composed content
      g.ReleaseHdc(hdc);
    }
    return bmp;
  }

  /// Fraction of sampled pixels that differ, and the bounding box of the change [x, y, w, h].
  public static double[] Diff(Bitmap a, Bitmap b) {
    int w = Math.Min(a.Width, b.Width), hh = Math.Min(a.Height, b.Height);
    var ra = new Rectangle(0, 0, w, hh);
    var da = a.LockBits(ra, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    var db = b.LockBits(ra, ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
    int stride = da.Stride; var pa = new byte[stride * hh]; var pb = new byte[stride * hh];
    Marshal.Copy(da.Scan0, pa, 0, pa.Length); Marshal.Copy(db.Scan0, pb, 0, pb.Length);
    a.UnlockBits(da); b.UnlockBits(db);
    long changed = 0, total = 0; int x0 = w, y0 = hh, x1 = -1, y1 = -1;
    for (int y = 0; y < hh; y += 2) for (int x = 0; x < w; x += 2) {
      int i = y * stride + x * 4; total++;
      int d = Math.Abs(pa[i] - pb[i]) + Math.Abs(pa[i + 1] - pb[i + 1]) + Math.Abs(pa[i + 2] - pb[i + 2]);
      if (d > 24) { changed++; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    }
    if (changed == 0) return new double[] { 0, 0, 0, 0, 0 };
    return new double[] { (double)changed / total, x0, y0, x1 - x0 + 2, y1 - y0 + 2 };
  }

  public static bool Blank(Bitmap b) {
    var d = Diff(b, new Bitmap(b.Width, b.Height, PixelFormat.Format32bppArgb));
    return d[0] < 0.001;
  }

  public static void ClickAt(IntPtr h, int rx, int ry) {
    int[] r = Rect(h); SetCursorPos(r[0] + rx, r[1] + ry);
    mouse_event(0x0002, 0, 0, 0, IntPtr.Zero); mouse_event(0x0004, 0, 0, 0, IntPtr.Zero);
  }
}
'@

$hwnd = [DisCap]::Find($ProcessId, $Match)
if ($hwnd -eq [IntPtr]::Zero) { @{ error = 'window not found (it must be visible and not minimized)' } | ConvertTo-Json -Compress; exit 2 }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$rect = [DisCap]::Rect($hwnd)
$result = [ordered]@{
  tool = 'dis-capture'; platform = 'windows'; mode = $Mode
  window = [ordered]@{ pid = [DisCap]::Pid($hwnd); process = (Get-Process -Id ([DisCap]::Pid($hwnd))).ProcessName; title = [DisCap]::Title($hwnd); rect = $rect; client = [DisCap]::Client($hwnd) }
  captured_at = (Get-Date).ToUniversalTime().ToString('o')
}

function Save($bmp, $name) {
  $p = Join-Path $OutDir $name
  $bmp.Save($p, [System.Drawing.Imaging.ImageFormat]::Png)
  return $p
}

if ($Mode -eq 'shot') {
  $b = [DisCap]::Grab($hwnd)
  $result.blank = [DisCap]::Blank($b)
  $result.files = @(Save $b "shot-$stamp.png")
  $b.Dispose()
} else {
  $frames = New-Object System.Collections.ArrayList
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $triggered = ($Key -eq '' -and $Click -eq '')
  if (-not $triggered -or $Focus) { [void][DisCap]::SetForegroundWindow($hwnd); Start-Sleep -Milliseconds 120 }
  if (-not [DisCap]::Unobscured($hwnd)) { @{ error = 'the window is covered by another window; frames are read from the screen, so bring it to the front (or use a test instance) and run again' } | ConvertTo-Json -Compress; exit 2 }
  $sw.Restart()
  $prev = $null; $first = $null; $peak = $null; $peakChange = 0; $stats = @()
  while ($sw.ElapsedMilliseconds -lt $DurationMs) {
    if (-not $triggered -and $sw.ElapsedMilliseconds -ge $TriggerAtMs) {
      if ($Key) { [System.Windows.Forms.SendKeys]::SendWait($Key) }
      if ($Click) { $xy = $Click.Split(','); [DisCap]::ClickAt($hwnd, [int]$xy[0], [int]$xy[1]) }
      $triggered = $true; $result.trigger_ms = $sw.ElapsedMilliseconds
    }
    $t = $sw.ElapsedMilliseconds
    $b = [DisCap]::Screen($hwnd)
    if ($null -eq $first) { $first = $b.Clone() }
    if ($null -ne $prev) {
      $d = [DisCap]::Diff($prev, $b)
      $stats += , @([int]$t, [math]::Round($d[0], 5), [int]$d[1], [int]$d[2], [int]$d[3], [int]$d[4])
      if ($d[0] -gt $peakChange) { $peakChange = $d[0]; if ($peak) { $peak.Dispose() }; $peak = $b.Clone() }
      $prev.Dispose()
    }
    $prev = $b
  }
  $files = @(Save $first "frames-$stamp-first.png")
  if ($peak) { $files += Save $peak "frames-$stamp-peak.png"; $peak.Dispose() }
  $files += Save $prev "frames-$stamp-last.png"
  $result.files = $files
  $result.frames = $stats.Count + 1
  $result.frame_stats = $stats   # [ms, changed fraction vs previous frame, x, y, w, h of the change]
  $result.blank = [DisCap]::Blank($prev)
  $first.Dispose(); $prev.Dispose()
}
$result | ConvertTo-Json -Depth 6 -Compress
