# Runs dis-capture against the test window for each known behaviour and prints the verdicts.
# Windows only; opens and closes its own test window (it takes focus briefly). Usage: powershell -File tests/capture-scenarios.ps1
$root = Split-Path -Parent $PSScriptRoot
$cases = @(
  @{ name = 'animated panel'; key = 'a'; expect = '^motion: animated' },
  @{ name = 'instant jump'; key = 'c'; expect = '^motion: cut' },
  @{ name = 'popup flush with the right edge'; key = 'p'; expect = "^edges: .*right edge" },
  @{ name = 'Tab moves a visible focus'; key = '{TAB}'; expect = '^focus: focus indicator visible' },
  @{ name = 'idle window'; key = ''; expect = '^stability: stable' }
)
# The spaces and the accent are part of the test: evidence must be found under any path.
$out = Join-Path $env:TEMP "dis-capture-scenarios m$([char]0xF3)vil"
$failed = 0
foreach ($c in $cases) {
  $p = Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', (Join-Path $PSScriptRoot 'fixtures/test-window.ps1') -PassThru
  Start-Sleep -Milliseconds 2500
  $args = @((Join-Path $root 'tools/dis-capture.mjs'), 'frames', '--pid', $p.Id, '--duration', '900', '--out', $out)
  if ($c.key) { $args += @('--key', $c.key) } else { $args += '--focus' }
  $lines = & node @args
  $hit = $lines | Where-Object { $_ -match $c.expect }
  if ($hit) { "PASS  $($c.name): $hit" } else { $failed++; "FAIL  $($c.name):"; $lines | ForEach-Object { "      $_" } }
  Stop-Process -Id $p.Id -ErrorAction SilentlyContinue
}
$lost = Get-ChildItem $out -Filter 'dis-capture-*.json' | ForEach-Object { (Get-Content -Raw -Encoding UTF8 $_.FullName | ConvertFrom-Json).files } | Where-Object { -not (Test-Path -LiteralPath $_) }
if ($lost) { $failed++; "FAIL  images in a path with accents: $lost" } else { 'PASS  images in a path with accents' }
Remove-Item -Recurse -Force -LiteralPath $out
exit $failed
