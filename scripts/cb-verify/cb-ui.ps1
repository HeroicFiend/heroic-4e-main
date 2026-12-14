# Lane D (0.8.315) — drive the offline WotC Character Builder (hosted by CBLoader) through UIAutomation.
#   . .\cb-ui.ps1           dot-source, then use the functions below.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing

function Get-CbWindow {
  $p = Get-Process | Where-Object { $_.ProcessName -match 'CBLoader|CharacterBuilder' } |
       Where-Object { $_.MainWindowTitle -ne '' } | Select-Object -First 1
  if (-not $p) { throw 'no Character Builder window' }
  [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
}

function Get-CbElements {
  param([string]$NameLike = '', [string]$Type = '', [switch]$VisibleOnly)
  $root = Get-CbWindow
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $res = @()
  foreach ($e in $all) {
    $c = $e.Current
    if ($Type -and $c.ControlType.ProgrammaticName -notmatch $Type) { continue }
    if ($NameLike -and ($c.Name -notmatch $NameLike) -and ($c.AutomationId -notmatch $NameLike)) { continue }
    if ($VisibleOnly -and ($c.BoundingRectangle.Width -lt 1 -or $c.BoundingRectangle.IsEmpty)) { continue }
    $res += $e
  }
  $res
}

function Show-CbElements {
  param([string]$NameLike = '', [string]$Type = '', [switch]$VisibleOnly)
  foreach ($e in (Get-CbElements -NameLike $NameLike -Type $Type -VisibleOnly:$VisibleOnly)) {
    $c = $e.Current
    '{0,-14} "{1}" auto="{2}" rect={3}' -f $c.ControlType.ProgrammaticName.Replace('ControlType.', ''), $c.Name, $c.AutomationId, $c.BoundingRectangle
  }
}

function Invoke-CbElement {
  param([Parameter(Mandatory)]$Element)
  try {
    $p = $Element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $p.Invoke(); return 'invoked'
  } catch {
    try {
      $p = $Element.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
      $p.Select(); return 'selected'
    } catch { return "no pattern: $_" }
  }
}

function Click-CbButton {
  param([Parameter(Mandatory)][string]$Name)
  $e = Get-CbElements -NameLike "^$([regex]::Escape($Name))$" -Type 'Button' -VisibleOnly | Select-Object -First 1
  if (-not $e) { $e = Get-CbElements -NameLike $Name -Type 'Button' -VisibleOnly | Select-Object -First 1 }
  if (-not $e) { return "NOT FOUND: $Name" }
  "$Name -> " + (Invoke-CbElement $e)
}
