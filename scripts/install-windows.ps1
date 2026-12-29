<#
Words Dictionary: install, update or remove on Windows 10 and 11.
  powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1             install, with the Ctrl+Alt+W hotkey
  powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Offline    also download the offline dictionary (48 MB)
  powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -Uninstall  remove everything, including the hotkey
#>
param([switch]$Offline, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Release = 'https://github.com/dotaziz/words/releases/latest/download'
$DictUrl = 'https://github.com/dotaziz/words/releases/download/dictionary-v1/english.words'
$App = Join-Path $env:LOCALAPPDATA 'Words'
$Dict = Join-Path $env:APPDATA 'words-dictionary'
$Menu = [Environment]::GetFolderPath('Programs')
$AppLink = Join-Path $Menu 'Words Dictionary.lnk'
$LookupLink = Join-Path $Menu 'Words - look up selection.lnk'

if ($Uninstall) {
    Get-Process words -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$App\*" } | Stop-Process -Force
    foreach ($p in $AppLink, $LookupLink, $App, $Dict) { if (Test-Path $p) { Remove-Item $p -Recurse -Force } }
    Write-Host 'Words has been removed.'
    exit
}

# WebView2 draws the window. Windows 11 has it; some Windows 10 computers do not.
$id = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$keys = "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id", "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$id", "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id"
if (-not ($keys | Where-Object { Test-Path $_ })) {
    Write-Host 'Installing Microsoft WebView2...'
    $setup = Join-Path $env:TEMP 'words-webview2.exe'
    Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $setup -UseBasicParsing
    Start-Process $setup -ArgumentList '/silent', '/install' -Wait
    Remove-Item $setup
}

Get-Process words -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$App\*" } | Stop-Process -Force
New-Item $App -ItemType Directory -Force | Out-Null
$root = if ($PSScriptRoot) { Split-Path $PSScriptRoot } else { '' }
$temp = $null
if ($root -and (Test-Path "$root\bin\neutralino-win_x64.exe")) {
    $exe = "$root\bin\neutralino-win_x64.exe"
} else {
    Write-Host 'Downloading Words...'
    $temp = Join-Path $env:TEMP ('words-' + [guid]::NewGuid())
    New-Item $temp -ItemType Directory | Out-Null
    Invoke-WebRequest "$Release/words-win_x64.zip" -OutFile "$temp\words.zip" -UseBasicParsing
    Expand-Archive "$temp\words.zip" "$temp\app"
    $root = "$temp\app"
    $exe = "$root\words.exe"
}
if (Test-Path "$App\resources") { Remove-Item "$App\resources" -Recurse -Force }
Copy-Item "$root\resources" $App -Recurse
Copy-Item "$root\neutralino.config.json" $App -Force
Copy-Item $exe "$App\words.exe" -Force
if ($temp) { Remove-Item $temp -Recurse -Force }

# Copies the selection, reads it, then puts the previous clipboard text back.
@'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Words -Name Keys -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);'
$until = (Get-Date).AddSeconds(2)
while ((Get-Date) -lt $until -and ((0x11, 0x12, 0x57) | Where-Object { [Words.Keys]::GetAsyncKeyState($_) -lt 0 })) { Start-Sleep -Milliseconds 20 }
$before = [Windows.Forms.Clipboard]::GetText()
[Windows.Forms.Clipboard]::Clear()
[Windows.Forms.SendKeys]::SendWait('^c')
Start-Sleep -Milliseconds 200
$word = [Windows.Forms.Clipboard]::GetText()
if ($before) { [Windows.Forms.Clipboard]::SetText($before) }
if (-not $word) { $word = $before }
$word = ($word -replace '["\\\s]+', ' ').Trim()
if ($word.Length -gt 60) { $word = $word.Substring(0, 60) }
Start-Process "$PSScriptRoot\words.exe" -WorkingDirectory $PSScriptRoot -ArgumentList "--load-dir-res --path=. --window-width=500 --window-height=620 --window-hidden=true `"--lookup-word=$word`""
'@ | Set-Content "$App\lookup.ps1" -Encoding UTF8
# Starting through wscript keeps a console window from appearing and taking the selection away.
@'
folder = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "powershell -NoProfile -STA -ExecutionPolicy Bypass -File """ & folder & "\lookup.ps1""", 0, False
'@ | Set-Content "$App\lookup.vbs" -Encoding ASCII

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($AppLink)
$link.TargetPath = "$App\words.exe"
$link.Arguments = '--load-dir-res --path=.'
$link.WorkingDirectory = $App
$link.Save()
$link = $shell.CreateShortcut($LookupLink)
$link.TargetPath = "$env:WINDIR\System32\wscript.exe"
$link.Arguments = "`"$App\lookup.vbs`""
$link.WorkingDirectory = $App
$link.IconLocation = "$App\words.exe"
$link.Hotkey = 'CTRL+ALT+W'
$link.Save()

if ($Offline) {
    New-Item $Dict -ItemType Directory -Force | Out-Null
    Write-Host 'Downloading the offline dictionary (48 MB)...'
    Invoke-WebRequest $DictUrl -OutFile "$Dict\english.words.part" -UseBasicParsing
    Move-Item "$Dict\english.words.part" "$Dict\english.words" -Force
}
Write-Host 'Words is in your Start menu. Select a word anywhere and press Ctrl+Alt+W.'
