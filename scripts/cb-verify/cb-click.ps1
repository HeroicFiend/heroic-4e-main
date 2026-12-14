# Click (or double-click) a point given in cb-shot.ps1 screenshot coordinates, i.e. relative to the builder
# window's top-left. The builder's lists are owner-drawn and expose no rows to UIAutomation, so a hand build
# (Class → Hybrid, a hybrid half, a feat) is driven by position off a fresh screenshot.
#   .\cb-click.ps1 -X 236 -Y 718 [-Double] [-Wheel -3]
param([Parameter(Mandatory)][int]$X, [Parameter(Mandatory)][int]$Y, [switch]$Double, [int]$Wheel = 0)
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class CbMouse {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
'@ -ErrorAction SilentlyContinue
$p = Get-Process | Where-Object { $_.ProcessName -match 'CBLoader|CharacterBuilder' -and $_.MainWindowTitle -ne '' } | Select-Object -First 1
if (-not $p) { throw 'no Character Builder window' }
$r = New-Object CbMouse+RECT
[void][CbMouse]::GetWindowRect($p.MainWindowHandle, [ref]$r)
[void][CbMouse]::SetForegroundWindow($p.MainWindowHandle)
Start-Sleep -Milliseconds 250
$sx = $r.L + $X; $sy = $r.T + $Y
[void][CbMouse]::SetCursorPos($sx, $sy)
Start-Sleep -Milliseconds 120
if ($Wheel -ne 0) { [CbMouse]::mouse_event(0x0800, 0, 0, 120 * $Wheel, [UIntPtr]::Zero); "wheel $Wheel at $sx,$sy"; return }
$n = if ($Double) { 2 } else { 1 }
for ($i = 0; $i -lt $n; $i++) {
  [CbMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
  [CbMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 90
}
"clicked ${n}x at $sx,$sy (window $($r.L),$($r.T))"
