# One-time: let Skander's maintenance machine reach this PC over Tailscale + SSH (key only, no password).
# Run in PowerShell **as Administrator**:  powershell -ExecutionPolicy Bypass -File ops\enable-remote-access.ps1
# Undo: Stop-Service sshd; Set-Service sshd -StartupType Disabled; and/or log out of Tailscale.
$ErrorActionPreference = 'Stop'
$Key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKG8b5zW2MpN1x9uAIzTE0+sPBg7FGl2CNskO0gnpnzt skander-maintenance'

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run PowerShell as Administrator.' }

# 1) Tailscale (private network between the two laptops, works across different Wi-Fi / 4G)
$ts = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
if (-not (Test-Path $ts)) {
  Write-Host 'Installing Tailscale...'
  $msi = Join-Path $env:TEMP 'tailscale.msi'
  Invoke-WebRequest 'https://pkgs.tailscale.com/stable/tailscale-setup-latest-amd64.msi' -OutFile $msi -UseBasicParsing
  Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /quiet /norestart" -Wait
}

# 2) OpenSSH server, auto start
$cap = Get-WindowsCapability -Online -Name 'OpenSSH.Server*' | Select-Object -First 1
if ($cap.State -ne 'Installed') { Write-Host 'Installing OpenSSH Server (1-3 min)...'; Add-WindowsCapability -Online -Name $cap.Name | Out-Null }
Set-Service sshd -StartupType Automatic
Start-Service sshd
# PowerShell as default SSH shell
New-ItemProperty -Path 'HKLM:\SOFTWARE\OpenSSH' -Name DefaultShell -Value "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -PropertyType String -Force | Out-Null

# 3) Authorize Skander's key (admin accounts use administrators_authorized_keys)
$ak = Join-Path $env:ProgramData 'ssh\administrators_authorized_keys'
if (-not (Test-Path $ak) -or -not (Select-String -Path $ak -SimpleMatch $Key.Split(' ')[1] -Quiet)) { Add-Content -Path $ak -Value $Key -Encoding ascii }
icacls.exe $ak /inheritance:r /grant 'Administrators:F' /grant 'SYSTEM:F' | Out-Null

# 4) Firewall: SSH only from the Tailscale network (100.64.0.0/10), not from the local Wi-Fi/internet
Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue | Disable-NetFirewallRule
if (-not (Get-NetFirewallRule -DisplayName 'SSH via Tailscale' -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName 'SSH via Tailscale' -Direction Inbound -Protocol TCP -LocalPort 22 -RemoteAddress 100.64.0.0/10 -Action Allow | Out-Null
}

Write-Host ''
Write-Host 'Done on this side. Last step: open Tailscale (icon near the clock) and LOG IN with the invite link Skander sent.' -ForegroundColor Green
Write-Host "Then send Skander this: user=$env:USERNAME  pc=$env:COMPUTERNAME" -ForegroundColor Green
