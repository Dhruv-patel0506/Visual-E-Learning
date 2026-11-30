# Run the AI Tutor server on this Windows PC with Docker Desktop.
# In PowerShell, from the ai-tutor-platform folder:
#   powershell -ExecutionPolicy Bypass -File deploy\run-local.ps1           only this PC (http://localhost:8000)
#   powershell -ExecutionPolicy Bypass -File deploy\run-local.ps1 -Tunnel   plus a free public https:// address
#                                                                         (Cloudflare quick tunnel) for other PCs
# Safe to run again: secrets already created are kept. Docker Desktop must be running.
param([switch]$Tunnel)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)          # ai-tutor-platform\

function New-Secret([int]$n) {
  $b = New-Object byte[] ($n * 2); [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  (([Convert]::ToBase64String($b)) -replace '[^A-Za-z0-9]', '').Substring(0, $n)
}
function New-FernetKey {
  $b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  [Convert]::ToBase64String($b).Replace('+', '-').Replace('/', '_')
}
function Write-NoBom([string]$path, [string]$text) {    # .env files must not start with a byte-order mark
  [IO.File]::WriteAllText((Join-Path (Get-Location) $path), $text, (New-Object Text.UTF8Encoding $false))
}
function Read-Plain([string]$prompt) {
  $s = Read-Host $prompt -AsSecureString
  [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
}

$ErrorActionPreference = "Continue"   # Windows PowerShell turns a program's warnings into errors when redirected
docker info *> $null
$dockerOk = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = "Stop"
if (-not $dockerOk) { throw "Docker Desktop is not running. Start it, wait until it says 'Engine running', then run this again." }

if (-not (Test-Path "backend\.env")) {
  $email = ""
  while (-not $email) { $email = Read-Host "Admin email (your sign-in)" }
  $pw = ""
  while ($pw.Length -lt 12) { $pw = Read-Plain "Admin password (12+ characters)" }
  $gemini = Read-Plain "Gemini API key (Enter to skip; you can add it later in Admin)"
  Write-NoBom "backend\.env" (@(
    "TUTOR_ENV=development",
    "TUTOR_JWT_SECRET=$(New-Secret 64)",
    "TUTOR_SECRETS_KEY=$(New-FernetKey)",
    "TUTOR_BOOTSTRAP_ADMIN_EMAIL=$email",
    "TUTOR_BOOTSTRAP_ADMIN_PASSWORD=$pw",
    "GEMINI_API_KEY=$gemini"
  ) -join "`n")
  Write-Host "Wrote backend\.env (keep it private; it holds your secrets)."
}
if (-not (Test-Path ".env")) { Write-NoBom ".env" "POSTGRES_PASSWORD=$(New-Secret 32)`n" }

Write-Host "`nStarting the server (the first time downloads and builds for a few minutes)..."
if ($Tunnel) { docker compose --profile tunnel up -d --build } else { docker compose up -d --build }
if ($LASTEXITCODE -ne 0) { throw "docker compose failed; see the messages above." }

Write-Host "Waiting for http://localhost:8000 ..."
for ($i = 0; $i -lt 60; $i++) {
  try {
    if ((Invoke-RestMethod -Uri "http://localhost:8000/health" -TimeoutSec 5).ok) {
      $server = "http://localhost:8000"
      if ($Tunnel) {
        Write-Host "Getting the public address from Cloudflare..."
        for ($j = 0; $j -lt 30 -and $server -notlike "https://*"; $j++) {
          $ErrorActionPreference = "Continue"
          $logs = (docker compose logs tunnel 2>&1) -join "`n"
          $ErrorActionPreference = "Stop"
          $m = [regex]::Match($logs, "https://[a-z0-9-]+\.trycloudflare\.com")
          if ($m.Success) { $server = $m.Value } else { Start-Sleep -Seconds 2 }
        }
        if ($server -notlike "https://*") { Write-Host "No tunnel address yet: run  docker compose logs tunnel  in a minute." -ForegroundColor Yellow }
      }
      Write-Host "`nReady. In the AI Tutor app, sign in with:" -ForegroundColor Green
      Write-Host "  Server:  $server"
      $adminEmail = (Get-Content backend\.env | Where-Object { $_ -like 'TUTOR_BOOTSTRAP_ADMIN_EMAIL=*' }) -replace '^[^=]*=', ''
      Write-Host "  Email:   $adminEmail"
      if ($Tunnel) { Write-Host "  Anyone with this address can reach your sign-in page; it changes each time the tunnel restarts." }
      Write-Host "  Stop it: docker compose --profile tunnel down      (your data is kept)"
      exit 0
    }
  } catch { Start-Sleep -Seconds 5 }
}
throw "The server did not start. Look at: docker compose logs api --tail 50"
