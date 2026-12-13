<#
  Runs the exact production stack (image, Postgres, migrations, Caddy, cron, backups) on this
  computer at https://localhost, for testing before a deploy. Docker Desktop must be running.

    .\deploy\rehearse.ps1            build and start (first run creates deploy\.env.rehearsal)
    .\deploy\rehearse.ps1 status     container status and health
    .\deploy\rehearse.ps1 logs       follow app, caddy and cron logs (emails are printed here)
    .\deploy\rehearse.ps1 seed       add the demo courses (rehearsal database only)
    .\deploy\rehearse.ps1 admin you@example.com   make a registered account a super admin
    .\deploy\rehearse.ps1 stop       stop, keeping the data
    .\deploy\rehearse.ps1 reset      stop and delete the rehearsal database and backups

  Uses its own compose project (kaai-rehearsal), so it never touches the dev database.
#>
param([string]$Command = "up", [string]$Arg)
# Not "Stop": Windows PowerShell 5.1 would treat Docker's progress output on stderr as an error.
$ErrorActionPreference = "Continue"

$src = Split-Path -Parent $PSScriptRoot
$deploy = Join-Path $src "deploy"
$envFile = Join-Path $deploy ".env.rehearsal"

function New-Secret {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""
}

if (-not (Test-Path $envFile)) {
  $text = Get-Content (Join-Path $deploy ".env.rehearsal.example") -Raw
  $pg = New-Secret
  $text = $text.Replace("POSTGRES_PASSWORD=__RANDOM__", "POSTGRES_PASSWORD=$pg").Replace("__POSTGRES_PASSWORD__", $pg)
  while ($text.Contains("__RANDOM__")) {
    $i = $text.IndexOf("__RANDOM__")
    $text = $text.Substring(0, $i) + (New-Secret) + $text.Substring($i + 10)
  }
  [System.IO.File]::WriteAllText($envFile, $text.Replace("`r`n", "`n"))
  Write-Host "Created deploy\.env.rehearsal. Add Razorpay TEST keys there to rehearse a purchase."
}

$compose = @("compose", "-p", "kaai-rehearsal", "-f", (Join-Path $deploy "docker-compose.prod.yml"), "--env-file", $envFile)

switch ($Command) {
  "up" {
    docker @compose up -d --build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    docker @compose ps
    Write-Host ""
    Write-Host "Open https://localhost (accept the local certificate warning)."
    Write-Host "Verification and reset emails appear in: .\deploy\rehearse.ps1 logs"
  }
  "status" { docker @compose ps }
  "logs" { docker @compose logs -f --tail 100 app caddy cron }
  "admin" {
    if (-not $Arg) { throw "Usage: .\deploy\rehearse.ps1 admin you@example.com" }
    docker @compose run --rm tools npm run admin:create -- --email $Arg --role SUPER_ADMIN
  }
  # The seed refuses NODE_ENV=production; this overrides it for the throwaway rehearsal database only.
  "seed" { docker @compose run --rm -e NODE_ENV=development tools npm run db:seed }
  "stop" { docker @compose stop }
  "reset" {
    docker @compose down -v
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue (Join-Path $deploy "backups-rehearsal")
  }
  default { throw "Unknown command '$Command'. Use: up, status, logs, seed, admin, stop, reset." }
}
