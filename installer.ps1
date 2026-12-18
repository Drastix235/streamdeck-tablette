# Installe le Stream Deck tablette sur ce PC (à lancer une fois, sans droits administrateur) :
#   - le gardien (server\watchdog.pyw) démarre avec Windows et relance le serveur s'il s'arrête ;
#   - une tâche planifiée relance le gardien toutes les minutes s'il a disparu ;
#   - une icône « Stream Deck - configurer » est créée sur le bureau.
# Utilisation :  powershell -ExecutionPolicy Bypass -File installer.ps1
$ErrorActionPreference = 'Stop'
$fr = (Get-UICulture).TwoLetterISOLanguageName -eq 'fr'
function Get-Text($french, $english) { if ($fr) { $french } else { $english } }
$root = $PSScriptRoot
$watchdog = Join-Path $root 'server\watchdog.pyw'
$deck = Join-Path $root 'server\deck.py'

$pyw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $pyw) { throw (Get-Text "pythonw.exe introuvable : installe Python 3 (python.org) en cochant « Add python.exe to PATH »." 'pythonw.exe not found: install Python 3 (python.org) and check "Add python.exe to PATH".') }

$shell = New-Object -ComObject WScript.Shell
# démarrage avec Windows
$lnk = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Stream Deck tablette.lnk'))
$lnk.TargetPath = $pyw; $lnk.Arguments = "`"$watchdog`""; $lnk.WorkingDirectory = $root; $lnk.Save()
# icône du bureau pour configurer les touches
$iconName = (Get-Text 'Stream Deck - configurer' 'Stream Deck - configure') + '.lnk'
$lnk = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) $iconName))
$lnk.TargetPath = $pyw; $lnk.Arguments = "`"$deck`" --open"; $lnk.WorkingDirectory = $root; $lnk.Save()

# tâche planifiée : à l'ouverture de session + toutes les minutes, sans limite de durée
$name = 'Stream Deck tablette (gardien)'
$act = New-ScheduledTaskAction -Execute $pyw -Argument "`"$watchdog`"" -WorkingDirectory $root
$t1 = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$set = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName $name -Action $act -Trigger $t1, $t2 -Settings $set -Description "Relance le serveur Stream Deck de la tablette s'il s'arrête" -Force | Out-Null
Start-ScheduledTask -TaskName $name

Write-Host (Get-Text "Installé. Le serveur démarre (port 47800) ; configure les touches avec l'icône « Stream Deck - configurer » du bureau." 'Installed. The server is starting (port 47800); set up your keys with the "Stream Deck - configure" icon on the desktop.')
