# 启动一个常驻的无头 Edge，供 tools/ui.mjs 通过 CDP 驱动。
# 需要较高权限（浏览器自己也要写 ACL / 命名管道），所以在受限沙箱里会失败。
# 用法（PowerShell）：
#   powershell -ExecutionPolicy Bypass -File tools/browser.ps1
# 或者直接：
#   & "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --headless=old `
#       --no-sandbox --disable-gpu --remote-debugging-port=9222 `
#       --user-data-dir=E:\安卓app开发\.browser-profile about:blank

$ErrorActionPreference = 'Stop'
$edge = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $edge) { throw '找不到 Edge' }

$root = Split-Path $PSScriptRoot -Parent
# 浏览器 profile 放在仓库外，避免被 git 扫到（缓存文件权限很乱）
$workspace = Split-Path $root -Parent
$profile = Join-Path $workspace '.browser-profile'
New-Item -ItemType Directory -Force -Path $profile | Out-Null

Write-Host "edge     $edge"
Write-Host "profile  $profile"
Write-Host "cdp      http://127.0.0.1:9222"
& $edge --headless=old --no-sandbox --disable-gpu --disable-dev-shm-usage `
  --remote-debugging-port=9222 --remote-allow-origins=* `
  --user-data-dir=$profile about:blank
