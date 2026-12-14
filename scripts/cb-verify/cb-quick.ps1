# Build a character with the builder's own Quick Character auto-build and save it, so we have a
# CB-authored .dnd4e of the SAME shape as the one we export to diff against.
param(
  [string]$CharName = 'CB Gold Fighter',
  [string]$Race = 'Human',
  [string]$Class = 'Fighter',
  [string]$Level = '1',
  [Parameter(Mandatory)][string]$SaveAs,   # file name only, no extension
  [Parameter(Mandatory)][string]$Shot
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
. "$here\cb-ui.ps1"

function Get-ById([string]$id) {
  Get-CbElements -NameLike "^$id$" -VisibleOnly | Where-Object { $_.Current.AutomationId -eq $id } | Select-Object -First 1
}
function Set-Text($el, [string]$v) {
  $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($v)
}
function Select-Combo([string]$id, [string]$item) {
  $box = Get-ById $id
  if (-not $box) { throw "no combo $id" }
  $exp = $box.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  $exp.Expand(); Start-Sleep -Milliseconds 700
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, $item)
  $el = $box.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
  if (-not $el) { $exp.Collapse(); throw "no item '$item' in $id" }
  $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
  Start-Sleep -Milliseconds 500
  try { $exp.Collapse() } catch {}
}

# START -> Quick Character
$navs = Get-CbElements -Type 'Button' -VisibleOnly | Where-Object { $_.Current.BoundingRectangle.Height -eq 68 }
if ($navs) { [void](Invoke-CbElement ($navs | Select-Object -First 1)); Start-Sleep -Milliseconds 1200 }
[void](Click-CbButton 'Quick Character'); Start-Sleep -Seconds 2

Set-Text (Get-ById 'QuickCharName') $CharName
Select-Combo 'RaceBox' $Race
Select-Combo 'ClassBox' $Class
Select-Combo 'AutoLevelBox' $Level
Write-Output 'choices set'
[void](Click-CbButton 'Auto Build')
Start-Sleep -Seconds 25
& "$here\cb-shot.ps1" -Out $Shot
# Save it where the builder keeps its saves, under the requested name.
[void](Click-CbButton 'Save Character'); Start-Sleep -Seconds 3
& "$here\cb-open.ps1" -Path "$env:USERPROFILE\Documents\ddi\Saved Characters\$SaveAs.dnd4e" -TimeoutSec 25
Start-Sleep -Seconds 4
