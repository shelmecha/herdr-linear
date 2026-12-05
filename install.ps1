param(
  [string]$HerdrAppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } elseif ($env:XDG_CONFIG_HOME) { Join-Path $env:XDG_CONFIG_HOME "herdr-app" } else { Join-Path $HOME ".config\herdr-app" })
)

$ErrorActionPreference = "Stop"
# Make a relative -HerdrAppHome absolute (from the current PowerShell folder).
$HerdrAppHome = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($HerdrAppHome)
$RepoRoot = (Resolve-Path -LiteralPath (Split-Path -Parent $MyInvocation.MyCommand.Path)).Path
$ModsSrcRoot = Join-Path $RepoRoot "mods"
$ModsDest = Join-Path $HerdrAppHome "mods"

New-Item -ItemType Directory -Force -Path $ModsDest | Out-Null
$ResolvedSrc = (Resolve-Path -LiteralPath $ModsSrcRoot).Path.TrimEnd('\', '/')
$ResolvedDst = (Resolve-Path -LiteralPath $ModsDest).Path.TrimEnd('\', '/')
if ($ResolvedSrc -ieq $ResolvedDst) {
  throw "Refusing to install: source mods folder and destination '$ModsDest' are the same directory."
}

function Invoke-HerdrCheck([string]$ExePath, [string]$ModDir) {
  $PrevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $Output = & $ExePath check $ModDir 2>&1 | ForEach-Object { "$_" }
    $ExitCode = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $PrevEap
  }
  return @{ Code = $ExitCode; Output = ($Output -join "`n") }
}

$DstBytes = [System.Text.Encoding]::UTF8.GetBytes($ResolvedDst.ToLowerInvariant())
$Sha = [System.Security.Cryptography.SHA256]::Create()
try {
  $HashBytes = $Sha.ComputeHash($DstBytes)
} finally {
  $Sha.Dispose()
}
$DstHash = [System.BitConverter]::ToString($HashBytes).Replace("-", "").Substring(0, 16)
$Mutex = $null
foreach ($Prefix in @("Global", "Local")) {
  try {
    $Mutex = New-Object System.Threading.Mutex($false, "$Prefix\HerdrLinearInstall_$DstHash")
    break
  } catch {
    $Mutex = $null
  }
}
if ($null -eq $Mutex) {
  throw "Could not initialize install mutex for '$ModsDest'."
}
$HasMutex = $false
$Committed = $false
$Mods = @("linear", "linear-board", "linear-agent")
$Staged = @{}
$Backups = @{}
$MovedToDst = @{}

try {
  try {
    $HasMutex = $Mutex.WaitOne([TimeSpan]::FromSeconds(60))
  } catch [System.Threading.AbandonedMutexException] {
    $HasMutex = $true
  }
  if (-not $HasMutex) {
    throw "Timed out waiting for concurrent herdr-linear install mutex."
  }

  # Recover any interrupted prior swap (`.backup-$Mod.<pid>` when `$Dst` is missing) before reaping orphaned staging/backup dirs.
  # Dot separator before PID ensures `linear.` never prefix-matches `linear-board.` or `linear-agent.`.
  foreach ($Mod in $Mods) {
    $Dst = Join-Path $ModsDest $Mod
    $EscMod = [regex]::Escape($Mod)
    Get-ChildItem -LiteralPath $ModsDest -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match "^\.staging-$EscMod\.[0-9]+$" } |
      Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    $OrphanBackups = @(
      Get-ChildItem -LiteralPath $ModsDest -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match "^\.backup-$EscMod\.[0-9]+$" } |
        Sort-Object LastWriteTimeUtc -Descending
    )
    if ($OrphanBackups.Count -gt 0 -and -not (Test-Path -LiteralPath $Dst)) {
      Move-Item -LiteralPath $OrphanBackups[0].FullName -Destination $Dst -Force
    }
    # Other old backups stay on disk until this run has installed and verified all mods.
  }

  # A leftover backup can carry this run's PID (PID reuse). Take a run ID that no leftover folder uses,
  # so that this run never overwrites a backup it did not make.
  $RunId = $PID
  while ($Mods | Where-Object { (Test-Path -LiteralPath (Join-Path $ModsDest ".backup-$_.$RunId")) -or (Test-Path -LiteralPath (Join-Path $ModsDest ".staging-$_.$RunId")) }) {
    $RunId += 100000
  }

  $HerdrCmd = Get-Command herdr-app -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  $HerdrExe = if ($HerdrCmd) { $HerdrCmd.Source } else { $null }

  # Phase 1: Stage and validate ALL 3 mods before modifying any live destination folder.
  foreach ($Mod in $Mods) {
    $Src = Join-Path $ModsSrcRoot $Mod
    $Stage = Join-Path $ModsDest ".staging-$Mod.$RunId"
    $Backup = Join-Path $ModsDest ".backup-$Mod.$RunId"
    $Staged[$Mod] = $Stage
    $Backups[$Mod] = $Backup
    $MovedToDst[$Mod] = $false

    if (Test-Path -LiteralPath $Stage) { Remove-Item -LiteralPath $Stage -Recurse -Force }
    Copy-Item -LiteralPath $Src -Destination $Stage -Recurse -Force

    if ($HerdrExe) {
      $PreCheck = Invoke-HerdrCheck $HerdrExe $Stage
      if ($PreCheck.Code -ne 0) {
        Write-Error $PreCheck.Output
        throw "Pre-install 'herdr-app check' failed on staged $Mod; live mods left untouched."
      }
    }
    $GeneratedDts = Join-Path $Stage "gpui-kit.d.ts"
    if (Test-Path -LiteralPath $GeneratedDts) { Remove-Item -LiteralPath $GeneratedDts -Force }
  }

  # Phase 2: Transactional swap + post-install verification across all 3 mods.
  foreach ($Mod in $Mods) {
    $Dst = Join-Path $ModsDest $Mod
    $Stage = $Staged[$Mod]
    $Backup = $Backups[$Mod]
    if (Test-Path -LiteralPath $Dst) {
      Move-Item -LiteralPath $Dst -Destination $Backup -Force
    }
    $MovedToDst[$Mod] = $true
    Move-Item -LiteralPath $Stage -Destination $Dst -Force
  }

  foreach ($Mod in $Mods) {
    $Dst = Join-Path $ModsDest $Mod
    if ($HerdrExe) {
      $PostCheck = Invoke-HerdrCheck $HerdrExe $Dst
      if ($PostCheck.Code -ne 0) {
        Write-Error $PostCheck.Output
        throw "herdr-app check failed for installed $Mod"
      }
      Write-Host $PostCheck.Output
    }
    Write-Host "Installed $Mod -> $Dst"
  }

  # Mark committed BEFORE backup deletion so backup cleanup never triggers rollback,
  # while any earlier exception OR Ctrl-C (PipelineStoppedException) rolls back in `finally`!
  $Committed = $true

  if ($HerdrExe) {
    # Prune this run's backups and any older ones only now, after all mods are installed and verified.
    foreach ($Mod in $Mods) {
      $EscMod = [regex]::Escape($Mod)
      Get-ChildItem -LiteralPath $ModsDest -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match "^\.backup-$EscMod\.[0-9]+$" } |
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Verified all 3 mods with 'herdr-app check' (0 errors)."
  } else {
    # Without `herdr-app` the new copies are not checked, so the previous copies stay on disk.
    # Herdr does not load folders whose names start with a dot.
    $Kept = @(
      Get-ChildItem -LiteralPath $ModsDest -Force -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match "^\.backup-(linear|linear-board|linear-agent)\.[0-9]+$" }
    )
    Write-Host "herdr-app was not found on PATH, so the installed mods were not checked."
    if ($Kept.Count -gt 0) {
      Write-Host "The previous copies are kept in $ModsDest as .backup-<mod>.<number> folders."
      Write-Host "When the mods work in Herdr, delete those folders, or run this installer again with herdr-app on PATH."
    }
  }
} finally {
  if ($HasMutex -and -not $Committed) {
    foreach ($Mod in $Mods) {
      $Dst = Join-Path $ModsDest $Mod
      $Stage = $Staged[$Mod]
      $Backup = $Backups[$Mod]
      if ($Stage -and (Test-Path -LiteralPath $Stage)) {
        Remove-Item -LiteralPath $Stage -Recurse -Force -ErrorAction SilentlyContinue
      }
      if ($MovedToDst[$Mod] -and (Test-Path -LiteralPath $Dst)) {
        Remove-Item -LiteralPath $Dst -Recurse -Force -ErrorAction SilentlyContinue
      }
      if ($Backup -and (Test-Path -LiteralPath $Backup) -and -not (Test-Path -LiteralPath $Dst)) {
        Move-Item -LiteralPath $Backup -Destination $Dst -Force -ErrorAction SilentlyContinue
      }
    }
  }
  if ($HasMutex) {
    try { $Mutex.ReleaseMutex() } catch {}
  }
  $Mutex.Dispose()
}
