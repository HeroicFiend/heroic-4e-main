# Character Builder verification harness

Drives the offline WotC Character Builder (CBLoader) on the maintainer's machine so a `.dnd4e` our exporter
wrote can be *opened* rather than only compared against fixtures. Windows only, PowerShell.

**Launch the builder ONLY from the desktop shortcut** — `Start-Process "C:\Users\15026\Desktop\CBLoader - Shortcut.lnk"`.
Never run the installers in `%APPDATA%\CBLoader`, and keep one builder instance at a time.

```powershell
# 1. launch, wait for the "Dungeons and Dragons Insider: Character Builder" window (~60 s)
Start-Process "C:\Users\15026\Desktop\CBLoader - Shortcut.lnk"

# 2. write the fixtures our exporter produces (writes to scripts/qa-tmp/out/cb/, gitignored)
node --import tsx scripts/cb-verify/gen-cb-export.ts
Copy-Item scripts\qa-tmp\out\cb\OURS_*.dnd4e "C:\Users\15026\Documents\ddi\Saved Characters\"

# 3. load one and photograph the result
.\scripts\cb-verify\cb-load.ps1 -Path "C:\Users\15026\Documents\ddi\Saved Characters\OURS_L1_Human_Fighter.dnd4e" `
                                -Shot  "scripts\qa-tmp\out\cb\run.png"

# 4. read values straight out of the UI instead of a screenshot
. .\scripts\cb-verify\cb-ui.ps1
Get-CbElements -NameLike 'MCSTitle|LegalStatus|HitPoints|STR|AC' -VisibleOnly | ForEach-Object { $_.Current.Name }

# 5. tidy up: delete the probe saves you copied in, then Stop-Process -Name CBLoader
```

| file | what it does |
| --- | --- |
| `cb-ui.ps1` | dot-source it: `Get-CbElements`, `Show-CbElements`, `Click-CbButton`, `Invoke-CbElement` |
| `cb-open.ps1` | types a path into the builder's Win32 Open dialog and confirms it |
| `cb-load.ps1` | one whole cycle: START → Browse → Open → settle → screenshot |
| `cb-shot.ps1` | captures the builder window with `PrintWindow`, so an overlapping browser is not in the shot |
| `cb-quick.ps1` | drives Quick Character → Auto Build, to get a CB-authored save to diff against |
| `gen-cb-export.ts` | writes level 1 / 5 / 11 fixtures from `exportDnd4eXml` |
| `splice.mjs` | swaps the `<CharacterSheet>` half of one save onto the `<Level>` half of another |
| `mutate.mjs` | strips one structural feature from a save (`noscaffold`, `shallow`, `flatten`, `decimal`, `nourl`, `drop=<regex>`) |
| `wellformed.mjs` | checks a mutated save is still valid XML before blaming the builder for refusing it |

## Things that cost an hour each, so they are written down

- The builder's **Open dialog is an owned window**: UIA lists it as a *child of the builder window*, not
  of the desktop root, and while it is up the process's `MainWindowHandle` points at the dialog. Find its
  HWND with `EnumWindows` and class `#32770`.
- Every control inside that dialog comes back as `ControlType.Pane` with **no ValuePattern** — drive it
  with `WM_SETTEXT` / `BM_CLICK`.
- `PrintWindow(hwnd, hdc, 2)` (`PW_RENDERFULLCONTENT`) renders the builder's own pixels, so screenshots
  work without stealing focus from whoever is using the machine.
- **A refusal looks like nothing happening.** The builder bounces back to the Load Character screen with
  the previous character still loaded — no dialog, no line in `CBLoader.log`. Always read `MCSTitle` and
  confirm it changed; do not trust the absence of an error.
- **A half-load looks like a success.** It will open a file, show the name, the ability scores and the
  inventory, and silently discard the whole `<Level>` tree. Check the Class page, not the title bar.
- One unresolvable `internal-id` anywhere is enough to get the whole file refused. Validate first:
  `grep -o 'internal-id="[^"]*"' file.dnd4e` against the ids in
  `%APPDATA%\CBLoader\Cache\combined.dnd40.merged.xml` (the decrypted rules CBLoader merges).
