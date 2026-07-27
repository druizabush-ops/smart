param(
  [string]$Server = "root@82.202.169.159",
  [string]$AppDir = "/opt/PROGect/spravki",
  [string]$EnvFile = "/etc/spravki-v2/spravki-v2.env",
  [string]$DataDir = "/var/lib/spravki-v2",
  [string]$Service = "spravki-v2",
  [string]$PublicUrl = "https://smartlab-app.ru/spravki"
)

$ErrorActionPreference = "Stop"

$steps = @(
  "Checking server access",
  "Checking current health and database path",
  "Creating update archive without data and .env",
  "Uploading archive to server",
  "Checking env, DATA_DIR and creating database backup",
  "Updating project files without deleting the database",
  "Installing dependencies and building project",
  "Restarting service",
  "Checking final health"
)

function Show-Step([int]$Index, [string]$Text) {
  $percent = [Math]::Round(($Index / $steps.Count) * 100)
  Write-Progress -Activity "SPRAVKI V2: safe update" -Status $Text -PercentComplete $percent
  Write-Host ""
  Write-Host ("[{0}/{1}] {2}" -f $Index, $steps.Count, $Text) -ForegroundColor Cyan
}

function Run-Tool([string]$Command, [string[]]$Arguments) {
  Write-Host ("$Command {0}" -f ($Arguments -join " ")) -ForegroundColor DarkGray
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed: $Command"
  }
}

function Quote-Sh([string]$Value) {
  $quote = [char]39
  return $quote + $Value.Replace("$quote", "$quote\$quote$quote") + $quote
}

function New-RemoteScript([string]$Name, [string[]]$Lines) {
  $path = Join-Path $env:TEMP $Name
  [System.IO.File]::WriteAllText($path, (($Lines -join "`n") + "`n"), [System.Text.Encoding]::ASCII)
  return $path
}

$root = Resolve-Path (Join-Path $PSScriptRoot "..")
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$archive = Join-Path $env:TEMP "spravki-v2-update-$stamp.tar.gz"
$remoteArchive = "/tmp/spravki-v2-update-$stamp.tar.gz"
$remoteCheckPath = "/tmp/spravki-v2-check-$stamp.sh"
$remoteUpdatePath = "/tmp/spravki-v2-update-$stamp.sh"
$remoteBuildPath = "/tmp/spravki-v2-build-$stamp.sh"
$localScripts = @()

Push-Location $root
try {
  Show-Step 1 $steps[0]
  Run-Tool "ssh" @($Server, "printf 'server-ok\n'")

  Show-Step 2 $steps[1]
  try {
    $health = Invoke-RestMethod -Uri "$PublicUrl/health" -TimeoutSec 10
    Write-Host ("Current database: {0}" -f $health.storage.path)
  } catch {
    Write-Host "Public health is not available yet; continuing with server-side checks." -ForegroundColor Yellow
  }

  Show-Step 3 $steps[2]
  if (Test-Path $archive) {
    Remove-Item -LiteralPath $archive -Force
  }
  Run-Tool "tar" @(
    "--exclude=node_modules",
    "--exclude=dist",
    "--exclude=data",
    "--exclude=.env",
    "--exclude=server-start.log",
    "--exclude=server-start.err",
    "--exclude=*.db",
    "--exclude=*.db-shm",
    "--exclude=*.db-wal",
    "-czf",
    $archive,
    "."
  )
  Write-Host ("Archive: {0}" -f $archive)

  Show-Step 4 $steps[3]
  Run-Tool "scp" @($archive, "${Server}:$remoteArchive")

  Show-Step 5 $steps[4]
  $checkScript = New-RemoteScript "spravki-v2-check-$stamp.sh" @(
    "set -euo pipefail",
    "APP_DIR=$(Quote-Sh $AppDir)",
    "ENV_FILE=$(Quote-Sh $EnvFile)",
    "DATA_DIR_EXPECTED=$(Quote-Sh $DataDir)",
    "STAMP=$(Quote-Sh $stamp)",
    "echo 'Checking env file...'",
    'test -f "$ENV_FILE"',
    'DATA_DIR_ACTUAL=$(grep -E "^DATA_DIR=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-)',
    'DATABASE_FILE_ACTUAL=$(grep -E "^DATABASE_FILE=" "$ENV_FILE" | tail -n 1 | cut -d= -f2-)',
    'test -n "$DATA_DIR_ACTUAL"',
    'test -n "$DATABASE_FILE_ACTUAL"',
    'case "$DATA_DIR_ACTUAL" in',
    '  ./*|./|"$APP_DIR"/*|"$APP_DIR")',
    '    echo "DANGER: DATA_DIR points inside the app directory: $DATA_DIR_ACTUAL"',
    '    exit 12',
    '    ;;',
    'esac',
    'if [ "$DATA_DIR_ACTUAL" != "$DATA_DIR_EXPECTED" ]; then',
    '  echo "DANGER: expected DATA_DIR=$DATA_DIR_EXPECTED, env has $DATA_DIR_ACTUAL"',
    '  exit 13',
    'fi',
    'mkdir -p "$DATA_DIR_ACTUAL/backups"',
    'BACKUP="$DATA_DIR_ACTUAL/backups/spravki-v2-data-$STAMP.tar.gz"',
    'BACKUP_TMP="/tmp/spravki-v2-data-$STAMP.tar.gz"',
    'echo "Creating data backup: $BACKUP"',
    'tar --exclude="./backups" -czf "$BACKUP_TMP" -C "$DATA_DIR_ACTUAL" .',
    'test -s "$BACKUP_TMP"',
    'mv "$BACKUP_TMP" "$BACKUP"',
    'echo "backup-ok $BACKUP"'
  )
  $localScripts += $checkScript
  Run-Tool "scp" @($checkScript, "${Server}:$remoteCheckPath")
  Run-Tool "ssh" @($Server, "bash '$remoteCheckPath'")

  Show-Step 6 $steps[5]
  $updateScript = New-RemoteScript "spravki-v2-update-$stamp.sh" @(
    "set -euo pipefail",
    "APP_DIR=$(Quote-Sh $AppDir)",
    "ARCHIVE=$(Quote-Sh $remoteArchive)",
    "DATA_DIR=$(Quote-Sh $DataDir)",
    'mkdir -p "$APP_DIR"',
    'tar -xzf "$ARCHIVE" -C "$APP_DIR"',
    'cd "$APP_DIR"',
    'chown -R spravki:spravki "$APP_DIR" "$DATA_DIR"',
    "echo 'Project files updated. Data directory was not touched.'"
  )
  $localScripts += $updateScript
  Run-Tool "scp" @($updateScript, "${Server}:$remoteUpdatePath")
  Run-Tool "ssh" @($Server, "bash '$remoteUpdatePath'")

  Show-Step 7 $steps[6]
  $buildScript = New-RemoteScript "spravki-v2-build-$stamp.sh" @(
    "set -euo pipefail",
    "APP_DIR=$(Quote-Sh $AppDir)",
    "DATA_DIR=$(Quote-Sh $DataDir)",
    'cd "$APP_DIR"',
    "npm ci --no-audit --no-fund",
    "npm run build",
    "npm prune --omit=dev",
    'chown -R spravki:spravki "$APP_DIR" "$DATA_DIR"'
  )
  $localScripts += $buildScript
  Run-Tool "scp" @($buildScript, "${Server}:$remoteBuildPath")
  Run-Tool "ssh" @($Server, "bash '$remoteBuildPath'")

  Show-Step 8 $steps[7]
  Run-Tool "ssh" @($Server, "systemctl restart '$Service' && sleep 3 && systemctl is-active '$Service'")

  Show-Step 9 $steps[8]
  $health = Invoke-RestMethod -Uri "$PublicUrl/health" -TimeoutSec 20
  Write-Host ("Status: {0}" -f $health.status) -ForegroundColor Green
  Write-Host ("Database: {0}" -f $health.storage.path) -ForegroundColor Green
  if (-not $health.storage.path.StartsWith($DataDir)) {
    throw "After update the app does not use $DataDir. Current path: $($health.storage.path)"
  }

  Write-Progress -Activity "SPRAVKI V2: safe update" -Completed
  Write-Host ""
  Write-Host "Done. Server updated, database preserved, backup is in $DataDir/backups." -ForegroundColor Green
} finally {
  foreach ($path in $localScripts) {
    if (Test-Path $path) {
      Remove-Item -LiteralPath $path -Force
    }
  }
  Pop-Location
}
