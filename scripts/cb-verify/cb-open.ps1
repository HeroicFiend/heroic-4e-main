# Type a full path into the builder's Win32 "Open" dialog and confirm it.
#
# Two gotchas, both cost an hour: the dialog is an OWNED window of the builder, so it is NOT a child
# of the desktop root in the UIA tree and the process's MainWindowHandle may point at the dialog
# itself (find its HWND with EnumWindows instead); and every control inside it comes back as
# ControlType.Pane with no ValuePattern, so it has to be driven with WM_SETTEXT / BM_CLICK.
param([Parameter(Mandatory)][string]$Path, [int]$TimeoutSec = 30, [switch]$DialogOnly)
if (-not ("WEnum" -as [type])) {
  Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public class WEnum {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc e, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc e, IntPtr l);
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@
}
$WM_SETTEXT = 0x000C; $BM_CLICK = 0x00F5

$script:Found = New-Object System.Collections.ArrayList
function Find-CbDialogHwnd {
  $script:Found.Clear()
  $pids = @(Get-Process | Where-Object { $_.ProcessName -match 'CBLoader|CharacterBuilder' } | ForEach-Object { $_.Id })
  $cb = [WEnum+EnumProc] {
    param($h, $l)
    $wpid = 0; [void][WEnum]::GetWindowThreadProcessId($h, [ref]$wpid)
    if (($pids -contains $wpid) -and [WEnum]::IsWindowVisible($h)) {
      $cn = New-Object Text.StringBuilder 256
      [void][WEnum]::GetClassNameW($h, $cn, 256)
      if ($cn.ToString() -eq '#32770') { [void]$script:Found.Add($h) }
    }
    return $true
  }
  [void][WEnum]::EnumWindows($cb, [IntPtr]::Zero)
  if ($script:Found.Count -gt 0) { [IntPtr]$script:Found[0] } else { [IntPtr]::Zero }
}

$script:Kids = New-Object System.Collections.ArrayList
function Get-DlgChildren([IntPtr]$parent) {
  $script:Kids.Clear()
  $cb = [WEnum+EnumProc] {
    param($h, $l)
    $cn = New-Object Text.StringBuilder 256; [void][WEnum]::GetClassNameW($h, $cn, 256)
    $tx = New-Object Text.StringBuilder 256; [void][WEnum]::GetWindowTextW($h, $tx, 256)
    [void]$script:Kids.Add([pscustomobject]@{ H = $h; Class = $cn.ToString(); Text = $tx.ToString(); Id = [WEnum]::GetDlgCtrlID($h) })
    return $true
  }
  [void][WEnum]::EnumChildWindows($parent, $cb, [IntPtr]::Zero)
  @($script:Kids)
}

$deadline = (Get-Date).AddSeconds($TimeoutSec)
$hwnd = [IntPtr]::Zero
while ((Get-Date) -lt $deadline) { $hwnd = Find-CbDialogHwnd; if ($hwnd -ne [IntPtr]::Zero) { break }; Start-Sleep -Milliseconds 500 }
if ($hwnd -eq [IntPtr]::Zero) { throw 'no Open dialog' }
Write-Output "dialog hwnd=$hwnd"
if ($DialogOnly) { return }

$kids = Get-DlgChildren $hwnd
# The file-name box is the Edit inside the ComboBoxEx32 (control id 1148); Open is button id 1.
$edit = $kids | Where-Object { $_.Class -eq 'Edit' -and $_.Id -eq 1148 } | Select-Object -First 1
if (-not $edit) { $edit = $kids | Where-Object { $_.Class -eq 'Edit' } | Select-Object -First 1 }
if (-not $edit) { throw 'no File name edit' }
$open = $kids | Where-Object { $_.Class -eq 'Button' -and $_.Id -eq 1 } | Select-Object -First 1
if (-not $open) { $open = $kids | Where-Object { $_.Text -match '^&?Open$' } | Select-Object -First 1 }
if (-not $open) { throw 'no Open button' }

[void][WEnum]::SendMessageW($edit.H, $WM_SETTEXT, [IntPtr]::Zero, $Path)
Start-Sleep -Milliseconds 400
[void][WEnum]::SendMessageW($open.H, $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Output "opened $Path"
