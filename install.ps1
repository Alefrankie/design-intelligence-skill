# Installs DIS globally (every project and model, no launcher required). See tools/install.mjs.
#   ./install.ps1              install or update
#   ./install.ps1 -Check       report what is missing or outdated without writing
#   ./install.ps1 -Uninstall   remove the links, instruction blocks and hooks it added
[CmdletBinding()]
param([switch]$Check, [switch]$Uninstall)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  [Console]::Error.WriteLine('DIS needs Node.js 26 or later on PATH: install it from https://nodejs.org and run this again.')
  exit 1
}
$arguments = @((Join-Path $PSScriptRoot 'tools/install.mjs'))
if ($Check) { $arguments += '--check' }
if ($Uninstall) { $arguments += '--uninstall' }
& node @arguments
exit $LASTEXITCODE
