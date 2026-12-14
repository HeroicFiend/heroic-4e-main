# One full load cycle in the offline Character Builder: START -> Browse -> Open <path> -> screenshot.
param(
  [Parameter(Mandatory)][string]$Path,
  [Parameter(Mandatory)][string]$Shot,
  [int]$SettleSec = 14
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. "$here\cb-ui.ps1"

# The START tab, then its Browse block button. The nav buttons carry no name; they are the only
# 68px-tall buttons in the tree and the first of them is START.
$navs = Get-CbElements -Type 'Button' -VisibleOnly | Where-Object { $_.Current.BoundingRectangle.Height -eq 68 }
if ($navs) { [void](Invoke-CbElement ($navs | Select-Object -First 1)); Start-Sleep -Milliseconds 1200 }
Write-Output (Click-CbButton 'Browse')
Start-Sleep -Seconds 2
& "$here\cb-open.ps1" -Path $Path -TimeoutSec 25
Start-Sleep -Seconds $SettleSec
& "$here\cb-shot.ps1" -Out $Shot
