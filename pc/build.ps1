# Compile StreamDeck.exe (à la racine du projet) avec le compilateur C# fourni avec Windows.
#   powershell -ExecutionPolicy Bypass -File pc\build.ps1        -> StreamDeck.exe
#   powershell -ExecutionPolicy Bypass -File pc\build.ps1 -Zip   -> + StreamDeck-PC.zip (exe + serveur + interface)
param([switch]$Zip)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /codepage:65001 /optimize /target:winexe /platform:anycpu "/out:$root\StreamDeck.exe" `
  "/win32icon:$PSScriptRoot\app.ico" "/win32manifest:$PSScriptRoot\app.manifest" "/resource:$PSScriptRoot\app.ico,app.ico" `
  /r:System.dll /r:System.Core.dll /r:Microsoft.CSharp.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Management.dll "$PSScriptRoot\StreamDeck.cs"
if ($LASTEXITCODE) { throw 'La compilation a échoué (StreamDeck.exe est peut-être ouvert : quitte-le d''abord).' }
Write-Host 'StreamDeck.exe compilé'

if ($Zip) {
  # git archive ne prend que les fichiers publiés : jamais la config perso ni le jeton Wi-Fi
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('sd-' + [guid]::NewGuid().ToString('N'))
  $dir = Join-Path $tmp 'StreamDeck'
  New-Item -ItemType Directory $dir | Out-Null
  git -C $root archive --format=zip "--output=$tmp\src.zip" HEAD server web README.md
  if ($LASTEXITCODE) { throw 'git archive a échoué' }
  Expand-Archive "$tmp\src.zip" $dir
  Copy-Item "$root\StreamDeck.exe" $dir
  Compress-Archive $dir "$root\StreamDeck-PC.zip" -Force
  Write-Host 'StreamDeck-PC.zip créé'
}
