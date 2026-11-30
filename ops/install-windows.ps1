# Keys Store: one-time install as a Windows service that starts on boot (NSSM).
# Run ONCE, in PowerShell **as Administrator**, from keys-store-backend:
#   powershell -ExecutionPolicy Bypass -File ops\install-windows.ps1
# Afterwards, every `git pull` (backend or frontend) goes live automatically within ~30 s.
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

# 3) MongoDB: Docker container (port 27018) if Docker is installed, else a local MongoDB service
if (Get-Command docker -ErrorAction SilentlyContinue) {
  docker network create hostglobal 2>$null | Out-Null
  Push-Location $BE; docker compose -f docker-compose-mongo.yml up -d; Pop-Location
  Write-Host 'MongoDB container up (restart: unless-stopped). In Docker Desktop: Settings > General > "Start Docker Desktop when you sign in".'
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

$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -First 1).IPAddress
Write-Host ''
Write-Host "Installed. The first build takes a few minutes. Then open http://$($ip):4200" -ForegroundColor Green
Write-Host "  Status : sc query $Svc"
Write-Host "  Logs   : $Logs\keys-store.log"
