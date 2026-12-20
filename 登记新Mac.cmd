@echo off
setlocal
set "LAN="
cd /d "%~dp0"
for /f "delims=" %%i in ('powershell.exe -NoProfile -Command "(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Sort-Object { $_.NetIPv4Interface.InterfaceMetric } | Select-Object -First 1).IPv4Address.IPAddress"') do set "LAN=%%i"
if not defined LAN (
  echo No active LAN with IPv4 gateway found.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" discover.py --interface "%LAN%" --exclude 192.0.2.120
pause
