param([string]$Out = "shot.png", [switch]$Full, [switch]$Screen)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
if (-not ("Win32Shot" -as [type])) {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32Shot {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
}
"@
}

function Get-CbHwnd {
  $p = Get-Process | Where-Object { $_.ProcessName -match 'CBLoader|CharacterBuilder' } |
       Where-Object { $_.MainWindowTitle -ne '' } | Select-Object -First 1
  if ($p) { $p.MainWindowHandle } else { [Win32Shot]::GetForegroundWindow() }
}

$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$dir = Split-Path -Parent $Out
if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }

if (-not $Full -and -not $Screen) {
  # PrintWindow renders the window's own pixels, so a browser parked on top of the builder does not
  # end up in the evidence. PW_RENDERFULLCONTENT (2) is what makes it work for WPF.
  $hwnd = Get-CbHwnd
  $r = New-Object Win32Shot+RECT
  if ([Win32Shot]::GetWindowRect($hwnd, [ref]$r)) {
    $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
    if ($w -gt 100 -and $h -gt 100) {
      $bmp = New-Object System.Drawing.Bitmap($w, $h)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $hdc = $g.GetHdc()
      $ok = [Win32Shot]::PrintWindow($hwnd, $hdc, 2)
      $g.ReleaseHdc($hdc); $g.Dispose()
      if ($ok) {
        $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
        Write-Output "saved $Out ($w x $h, PrintWindow)"
        return
      }
      $bmp.Dispose()
    }
  }
}

$x = $b.Left; $y = $b.Top; $w = $b.Width; $h = $b.Height
if (-not $Full) {
  $hwnd = Get-CbHwnd
  $r = New-Object Win32Shot+RECT
  if ([Win32Shot]::GetWindowRect($hwnd, [ref]$r)) {
    if (($r.Right - $r.Left) -gt 100 -and ($r.Bottom - $r.Top) -gt 100) {
      $x = [Math]::Max($b.Left, $r.Left); $y = [Math]::Max($b.Top, $r.Top)
      $w = [Math]::Min($b.Right, $r.Right) - $x; $h = [Math]::Min($b.Bottom, $r.Bottom) - $y
    }
  }
}
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "saved $Out ($w x $h at $x,$y, screen)"
