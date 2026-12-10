# Lit le média en cours de lecture (Spotify, YouTube dans Chrome, etc.) via l'API Windows
# et écrit une ligne JSON sur la sortie à chaque changement (+ toutes les 5 s).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Op($op, [Type]$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    if (-not $task.Wait(3000)) { return $null }
    $task.Result
}
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$mgr = Wait-Op ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])

$lastKey = ''; $tries = 0; $coverSent = ''; $lastLine = ''; $lastSent = [DateTime]::MinValue; $cover = ''
while ($true) {
    $o = @{ active = $false }
    try {
        $s = $mgr.GetCurrentSession()
        if ($s) {
            $p = Wait-Op ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $pb = $s.GetPlaybackInfo()
            $tl = $s.GetTimelineProperties()
            $key = "$($s.SourceAppUserModelId)|$($p.Title)|$($p.Artist)"
            if ($key -ne $lastKey) { $lastKey = $key; $cover = ''; $tries = 0 }
            # la pochette arrive parfois un peu après le titre : on réessaie quelques fois
            if (-not $cover -and $tries -lt 8) {
                $tries++
                if ($p.Thumbnail) {
                    try {
                        $st = Wait-Op ($p.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
                        if ($st) {
                            $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($st)
                            $ms = New-Object System.IO.MemoryStream
                            $net.CopyTo($ms); $net.Dispose()
                            $cover = [Convert]::ToBase64String($ms.ToArray())
                        }
                    } catch { $cover = '' }
                }
            }
            $o = @{
                active   = $true
                app      = $s.SourceAppUserModelId
                title    = $p.Title
                artist   = $p.Artist
                album    = $p.AlbumTitle
                status   = $pb.PlaybackStatus.ToString()
                position = [Math]::Round($tl.Position.TotalSeconds, 1)
                duration = [Math]::Round(($tl.EndTime - $tl.StartTime).TotalSeconds, 1)
                updated  = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
                coverKey = if ($cover) { [string]$key.GetHashCode() } else { '' }
            }
        }
    } catch { $o = @{ active = $false; error = $_.Exception.Message } }
    $line = ($o | ConvertTo-Json -Compress)
    $now = [DateTime]::UtcNow
    if ($line -ne $lastLine -or ($now - $lastSent).TotalSeconds -ge 5) {
        $lastLine = $line; $lastSent = $now
        if ($o.active -and $o.coverKey -and $o.coverKey -ne $coverSent) { [Console]::Out.WriteLine('COVER ' + $o.coverKey + ' ' + $cover); $coverSent = $o.coverKey }
        [Console]::Out.WriteLine($line)
        [Console]::Out.Flush()
    }
    Start-Sleep -Milliseconds 700
}
