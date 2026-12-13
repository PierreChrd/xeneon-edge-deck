param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('State', 'Play', 'Pause', 'Stop', 'Seek', 'Next')]
  [string]$Action,
  [double]$PositionSeconds = 0,
  [string]$ExpectedSource = ''
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime

function Wait-WinRtOperation {
  param([object]$Operation, [Type]$ResultType)
  $asTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
    Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
    Select-Object -First 1
  if (-not $asTaskMethod) { throw 'Windows media session adapter is unavailable.' }
  $task = $asTaskMethod.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
  return $task.GetAwaiter().GetResult()
}

function Test-MediaSource([string]$Source) {
  if ($Source -eq $ExpectedSource) { return $true }
  return $ExpectedSource -in @('Chrome', 'Brave') -and $Source -match [regex]::Escape($ExpectedSource)
}

try {
  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $manager = Wait-WinRtOperation -Operation $managerType::RequestAsync() -ResultType $managerType
  $sessions = @($manager.GetSessions())
  $session = $manager.GetCurrentSession()
  if ($ExpectedSource) {
    $sessions = @($sessions | Where-Object { Test-MediaSource $_.SourceAppUserModelId })
    if ($session -and -not (Test-MediaSource $session.SourceAppUserModelId)) { $session = $null }
  }
  $playingSessions = @($sessions | Where-Object { $_.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing' })
  if ($playingSessions.Count -gt 0 -and (-not $session -or $session.GetPlaybackInfo().PlaybackStatus.ToString() -ne 'Playing')) {
    $session = $playingSessions[0]
  } elseif (-not $session -and $ExpectedSource -and $sessions.Count -gt 0) {
    $session = $sessions[0]
  }
  $vlcProcess = Get-Process -Name 'vlc' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1
  if ($vlcProcess -and (-not $ExpectedSource -or $ExpectedSource -match 'vlc') -and $playingSessions.Count -eq 0) {
    $vlcTitle = ([string]$vlcProcess.MainWindowTitle -replace '\s*[-–]\s*.*VLC.*$', '').Trim()
    if (-not $vlcTitle) { $vlcTitle = 'VLC' }
    if ($Action -eq 'State') {
      [ordered]@{ ok = $true; available = $true; source = 'VLC'; bridge = 'vlc-window'; title = $vlcTitle; artist = ''; status = 'Unknown'; positionSeconds = 0; durationSeconds = 0; artwork = $null; error = "Active l'interface Lua HTTP de VLC pour obtenir la progression et les commandes." } | ConvertTo-Json -Compress
    } else {
      [ordered]@{ ok = $false; available = $true; source = 'VLC'; bridge = 'vlc-window'; title = $vlcTitle; error = "Active l'interface Lua HTTP de VLC pour autoriser les commandes." } | ConvertTo-Json -Compress
    }
    exit 0
  }
  if (-not $session) {
    [ordered]@{ ok = $false; available = $false; error = 'Aucun lecteur multimédia actif.' } | ConvertTo-Json -Compress
    exit 0
  }

  $executedAction = $Action
  $accepted = $true
  if ($Action -eq 'Play') {
    $operation = $session.TryPlayAsync()
    $accepted = Wait-WinRtOperation -Operation $operation -ResultType ([bool])
  } elseif ($Action -eq 'Pause') {
    $operation = $session.TryPauseAsync()
    $accepted = Wait-WinRtOperation -Operation $operation -ResultType ([bool])
  } elseif ($Action -eq 'Stop') {
    $operation = $session.TryStopAsync()
    $accepted = Wait-WinRtOperation -Operation $operation -ResultType ([bool])
  } elseif ($Action -eq 'Next') {
    if (-not $session.GetPlaybackInfo().Controls.IsNextEnabled) {
      @{ ok = $false; error = 'Le lecteur actif ne propose pas de suivant.' } | ConvertTo-Json -Compress
      exit 0
    }
    $accepted = Wait-WinRtOperation -Operation ($session.TrySkipNextAsync()) -ResultType ([bool])
  } elseif ($Action -eq 'Seek') {
    $timelineForSeek = $session.GetTimelineProperties()
    $durationForSeek = [math]::Max(0, ($timelineForSeek.EndTime - $timelineForSeek.StartTime).TotalSeconds)
    $targetSeconds = [math]::Max(0, [math]::Min($durationForSeek, $PositionSeconds))
    $positionTicks = [long]([timespan]::FromSeconds($targetSeconds).Ticks)
    $operation = $session.TryChangePlaybackPositionAsync($positionTicks)
    $accepted = Wait-WinRtOperation -Operation $operation -ResultType ([bool])
  }

  Start-Sleep -Milliseconds 150
  $propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
  $properties = Wait-WinRtOperation -Operation $session.TryGetMediaPropertiesAsync() -ResultType $propertiesType
  $status = $session.GetPlaybackInfo().PlaybackStatus.ToString()
  $timeline = $session.GetTimelineProperties()
  $durationSeconds = [math]::Max(0, ($timeline.EndTime - $timeline.StartTime).TotalSeconds)
  $positionSeconds = [math]::Max(0, [math]::Min($durationSeconds, $timeline.Position.TotalSeconds))
  $artwork = $null
  try {
    if ($properties.Thumbnail) {
      $streamType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage, ContentType = WindowsRuntime]
      $randomStream = Wait-WinRtOperation -Operation $properties.Thumbnail.OpenReadAsync() -ResultType $streamType
      if ($randomStream.Size -gt 0 -and $randomStream.Size -le 1500000) {
        $managedStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStream($randomStream)
        $memory = New-Object System.IO.MemoryStream
        $managedStream.CopyTo($memory)
        if ($memory.Length -le 1500000) {
          $mime = if ($randomStream.ContentType -like 'image/*') { $randomStream.ContentType } else { 'image/jpeg' }
          $artwork = 'data:' + $mime + ';base64,' + [Convert]::ToBase64String($memory.ToArray())
        }
        $memory.Dispose()
        $managedStream.Dispose()
      }
    }
  } catch { $artwork = $null }
  [ordered]@{
    ok = [bool]$accepted
    available = $true
    action = $executedAction
    canSkipNext = [bool]$session.GetPlaybackInfo().Controls.IsNextEnabled
    canSeek = [bool]$session.GetPlaybackInfo().Controls.IsPlaybackPositionEnabled
    source = [string]$session.SourceAppUserModelId
    title = [string]$properties.Title
    artist = [string]$properties.Artist
    album = [string]$properties.AlbumTitle
    status = $status
    positionSeconds = [math]::Round($positionSeconds, 1)
    durationSeconds = [math]::Round($durationSeconds, 1)
    artwork = $artwork
    error = if ($accepted) { $null } else { 'Le lecteur a refusé la commande.' }
  } | ConvertTo-Json -Compress
} catch {
  [ordered]@{ ok = $false; available = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
