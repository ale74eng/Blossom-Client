# Legge i "controlli multimediali" di Windows (SMTC): funziona con qualsiasi app di musica che li usa.
# Scrive una riga JSON per ogni cambiamento. I comandi arrivano da un file (play/pausa/avanti/indietro).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$cmdFile = '__CMDFILE__'

function Out-Line($o) {
  [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 4))
  [Console]::Out.Flush()
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function Await($op, $type) {
    $t = $asTaskGeneric.MakeGenericMethod($type).Invoke($null, @($op))
    if ($t.Wait(4000)) { return $t.Result } else { return $null }
  }
  $mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  if (-not $mgr) { throw 'Windows media controls are not available' }
} catch {
  Out-Line @{ t = 'error'; msg = "$($_.Exception.Message)" }
  exit 1
}

# sceglie la sessione che sta suonando, altrimenti la prima
function Pick-Session {
  $best = $null
  foreach ($s in $mgr.GetSessions()) {
    if ($s.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { return $s }
    if (-not $best) { $best = $s }
  }
  return $best
}

function Run-Cmd($c) {
  $s = Pick-Session
  if (-not $s) { return }
  switch ($c) {
    'toggle' { [void](Await ($s.TryTogglePlayPauseAsync()) ([bool])) }
    'play'   { [void](Await ($s.TryPlayAsync()) ([bool])) }
    'pause'  { [void](Await ($s.TryPauseAsync()) ([bool])) }
    'next'   { [void](Await ($s.TrySkipNextAsync()) ([bool])) }
    'prev'   { [void](Await ($s.TrySkipPreviousAsync()) ([bool])) }
  }
}

function Get-Thumb($props) {
  try {
    if (-not $props.Thumbnail) { return $null }
    $rs = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if (-not $rs) { return $null }
    $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($rs)
    $ms = New-Object System.IO.MemoryStream
    $net.CopyTo($ms)
    $mime = $rs.ContentType
    if (-not $mime) { $mime = 'image/jpeg' }
    return ('data:' + $mime + ';base64,' + [Convert]::ToBase64String($ms.ToArray()))
  } catch { return $null }
}

$lastKey = ''
$lastJson = ''
$thumbTries = 0
$tick = 0
while ($true) {
  try {
    if (Test-Path -LiteralPath $cmdFile) {
      $c = (Get-Content -LiteralPath $cmdFile -Raw).Trim()
      Remove-Item -LiteralPath $cmdFile -Force
      Run-Cmd $c
      $tick = 0
    }
    if ($tick % 4 -eq 0) {
      $s = Pick-Session
      if (-not $s) {
        $json = '{"t":"state","active":false}'
        if ($json -ne $lastJson) { [Console]::Out.WriteLine($json); [Console]::Out.Flush(); $lastJson = $json }
        $lastKey = ''
      } else {
        $p = Await ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
        $pb = $s.GetPlaybackInfo()
        $tl = $s.GetTimelineProperties()
        $state = @{
          t = 'state'; active = $true
          title = [string]$p.Title; artist = [string]$p.Artist; album = [string]$p.AlbumTitle
          status = $pb.PlaybackStatus.ToString(); app = [string]$s.SourceAppUserModelId
          pos = [int][math]::Round($tl.Position.TotalSeconds)
          dur = [int][math]::Round($tl.EndTime.TotalSeconds - $tl.StartTime.TotalSeconds)
        }
        $json = $state | ConvertTo-Json -Compress
        if ($json -ne $lastJson) { [Console]::Out.WriteLine($json); [Console]::Out.Flush(); $lastJson = $json }
        $key = $state.app + '|' + $state.title + '|' + $state.artist + '|' + $state.album
        if ($key -ne $lastKey) { $lastKey = $key; $thumbTries = 3 }
        if ($thumbTries -gt 0) {
          $th = Get-Thumb $p
          if ($th) { Out-Line @{ t = 'thumb'; data = $th }; $thumbTries = 0 }
          else { $thumbTries--; if ($thumbTries -eq 0) { Out-Line @{ t = 'thumb'; data = '' } } }
        }
      }
    }
  } catch { }
  $tick++
  Start-Sleep -Milliseconds 250
}
