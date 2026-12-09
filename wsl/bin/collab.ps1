[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$WslRootWin = Split-Path -Parent $PSScriptRoot
$port = if ($env:ENSEMBLE_WSL_PORT) { $env:ENSEMBLE_WSL_PORT } else { "23000" }
$url = "http://127.0.0.1:$port"

$arg1 = $args[0]
$arg2 = $args[1]

function Convert-ToWslPath([string]$WinPath) {
  try {
    $p = (& wsl wslpath -a -u ($WinPath -replace '\\', '/')).Trim()
    if ($p) { return $p }
  } catch {}
  if ($WinPath -match '^([a-zA-Z]):\\(.*)$') {
    return "/mnt/$($matches[1].ToLower())/$($matches[2] -replace '\\', '/')"
  }
  return "/home"
}

function Test-Server {
  try {
    $null = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 2 -ErrorAction Stop
    return $true
  } catch {
    return $false
  }
}

function Start-WslServer {
  if (Test-Server) { return $true }
  Write-Host ">> Dang khoi dong Ensemble WSL Server..." -ForegroundColor Cyan
  $wslRoot = Convert-ToWslPath $WslRootWin
  wsl -e bash -lc "mkdir -p ~/.ensemble-wsl && cd '$wslRoot' && nohup npm start >> ~/.ensemble-wsl/server.log 2>&1 &"
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Server) { return $true }
  }
  return $false
}

if (-not $arg1 -or $arg1 -eq "help" -or $arg1 -eq "-h" -or $arg1 -eq "--help") {
  Write-Host "Ensemble WSL CLI" -ForegroundColor Cyan
  Write-Host "  collab `"<task>`" [mode]   Tao va chay phien moi tai thu muc hien tai"
  Write-Host "    mode: default | review | review-fast | claude-worker | review-opus"
  Write-Host "  collab start            Khoi dong server nen trong WSL"
  Write-Host "  collab status           Xem trang thai server & danh sach phien"
  Write-Host "  collab web              Mo Web Group Chat Dashboard"
  Write-Host "  collab disband          Ket thuc phien gan nhat"
  Write-Host "  collab reactivate       Kich hoat lai phien gan nhat"
  exit 0
}

if ($arg1 -eq "start") {
  if (Start-WslServer) {
    Write-Host "[OK] Server dang chay tai $url" -ForegroundColor Green
  } else {
    Write-Host "[X] Khong the khoi dong server trong WSL." -ForegroundColor Red
  }
  exit 0
}

if ($arg1 -eq "web") {
  $null = Start-WslServer
  Start-Process $url
  exit 0
}

if ($arg1 -eq "status") {
  try {
    $h = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 3
    Write-Host "[OK] Server: $($h.status) | Storage: $($h.storage) | Uptime: $($h.uptimeSeconds)s" -ForegroundColor Green
    Write-Host "     CLIs: agy=$($h.clis.agy) | claude=$($h.clis.claude) | tmux=$($h.clis.tmux)"
    $s = Invoke-RestMethod -Uri "$url/api/sessions" -TimeoutSec 3
    foreach ($item in $s.sessions) {
      Write-Host "  * [$($item.id)] $($item.status) - $($item.task)"
    }
  } catch {
    Write-Host "[X] Server chua chay tai $url. Chay 'collab start'." -ForegroundColor Red
  }
  exit 0
}

if ($arg1 -eq "disband" -or $arg1 -eq "reactivate") {
  $s = Invoke-RestMethod -Uri "$url/api/sessions" -TimeoutSec 3
  if (-not $s.sessions -or $s.sessions.Count -eq 0) {
    Write-Host "[!] Khong co phien nao." -ForegroundColor Yellow
    exit 0
  }
  $latest = $s.sessions[0]
  $null = Invoke-RestMethod -Uri "$url/api/sessions/$($latest.id)/$arg1" -Method Post -ContentType "application/json" -Body "{}"
  Write-Host "[OK] Da $arg1 phien $($latest.id)" -ForegroundColor Green
  exit 0
}

if (-not (Start-WslServer)) {
  Write-Host "[X] Khong the ket noi server tai $url" -ForegroundColor Red
  exit 1
}

$mode = if ($arg2) { $arg2 } else { "default" }
$agents = switch ($mode) {
  "review" {
    @(
      @{ name = "Lead"; role = "LEAD"; model = "gemini-4-hydrogen-medium"; instruction = "De xuat va phan tich giai phap." },
      @{ name = "Reviewer"; role = "REVIEWER"; model = "gemini-4-neon-medium"; instruction = "Phan bien doc lap, tim bug va rui ro." }
    )
  }
  "review-fast" {
    @(
      @{ name = "Lead"; role = "LEAD"; model = "gemini-4-hydrogen-medium"; instruction = "Phan tich chinh." },
      @{ name = "Reviewer"; role = "REVIEWER"; model = "gemini-4-neon-low"; instruction = "Kiem tra nhanh syntax, convention va edge cases." }
    )
  }
  "claude-worker" {
    @(
      @{ name = "Lead"; role = "LEAD"; model = "gemini-4-hydrogen-medium"; instruction = "Lap ke hoach va review." },
      @{ name = "Worker"; role = "WORKER"; model = "cc-sonnet-medium"; cli = "claude"; instruction = "Thuc thi code chi tiet." }
    )
  }
  "review-opus" {
    @(
      @{ name = "Lead"; role = "LEAD"; model = "gemini-4-hydrogen-medium"; instruction = "Phan tich giai phap." },
      @{ name = "Reviewer"; role = "REVIEWER"; model = "cc-opus-medium"; cli = "claude"; instruction = "Phan bien chuyen sau ve kien truc & bao mat." }
    )
  }
  default {
    @(
      @{ name = "Lead"; role = "LEAD"; model = "gemini-4-hydrogen-medium"; instruction = "Lap ke hoach, phan tich va dieu phoi cong viec." },
      @{ name = "Worker"; role = "WORKER"; model = "gemini-4-neon-low"; instruction = "Thuc thi code, kiem tra va bao cao." }
    )
  }
}

$wslCwd = Convert-ToWslPath (Get-Location).Path
$payload = @{
  task = $arg1
  workingDirectory = $wslCwd
  autoStart = $true
  agents = $agents
} | ConvertTo-Json -Depth 5

$resp = Invoke-RestMethod -Uri "$url/api/sessions" -Method Post -ContentType "application/json" -Body ([System.Text.Encoding]::UTF8.GetBytes($payload))
Write-Host "[OK] Da khoi tao phien $($resp.session.id)!" -ForegroundColor Green
Write-Host ">> Dang mo Web Dashboard: $url" -ForegroundColor Cyan
Start-Process $url
