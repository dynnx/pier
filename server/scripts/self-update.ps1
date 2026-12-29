<#
Updates Pier Server from its GitHub releases, on Windows. Run it from the Pier Server folder:

  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1                 newest version on your channel
  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1 -Auto           for Task Scheduler: only when Pier says so
  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1 -Channel beta   use this channel this time
  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1 -Version 1.2.3  exactly this version (also to go back)
  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1 -Rollback       put back the copy from before the last update
  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1 -DryRun         say what would happen and change nothing
  powershell -ExecutionPolicy Bypass -File scripts\self-update.ps1 -Force          also run in a git checkout

The channel, "install by itself" and the Install button live in Pier, on the Pier Server page.
Your data, .env and docker-compose.override.yml are never touched. The folder from before is kept
next to this one as <folder>.previous, and the Docker image as harbor-server:previous.
#>
param(
  [switch]$Auto,
  [switch]$DryRun,
  [switch]$Force,
  [switch]$Rollback,
  [ValidateSet('', 'public', 'beta')][string]$Channel = '',
  [string]$Version = ''
)
$ErrorActionPreference = 'Stop'
$Repo = 'dynnx/pier-server'
$Service = 'harbor'
$Image = if ($env:HARBOR_IMAGE) { $env:HARBOR_IMAGE } else { 'harbor-server' }
$Keep = @('.env', 'data', 'node_modules', 'docker-compose.override.yml', '.git', '.update-lock', '.update-skipped', '.update-copying', '.update-new', 'update.log', '.harbor-previous-version')
$TagPattern = '^v\d+\.\d+\.\d+(-beta\.\d+)?$'

$Dir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Prev = "$Dir.previous"
$Lock = Join-Path $Dir '.update-lock'
$Work = $null
$Locked = $false
$Copying = $false
# One line per release that did not work here or that you went back from: "<version> <since when>".
# It is only installed by itself again when Install is pressed after that time.
$Skipped = Join-Path $Dir '.update-skipped'
# Here while the new files are copied in. When it is still here later, that never finished.
$Half = Join-Path $Dir '.update-copying'
$New = $null
$Logging = $false
Set-Location $Dir

if ($Version -and $Version -notmatch '^\d+\.\d+\.\d+(-beta\.\d+)?$') { Write-Host "`"$Version`" is not a version like 1.2.3 or 1.2.3-beta.4."; exit 2 }

if ($Auto -and -not $DryRun) {
  $log = Join-Path $Dir 'update.log'
  if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Get-Content $log -Tail 2000 | Set-Content "$log.tmp"; Move-Item -Force "$log.tmp" $log }
  Start-Transcript -Path $log -Append | Out-Null
  $Logging = $true
}

function Say($text) { Write-Host $text }
function Stop-Update($text, $code = 1) {
  Say $text
  Finish
  exit $code
}
function Finish {
  # Stopped halfway: half of the new files is worse than all of the old ones.
  if ($script:Copying) {
    $script:Copying = $false
    Say 'The update did not finish.'
    try { Restore $New } catch { Say "The old files could not be put back: $($_.Exception.Message). They are in $Prev." }
  }
  if ($script:Work -and (Test-Path $script:Work)) { Remove-Item -Recurse -Force $script:Work -ErrorAction SilentlyContinue }
  $script:Work = $null
  if ($script:Locked) { Remove-Item -Force $Lock -ErrorAction SilentlyContinue; $script:Locked = $false }
  if ($script:Logging) { $script:Logging = $false; Stop-Transcript -ErrorAction SilentlyContinue | Out-Null }
}

# Runs a program and gives back { Code, Lines }. Docker writes progress to stderr, which is not an error.
function Invoke-Program([string]$exe, [string[]]$arguments, [switch]$Show) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $lines = & $exe @arguments 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
  } catch {
    $lines = @("$_")
    $code = 1
  } finally {
    $ErrorActionPreference = $old
  }
  if ($Show) { $lines | ForEach-Object { Say $_ } }
  return [pscustomobject]@{ Code = $code; Lines = @($lines) }
}
function Run([string]$exe, [string[]]$arguments) {
  if ($DryRun) { Say "  would run: $exe $($arguments -join ' ')"; return $true }
  return (Invoke-Program $exe $arguments -Show).Code -eq 0
}
function Remove-Entry($path) { if ($DryRun) { Say "  would remove $path" } elseif (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force } }
function Copy-Entry($from, $to) { if ($DryRun) { Say "  would copy $from to $to" } else { Copy-Item -LiteralPath $from -Destination $to -Recurse -Force } }

# Copies next to the old one first, so a file or folder is missing for a moment only.
function Set-Entry($from, $name) {
  $fresh = Join-Path $Dir '.update-new'
  Remove-Entry $fresh
  Copy-Entry $from $fresh
  Remove-Entry (Join-Path $Dir $name)
  if (-not $DryRun) { Move-Item -LiteralPath $fresh -Destination (Join-Path $Dir $name) }
}

# Remembers not to install this version by itself. Not being able to write it must not stop the rest.
function Add-Skipped($version) {
  if (-not $version) { return }
  try { Add-Content -Path $Skipped -Value "$version $([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())" -ErrorAction Stop }
  catch { Say "Could not write $Skipped, so $version may be tried again." }
}
# True when it was noted and Install was not pressed since. Pier gives that time in milliseconds.
function Test-Skipped($version, $asked) {
  if (-not (Test-Path $Skipped -PathType Leaf)) { return $false }
  $since = $null
  foreach ($line in @(Get-Content $Skipped)) { $part = "$line".Split(' '); if ($part[0] -eq $version -and $part[1] -match '^\d+$') { $since = [long]$part[1] } }
  if ($null -eq $since) { return $false }
  if ("$asked" -notmatch '^\d+$') { return $true }
  return [math]::Floor([long]$asked / 1000) -le $since
}

function Get-PackageVersion($folder) {
  $file = Join-Path $folder 'package.json'
  if (-not (Test-Path $file)) { return '' }
  $text = Get-Content -Raw $file
  if ($text -match '"version"\s*:\s*"([^"]+)"') { return $Matches[1] }
  return ''
}

# After a copy that never finished these files can be missing, and going back is what repairs that.
if (-not $Rollback -and -not (Test-Path $Half) -and (-not (Test-Path 'package.json') -or -not (Test-Path 'src\update-cli.js'))) { Stop-Update 'Run this from the Pier Server folder (scripts\self-update.ps1).' }
$Current = Get-PackageVersion $Dir

# The token can come from the environment or from .env, like Docker reads it. It is never printed.
$Token = $env:HARBOR_UPDATE_TOKEN
if (-not $Token -and (Test-Path '.env')) {
  $line = Get-Content '.env' | Where-Object { $_ -match '^HARBOR_UPDATE_TOKEN=' } | Select-Object -Last 1
  if ($line) { $Token = ($line -replace '^HARBOR_UPDATE_TOKEN=', '').Trim().Trim('"').Trim("'") }
}

$Docker = $false
if ($env:HARBOR_UPDATE_DOCKER -ne '0' -and (Test-Path 'docker-compose.yml') -and (Get-Command docker -ErrorAction SilentlyContinue)) {
  $Docker = (Invoke-Program 'docker' @('compose', 'version')).Code -eq 0
}

function Restore($failed) {
  if (-not (Test-Path $Prev)) { Stop-Update "There is no earlier copy to go back to ($Prev)." }
  # Written last, so without it that copy was never finished (the disk was full, say).
  if (-not (Test-Path "$Prev\.harbor-previous-version" -PathType Leaf)) { Stop-Update "The earlier copy in $Prev is not complete, so nothing was changed." }
  $was = Get-Content "$Prev\.harbor-previous-version" | Select-Object -First 1
  $bad = $false
  if (-not $DryRun) { try { Set-Content -Path $Half -Value '' } catch { } }
  Say "Going back to $was."
  if ($failed) {
    # Files the failed release added that the old one did not have.
    foreach ($entry in Get-ChildItem -Force -LiteralPath $failed) {
      if ($Keep -contains $entry.Name) { continue }
      if (-not (Test-Path -LiteralPath (Join-Path $Prev $entry.Name))) { Remove-Entry (Join-Path $Dir $entry.Name) }
    }
  }
  foreach ($entry in Get-ChildItem -Force -LiteralPath $Prev) {
    if ($Keep -contains $entry.Name) { continue }
    # A full disk can refuse one. The others are still put back.
    try { Set-Entry $entry.FullName $entry.Name } catch { $bad = $true; Remove-Item -LiteralPath (Join-Path $Dir '.update-new') -Recurse -Force -ErrorAction SilentlyContinue }
  }
  if (Test-Path "$Prev\node_modules") {
    Remove-Entry (Join-Path $Dir 'node_modules')
    if (-not $DryRun) { Move-Item -LiteralPath "$Prev\node_modules" -Destination (Join-Path $Dir 'node_modules') }
  }
  if (-not $bad) { Remove-Entry $Half }
  if ($Docker) {
    if ((Invoke-Program 'docker' @('image', 'inspect', "${Image}:previous")).Code -eq 0) {
      Run 'docker' @('tag', "${Image}:previous", "${Image}:latest") | Out-Null
      Run 'docker' @('compose', 'up', '-d', '--no-build') | Out-Null
    } elseif (-not $bad) {
      Run 'docker' @('compose', 'up', '-d', '--build') | Out-Null
    }
  } elseif (-not $bad) {
    Say 'Start Pier Server again (start.cmd).'
  }
  if ($bad) { Stop-Update 'Not every file could be put back. Make room on the disk and run this again.' }
}

function Lock-Update {
  if ($DryRun) { return }
  if ((Test-Path $Lock) -and (Get-Item $Lock).LastWriteTime -lt (Get-Date).AddHours(-1)) { Remove-Item -Force $Lock }
  try { New-Item -ItemType Directory -Path $Lock -ErrorAction Stop | Out-Null } catch { Stop-Update "Another update is running. If not, delete $Lock." }
  $script:Locked = $true
}

try {
  if ($Rollback) {
    Lock-Update
    # Noted first, in case going back is cut off too. A copy that never finished says nothing about that release.
    $before = if (Test-Path "$Prev\.harbor-previous-version" -PathType Leaf) { Get-PackageVersion $Prev } else { '' }
    if (-not $DryRun -and -not (Test-Path $Half) -and $before -and $before -ne $Current) { Add-Skipped $Current }
    Restore $null
    Finish
    exit 0
  }
  if (Test-Path $Half) {
    Lock-Update
    Say 'The last update was cut off halfway.'
    Restore $null
    Stop-Update 'Run this again to update.'
  }

  # Ask Pier what to install: inside the container with Docker, so it sees the saved channel.
  $ask = @('src/update-cli.js', 'status')
  if ($Channel) { $ask += @('--channel', $Channel) }
  if ($Version) { $ask += @('--version', $Version) }
  if ($Docker -and ((Invoke-Program 'docker' @('compose', 'ps', '-q', $Service)).Lines -join '').Trim()) {
    $answer = Invoke-Program 'docker' (@('compose', 'exec', '-T', $Service, 'node') + $ask)
  } elseif ($Docker) {
    $answer = Invoke-Program 'docker' (@('compose', 'run', '--rm', '--no-deps', '-T', $Service, 'node') + $ask)
  } elseif (Get-Command node -ErrorAction SilentlyContinue) {
    $env:HARBOR_UPDATE_TOKEN = $Token
    $answer = Invoke-Program 'node' $ask
  } else {
    Stop-Update "Neither Docker nor Node.js was found, so Pier can't be asked about updates."
  }
  $fields = @{}
  foreach ($line in $answer.Lines) { if ($line -match '^HARBOR_([A-Z]+)=(.*)$') { $fields[$Matches[1]] = $Matches[2] } }
  if ($fields['ERROR']) { Stop-Update "No update: $($fields['ERROR'])" }
  if (-not $fields['CURRENT']) { Stop-Update "Pier did not answer: $($answer.Lines -join ' ')" }
  $Tag = $fields['TAG']
  $Latest = $fields['LATEST']
  $go = if ($Auto) { $fields['INSTALL'] } else { $fields['AVAILABLE'] }
  if ($go -ne '1') {
    if ($fields['AVAILABLE'] -eq '1') { Say "$Latest is out ($($fields['CHANNEL'])), but installing by itself is off. Press Install on the Pier Server page, or run this without -Auto." }
    else { Say "Pier Server $Current is up to date ($($fields['CHANNEL']))." }
    Finish
    exit 0
  }
  if ($Auto -and (Test-Skipped $Latest $fields['ASKED'])) {
    Say "$Latest did not work here before, so it is not installed by itself. Press Install on the Pier Server page to try it again."
    Finish
    exit 0
  }
  if ($Tag -notmatch $TagPattern) { Stop-Update "Pier named a release that does not look right: $Tag" }
  if ((Test-Path '.git') -and -not $Force) { Stop-Update 'This folder is a git checkout. Use git pull instead, or add -Force to overwrite it.' }

  Say "Updating Pier Server $Current to $Latest."
  Lock-Update
  if (-not (Get-Command tar -ErrorAction SilentlyContinue)) { Stop-Update 'tar.exe is missing (it comes with Windows 10 and newer).' }
  $script:Work = Join-Path ([IO.Path]::GetTempPath()) ("harbor-update-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path (Join-Path $Work 'new') | Out-Null
  $url = "https://api.github.com/repos/$Repo/tarball/$Tag"
  if ($DryRun) {
    $with = if ($Token) { ' (with HARBOR_UPDATE_TOKEN)' } else { '' }
    Say "  would download $url$with"
    $New = Join-Path $Work 'new\release'
  } else {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $headers = @{ 'Accept' = 'application/vnd.github+json'; 'User-Agent' = 'Harbor' }
    if ($Token) { $headers['Authorization'] = "Bearer $Token" }
    $file = Join-Path $Work 'release.tar.gz'
    try {
      Invoke-WebRequest -Uri $url -Headers $headers -OutFile $file -UseBasicParsing -TimeoutSec 600
    } catch {
      $hint = if (-not $Token) { ' While the repository is private, set HARBOR_UPDATE_TOKEN in .env.' } else { '' }
      Stop-Update "The download failed.$hint"
    }
    if ((Invoke-Program 'tar' @('-xzf', $file, '-C', (Join-Path $Work 'new'))).Code -ne 0) { Stop-Update 'The download is damaged.' }
    $New = (Get-ChildItem -Directory (Join-Path $Work 'new') | Select-Object -First 1).FullName
    if (-not $New -or -not (Test-Path (Join-Path $New 'package.json')) -or -not (Test-Path (Join-Path $New 'src'))) { Stop-Update 'The download is not Pier Server.' }
    $got = Get-PackageVersion $New
    if ($got -ne $Latest) { Stop-Update "The download is version $got, not $Latest. Nothing was changed." }
    if (-not $Docker) {
      # Before anything here is touched, because this is the step that needs the internet.
      Push-Location $New
      try { $fetched = Run 'npm' @('ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-fund', '--no-audit') } finally { Pop-Location }
      if (-not $fetched) { Stop-Update 'Its packages could not be fetched. Nothing was changed.' }
    }
  }

  Say "Keeping a copy of $Current in $Prev."
  Remove-Entry $Prev
  if ($DryRun) { Say '  would copy this folder (without data and node_modules) into it' }
  else {
    try {
      New-Item -ItemType Directory -Path $Prev | Out-Null
      foreach ($entry in Get-ChildItem -Force -LiteralPath $Dir) {
        if (@('node_modules', 'data', '.update-lock', '.update-skipped', '.update-copying', '.update-new', 'update.log') -contains $entry.Name) { continue }
        Copy-Item -LiteralPath $entry.FullName -Destination (Join-Path $Prev $entry.Name) -Recurse -Force
      }
    } catch {
      $why = $_.Exception.Message
      Remove-Item -LiteralPath $Prev -Recurse -Force -ErrorAction SilentlyContinue
      Stop-Update "No copy of $Current could be kept: $why. Nothing was changed."
    }
    Set-Content -Path (Join-Path $Prev '.harbor-previous-version') -Value $Current
  }
  if ($Docker -and (Invoke-Program 'docker' @('image', 'inspect', "${Image}:latest")).Code -eq 0) {
    Run 'docker' @('tag', "${Image}:latest", "${Image}:previous") | Out-Null
  }

  Say "Copying $Latest in."
  if (-not $DryRun) {
    Set-Content -Path $Half -Value ''
    $script:Copying = $true
    foreach ($entry in Get-ChildItem -Force -LiteralPath $New) {
      if ($Keep -contains $entry.Name) { continue }
      $target = Join-Path $Dir $entry.Name
      if ($entry.Name -eq 'docker-compose.yml' -and (Test-Path $target) -and ((Get-FileHash $target).Hash -ne (Get-FileHash $entry.FullName).Hash)) {
        Copy-Item -Force $target "$target.before-update"
        Say 'docker-compose.yml changed. Yours is kept as docker-compose.yml.before-update; put your own changes in docker-compose.override.yml or .env.'
      }
      Set-Entry $entry.FullName $entry.Name
    }
    if (-not $Docker) {
      if (Test-Path 'node_modules') { Move-Item -LiteralPath 'node_modules' -Destination "$Prev\node_modules" }
      if (Test-Path "$New\node_modules") { Copy-Item -LiteralPath "$New\node_modules" -Destination 'node_modules' -Recurse -Force }
    }
  }

  if ($Docker) {
    Say 'Building and starting it.'
    if (-not (Run 'docker' @('compose', 'up', '-d', '--build'))) {
      Add-Skipped $Latest
      Stop-Update 'The build failed.'
    }
    if ($DryRun) { Finish; exit 0 }
    # Wait until the container says it is healthy (its check runs every 30 seconds).
    $state = 'starting'
    for ($i = 0; $i -lt 60; $i++) {
      $cid = ((Invoke-Program 'docker' @('compose', 'ps', '-q', $Service)).Lines -join '').Trim()
      $probe = if ($cid) { Invoke-Program 'docker' @('inspect', '-f', '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}', $cid) } else { $null }
      $state = if ($probe -and $probe.Code -eq 0) { ($probe.Lines -join '').Trim() } else { 'gone' }
      if (@('healthy', 'unhealthy', 'exited', 'dead', 'gone') -contains $state) { break }
      Start-Sleep -Seconds 3
    }
    if ($state -ne 'healthy') {
      Add-Skipped $Latest
      Stop-Update "$Latest did not start ($state)."
    }
  } else {
    if ($DryRun) { Say '  would run: npm ci in the new version, before it is copied' }
    Say "Stop Pier Server and start it again (start.cmd) to use $Latest."
  }
  Remove-Entry $Half
  $script:Copying = $false
  if (-not $DryRun) {
    if (Test-Path $Skipped -PathType Leaf) {
      $others = @(Get-Content $Skipped | Where-Object { "$_".Split(' ')[0] -ne $Latest })
      if ($others.Count) { Set-Content -Path $Skipped -Value $others } else { Remove-Item -Force $Skipped }
    }
    # Chosen by hand: the version that was here must not come back by itself.
    if ($Version -and $Version -ne $Current) { Add-Skipped $Current }
  }
  Say "Pier Server is now $Latest."
  Finish
  exit 0
} catch {
  Stop-Update "The update stopped: $($_.Exception.Message)"
} finally {
  # Also reached with Ctrl+C, which skips the catch above.
  Finish
}
