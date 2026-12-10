# Installs DIS globally (every project and model, no launcher required). See tools/install.mjs.
#   ./install.ps1          install or update
#   ./install.ps1 -Check   report what is missing or outdated without writing
[CmdletBinding()]
param([switch]$Check)

$ErrorActionPreference = 'Stop'
$arguments = @((Join-Path $PSScriptRoot 'tools/install.mjs'))
if ($Check) { $arguments += '--check' }
& node @arguments
exit $LASTEXITCODE
