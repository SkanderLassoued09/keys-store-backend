# Keys Store: one-time install as a Windows service that starts on boot (NSSM).
# Run ONCE, in PowerShell **as Administrator**, from keys-store-backend:
#   powershell -ExecutionPolicy Bypass -File ops\install-windows.ps1
# Afterwards, every `git pull` (backend or frontend) goes live automatically within ~30 s.
# Shared cloud DB (Atlas):  ... -File ops\install-windows.ps1 -MongoUri "mongodb+srv://..." [-MongoDb locksmith]
#   -> stored only in .env.production on this PC (gitignored), local Docker Mongo is then skipped.
param([string]$MongoUri = '', [string]$MongoDb = 'locksmith')
$ErrorActionPreference = 'Stop'
$Svc = 'KeysStore'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Open PowerShell as Administrator (right click > Run as administrator), then run this script again.'
}

$BE = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$FE = if ($env:KEYS_FE_DIR) { $env:KEYS_FE_DIR } else { Join-Path (Split-Path $BE -Parent) 'keys-store-frontend' }
if (-not (Test-Path (Join-Path $FE 'package.json'))) { throw "Frontend repo not found: $FE (clone keys-store-frontend next to keys-store-backend)" }
$Node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $Node) { throw 'Node.js not found (install Node 22).' }
$Git = (Get-Command git -ErrorAction SilentlyContinue).Source
if (-not $Git) { throw 'Git not found.' }
Write-Host "Backend : $BE"; Write-Host "Frontend: $FE"; Write-Host "Node    : $Node ($(& $Node -v))"

# 1) NSSM (service manager)
$Nssm = (Get-Command nssm -ErrorAction SilentlyContinue).Source
if (-not $Nssm -and (Test-Path 'C:\nssm\nssm.exe')) { $Nssm = 'C:\nssm\nssm.exe' }
if (-not $Nssm) {
  Write-Host 'Downloading NSSM...'
  $zip = Join-Path $env:TEMP 'nssm.zip'
  Invoke-WebRequest 'https://nssm.cc/release/nssm-2.24.zip' -OutFile $zip -UseBasicParsing
  Expand-Archive $zip -DestinationPath (Join-Path $env:TEMP 'nssm') -Force
  New-Item -ItemType Directory -Force 'C:\nssm' | Out-Null
  Copy-Item (Join-Path $env:TEMP 'nssm\nssm-2.24\win64\nssm.exe') 'C:\nssm\nssm.exe' -Force
  $Nssm = 'C:\nssm\nssm.exe'
}

# 2) .env.production (never overwritten; secrets generated)
$EnvFile = Join-Path $BE '.env.production'
if (-not (Test-Path $EnvFile)) {
  $rand = { param($n) -join ((48..57) + (65..90) + (97..122) | Get-Random -Count $n | ForEach-Object { [char]$_ }) }
  $jwt = & $rand 48; $pass = & $rand 14
  (Get-Content (Join-Path $BE '.env.production.example')) `
    -replace '^JWT_SECRET=.*', "JWT_SECRET=$jwt" `
    -replace '^DEFAULT_ADMIN_PASSWORD=.*', "DEFAULT_ADMIN_PASSWORD=$pass" |
    Set-Content -Encoding UTF8 $EnvFile
  Write-Host ".env.production created. First login: admin / $pass  (write it down, change it after login)" -ForegroundColor Yellow
}

# 2b) Optional: switch to a shared/cloud MongoDB (written to .env.production only)
function Set-EnvLine($file, $key, $value) {
  $lines = @(Get-Content $file | Where-Object { $_ -notmatch "^\s*$key\s*=" })
  $lines += "$key=$value"
  Set-Content -Encoding UTF8 $file $lines
}
if ($MongoUri) {
  Set-EnvLine $EnvFile 'MONGO_URI' $MongoUri.Trim()
  Set-EnvLine $EnvFile 'MONGO_DB' $MongoDb
  Write-Host "MongoDB set to the shared cloud database (db: $MongoDb)." -ForegroundColor Yellow
}
$CurUri = ((Get-Content $EnvFile | Where-Object { $_ -match '^\s*MONGO_URI\s*=' } | Select-Object -Last 1) -replace '^\s*MONGO_URI\s*=\s*', '')
$LocalMongo = (-not $CurUri) -or ($CurUri -match '(127\.0\.0\.1|localhost|@mongodb)[:/]')

# 3) MongoDB: Docker container (port 27018) if Docker is installed, else a local MongoDB service
if (-not $LocalMongo) {
  Write-Host 'Remote MongoDB in .env.production: local Docker MongoDB not needed, skipped.'
} elseif (Get-Command docker -ErrorAction SilentlyContinue) {
  # Windows PowerShell treats docker's stderr as a fatal error under 'Stop'; relax it for docker calls.
  $ErrorActionPreference = 'Continue'
  cmd /c "docker info >nul 2>&1"
  if ($LASTEXITCODE -ne 0) {
    $dd = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (-not (Test-Path $dd)) { $ErrorActionPreference = 'Stop'; throw 'Docker is installed but not running, and Docker Desktop.exe was not found. Start Docker Desktop manually, then run this script again.' }
    Write-Host 'Starting Docker Desktop (can take 1-2 minutes)...'
    Start-Process $dd
    $ok = $false
    for ($i = 0; $i -lt 60; $i++) { Start-Sleep 5; cmd /c "docker info >nul 2>&1"; if ($LASTEXITCODE -eq 0) { $ok = $true; break } }
    if (-not $ok) { $ErrorActionPreference = 'Stop'; throw 'Docker Desktop did not start within 5 minutes. Open it manually, wait until it says "Engine running", then run this script again.' }
  }
  cmd /c "docker network create hostglobal >nul 2>&1"
  Push-Location $BE; cmd /c "docker compose -f docker-compose-mongo.yml up -d 2>&1"; $mongoExit = $LASTEXITCODE; Pop-Location
  $ErrorActionPreference = 'Stop'
  if ($mongoExit -ne 0) { throw 'MongoDB container failed to start (see the docker output above).' }
  # Make Docker Desktop start automatically at sign-in so MongoDB comes back after reboot.
  $sf = Join-Path $env:APPDATA 'Docker\settings-store.json'; if (-not (Test-Path $sf)) { $sf = Join-Path $env:APPDATA 'Docker\settings.json' }
  if (Test-Path $sf) {
    try { $j = Get-Content $sf -Raw | ConvertFrom-Json; if ($j.PSObject.Properties['AutoStart']) { $j.AutoStart = $true } else { $j | Add-Member AutoStart $true }; $j | ConvertTo-Json -Depth 20 | Set-Content -Encoding UTF8 $sf } catch {}
  }
  Write-Host 'MongoDB container up (restart: unless-stopped). Docker Desktop set to start at sign-in.'
} elseif (Get-Service MongoDB -ErrorAction SilentlyContinue) {
  sc.exe config MongoDB start= auto | Out-Null
  sc.exe failure MongoDB reset= 86400 actions= restart/10000/restart/30000/restart/60000 | Out-Null
  Write-Host 'Local MongoDB service: auto start + restart on crash. Check MONGO_URI in .env.production (port 27017).' -ForegroundColor Yellow
} else {
  Write-Host 'WARNING: neither Docker nor a MongoDB service found. Install MongoDB, then set MONGO_URI in .env.production.' -ForegroundColor Red
}

# 4) KeysStore service = ops\keys-store.js (backend + frontend + auto-update)
if (Get-Service $Svc -ErrorAction SilentlyContinue) { & $Nssm stop $Svc | Out-Null; & $Nssm remove $Svc confirm | Out-Null }
$Logs = Join-Path $BE 'ops\logs'; New-Item -ItemType Directory -Force $Logs | Out-Null
& $Nssm install $Svc $Node (Join-Path $BE 'ops\keys-store.js') | Out-Null
& $Nssm set $Svc AppDirectory $BE | Out-Null
& $Nssm set $Svc DisplayName 'Keys Store (backend + frontend, auto-update)' | Out-Null
& $Nssm set $Svc Start SERVICE_AUTO_START | Out-Null
& $Nssm set $Svc AppEnvironmentExtra "KEYS_FE_DIR=$FE" "PATH=$(Split-Path $Node);$(Split-Path $Git);$env:SystemRoot\system32;$env:SystemRoot" | Out-Null
& $Nssm set $Svc AppExit Default Restart | Out-Null
& $Nssm set $Svc AppRestartDelay 5000 | Out-Null
& $Nssm set $Svc AppStdout (Join-Path $Logs 'service.out.log') | Out-Null
& $Nssm set $Svc AppStderr (Join-Path $Logs 'service.err.log') | Out-Null
& $Nssm set $Svc AppRotateFiles 1 | Out-Null
& $Nssm set $Svc AppRotateBytes 10485760 | Out-Null
sc.exe failure $Svc reset= 86400 actions= restart/10000/restart/30000/restart/60000 | Out-Null
& $Nssm start $Svc | Out-Null

# 5) Firewall: other PCs / phones on the network can open the app
foreach ($p in 3000, 4200) {
  if (-not (Get-NetFirewallRule -DisplayName "Keys Store $p" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "Keys Store $p" -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow | Out-Null
  }
}

# Real LAN IP = the adapter that has a default gateway (skips Docker/WSL/Hyper-V virtual adapters).
$ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress
if (-not $ip) { $ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notlike 'vEthernet*' } | Select-Object -First 1).IPAddress }
Write-Host ''
Write-Host "Installed. The first build takes a few minutes (watch the log below)." -ForegroundColor Green
Write-Host "  On this laptop : http://localhost:4200" -ForegroundColor Green
Write-Host "  Other devices  : http://$($ip):4200  (same Wi-Fi)" -ForegroundColor Green
Write-Host "  Status : sc query $Svc"
Write-Host "  Logs   : $Logs\keys-store.log"
