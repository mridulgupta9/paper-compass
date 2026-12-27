$env:PATH = "C:\Users\mridu\anaconda3\envs\paper_compass;" + $env:PATH
Set-Location "g:\Research\paper-compass"

$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
  $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.InterfaceAlias -notlike "*vEthernet*" -and $_.InterfaceAlias -notlike "*Loopback*"
} | Select-Object -First 1 -ExpandProperty IPAddress)

Write-Host ""
Write-Host "  PaperCompass is starting..." -ForegroundColor Green
Write-Host "  Laptop: http://localhost:3000" -ForegroundColor Cyan
if ($ip) {
  Write-Host "  Phone (same Wi-Fi): http://${ip}:3000" -ForegroundColor Yellow
}
Write-Host ""

npm run dev
